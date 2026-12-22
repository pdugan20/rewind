import type { ArtworkEnv } from './types.js';
import { now } from './types.js';
import { ArtworkError, resolveSource } from './sources.js';
import { ownedAlbum, enqueue, dispatch, getPendingAutomatic } from './store.js';
import { selectAutomaticSource } from './selection.js';
import {
  CATALOG_EVIDENCE_CHANGED,
  DISCOVERY_POLICY,
} from './discovery-policy.js';
import { syncGenerationStatus } from './provider-failure.js';

export interface DiscoveryCheck {
  id: number;
  user_id: number;
  album_id: number;
  release_id: string;
  medium_position: number;
}
const WEEK = 7 * 86400000;

/** Dispatch a bounded durable outbox; never search the album library. */
export async function dispatchListeningChecks(env: ArtworkEnv) {
  if (
    !(
      await env.DB.prepare(
        'SELECT enabled FROM cd_artwork_control WHERE id=1'
      ).first<{ enabled: number }>()
    )?.enabled
  )
    return;
  const rows = await env.DB.prepare(
    'SELECT id FROM cd_artwork_checks WHERE dispatched_at IS NULL AND completed_at IS NULL ORDER BY id LIMIT 20'
  ).all<{ id: number }>();
  for (const row of rows.results) {
    const id = `cd-discovery-${row.id}`;
    try {
      try {
        await env.CD_DISCOVERY.create({ id, params: { checkId: row.id } });
      } catch {
        // Stable IDs close the create-response-lost window and overlapping drains.
        const existing = await env.CD_DISCOVERY.get(id);
        await existing.status(); // get alone does not prove existence.
      }
      await env.DB.prepare(
        'UPDATE cd_artwork_checks SET dispatched_at=? WHERE id=? AND dispatched_at IS NULL'
      )
        .bind(now(), row.id)
        .run();
    } catch {
      console.log('[ERROR] CD artwork discovery dispatch unavailable');
      // The next sync/recovery can dispatch the already admitted event.
      break;
    }
  }
}

/** Typed failures let the Workflow honor provider Retry-After. */
export async function checkListeningArtwork(env: ArtworkEnv, checkId: number) {
  const row = await env.DB.prepare(
    'SELECT * FROM cd_artwork_checks WHERE id=? AND completed_at IS NULL'
  )
    .bind(checkId)
    .first<DiscoveryCheck>();
  if (!row) {
    // A Workflow step retried after this check finished: the recheck that
    // follows completion may not have run.
    const done = await env.DB.prepare(
      'SELECT user_id,album_id FROM cd_artwork_checks WHERE id=?'
    )
      .bind(checkId)
      .first<Pick<DiscoveryCheck, 'user_id' | 'album_id'>>();
    if (done) await recheckChangedCatalog(env, done);
    return { outcome: 'cancelled', retryAfter: 0 };
  }
  const eligible = await env.DB.prepare(
    "SELECT c.album_id FROM cd_artwork_albums c JOIN lastfm_albums a ON a.id=c.album_id AND a.user_id=c.user_id JOIN lastfm_artists r ON r.id=a.artist_id AND r.user_id=a.user_id LEFT JOIN cd_artwork_jobs j ON j.id=c.active_job AND j.user_id=c.user_id AND j.album_id=c.album_id WHERE c.user_id=? AND c.album_id=? AND c.release_id=? AND c.medium_position=? AND c.pinned=0 AND c.review_hold=0 AND a.is_filtered=0 AND r.is_filtered=0 AND (SELECT enabled FROM cd_artwork_control WHERE id=1)=1 AND NOT (COALESCE(j.state,'')='accepted' AND COALESCE(json_extract(j.input,'$.source_kind'),'')='retail')"
  )
    .bind(row.user_id, row.album_id, row.release_id, row.medium_position)
    .first();
  if (!eligible) {
    await finishCheck(env, row, 'cancelled');
    return { outcome: 'cancelled', retryAfter: 0 };
  }
  let outcome: string,
    evidence: unknown,
    retryAfter = 0,
    capacityRetry = false;
  let generationJobId: string | undefined;
  let catalogIdentity: Record<string, unknown> | undefined;
  try {
    const album = await ownedAlbum(env, row.album_id, row.user_id);
    catalogIdentity = {
      name: album.name,
      artist: album.artist,
      mbid: album.mbid,
      artist_mbid: album.artist_mbid,
      apple_music_id: album.apple_music_id,
    };
    const control = await env.DB.prepare(
      'SELECT automatic_enabled FROM cd_artwork_control WHERE id=1'
    ).first<{ automatic_enabled: number }>();
    if (
      control?.automatic_enabled &&
      row.user_id === 1 &&
      (await getPendingAutomatic(env, row.album_id, row.user_id))
    ) {
      outcome = 'generation_pending';
      evidence = { outcome };
      retryAfter = 3600;
    } else if (control?.automatic_enabled && row.user_id === 1) {
      const active = await env.DB.prepare(
        "SELECT c.active_job,j.state,json_extract(j.input,'$.source_kind') AS source_kind FROM cd_artwork_albums c LEFT JOIN cd_artwork_jobs j ON j.id=c.active_job AND j.user_id=c.user_id AND j.album_id=c.album_id WHERE c.user_id=? AND c.album_id=?"
      )
        .bind(row.user_id, row.album_id)
        .first<{
          active_job: string | null;
          state: string | null;
          source_kind: string | null;
        }>();
      // An explicit reset is tied to this durable check. Ordinary new-listen
      // checks retain their stricter snapshot attribution.
      const historicalReplay = await env.DB.prepare(
        "SELECT id FROM cd_artwork_events WHERE user_id=? AND album_id=? AND (action='automatic-reprocess-requested' OR (action='automatic-render-retry-requested' AND json_extract(details,'$.allowLegacy')=1)) AND json_extract(details,'$.checkId')=? LIMIT 1"
      )
        .bind(row.user_id, row.album_id, row.id)
        .first();
      const selected = await selectAutomaticSource(
        env,
        row.album_id,
        row.user_id,
        album,
        row.release_id,
        row.medium_position,
        !!historicalReplay,
        active?.source_kind === 'cover'
      );
      selected.discovery.admitted_check_id = row.id;
      if (active?.state === 'accepted' && selected.sourceKind === 'cover') {
        outcome = 'cover_reused';
      } else {
        const result = await enqueue(
          env,
          selected.request,
          row.user_id,
          false,
          {
            source: selected,
            expectedActiveJob: active?.active_job ?? null,
            catalogIdentity: album,
          }
        );
        await dispatch(env, result.job);
        generationJobId = result.job.id;
        outcome =
          'blocked' in result && result.blocked
            ? 'generation_pending'
            : 'generation_queued';
        if (outcome === 'generation_pending') retryAfter = 3600;
      }
      evidence = selected.discovery;
      retryAfter = Math.max(retryAfter, selected.retailRetryAfter ?? 0);
      capacityRetry = selected.retailRetryKind === 'capacity';
    } else {
      const result = await resolveSource(
        env,
        {
          album_id: row.album_id,
          release_id: row.release_id,
          medium_position: row.medium_position,
          source_kind: 'cover',
        },
        album,
        true
      );
      outcome = result.discovery.outcome;
      evidence = result.discovery;
    }
  } catch (error) {
    outcome =
      error instanceof ArtworkError && error.code === 'catalog_identity_changed'
        ? 'catalog_changed'
        : error instanceof ArtworkError &&
            error.code === 'catalog_identity_conflict'
          ? 'identity_conflict'
          : error instanceof ArtworkError &&
              [
                'edition_identity_mismatch',
                'catalog_identity_unresolved',
                'cover_identity_unverified',
                'cover_identity_ambiguous',
                'cover_track_mismatch',
              ].includes(error.code)
            ? 'identity_required'
            : error instanceof ArtworkError && error.status === 422
              ? 'source_unavailable'
              : 'error';
    evidence = {
      outcome,
      code: error instanceof ArtworkError ? error.code : 'provider_unavailable',
      ...(error instanceof ArtworkError && error.sourceAttempts
        ? { source_attempts: error.sourceAttempts }
        : {}),
      ...(error instanceof ArtworkError && error.identityEvidence
        ? { identity_evidence: error.identityEvidence }
        : {}),
    };
    if (outcome === 'catalog_changed') retryAfter = 60;
    if (outcome === 'error')
      retryAfter = error instanceof ArtworkError ? error.retryAfter : 3600;
    capacityRetry =
      error instanceof ArtworkError && error.code === 'discovery_busy';
  }
  // Record completion of this admitted check. Selection can bind a previously
  // unknown release; active artwork is changed only by conditional publication.
  await env.DB.prepare(
    'UPDATE cd_artwork_albums SET discovery_outcome=?,discovery_evidence=?,last_checked_at=?,next_check=? WHERE user_id=? AND album_id=? AND EXISTS(SELECT 1 FROM cd_artwork_checks WHERE id=? AND completed_at IS NULL)'
  )
    .bind(
      outcome,
      JSON.stringify({
        ...(evidence as Record<string, unknown>),
        discovery_policy: DISCOVERY_POLICY,
        ...(catalogIdentity ? { catalog_identity: catalogIdentity } : {}),
      }),
      now(),
      new Date(Date.now() + Math.max(WEEK, retryAfter * 1000)).toISOString(),
      row.user_id,
      row.album_id,
      row.id
    )
    .run();
  if (generationJobId) {
    await syncGenerationStatus(env, generationJobId, row.user_id);
    const stored = await env.DB.prepare(
      'SELECT discovery_outcome FROM cd_artwork_albums WHERE user_id=? AND album_id=?'
    )
      .bind(row.user_id, row.album_id)
      .first<{ discovery_outcome: string }>();
    outcome = stored?.discovery_outcome ?? outcome;
  }
  if (!retryAfter) {
    await finishCheck(env, row, outcome);
    await recheckChangedCatalog(env, row);
  }
  return {
    outcome,
    retryAfter,
    ...(capacityRetry ? { capacityRetry: true } : {}),
  };
}

/**
 * A catalog link can be corrected while a check runs (the shelf refresh
 * revalidates stored ids). The check then records evidence about the old
 * identity, and the admission the correction asked for was ignored because
 * this check was still pending. Admit a fresh check once this one is done;
 * it records the current identity, so a stable album is checked only once.
 */
async function recheckChangedCatalog(
  env: ArtworkEnv,
  row: Pick<DiscoveryCheck, 'user_id' | 'album_id'>
) {
  const admitted = await env.DB.prepare(
    `INSERT OR IGNORE INTO cd_artwork_checks(user_id,album_id,release_id,medium_position)
     SELECT c.user_id,c.album_id,c.release_id,c.medium_position FROM cd_artwork_albums c
     JOIN lastfm_albums a ON a.id=c.album_id AND a.user_id=c.user_id
     JOIN lastfm_artists r ON r.id=a.artist_id AND r.user_id=a.user_id
     WHERE c.user_id=? AND c.album_id=? AND c.pinned=0 AND c.review_hold=0
       AND a.is_filtered=0 AND r.is_filtered=0
       AND a.identity_conflict=0 AND r.identity_conflict=0
       AND (SELECT enabled FROM cd_artwork_control WHERE id=1)=1
       AND ${CATALOG_EVIDENCE_CHANGED}`
  )
    .bind(row.user_id, row.album_id)
    .run();
  if (admitted.meta.changes) await dispatchListeningChecks(env);
}
export async function finishCheck(
  env: ArtworkEnv,
  row: Pick<DiscoveryCheck, 'id' | 'user_id' | 'album_id'>,
  outcome: string
) {
  if (outcome === 'error') {
    const cooldown = new Date(Date.now() + WEEK).toISOString();
    // A failed or uncertain generation opens a one-hour new-listen window
    // (syncGenerationStatus). Running out of retail retries must not stretch
    // it to the outage cooldown: when the fallback render was refused, retail
    // is the album's only remaining source, and the next play should be able
    // to look for it again. The condition mirrors syncGenerationStatus: the
    // album's latest automatic job failed against its current artwork.
    // Refused and failed sources are reused or skipped, so reopening the
    // window never pays for another render of the same bytes.
    await env.DB.prepare(
      "UPDATE cd_artwork_albums SET next_check=CASE WHEN EXISTS(SELECT 1 FROM cd_artwork_jobs j WHERE j.user_id=cd_artwork_albums.user_id AND j.album_id=cd_artwork_albums.album_id AND j.automatic=1 AND j.state IN ('provider_failed','provider_unknown') AND cd_artwork_albums.active_job IS j.expected_active_job AND NOT EXISTS(SELECT 1 FROM cd_artwork_jobs n WHERE n.user_id=j.user_id AND n.album_id=j.album_id AND n.automatic=1 AND n.rowid>j.rowid)) THEN strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 hour') WHEN last_checked_at IS NULL THEN ? ELSE MAX(next_check,?) END,last_checked_at=? WHERE user_id=? AND album_id=? AND release_id=(SELECT release_id FROM cd_artwork_checks WHERE id=?) AND medium_position=(SELECT medium_position FROM cd_artwork_checks WHERE id=?)"
    )
      .bind(
        cooldown,
        cooldown,
        now(),
        row.user_id,
        row.album_id,
        row.id,
        row.id
      )
      .run();
  }
  await env.DB.prepare(
    'UPDATE cd_artwork_checks SET completed_at=?,outcome=? WHERE id=? AND user_id=? AND album_id=? AND completed_at IS NULL'
  )
    .bind(now(), outcome, row.id, row.user_id, row.album_id)
    .run();
}

/** Only interrupted admitted work is inspected; this is not an album scan. */
export async function recoverListeningChecks(env: ArtworkEnv) {
  await dispatchListeningChecks(env);
  if (
    !(
      await env.DB.prepare(
        'SELECT enabled FROM cd_artwork_control WHERE id=1'
      ).first<{ enabled: number }>()
    )?.enabled
  )
    return;

  const rows = await env.DB.prepare(
    'SELECT id,user_id,album_id,recoveries FROM cd_artwork_checks WHERE dispatched_at IS NOT NULL AND completed_at IS NULL ORDER BY id LIMIT 20'
  ).all<DiscoveryCheck & { recoveries: number }>();
  for (const row of rows.results) {
    try {
      let instance, status;
      try {
        instance = await env.CD_DISCOVERY.get(`cd-discovery-${row.id}`);
        status = await instance.status();
      } catch {
        // Missing/expired instance: create with the SAME ID. If status failed
        // transiently and an instance still exists, create safely rejects.
        await env.CD_DISCOVERY.create({
          id: `cd-discovery-${row.id}`,
          params: { checkId: row.id },
        });
        continue;
      }
      if (status.status === 'terminated') {
        await finishCheck(env, row, 'cancelled');
        continue;
      }
      if (status.status === 'complete') {
        await finishCheck(env, row, 'error');
        continue;
      }
      if (status.status !== 'errored') continue;
      if (row.recoveries >= 2) {
        await finishCheck(env, row, 'error');
        continue;
      }
      const claimed = await env.DB.prepare(
        'UPDATE cd_artwork_checks SET recoveries=recoveries+1 WHERE id=? AND recoveries=? AND completed_at IS NULL RETURNING id'
      )
        .bind(row.id, row.recoveries)
        .first();
      if (claimed) await instance.restart();
    } catch {
      console.log('[ERROR] CD artwork discovery recovery unavailable');
    }
  }
}
