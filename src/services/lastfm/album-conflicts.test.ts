import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { eq } from 'drizzle-orm';
import { createDb } from '../../db/client.js';
import { lastfmAlbums, lastfmArtists } from '../../db/schema/lastfm.js';
import { setupTestDb } from '../../test-helpers.js';
import { upsertAlbum } from './sync.js';
import { loadFilters } from './filters.js';
import { settleAlbumConflicts } from './album-conflicts.js';

const STORED = '9485bf38-063e-449e-8962-eb8c74e8f9aa';
const REPORTED = 'bafe1047-246f-4e04-b349-ad1c239ca509';

const db = createDb(env.DB);
beforeAll(setupTestDb);
beforeEach(async () => {
  await env.DB.exec(
    'DELETE FROM cd_artwork_albums; DELETE FROM lastfm_scrobbles; DELETE FROM lastfm_tracks; DELETE FROM lastfm_albums; DELETE FROM lastfm_artists;'
  );
  await loadFilters(db);
});
afterEach(() => vi.unstubAllGlobals());

/** A single whose plays reported its 7" release, then its digital release. */
async function conflicted(
  name = 'Synthetic Single',
  ids: [string, string] = [STORED, REPORTED]
) {
  const [artist] = await db
    .insert(lastfmArtists)
    .values({ name: `${name} Singer` })
    .returning();
  const first = await upsertAlbum(db, name, artist.id, ids[0], artist.name);
  await upsertAlbum(db, name, artist.id, ids[1], artist.name);
  return first.id;
}

const read = async (id: number) =>
  (await db.select().from(lastfmAlbums).where(eq(lastfmAlbums.id, id)))[0];

/** MusicBrainz answering each release with the given release group. */
function musicBrainz(groups: Record<string, string | number>) {
  const fetcher = vi.fn(async (input: string) => {
    const id = Object.keys(groups).find((key) => input.includes(key))!;
    const group = groups[id];
    return typeof group === 'number'
      ? new Response('', { status: group })
      : Response.json({ id, 'release-group': { id: group } });
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

it('sync keeps the release id a later play reported', async () => {
  const id = await conflicted();
  expect(await read(id)).toMatchObject({
    mbid: STORED,
    identityConflict: 1,
    conflictingMbid: REPORTED,
  });
});

it('settles two editions of one release group by adopting the reported id', async () => {
  const id = await conflicted();
  musicBrainz({ [STORED]: 'group-1', [REPORTED]: 'group-1' });
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 1, settled: 1 });
  expect(await read(id)).toMatchObject({
    mbid: REPORTED,
    identityConflict: 0,
    conflictingMbid: null,
  });
  // The next play reports the adopted id and raises no conflict.
  const [artist] = await db.select().from(lastfmArtists);
  await upsertAlbum(db, 'Synthetic Single', artist.id, REPORTED, artist.name);
  expect((await read(id)).identityConflict).toBe(0);
});

it('moves a conflict MusicBrainz keeps failing on behind the others', async () => {
  const failing = await conflicted();
  const OTHER_STORED = '11111111-1111-4111-8111-111111111111';
  const OTHER_REPORTED = '22222222-2222-4222-8222-222222222222';
  const settles = await conflicted('Other Single', [
    OTHER_STORED,
    OTHER_REPORTED,
  ]);
  await db
    .update(lastfmAlbums)
    .set({ updatedAt: '2026-11-01T00:00:00.000Z' })
    .where(eq(lastfmAlbums.id, failing));
  await db
    .update(lastfmAlbums)
    .set({ updatedAt: '2026-11-02T00:00:00.000Z' })
    .where(eq(lastfmAlbums.id, settles));
  musicBrainz({
    [STORED]: 503,
    [REPORTED]: 'group-1',
    [OTHER_STORED]: 'group-2',
    [OTHER_REPORTED]: 'group-2',
  });
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 0, settled: 0 });
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 1, settled: 1 });
  expect((await read(settles)).identityConflict).toBe(0);
  expect((await read(failing)).conflictingMbid).toBe(REPORTED);
});

it('keeps a conflict between release groups and does not compare the pair again', async () => {
  const id = await conflicted();
  const fetcher = musicBrainz({ [STORED]: 'group-1', [REPORTED]: 'group-2' });
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 1, settled: 0 });
  expect(await read(id)).toMatchObject({
    mbid: STORED,
    identityConflict: 1,
    conflictingMbid: null,
  });
  fetcher.mockClear();
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 0, settled: 0 });
  expect(fetcher).not.toHaveBeenCalled();
});

it('leaves the conflict for the next refresh when MusicBrainz is unavailable', async () => {
  const id = await conflicted();
  musicBrainz({ [STORED]: 503, [REPORTED]: 'group-1' });
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 0, settled: 0 });
  expect(await read(id)).toMatchObject({
    identityConflict: 1,
    conflictingMbid: REPORTED,
  });
});
it('keeps a cross-group hold when a later play reports an edition of the first release', async () => {
  const id = await conflicted();
  const EDITION = '33333333-3333-4333-8333-333333333333';
  musicBrainz({
    [STORED]: 'group-1',
    [REPORTED]: 'group-2',
    [EDITION]: 'group-1',
  });
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 1, settled: 0 });
  const [artist] = await db.select().from(lastfmArtists);
  await upsertAlbum(db, 'Synthetic Single', artist.id, EDITION, artist.name);
  expect(await read(id)).toMatchObject({
    mbid: STORED,
    identityConflict: 1,
    conflictingMbid: null,
  });
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 0, settled: 0 });
});
it('leaves the hold for an admin when a third release arrives before settlement', async () => {
  const id = await conflicted();
  const THIRD = '44444444-4444-4444-8444-444444444444';
  const [artist] = await db.select().from(lastfmArtists);
  await upsertAlbum(db, 'Synthetic Single', artist.id, THIRD, artist.name);
  expect(await read(id)).toMatchObject({
    mbid: STORED,
    identityConflict: 1,
    conflictingMbid: null,
  });
  const fetcher = musicBrainz({ [STORED]: 'group-1' });
  expect(await settleAlbumConflicts(db)).toEqual({ checked: 0, settled: 0 });
  expect(fetcher).not.toHaveBeenCalled();
});
