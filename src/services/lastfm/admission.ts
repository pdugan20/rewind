/**
 * Decides whether a play may enter the public listening history.
 *
 * A song Rewind has never stored needs proof that it is music: Apple Music's
 * catalog must list that song by that artist. Everything else, including a
 * play whose lookup failed, waits in lastfm_held_plays. No public route reads
 * that table, so an audiobook that no filter recognizes stays out by default.
 */

import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import {
  lastfmAlbums,
  lastfmArtists,
  lastfmHeldPlays,
  lastfmTracks,
} from '../../db/schema/lastfm.js';
import { catalogGet } from '../apple-music/catalog-album.js';
import {
  recordingCreditsMatch,
  songTitleMatches,
} from '../apple-music/match.js';
import { findArtistByName } from './artist-identity.js';
import type { NormalizedScrobble } from './transforms.js';

const OWNER_ID = 1;
const HOUR_MS = 3_600_000;
const RECHECK_FOR_MS = 30 * 24 * HOUR_MS;
const RECHECK_SONGS_PER_SYNC = 20;
/** Keeps a full backfill inside a Worker's subrequest limit. */
const LOOKUPS_PER_SYNC = 200;

export type MusicEvidence = 'music' | 'unproven' | 'unavailable';
type Song = Pick<NormalizedScrobble, 'artistName' | 'trackName'>;
export type MusicCheck = (song: Song) => Promise<MusicEvidence>;

interface SongSearch {
  results?: {
    songs?: {
      data?: Array<{ attributes?: { name?: string; artistName?: string } }>;
    };
  };
}

export function appleMusicCheck(token: string | undefined): MusicCheck {
  return async ({ artistName, trackName }) => {
    if (!token) return 'unavailable';
    const query = new URLSearchParams({
      types: 'songs',
      limit: '10',
      term: `${artistName} ${trackName}`.slice(0, 200),
    });
    try {
      const response = await catalogGet<SongSearch>(`/search?${query}`, token);
      if (!response.ok) return 'unavailable';
      const songs = response.body.results?.songs?.data ?? [];
      return songs.some(
        ({ attributes }) =>
          !!attributes?.name &&
          !!attributes.artistName &&
          recordingCreditsMatch(artistName, attributes.artistName) &&
          songTitleMatches(trackName, attributes.name)
      )
        ? 'music'
        : 'unproven';
    } catch {
      return 'unavailable';
    }
  };
}

/** One answer per song for a sync run, with a ceiling on lookups. */
export function memoizeMusicCheck(check: MusicCheck): MusicCheck {
  const answers = new Map<string, MusicEvidence>();
  return async (song) => {
    const key = JSON.stringify([song.artistName, song.trackName]);
    const known = answers.get(key);
    if (known) return known;
    if (answers.size >= LOOKUPS_PER_SYNC) return 'unavailable';
    const answer = await check(song);
    answers.set(key, answer);
    return answer;
  };
}

/** Every stored artist row a credit can refer to. */
export async function storedArtist(
  db: Database,
  name: string,
  mbid: string | null
): Promise<{ ids: number[]; isFiltered: boolean }> {
  const named = await findArtistByName(db, name, OWNER_ID, mbid);
  const identified = mbid
    ? await db
        .select({ id: lastfmArtists.id, isFiltered: lastfmArtists.isFiltered })
        .from(lastfmArtists)
        .where(
          and(eq(lastfmArtists.userId, OWNER_ID), eq(lastfmArtists.mbid, mbid))
        )
    : [];
  return {
    ids: [
      ...new Set([
        ...(named?.aliasIds ?? []),
        ...identified.map((artist) => artist.id),
      ]),
    ],
    isFiltered:
      named?.isFiltered === 1 ||
      identified.some((artist) => artist.isFiltered === 1),
  };
}

export async function isStoredTrack(
  db: Database,
  artistIds: number[],
  trackName: string
): Promise<boolean> {
  if (artistIds.length === 0) return false;
  const [track] = await db
    .select({ id: lastfmTracks.id })
    .from(lastfmTracks)
    .where(
      and(
        eq(lastfmTracks.userId, OWNER_ID),
        inArray(lastfmTracks.artistId, artistIds),
        eq(lastfmTracks.name, trackName)
      )
    )
    .limit(1);
  return !!track;
}

export async function isStoredAlbum(
  db: Database,
  artistIds: number[],
  albumName: string
): Promise<boolean> {
  if (artistIds.length === 0) return false;
  const [album] = await db
    .select({ id: lastfmAlbums.id })
    .from(lastfmAlbums)
    .where(
      and(
        eq(lastfmAlbums.userId, OWNER_ID),
        inArray(lastfmAlbums.artistId, artistIds),
        eq(lastfmAlbums.name, albumName)
      )
    )
    .limit(1);
  return !!album;
}

/** True when the play was held. A filtered artist is left to the filters. */
export async function holdUnprovenPlay(
  db: Database,
  play: NormalizedScrobble,
  check: MusicCheck
): Promise<boolean> {
  const artist = await storedArtist(db, play.artistName, play.artistMbid);
  if (artist.isFiltered) return false;
  if (await isStoredTrack(db, artist.ids, play.trackName)) return false;
  const evidence = await check(play);
  if (evidence === 'music') return false;

  const now = Date.now();
  await db
    .insert(lastfmHeldPlays)
    .values({
      userId: OWNER_ID,
      artistName: play.artistName,
      artistMbid: play.artistMbid,
      albumName: play.albumName,
      albumMbid: play.albumMbid,
      trackName: play.trackName,
      trackMbid: play.trackMbid,
      trackUrl: play.trackUrl,
      scrobbledAt: play.scrobbledAt!,
      heldAt: new Date(now).toISOString(),
      nextCheckAt: nextCheck(evidence, now, now),
    })
    .onConflictDoNothing();
  return true;
}

function nextCheck(
  evidence: MusicEvidence,
  heldAt: number,
  now: number
): string | null {
  if (evidence === 'unavailable') return new Date(now + HOUR_MS).toISOString();
  if (now - heldAt > RECHECK_FOR_MS) return null;
  return new Date(now + 24 * HOUR_MS).toISOString();
}

/** Rechecks held songs that are due and returns the plays now proven. */
export async function provenHeldPlays(
  db: Database,
  check: MusicCheck
): Promise<Array<NormalizedScrobble & { heldId: number }>> {
  const now = Date.now();
  const songs = await db
    .selectDistinct({
      artistName: lastfmHeldPlays.artistName,
      trackName: lastfmHeldPlays.trackName,
    })
    .from(lastfmHeldPlays)
    .where(
      and(
        eq(lastfmHeldPlays.userId, OWNER_ID),
        lte(lastfmHeldPlays.nextCheckAt, new Date(now).toISOString())
      )
    )
    .orderBy(asc(lastfmHeldPlays.artistName), asc(lastfmHeldPlays.trackName))
    .limit(RECHECK_SONGS_PER_SYNC);

  const proven: Array<NormalizedScrobble & { heldId: number }> = [];
  for (const song of songs) {
    const evidence = await check(song);
    const plays = await db
      .select()
      .from(lastfmHeldPlays)
      .where(
        and(
          eq(lastfmHeldPlays.userId, OWNER_ID),
          eq(lastfmHeldPlays.artistName, song.artistName),
          eq(lastfmHeldPlays.trackName, song.trackName)
        )
      );
    for (const { id, heldAt, ...play } of plays) {
      if (evidence === 'music') {
        proven.push({ ...play, heldId: id, isNowPlaying: false });
        continue;
      }
      await db
        .update(lastfmHeldPlays)
        .set({ nextCheckAt: nextCheck(evidence, Date.parse(heldAt), now) })
        .where(eq(lastfmHeldPlays.id, id));
    }
  }
  return proven;
}

/** Call only after the plays are stored in the listening history. */
export async function clearHeldPlays(
  db: Database,
  ids: number[]
): Promise<void> {
  for (const id of ids)
    await db.delete(lastfmHeldPlays).where(eq(lastfmHeldPlays.id, id));
}
