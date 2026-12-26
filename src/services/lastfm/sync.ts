import { eq, and, desc, sql, isNull, inArray } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import {
  lastfmArtists,
  lastfmAlbums,
  lastfmTracks,
  lastfmScrobbles,
  lastfmTopArtists,
  lastfmTopAlbums,
  lastfmTopTracks,
  lastfmUserStats,
  lastfmMonthlyStats,
  lastfmYearlyStats,
  lastfmAlbumAttributionAudit,
} from '../../db/schema/lastfm.js';
import { syncRuns } from '../../db/schema/system.js';
import { LastfmClient, LASTFM_PERIODS } from './client.js';
import type { LastfmPeriod } from './client.js';
import { normalizeScrobble, type NormalizedScrobble } from './transforms.js';
import {
  hasNumberedAudiobookSignature,
  isFiltered,
  hasAudiobookTags,
  loadFilters,
} from './filters.js';
import { afterSync } from '../../lib/after-sync.js';
import type { FeedItem, SearchItem } from '../../lib/after-sync.js';
import { cleanArtistName } from '../images/sources/utils.js';
import { scrobbleAlbumId } from '../../lib/scrobble-album.js';
import { resolveGenre } from './genres.js';
import { findArtistByName } from './artist-identity.js';
import {
  clearHeldPlays,
  holdUnprovenPlay,
  isStoredAlbum,
  isStoredTrack,
  memoizeMusicCheck,
  provenHeldPlays,
  storedArtist,
  type MusicCheck,
} from './admission.js';

// Exported so the album-attribution-repair test suite can assert the
// MBID-first lookup behavior — anchors the canonical Various Artists
// row even if the local display name drifts.
export async function upsertArtist(
  db: Database,
  rawName: string,
  mbid: string | null,
  url?: string
): Promise<{ id: number; isNew: boolean; isFiltered: boolean }> {
  // Strip featured artist suffixes so "Gorillaz feat. IDLES" -> "Gorillaz"
  const name = cleanArtistName(rawName);

  // Prefer MBID match when present. Stable across name variants and
  // anchors the canonical Various Artists row (seeded by migration 0038)
  // even if a scrobble's artist text drifts. Falls back to name match
  // for scrobbles Last.fm hasn't mbid-tagged yet.
  let existing: { id: number; isFiltered: number | null } | undefined;
  if (mbid) {
    [existing] = await db
      .select({ id: lastfmArtists.id, isFiltered: lastfmArtists.isFiltered })
      .from(lastfmArtists)
      .where(and(eq(lastfmArtists.userId, 1), eq(lastfmArtists.mbid, mbid)))
      .limit(1);
  }
  if (!existing) {
    // Keep the common ingestion path indexed; spelling-alias resolution is
    // only needed when this exact stored spelling is absent.
    [existing] = await db
      .select({ id: lastfmArtists.id, isFiltered: lastfmArtists.isFiltered })
      .from(lastfmArtists)
      .where(and(eq(lastfmArtists.userId, 1), eq(lastfmArtists.name, name)))
      .limit(1);
  }
  if (!existing) {
    existing = await findArtistByName(db, name, 1, mbid);
  }

  if (existing) {
    if (mbid) {
      await db
        .update(lastfmArtists)
        .set({
          mbid: sql`COALESCE(${lastfmArtists.mbid}, ${mbid})`,
          identityConflict: sql`CASE WHEN ${lastfmArtists.mbid} IS NOT NULL AND ${lastfmArtists.mbid} != ${mbid} THEN 1 ELSE ${lastfmArtists.identityConflict} END`,
          updatedAt: new Date().toISOString(),
        })
        .where(
          and(eq(lastfmArtists.id, existing.id), eq(lastfmArtists.userId, 1))
        );
    }
    return {
      id: existing.id,
      isNew: false,
      isFiltered: existing.isFiltered === 1,
    };
  }

  const filtered = isFiltered({ artistName: name }) ? 1 : 0;
  const result = await db
    .insert(lastfmArtists)
    .values({
      userId: 1,
      name,
      mbid,
      url,
      isFiltered: filtered,
    })
    .returning({ id: lastfmArtists.id });

  return { id: result[0].id, isNew: true, isFiltered: filtered === 1 };
}

// Exported so the album-attribution-repair test suite can assert the
// strict (name, artist_id) identity invariant.
export async function upsertAlbum(
  db: Database,
  name: string,
  artistId: number,
  mbid: string | null,
  artistName: string,
  url?: string
): Promise<{ id: number; isNew: boolean }> {
  // 1. Exact match: same album name + same artist
  const [existing] = await db
    .select({ id: lastfmAlbums.id, mbid: lastfmAlbums.mbid })
    .from(lastfmAlbums)
    .where(
      and(
        eq(lastfmAlbums.userId, 1),
        eq(lastfmAlbums.name, name),
        eq(lastfmAlbums.artistId, artistId)
      )
    )
    .limit(1);

  if (existing) {
    if (mbid) {
      await db
        .update(lastfmAlbums)
        .set({
          mbid: sql`COALESCE(${lastfmAlbums.mbid}, ${mbid})`,
          identityConflict: sql`CASE WHEN ${lastfmAlbums.mbid} IS NOT NULL AND ${lastfmAlbums.mbid} != ${mbid} THEN 1 ELSE ${lastfmAlbums.identityConflict} END`,
          // The release that raised the conflict waits for comparison. A third
          // release clears it, as does a MusicBrainz verdict of two release
          // groups (album-conflicts.ts): either way the hold stays for an admin.
          conflictingMbid: sql`CASE
            WHEN ${lastfmAlbums.mbid} IS NULL OR ${lastfmAlbums.mbid} = ${mbid} THEN ${lastfmAlbums.conflictingMbid}
            WHEN ${lastfmAlbums.identityConflict} = 0 THEN ${mbid}
            WHEN ${lastfmAlbums.conflictingMbid} = ${mbid} THEN ${lastfmAlbums.conflictingMbid}
            ELSE NULL END`,
          updatedAt: new Date().toISOString(),
        })
        .where(
          and(eq(lastfmAlbums.id, existing.id), eq(lastfmAlbums.userId, 1))
        );
    }
    return { id: existing.id, isNew: false };
  }

  // No match — create a new album row. Strict (name, artist_id)
  // identity; no cross-artist fallback. See
  // docs/projects/album-attribution-repair/README.md.
  const filtered = isFiltered({ artistName, albumName: name }) ? 1 : 0;
  const result = await db
    .insert(lastfmAlbums)
    .values({
      name,
      artistId,
      mbid,
      url,
      isFiltered: filtered,
    })
    .returning({ id: lastfmAlbums.id });

  return { id: result[0].id, isNew: true };
}

async function upsertTrack(
  db: Database,
  name: string,
  artistId: number,
  albumId: number | null,
  mbid: string | null,
  artistName: string,
  albumName?: string,
  url?: string
): Promise<number> {
  const [existing] = await db
    .select({ id: lastfmTracks.id, albumId: lastfmTracks.albumId })
    .from(lastfmTracks)
    .where(
      and(
        eq(lastfmTracks.userId, 1),
        eq(lastfmTracks.name, name),
        eq(lastfmTracks.artistId, artistId)
      )
    )
    .limit(1);

  if (existing) {
    // Update album association if we have one and the track doesn't
    if (albumId && existing.albumId === null) {
      await db
        .update(lastfmTracks)
        .set({
          albumId,
          mbid: mbid || undefined,
          updatedAt: new Date().toISOString(),
        })
        .where(
          and(
            eq(lastfmTracks.id, existing.id),
            eq(lastfmTracks.userId, 1),
            isNull(lastfmTracks.albumId)
          )
        );
    }
    return existing.id;
  }

  const filtered = isFiltered({
    artistName,
    albumName,
    trackName: name,
  })
    ? 1
    : 0;
  const result = await db
    .insert(lastfmTracks)
    .values({
      name,
      artistId,
      albumId,
      mbid,
      url,
      isFiltered: filtered,
    })
    .returning({ id: lastfmTracks.id });

  return result[0].id;
}

/**
 * Resolves the album a new play is filed under. Last.fm reports only the
 * track artist, so a song from a various-artists record arrives under a
 * per-artist album. Once the album check (src/services/itunes/album-enrich.ts)
 * has filed that exact per-artist album under the Various Artists album, its
 * later plays go there too. Keyed on the album row (name and artist), never
 * on the title alone: unrelated releases share titles like "Greatest Hits".
 */
function playedAlbumResolver(db: Database) {
  return async (album: { id: number } | null): Promise<number | null> => {
    if (!album) return null;
    const [filed] = await db
      .select({ albumId: lastfmAlbumAttributionAudit.newAlbumId })
      .from(lastfmAlbumAttributionAudit)
      .where(
        and(
          eq(lastfmAlbumAttributionAudit.originalAlbumId, album.id),
          inArray(lastfmAlbumAttributionAudit.action, [
            'FILE_UNDER_VARIOUS_ARTISTS',
            'FILE_UNDER_ALBUM_ARTIST',
          ]),
          sql`EXISTS(SELECT 1 FROM lastfm_albums source JOIN lastfm_albums target ON target.user_id=source.user_id WHERE source.id=${album.id} AND source.artist_id=${lastfmAlbumAttributionAudit.originalArtistId} AND source.name=${lastfmAlbumAttributionAudit.originalAlbumName} AND target.id=${lastfmAlbumAttributionAudit.newAlbumId})`
        )
      )
      .orderBy(desc(lastfmAlbumAttributionAudit.id))
      .limit(1);
    return filed?.albumId ?? album.id;
  };
}

async function startSyncRun(db: Database, syncType: string): Promise<number> {
  const result = await db
    .insert(syncRuns)
    .values({
      domain: 'listening',
      syncType,
      status: 'running',
      startedAt: new Date().toISOString(),
    })
    .returning({ id: syncRuns.id });

  return result[0].id;
}

async function completeSyncRun(
  db: Database,
  runId: number,
  itemsSynced: number,
  metadata?: string
): Promise<void> {
  await db
    .update(syncRuns)
    .set({
      status: 'completed',
      completedAt: new Date().toISOString(),
      itemsSynced,
      metadata,
    })
    .where(eq(syncRuns.id, runId));
}

async function failSyncRun(
  db: Database,
  runId: number,
  error: string
): Promise<void> {
  await db
    .update(syncRuns)
    .set({
      status: 'failed',
      completedAt: new Date().toISOString(),
      error,
    })
    .where(eq(syncRuns.id, runId));
}

/**
 * Get the timestamp of the most recent scrobble to use as the `from` parameter.
 */
async function getLastScrobbleTimestamp(db: Database): Promise<number | null> {
  const [latestRun] = await db
    .select({ metadata: syncRuns.metadata })
    .from(syncRuns)
    .where(
      and(
        eq(syncRuns.domain, 'listening'),
        eq(syncRuns.syncType, 'scrobbles'),
        eq(syncRuns.status, 'completed')
      )
    )
    .orderBy(desc(syncRuns.completedAt))
    .limit(1);

  let syncCursor: number | null = null;
  if (latestRun?.metadata) {
    try {
      const parsed = JSON.parse(latestRun.metadata) as {
        lastScrobbleTimestamp?: unknown;
      };
      if (
        typeof parsed.lastScrobbleTimestamp === 'number' &&
        Number.isFinite(parsed.lastScrobbleTimestamp)
      ) {
        syncCursor = parsed.lastScrobbleTimestamp;
      }
    } catch {
      // Older sync metadata is best-effort; the stored history remains a
      // safe fallback cursor.
    }
  }

  const [latest] = await db
    .select({ scrobbledAt: lastfmScrobbles.scrobbledAt })
    .from(lastfmScrobbles)
    .orderBy(desc(lastfmScrobbles.scrobbledAt))
    .limit(1);

  const storedCursor = latest
    ? Math.floor(new Date(latest.scrobbledAt).getTime() / 1000)
    : null;
  if (syncCursor === null) return storedCursor;
  if (storedCursor === null) return syncCursor;
  return Math.max(syncCursor, storedCursor);
}

/**
 * Incremental scrobble sync: fetch new scrobbles since last sync.
 */
interface ScrobbleSyncResult {
  count: number;
  newArtists: Map<string, string>;
  newAlbums: Map<
    string,
    {
      id: string;
      artistId: string;
      albumName: string;
      artistName: string;
    }
  >;
}

export async function syncRecentScrobbles(
  db: Database,
  client: LastfmClient,
  musicCheck: MusicCheck
): Promise<ScrobbleSyncResult> {
  const runId = await startSyncRun(db, 'scrobbles');
  const playedAlbum = playedAlbumResolver(db);
  let totalSynced = 0;
  let totalFiltered = 0;
  let totalHeld = 0;
  const checkMusic = memoizeMusicCheck(musicCheck);
  const detectedAudiobookArtistKeys = new Set<string>();
  const autoFilteredAudiobookArtistKeys = new Set<string>();
  const cascadedAudiobookArtistKeys = new Set<string>();
  const artistIdsByFilterKey = new Map<string, Set<number>>();
  let userArtistSnapshot:
    | Array<{
        id: number;
        name: string;
        mbid: string | null;
        isFiltered: number | null;
      }>
    | undefined;
  const newArtists = new Map<string, string>();
  const newAlbums = new Map<
    string,
    {
      id: string;
      artistId: string;
      albumName: string;
      artistName: string;
    }
  >();

  const purgeListeningCandidates = (artistId: number): void => {
    const stringArtistId = String(artistId);
    for (const [candidateName, candidateId] of newArtists) {
      if (candidateId === stringArtistId) {
        // eslint-disable-next-line drizzle/enforce-delete-with-where -- JavaScript Map, not a database table.
        newArtists.delete(candidateName);
      }
    }
    for (const [candidateKey, candidate] of newAlbums) {
      if (candidate.artistId === stringArtistId) {
        // eslint-disable-next-line drizzle/enforce-delete-with-where -- JavaScript Map, not a database table.
        newAlbums.delete(candidateKey);
      }
    }
  };

  const cascadeAudiobookFilter = async (artistId: number): Promise<void> => {
    await db
      .update(lastfmArtists)
      .set({ isFiltered: 1 })
      .where(and(eq(lastfmArtists.id, artistId), eq(lastfmArtists.userId, 1)));
    await db
      .update(lastfmAlbums)
      .set({ isFiltered: 1 })
      .where(
        and(eq(lastfmAlbums.artistId, artistId), eq(lastfmAlbums.userId, 1))
      );
    await db
      .update(lastfmTracks)
      .set({ isFiltered: 1 })
      .where(
        and(eq(lastfmTracks.artistId, artistId), eq(lastfmTracks.userId, 1))
      );
    purgeListeningCandidates(artistId);
  };

  const artistFilterKeyForName = (artistName: string): string =>
    cleanArtistName(artistName).normalize('NFKC').toLowerCase();

  const rememberArtistId = (
    artistFilterKey: string,
    artist: {
      id: number;
      name: string;
      mbid: string | null;
      isFiltered: boolean;
    }
  ): void => {
    const artistIds = artistIdsByFilterKey.get(artistFilterKey) ?? new Set();
    artistIds.add(artist.id);
    artistIdsByFilterKey.set(artistFilterKey, artistIds);

    if (userArtistSnapshot) {
      const cachedArtist = userArtistSnapshot.find(
        (candidate) => candidate.id === artist.id
      );
      if (cachedArtist) {
        cachedArtist.name = artist.name;
        cachedArtist.mbid = artist.mbid;
        cachedArtist.isFiltered = artist.isFiltered ? 1 : 0;
      } else {
        userArtistSnapshot.push({
          id: artist.id,
          name: artist.name,
          mbid: artist.mbid,
          isFiltered: artist.isFiltered ? 1 : 0,
        });
      }
    }
  };

  const getUserArtistSnapshot = async () => {
    userArtistSnapshot ??= await db
      .select({
        id: lastfmArtists.id,
        name: lastfmArtists.name,
        mbid: lastfmArtists.mbid,
        isFiltered: lastfmArtists.isFiltered,
      })
      .from(lastfmArtists)
      .where(eq(lastfmArtists.userId, 1));
    return userArtistSnapshot;
  };

  try {
    const lastTimestamp = await getLastScrobbleTimestamp(db);
    let lastSeenTimestamp = lastTimestamp;
    // Add 1 second to avoid re-fetching the last scrobble
    const from = lastTimestamp ? lastTimestamp + 1 : undefined;

    // Held plays that are now proven go through the same steps as new ones,
    // as a page of their own before the first page from Last.fm.
    const released = await provenHeldPlays(db, checkMusic);
    let page = released.length > 0 ? 0 : 1;
    let totalPages = 1;

    while (page <= totalPages) {
      let tracks: NormalizedScrobble[] = released;
      if (page > 0) {
        const response = await client.getRecentTracks({
          limit: 200,
          page,
          from,
        });
        totalPages = parseInt(response.recenttracks['@attr'].totalPages);
        tracks = (response.recenttracks.track ?? []).map(normalizeScrobble);
        if (tracks.length === 0) break;
      }

      for (const track of tracks) {
        // Skip now-playing tracks (no timestamp)
        if (track.isNowPlaying || !track.scrobbledAt) continue;

        const trackTimestamp = Math.floor(
          new Date(track.scrobbledAt).getTime() / 1000
        );
        if (
          Number.isFinite(trackTimestamp) &&
          (lastSeenTimestamp === null || trackTimestamp > lastSeenTimestamp)
        ) {
          lastSeenTimestamp = trackTimestamp;
        }

        const filterableTrack = {
          artistName: track.artistName,
          albumName: track.albumName,
          trackName: track.trackName,
        };
        const normalizedArtistName = cleanArtistName(track.artistName);
        const artistFilterKey = artistFilterKeyForName(normalizedArtistName);
        const matchesAudiobookSignature =
          hasNumberedAudiobookSignature(filterableTrack);
        let filteredItem =
          isFiltered(filterableTrack) ||
          detectedAudiobookArtistKeys.has(artistFilterKey);

        // Reject known audiobook/holiday shapes at the admission boundary.
        // They should never create listening entities or history rows.
        if (filteredItem) {
          if (
            matchesAudiobookSignature &&
            !cascadedAudiobookArtistKeys.has(artistFilterKey)
          ) {
            detectedAudiobookArtistKeys.add(artistFilterKey);

            const userArtists = await getUserArtistSnapshot();
            const matchingArtistIds = new Set(
              userArtists
                .filter(
                  (artist) =>
                    artistFilterKeyForName(artist.name) === artistFilterKey ||
                    (track.artistMbid && artist.mbid === track.artistMbid)
                )
                .map((artist) => artist.id)
            );
            for (const artistId of artistIdsByFilterKey.get(artistFilterKey) ??
              []) {
              matchingArtistIds.add(artistId);
            }
            const existingArtists = userArtists.filter((artist) =>
              matchingArtistIds.has(artist.id)
            );

            const newlyFiltered = existingArtists.some(
              (artist) => artist.isFiltered !== 1
            );
            for (const existingArtist of existingArtists) {
              await cascadeAudiobookFilter(existingArtist.id);
              existingArtist.isFiltered = 1;
            }
            if (existingArtists.length === 0 || newlyFiltered) {
              autoFilteredAudiobookArtistKeys.add(artistFilterKey);
            }
            cascadedAudiobookArtistKeys.add(artistFilterKey);
          }
          totalFiltered++;
          continue;
        }

        // Nothing is stored for a new song until it is proven to be music.
        if (await holdUnprovenPlay(db, track, checkMusic)) {
          totalHeld++;
          continue;
        }

        const artist = await upsertArtist(
          db,
          track.artistName,
          track.artistMbid
        );
        rememberArtistId(artistFilterKey, {
          id: artist.id,
          name: normalizedArtistName,
          mbid: track.artistMbid,
          isFiltered: artist.isFiltered,
        });
        const album = track.albumName
          ? await upsertAlbum(
              db,
              track.albumName,
              artist.id,
              track.albumMbid,
              track.artistName
            )
          : null;
        const trackId = await upsertTrack(
          db,
          track.trackName,
          artist.id,
          album?.id ?? null,
          track.trackMbid,
          track.artistName,
          track.albumName,
          track.trackUrl
        );

        // Tag new artists with genres from Last.fm
        let audiobookDetected = false;
        if (artist.isNew) {
          try {
            const tagResponse = await client.getArtistTopTags(track.artistName);
            const rawTags = tagResponse.toptags.tag.map((t) => ({
              name: t.name,
              count: t.count,
            }));
            const { genre, normalizedTags } = resolveGenre(rawTags);

            // Auto-detect audiobook artists from Last.fm tags
            audiobookDetected = hasAudiobookTags(rawTags);

            await db
              .update(lastfmArtists)
              .set({
                tags: JSON.stringify(normalizedTags),
                genre,
                ...(audiobookDetected ? { isFiltered: 1 } : {}),
              })
              .where(eq(lastfmArtists.id, artist.id));
          } catch {
            // Non-fatal -- artist still gets created, tags can be backfilled later
          }
        }

        // Tag lookups can fail for author/narrator composite names. Fall back
        // to a persisted artist decision and cascade it so every stored
        // listening endpoint observes the same filter state.
        const shouldCascadeAudiobookFilter =
          artist.isFiltered || audiobookDetected;
        if (shouldCascadeAudiobookFilter) {
          await cascadeAudiobookFilter(artist.id);
          filteredItem = true;
          detectedAudiobookArtistKeys.add(artistFilterKey);

          if (!artist.isFiltered) {
            autoFilteredAudiobookArtistKeys.add(artistFilterKey);
          }
        }

        // Tag-based and previously persisted artist filters are only known
        // after the entity lookup. Keep the deny decision durable, but never
        // write a listening-history row for the rejected item.
        if (filteredItem) {
          totalFiltered++;
          continue;
        }

        // Track new artists and albums for feed/search
        if (
          !filteredItem &&
          artist.isNew &&
          !newArtists.has(track.artistName)
        ) {
          newArtists.set(track.artistName, String(artist.id));
        }
        if (
          !filteredItem &&
          album?.isNew &&
          track.albumName &&
          !newAlbums.has(`${track.artistName}:${track.albumName}`)
        ) {
          newAlbums.set(`${track.artistName}:${track.albumName}`, {
            id: String(album.id),
            artistId: String(artist.id),
            albumName: track.albumName,
            artistName: track.artistName,
          });
        }

        // Insert scrobble (skip if duplicate timestamp+track)
        const [existingScrobble] = await db
          .select({ id: lastfmScrobbles.id })
          .from(lastfmScrobbles)
          .where(
            and(
              eq(lastfmScrobbles.trackId, trackId),
              eq(lastfmScrobbles.scrobbledAt, track.scrobbledAt)
            )
          )
          .limit(1);

        if (!existingScrobble) {
          await db.insert(lastfmScrobbles).values({
            trackId,
            albumId: await playedAlbum(album),
            albumRecorded: 1,
            scrobbledAt: track.scrobbledAt,
          });
          totalSynced++;
        }
      }

      if (page === 0)
        await clearHeldPlays(
          db,
          released.map((play) => play.heldId)
        );
      page++;
    }

    if (totalHeld > 0)
      console.log(`[SYNC] Held ${totalHeld} plays not proven to be music`);
    await completeSyncRun(
      db,
      runId,
      totalSynced,
      JSON.stringify({
        lastScrobbleTimestamp: lastSeenTimestamp,
        filtered: totalFiltered,
        held: totalHeld,
      })
    );

    if (autoFilteredAudiobookArtistKeys.size > 0) {
      const count = autoFilteredAudiobookArtistKeys.size;
      console.log(
        `[SYNC] Auto-filtered ${count} audiobook artist${count === 1 ? '' : 's'}`
      );
    }
    console.log(`[SYNC] Synced ${totalSynced} new scrobbles`);
    return { count: totalSynced, newArtists, newAlbums };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failSyncRun(db, runId, message);
    console.log(`[ERROR] Scrobble sync failed: ${message}`);
    throw error;
  }
}

/**
 * Sync top lists for all periods and entity types.
 */
export async function syncTopLists(
  db: Database,
  client: LastfmClient
): Promise<number> {
  const runId = await startSyncRun(db, 'top_lists');
  let totalSynced = 0;

  try {
    for (const period of LASTFM_PERIODS) {
      totalSynced += await syncTopArtistsForPeriod(db, client, period);
      totalSynced += await syncTopAlbumsForPeriod(db, client, period);
      totalSynced += await syncTopTracksForPeriod(db, client, period);
    }

    // Refresh per-month aggregates alongside top lists. Cheap (single
    // GROUP-BY) and runs daily, so the listening page year view reads
    // from precompute instead of paying live-aggregate cost per request.
    totalSynced += await syncMonthlyStats(db);
    totalSynced += await syncYearlyStats(db);

    await completeSyncRun(db, runId, totalSynced);
    console.log(`[SYNC] Synced ${totalSynced} top list entries`);
    return totalSynced;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failSyncRun(db, runId, message);
    console.log(`[ERROR] Top lists sync failed: ${message}`);
    throw error;
  }
}

/**
 * Refresh per-month listening stats. One GROUP-BY scan over the full
 * scrobble history (filtered = 0) covers every month in a single query;
 * results are upserted into lastfm_monthly_stats. Powers the bar chart
 * on the listening page year view without paying the live aggregate
 * cost on every cache miss.
 *
 * Same `is_filtered = 0` track + artist scope as the live aggregate the
 * year endpoint used to compute, so values are identical.
 */
export async function syncMonthlyStats(db: Database): Promise<number> {
  const rows = await db
    .select({
      yearMonth: sql<string>`strftime('%Y-%m', ${lastfmScrobbles.scrobbledAt})`,
      scrobbles: sql<number>`count(*)`,
      uniqueArtists: sql<number>`count(distinct ${lastfmTracks.artistId})`,
      uniqueAlbums: sql<number>`count(distinct ${scrobbleAlbumId})`,
    })
    .from(lastfmScrobbles)
    .innerJoin(lastfmTracks, eq(lastfmScrobbles.trackId, lastfmTracks.id))
    .innerJoin(lastfmArtists, eq(lastfmTracks.artistId, lastfmArtists.id))
    .where(and(eq(lastfmTracks.isFiltered, 0), eq(lastfmArtists.isFiltered, 0)))
    .groupBy(sql`strftime('%Y-%m', ${lastfmScrobbles.scrobbledAt})`);

  const computedAt = new Date().toISOString();
  for (const row of rows) {
    if (!row.yearMonth) continue;
    await db
      .insert(lastfmMonthlyStats)
      .values({
        userId: 1,
        yearMonth: row.yearMonth,
        scrobbles: row.scrobbles,
        uniqueArtists: row.uniqueArtists,
        uniqueAlbums: row.uniqueAlbums,
        computedAt,
      })
      .onConflictDoUpdate({
        target: [lastfmMonthlyStats.userId, lastfmMonthlyStats.yearMonth],
        set: {
          scrobbles: row.scrobbles,
          uniqueArtists: row.uniqueArtists,
          uniqueAlbums: row.uniqueAlbums,
          computedAt,
        },
      });
  }

  console.log(`[SYNC] Refreshed monthly stats for ${rows.length} months`);
  return rows.length;
}

/**
 * Refresh per-year listening stats. Same single-scan pattern as the
 * monthly precompute, but groups by year and adds `count(distinct
 * track_id)` so callers get all four unique counts at year granularity
 * — those can't be derived by summing the monthly precompute (an artist
 * listened to in Jan + Feb is one unique artist for the year, not two).
 *
 * `top_artist_id` is the most-scrobbled artist in the year, computed in a
 * second pass (cheap; one row per year keyed on the same indexed scope).
 */
export async function syncYearlyStats(db: Database): Promise<number> {
  const rows = await db
    .select({
      year: sql<number>`cast(strftime('%Y', ${lastfmScrobbles.scrobbledAt}) as integer)`,
      scrobbles: sql<number>`count(*)`,
      uniqueArtists: sql<number>`count(distinct ${lastfmTracks.artistId})`,
      uniqueAlbums: sql<number>`count(distinct ${scrobbleAlbumId})`,
      uniqueTracks: sql<number>`count(distinct ${lastfmScrobbles.trackId})`,
    })
    .from(lastfmScrobbles)
    .innerJoin(lastfmTracks, eq(lastfmScrobbles.trackId, lastfmTracks.id))
    .innerJoin(lastfmArtists, eq(lastfmTracks.artistId, lastfmArtists.id))
    .where(and(eq(lastfmTracks.isFiltered, 0), eq(lastfmArtists.isFiltered, 0)))
    .groupBy(
      sql`cast(strftime('%Y', ${lastfmScrobbles.scrobbledAt}) as integer)`
    );

  // Per-year top artist: scan once, keep the artist with max scrobble count
  // per year. Cheap because we already pay for the scan above; this just
  // adds an aggregate.
  const topArtistRows = await db
    .select({
      year: sql<number>`cast(strftime('%Y', ${lastfmScrobbles.scrobbledAt}) as integer)`,
      artistId: lastfmTracks.artistId,
      plays: sql<number>`count(*)`,
    })
    .from(lastfmScrobbles)
    .innerJoin(lastfmTracks, eq(lastfmScrobbles.trackId, lastfmTracks.id))
    .innerJoin(lastfmArtists, eq(lastfmTracks.artistId, lastfmArtists.id))
    .where(and(eq(lastfmTracks.isFiltered, 0), eq(lastfmArtists.isFiltered, 0)))
    .groupBy(
      sql`cast(strftime('%Y', ${lastfmScrobbles.scrobbledAt}) as integer)`,
      lastfmTracks.artistId
    );
  const topArtistByYear = new Map<
    number,
    { artistId: number; plays: number }
  >();
  for (const row of topArtistRows) {
    if (row.year == null) continue;
    const current = topArtistByYear.get(row.year);
    if (!current || row.plays > current.plays) {
      topArtistByYear.set(row.year, {
        artistId: row.artistId,
        plays: row.plays,
      });
    }
  }

  const computedAt = new Date().toISOString();
  for (const row of rows) {
    if (row.year == null) continue;
    const topArtist = topArtistByYear.get(row.year);
    await db
      .insert(lastfmYearlyStats)
      .values({
        userId: 1,
        year: row.year,
        scrobbles: row.scrobbles,
        uniqueArtists: row.uniqueArtists,
        uniqueAlbums: row.uniqueAlbums,
        uniqueTracks: row.uniqueTracks,
        topArtistId: topArtist?.artistId ?? null,
        computedAt,
      })
      .onConflictDoUpdate({
        target: [lastfmYearlyStats.userId, lastfmYearlyStats.year],
        set: {
          scrobbles: row.scrobbles,
          uniqueArtists: row.uniqueArtists,
          uniqueAlbums: row.uniqueAlbums,
          uniqueTracks: row.uniqueTracks,
          topArtistId: topArtist?.artistId ?? null,
          computedAt,
        },
      });
  }

  console.log(`[SYNC] Refreshed yearly stats for ${rows.length} years`);
  return rows.length;
}

async function syncTopArtistsForPeriod(
  db: Database,
  client: LastfmClient,
  period: LastfmPeriod
): Promise<number> {
  const response = await client.getTopArtists({ period, limit: 30 });
  const artists = response.topartists.artist;

  // Delete existing entries for this period
  await db.delete(lastfmTopArtists).where(eq(lastfmTopArtists.period, period));

  let rank = 0;
  const seenArtistIds = new Set<number>();

  for (const item of artists) {
    // Top lists rank stored history. They never add an unproven artist.
    const stored = await storedArtist(db, item.name, item.mbid || null);
    if (stored.ids.length === 0) continue;

    const { id: artistId } = await upsertArtist(
      db,
      item.name,
      item.mbid || null
    );

    // After cleaning, multiple Last.fm entries may resolve to the same artist.
    // Merge playcounts and skip duplicates.
    if (seenArtistIds.has(artistId)) {
      await db
        .update(lastfmTopArtists)
        .set({
          playcount: sql`${lastfmTopArtists.playcount} + ${parseInt(item.playcount)}`,
        })
        .where(
          and(
            eq(lastfmTopArtists.period, period),
            eq(lastfmTopArtists.artistId, artistId)
          )
        );
      continue;
    }
    seenArtistIds.add(artistId);

    // Update playcount on artist
    await db
      .update(lastfmArtists)
      .set({
        playcount: parseInt(item.playcount),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(lastfmArtists.id, artistId));

    // Check if artist is filtered
    const [artist] = await db
      .select({ isFiltered: lastfmArtists.isFiltered })
      .from(lastfmArtists)
      .where(eq(lastfmArtists.id, artistId))
      .limit(1);

    if (artist?.isFiltered) continue;

    rank++;
    await db.insert(lastfmTopArtists).values({
      period,
      rank,
      artistId,
      playcount: parseInt(item.playcount),
    });
  }

  return rank;
}

async function syncTopAlbumsForPeriod(
  db: Database,
  client: LastfmClient,
  period: LastfmPeriod
): Promise<number> {
  const response = await client.getTopAlbums({ period, limit: 30 });
  const albums = response.topalbums.album;

  await db.delete(lastfmTopAlbums).where(eq(lastfmTopAlbums.period, period));

  let rank = 0;
  const seenAlbumIds = new Set<number>();

  for (const item of albums) {
    const stored = await storedArtist(
      db,
      item.artist.name,
      item.artist.mbid || null
    );
    if (!(await isStoredAlbum(db, stored.ids, item.name))) continue;

    const { id: artistId } = await upsertArtist(
      db,
      item.artist.name,
      item.artist.mbid || null
    );
    const { id: albumId } = await upsertAlbum(
      db,
      item.name,
      artistId,
      item.mbid || null,
      cleanArtistName(item.artist.name)
    );

    // After cleaning, multiple Last.fm entries may resolve to the same album.
    if (seenAlbumIds.has(albumId)) {
      await db
        .update(lastfmTopAlbums)
        .set({
          playcount: sql`${lastfmTopAlbums.playcount} + ${parseInt(item.playcount)}`,
        })
        .where(
          and(
            eq(lastfmTopAlbums.period, period),
            eq(lastfmTopAlbums.albumId, albumId)
          )
        );
      continue;
    }
    seenAlbumIds.add(albumId);

    // Update playcount on album
    await db
      .update(lastfmAlbums)
      .set({
        playcount: parseInt(item.playcount),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(lastfmAlbums.id, albumId));

    const [album] = await db
      .select({ isFiltered: lastfmAlbums.isFiltered })
      .from(lastfmAlbums)
      .where(eq(lastfmAlbums.id, albumId))
      .limit(1);

    if (album?.isFiltered) continue;

    rank++;
    await db.insert(lastfmTopAlbums).values({
      period,
      rank,
      albumId,
      playcount: parseInt(item.playcount),
    });
  }

  return rank;
}

async function syncTopTracksForPeriod(
  db: Database,
  client: LastfmClient,
  period: LastfmPeriod
): Promise<number> {
  const response = await client.getTopTracks({ period, limit: 30 });
  const tracks = response.toptracks.track;

  await db.delete(lastfmTopTracks).where(eq(lastfmTopTracks.period, period));

  let rank = 0;
  const seenTrackIds = new Set<number>();

  for (const item of tracks) {
    const stored = await storedArtist(
      db,
      item.artist.name,
      item.artist.mbid || null
    );
    if (!(await isStoredTrack(db, stored.ids, item.name))) continue;

    const { id: artistId } = await upsertArtist(
      db,
      item.artist.name,
      item.artist.mbid || null
    );
    const trackId = await upsertTrack(
      db,
      item.name,
      artistId,
      null,
      item.mbid || null,
      cleanArtistName(item.artist.name),
      undefined,
      item.url
    );

    // After cleaning, multiple Last.fm entries may resolve to the same track.
    if (seenTrackIds.has(trackId)) {
      await db
        .update(lastfmTopTracks)
        .set({
          playcount: sql`${lastfmTopTracks.playcount} + ${parseInt(item.playcount)}`,
        })
        .where(
          and(
            eq(lastfmTopTracks.period, period),
            eq(lastfmTopTracks.trackId, trackId)
          )
        );
      continue;
    }
    seenTrackIds.add(trackId);

    const [track] = await db
      .select({ isFiltered: lastfmTracks.isFiltered })
      .from(lastfmTracks)
      .where(eq(lastfmTracks.id, trackId))
      .limit(1);

    if (track?.isFiltered) continue;

    rank++;
    await db.insert(lastfmTopTracks).values({
      period,
      rank,
      trackId,
      playcount: parseInt(item.playcount),
    });
  }

  return rank;
}

/**
 * Sync user stats from Last.fm API and local DB counts.
 */
export async function syncUserStats(
  db: Database,
  client: LastfmClient
): Promise<void> {
  const runId = await startSyncRun(db, 'user_stats');

  try {
    const info = await client.getUserInfo();
    const registeredDate = new Date(
      parseInt(info.user.registered.unixtime) * 1000
    ).toISOString();

    // Last.fm's account playcount includes scrobbles Rewind intentionally
    // rejects (for example Prologue audiobooks). Derive every public count
    // from admitted local history so excluded media never affects stats.
    const [localStats] = await db
      .select({
        totalScrobbles: sql<number>`count(*)`,
        uniqueArtists: sql<number>`count(distinct ${lastfmTracks.artistId})`,
        uniqueAlbums: sql<number>`count(distinct ${scrobbleAlbumId})`,
        uniqueTracks: sql<number>`count(distinct ${lastfmScrobbles.trackId})`,
      })
      .from(lastfmScrobbles)
      .innerJoin(lastfmTracks, eq(lastfmScrobbles.trackId, lastfmTracks.id))
      .innerJoin(lastfmArtists, eq(lastfmTracks.artistId, lastfmArtists.id))
      .where(
        and(eq(lastfmTracks.isFiltered, 0), eq(lastfmArtists.isFiltered, 0))
      );

    // Upsert stats (only one row per user)
    const [existing] = await db
      .select({ id: lastfmUserStats.id })
      .from(lastfmUserStats)
      .where(eq(lastfmUserStats.userId, 1))
      .limit(1);

    const stats = {
      totalScrobbles: localStats.totalScrobbles,
      uniqueArtists: localStats.uniqueArtists,
      uniqueAlbums: localStats.uniqueAlbums,
      uniqueTracks: localStats.uniqueTracks,
      registeredDate,
      updatedAt: new Date().toISOString(),
    };

    if (existing) {
      await db
        .update(lastfmUserStats)
        .set(stats)
        .where(eq(lastfmUserStats.id, existing.id));
    } else {
      await db.insert(lastfmUserStats).values(stats);
    }

    await completeSyncRun(db, runId, 1);
    console.log(
      `[SYNC] Updated user stats: ${localStats.totalScrobbles} total scrobbles`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failSyncRun(db, runId, message);
    console.log(`[ERROR] User stats sync failed: ${message}`);
    throw error;
  }
}

/**
 * Full historical backfill: fetch all scrobbles from the beginning of time.
 */
export async function backfillScrobbles(
  db: Database,
  client: LastfmClient,
  musicCheck: MusicCheck
): Promise<number> {
  const checkMusic = memoizeMusicCheck(musicCheck);
  const runId = await startSyncRun(db, 'backfill');
  const playedAlbum = playedAlbumResolver(db);
  let totalSynced = 0;

  try {
    let page = 1;
    let totalPages = 1;

    // Fetch from oldest to newest
    while (page <= totalPages) {
      const response = await client.getRecentTracks({
        limit: 200,
        page,
      });

      const attr = response.recenttracks['@attr'];
      totalPages = parseInt(attr.totalPages);

      console.log(
        `[SYNC] Backfill page ${page}/${totalPages} (${totalSynced} synced so far)`
      );

      const tracks = response.recenttracks.track;
      if (!tracks || tracks.length === 0) break;

      for (const rawTrack of tracks) {
        const track = normalizeScrobble(rawTrack);
        if (track.isNowPlaying || !track.scrobbledAt) continue;

        if (
          isFiltered({
            artistName: track.artistName,
            albumName: track.albumName,
            trackName: track.trackName,
          })
        ) {
          continue;
        }
        if (await holdUnprovenPlay(db, track, checkMusic)) continue;

        const artist = await upsertArtist(
          db,
          track.artistName,
          track.artistMbid
        );
        if (artist.isFiltered) continue;

        const artistId = artist.id;
        const album = track.albumName
          ? await upsertAlbum(
              db,
              track.albumName,
              artistId,
              track.albumMbid,
              track.artistName
            )
          : null;
        const trackId = await upsertTrack(
          db,
          track.trackName,
          artistId,
          album?.id ?? null,
          track.trackMbid,
          track.artistName,
          track.albumName,
          track.trackUrl
        );

        const [existingScrobble] = await db
          .select({ id: lastfmScrobbles.id })
          .from(lastfmScrobbles)
          .where(
            and(
              eq(lastfmScrobbles.trackId, trackId),
              eq(lastfmScrobbles.scrobbledAt, track.scrobbledAt)
            )
          )
          .limit(1);

        if (!existingScrobble) {
          await db.insert(lastfmScrobbles).values({
            trackId,
            albumId: await playedAlbum(album),
            albumRecorded: 1,
            scrobbledAt: track.scrobbledAt,
          });
          totalSynced++;
        }
      }

      page++;
    }

    await completeSyncRun(
      db,
      runId,
      totalSynced,
      JSON.stringify({ totalPages })
    );
    console.log(`[SYNC] Backfill complete: ${totalSynced} scrobbles`);
    return totalSynced;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failSyncRun(db, runId, message);
    console.log(`[ERROR] Backfill failed: ${message}`);
    throw error;
  }
}

/**
 * Backfill genre tags for existing artists.
 * Processes up to `batchSize` artists per invocation to avoid Worker timeout.
 * Returns tagged count and remaining count so the caller can loop.
 */
export async function backfillArtistTags(
  db: Database,
  client: LastfmClient,
  batchSize = 500
): Promise<{ tagged: number; remaining: number }> {
  const runId = await startSyncRun(db, 'artist_tags');
  let tagged = 0;

  try {
    const artists = await db
      .select({ id: lastfmArtists.id, name: lastfmArtists.name })
      .from(lastfmArtists)
      .where(
        and(eq(lastfmArtists.isFiltered, 0), sql`${lastfmArtists.tags} IS NULL`)
      )
      .orderBy(desc(lastfmArtists.playcount))
      .limit(batchSize);

    const totalRemaining = artists.length;

    for (const artist of artists) {
      try {
        const response = await client.getArtistTopTags(artist.name);
        const rawTags = response.toptags.tag.map((t) => ({
          name: t.name,
          count: t.count,
        }));
        const { genre, normalizedTags } = resolveGenre(rawTags);

        const tagFiltered = hasAudiobookTags(rawTags) ? 1 : 0;

        await db
          .update(lastfmArtists)
          .set({
            tags: JSON.stringify(normalizedTags),
            genre,
            updatedAt: new Date().toISOString(),
            ...(tagFiltered ? { isFiltered: 1 } : {}),
          })
          .where(eq(lastfmArtists.id, artist.id));

        if (tagFiltered) {
          await db
            .update(lastfmAlbums)
            .set({ isFiltered: 1 })
            .where(eq(lastfmAlbums.artistId, artist.id));
          await db
            .update(lastfmTracks)
            .set({ isFiltered: 1 })
            .where(eq(lastfmTracks.artistId, artist.id));
          console.log('[SYNC] Auto-filtered audiobook artist from tags');
        }

        tagged++;

        if (tagged % 100 === 0) {
          console.log(
            `[SYNC] Tagged ${tagged}/${totalRemaining} artists (this batch)`
          );
        }
      } catch (err) {
        console.log(`[ERROR] Failed to tag artist ${artist.name}: ${err}`);
      }
    }

    // Count how many still need tagging after this batch
    const [remainingRow] = await db
      .select({ count: sql<number>`count(*)` })
      .from(lastfmArtists)
      .where(
        and(eq(lastfmArtists.isFiltered, 0), sql`${lastfmArtists.tags} IS NULL`)
      );
    const remaining = remainingRow.count;

    await completeSyncRun(db, runId, tagged, JSON.stringify({ remaining }));
    console.log(
      `[SYNC] Artist tag batch complete: ${tagged} tagged, ${remaining} remaining`
    );
    return { tagged, remaining };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failSyncRun(db, runId, message);
    console.log(`[ERROR] Artist tag backfill failed: ${message}`);
    throw error;
  }
}

/**
 * Main sync orchestrator called by cron or admin endpoint.
 */
export async function syncListening(
  db: Database,
  client: LastfmClient,
  options: {
    type:
      | 'scrobbles'
      | 'top_lists'
      | 'stats'
      | 'full'
      | 'backfill'
      | 'artist_tags'
      | 'artist_bios'
      | 'artist_similar';
    musicCheck: MusicCheck;
  }
): Promise<{ itemsSynced: number; remaining?: number }> {
  // Load filter rules from DB into memory for this sync run
  await loadFilters(db);

  let totalSynced = 0;
  const feedItems: FeedItem[] = [];
  const searchItems: SearchItem[] = [];

  switch (options.type) {
    case 'scrobbles': {
      const result = await syncRecentScrobbles(db, client, options.musicCheck);
      totalSynced = result.count;
      collectListeningItems(result, feedItems, searchItems);
      break;
    }
    case 'top_lists':
      totalSynced = await syncTopLists(db, client);
      break;
    case 'stats':
      await syncUserStats(db, client);
      totalSynced = 1;
      break;
    case 'backfill':
      totalSynced = await backfillScrobbles(db, client, options.musicCheck);
      break;
    case 'full': {
      const scrobbleResult = await syncRecentScrobbles(
        db,
        client,
        options.musicCheck
      );
      totalSynced += scrobbleResult.count;
      collectListeningItems(scrobbleResult, feedItems, searchItems);
      totalSynced += await syncTopLists(db, client);
      await syncUserStats(db, client);
      totalSynced += 1;
      break;
    }
    case 'artist_tags': {
      const tagResult = await backfillArtistTags(db, client);
      await afterSync(db, { domain: 'listening', feedItems, searchItems });
      return { itemsSynced: tagResult.tagged, remaining: tagResult.remaining };
    }
    case 'artist_bios': {
      const { backfillArtistBios } = await import('./enrichment.js');
      const bioResult = await backfillArtistBios(db, client);
      await afterSync(db, { domain: 'listening', feedItems, searchItems });
      return {
        itemsSynced: bioResult.filled,
        remaining: bioResult.remaining,
      };
    }
    case 'artist_similar': {
      const { backfillSimilarArtistsForTop } = await import('./enrichment.js');
      const simResult = await backfillSimilarArtistsForTop(db, client, 200);
      await afterSync(db, { domain: 'listening', feedItems, searchItems });
      return {
        itemsSynced: simResult.refreshed,
        remaining: Math.max(0, simResult.checked - simResult.refreshed),
      };
    }
  }

  await afterSync(db, { domain: 'listening', feedItems, searchItems });
  return { itemsSynced: totalSynced };
}

function collectListeningItems(
  result: ScrobbleSyncResult,
  feedItems: FeedItem[],
  searchItems: SearchItem[]
): void {
  const now = new Date().toISOString();

  for (const [artistName, artistId] of result.newArtists) {
    feedItems.push({
      domain: 'listening',
      eventType: 'new_artist',
      occurredAt: now,
      title: `Discovered ${artistName}`,
      sourceId: `artist:${artistId}`,
    });
    searchItems.push({
      domain: 'listening',
      entityType: 'artist',
      entityId: artistId,
      title: artistName,
    });
  }

  for (const [, album] of result.newAlbums) {
    feedItems.push({
      domain: 'listening',
      eventType: 'new_album',
      occurredAt: now,
      title: `New album: ${album.albumName}`,
      subtitle: album.artistName,
      sourceId: `album:${album.id}`,
    });
    searchItems.push({
      domain: 'listening',
      entityType: 'album',
      entityId: album.id,
      title: album.albumName,
      subtitle: album.artistName,
    });
  }
}
