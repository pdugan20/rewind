import { beforeAll, beforeEach, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { createDb } from '../../db/client.js';
import {
  lastfmAlbumTracks,
  lastfmAlbums,
  lastfmArtists,
  lastfmScrobbles,
  lastfmTracks,
} from '../../db/schema/lastfm.js';
import { setupTestDb } from '../../test-helpers.js';
import { publishDiscmanSnapshot } from './snapshot.js';
import { discmanStatus } from './status.js';

const db = createDb(env.DB);
beforeAll(setupTestDb);
beforeEach(async () => {
  await env.DB.exec(
    'DELETE FROM listening_discman_snapshots; DELETE FROM cd_artwork_albums; DELETE FROM lastfm_album_tracks; DELETE FROM lastfm_scrobbles; DELETE FROM lastfm_tracks; DELETE FROM lastfm_albums; DELETE FROM lastfm_artists;'
  );
});

/** An album played once, minutes ago, optionally with a catalog preview. */
async function played(
  name: string,
  minutesAgo: number,
  options: { preview?: boolean; filtered?: boolean; artist?: string } = {}
) {
  const [artist] = await db
    .insert(lastfmArtists)
    .values({ name: options.artist ?? `${name} Artist` })
    .returning();
  const [album] = await db
    .insert(lastfmAlbums)
    .values({
      name,
      artistId: artist.id,
      isFiltered: options.filtered ? 1 : 0,
      ...(options.preview ? { appleMusicId: 100 + minutesAgo } : {}),
    })
    .returning();
  const [track] = await db
    .insert(lastfmTracks)
    .values({ name: `${name} Song`, artistId: artist.id, albumId: album.id })
    .returning();
  const at = new Date(Date.now() - minutesAgo * 60000).toISOString();
  await db.insert(lastfmScrobbles).values({
    trackId: track.id,
    albumId: album.id,
    albumRecorded: 1,
    scrobbledAt: at,
    createdAt: at,
  });
  if (options.preview)
    await db.insert(lastfmAlbumTracks).values({
      albumId: album.id,
      appleMusicId: 200 + minutesAgo,
      trackNumber: 1,
      name: track.name,
      previewUrl:
        'https://audio-ssl.itunes.apple.com/itunes-assets/synthetic.m4a',
      syncedAt: at,
    });
  return album.id;
}

it('names the first step each recent album waits on, newest play first', async () => {
  const shelved = await played('Shelved', 1, { preview: true });
  const unlinked = await played('Unlinked', 2);
  const filtered = await played('Filtered', 3, { filtered: true });
  const unresolved = await played('Unresolved Art', 4, { preview: true });
  await env.DB.prepare(
    "INSERT INTO cd_artwork_albums(user_id,album_id,release_id,medium_position,next_check,discovery_outcome,discovery_evidence,last_checked_at) VALUES(1,?,'',1,'2099-01-01T00:00:00.000Z','identity_required',?,'2026-11-30T04:46:06.420Z')"
  )
    .bind(unresolved, JSON.stringify({ code: 'cover_identity_unverified' }))
    .run();
  await publishDiscmanSnapshot(db, 1);
  const items = await discmanStatus(db, 1);
  expect(
    items.map((item) => [
      item.album_id,
      item.on_shelf,
      item.blocker,
      item.detail,
    ])
  ).toEqual([
    [shelved, true, 'disc_art_not_checked', null],
    [unlinked, false, 'no_catalog_link', null],
    [filtered, false, 'filtered', null],
    [unresolved, true, 'disc_art_unresolved', 'cover_identity_unverified'],
  ]);
  expect(items[3]).toMatchObject({
    disc_art_outcome: 'identity_required',
    disc_art_next_check: '2099-01-01T00:00:00.000Z',
  });
});
it('attributes plays like the shelf and names same-title splits', async () => {
  const legacy = await played('Legacy', 1, { preview: true });
  // A play from before album snapshots reaches its album through the track.
  await env.DB.prepare(
    'UPDATE lastfm_scrobbles SET album_recorded = 0, album_id = NULL WHERE album_id = ?'
  )
    .bind(legacy)
    .run();
  const splitA = await played('Shared Title', 2, {
    preview: true,
    artist: 'First Artist',
  });
  const splitB = await played('Shared Title', 3, {
    preview: true,
    artist: 'Second Artist',
  });
  await publishDiscmanSnapshot(db, 1);
  const items = await discmanStatus(db, 1);
  expect(items.map((item) => [item.album_id, item.blocker])).toEqual([
    [legacy, 'disc_art_not_checked'],
    [splitA, 'split_title'],
    [splitB, 'split_title'],
  ]);
});
it('reports no previews when the only preview is on a filtered song', async () => {
  const album = await played('Filtered Preview', 1, { preview: true });
  await env.DB.prepare(
    'UPDATE lastfm_tracks SET is_filtered = 1 WHERE album_id = ?'
  )
    .bind(album)
    .run();
  const [{ artist_id: artistId }] = (
    await env.DB.prepare('SELECT artist_id FROM lastfm_albums WHERE id = ?')
      .bind(album)
      .all<{ artist_id: number }>()
  ).results;
  const [other] = await db
    .insert(lastfmTracks)
    .values({ name: 'Unlisted Song', artistId, albumId: album })
    .returning();
  const at = new Date().toISOString();
  await db.insert(lastfmScrobbles).values({
    trackId: other.id,
    albumId: album,
    albumRecorded: 1,
    scrobbledAt: at,
    createdAt: at,
  });
  await publishDiscmanSnapshot(db, 1);
  const [item] = await discmanStatus(db, 1);
  expect([item.album_id, item.on_shelf, item.blocker]).toEqual([
    album,
    false,
    'no_previews',
  ]);
});
it('reports an album past the candidate limit as outside the shelf, not a split', async () => {
  const late = await played('Late Album', 1, { preview: true });
  // Its latest play is a filtered song; its last audible play is older than
  // 24 other albums, so the shelf's candidate list never reaches it.
  await env.DB.prepare(
    'UPDATE lastfm_tracks SET is_filtered = 1 WHERE album_id = ?'
  )
    .bind(late)
    .run();
  const [{ artist_id: artistId }] = (
    await env.DB.prepare('SELECT artist_id FROM lastfm_albums WHERE id = ?')
      .bind(late)
      .all<{ artist_id: number }>()
  ).results;
  const [audible] = await db
    .insert(lastfmTracks)
    .values({ name: 'Late Audible Song', artistId, albumId: late })
    .returning();
  const at = new Date(Date.now() - 200 * 60000).toISOString();
  await db.insert(lastfmScrobbles).values({
    trackId: audible.id,
    albumId: late,
    albumRecorded: 1,
    scrobbledAt: at,
    createdAt: at,
  });
  for (let i = 0; i < 24; i++) await played(`Newer ${i}`, 2 + i);
  await publishDiscmanSnapshot(db, 1);
  const item = (await discmanStatus(db, 1)).find(
    (status) => status.album_id === late
  );
  expect(item?.blocker).toBe('outside_shelf');
});
it('finds a split whose partner is older than the listed albums', async () => {
  const recent = await played('Pair', 1, { preview: true, artist: 'Pair One' });
  await played('Pair', 200, { preview: true, artist: 'Pair Two' });
  for (let i = 0; i < 24; i++) await played(`Between ${i}`, 2 + i);
  await publishDiscmanSnapshot(db, 1);
  const item = (await discmanStatus(db, 1)).find(
    (status) => status.album_id === recent
  );
  expect(item?.blocker).toBe('split_title');
});
