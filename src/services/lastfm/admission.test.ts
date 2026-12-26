import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { env } from 'cloudflare:test';
import { createDb } from '../../db/client.js';
import {
  lastfmArtists,
  lastfmHeldPlays,
  lastfmScrobbles,
  lastfmTopArtists,
  lastfmTracks,
} from '../../db/schema/lastfm.js';
import { setupTestDb } from '../../test-helpers.js';
import { appleMusicCheck, type MusicEvidence } from './admission.js';
import type { LastfmClient } from './client.js';
import { loadFilters } from './filters.js';
import { syncRecentScrobbles, syncTopLists } from './sync.js';

const db = createDb(env.DB);
const DAY = 24 * 3_600_000;
const start = Date.parse('2026-12-26T00:45:00Z');

// A one-track book with no Last.fm tags and no recognizable file name.
function client(name = 'A Quiet History', artist = 'Some Historian') {
  const credit = { mbid: '', '#text': artist };
  return {
    getRecentTracks: async () => ({
      recenttracks: {
        track: [
          {
            artist: credit,
            name,
            mbid: '',
            album: { mbid: '', '#text': 'A Quiet History' },
            url: 'https://last.fm/test/song',
            date: { uts: '1798245330', '#text': '' },
            image: [],
          },
        ],
        '@attr': { totalPages: '1' },
      },
    }),
    getArtistTopTags: async () => ({ toptags: { tag: [] } }),
    getTopArtists: async () => ({
      topartists: { artist: [{ name: artist, mbid: '', playcount: '9' }] },
    }),
    getTopAlbums: async () => ({
      topalbums: {
        album: [
          {
            name: 'A Quiet History',
            mbid: '',
            playcount: '9',
            artist: { name: artist, mbid: '' },
          },
        ],
      },
    }),
    getTopTracks: async () => ({
      toptracks: {
        track: [
          {
            name,
            mbid: '',
            playcount: '9',
            url: '',
            artist: { name: artist, mbid: '' },
          },
        ],
      },
    }),
  } as unknown as LastfmClient;
}
const answer = (evidence: MusicEvidence) => vi.fn(async () => evidence);

beforeAll(setupTestDb);
beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(start);
  for (const table of [
    'lastfm_held_plays',
    'lastfm_top_tracks',
    'lastfm_top_albums',
    'lastfm_top_artists',
    'lastfm_yearly_stats',
    'lastfm_scrobbles',
    'lastfm_tracks',
    'lastfm_albums',
    'lastfm_artists',
    'sync_runs',
  ])
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  await loadFilters(db);
});
afterEach(() => vi.restoreAllMocks());

describe('listening admission', () => {
  it.each(['unproven', 'unavailable'] as const)(
    'stores nothing public for a new song when the evidence is %s',
    async (evidence) => {
      const result = await syncRecentScrobbles(db, client(), answer(evidence));

      expect(result.count).toBe(0);
      expect(result.newArtists.size).toBe(0);
      expect(await db.select().from(lastfmArtists)).toHaveLength(0);
      expect(await db.select().from(lastfmTracks)).toHaveLength(0);
      expect(await db.select().from(lastfmHeldPlays)).toHaveLength(1);
    }
  );

  it('holds a new book by an artist already in the history', async () => {
    await syncRecentScrobbles(db, client('Real Song'), answer('music'));
    await syncRecentScrobbles(db, client('My Memoir'), answer('unproven'));

    const tracks = await db.select().from(lastfmTracks);
    expect(tracks.map((track) => track.name)).toEqual(['Real Song']);
  });

  it('asks once per song and never again after it is stored', async () => {
    const check = answer('music');
    await syncRecentScrobbles(db, client(), check);
    await syncRecentScrobbles(db, client(), check);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('releases a held play with its original time once it is proven', async () => {
    await syncRecentScrobbles(db, client(), answer('unproven'));
    const early = answer('music');
    const idle = {
      ...client(),
      getRecentTracks: async () => ({
        recenttracks: { track: [], '@attr': { totalPages: '0' } },
      }),
    } as unknown as LastfmClient;
    await syncRecentScrobbles(db, idle, early);
    expect(early).not.toHaveBeenCalled();

    vi.mocked(Date.now).mockReturnValue(start + DAY);
    const result = await syncRecentScrobbles(db, idle, answer('music'));

    expect(result.count).toBe(1);
    const [play] = await db.select().from(lastfmScrobbles);
    expect(play.scrobbledAt).toBe('2026-12-26T00:35:30.000Z');
    expect(await db.select().from(lastfmHeldPlays)).toHaveLength(0);
  });

  it('does not let top lists add a held artist', async () => {
    await syncTopLists(db, client());
    expect(await db.select().from(lastfmArtists)).toHaveLength(0);
    expect(await db.select().from(lastfmTopArtists)).toHaveLength(0);

    await syncRecentScrobbles(db, client(), answer('music'));
    await syncTopLists(db, client());
    expect((await db.select().from(lastfmTopArtists)).length).toBeGreaterThan(
      0
    );
  });

  it('rejects the bare Libby file name without a lookup', async () => {
    const check = answer('music');
    await syncRecentScrobbles(
      db,
      client('Libby--Open', 'Peter Fritzsche'),
      check
    );
    expect(check).not.toHaveBeenCalled();
    expect(await db.select().from(lastfmArtists)).toHaveLength(0);
  });
});

describe('appleMusicCheck', () => {
  const song = { artistName: 'Some Band', trackName: 'Real Song' };
  const catalog = (artistName: string, name: string) =>
    Response.json({
      results: { songs: { data: [{ attributes: { artistName, name } }] } },
    });

  it('requires the same song by the same artist', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch');
    fetcher.mockResolvedValueOnce(catalog('Some Band', 'Real Song'));
    expect(await appleMusicCheck('token')(song)).toBe('music');
    fetcher.mockResolvedValueOnce(catalog('Another Band', 'Real Song'));
    expect(await appleMusicCheck('token')(song)).toBe('unproven');
    fetcher.mockResolvedValueOnce(catalog('Some Band', 'Other Song'));
    expect(await appleMusicCheck('token')(song)).toBe('unproven');
    fetcher.mockResolvedValueOnce(Response.json({ results: {} }));
    expect(await appleMusicCheck('token')(song)).toBe('unproven');
  });

  it('never treats a failed lookup as proof', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch');
    expect(await appleMusicCheck(undefined)(song)).toBe('unavailable');
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(new Response('', { status: 403 }));
    expect(await appleMusicCheck('token')(song)).toBe('unavailable');
    fetcher.mockRejectedValueOnce(new Error('offline'));
    expect(await appleMusicCheck('token')(song)).toBe('unavailable');
  });
});
