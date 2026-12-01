/**
 * Why each recently played album is or is not on the Discman.
 *
 * An album reaches the portfolio's Discman only after several independent
 * steps: its plays are not filtered, its identity is not in conflict, it has
 * a song preview (usually through an Apple Music link and catalog tracklist),
 * it is among the shelf's albums, and its disc art is accepted. Each step
 * retries on its own schedule, so the report names the first step an album is
 * waiting on, with the times that step last ran and runs again.
 */

import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { scrobbleAlbumId } from '../../lib/scrobble-album.js';
import {
  DISCMAN_CANDIDATE_LIMIT,
  albumsWithArtwork,
  buildDiscmanSnapshot,
  readDiscmanSnapshot,
  selectRecentAlbums,
} from './snapshot.js';

const RECENT_PLAY_DAYS = 60;

export type ShelfBlocker =
  | 'filtered'
  | 'identity_conflict'
  | 'split_title'
  | 'no_catalog_link'
  | 'no_tracklist'
  | 'no_previews'
  | 'outside_shelf'
  | 'disc_art_not_checked'
  | 'disc_art_unresolved'
  | 'disc_art_failed'
  | 'disc_art_pending';

export interface ShelfAlbumStatus {
  album_id: number;
  album: string;
  artist: string;
  last_played_at: string;
  on_shelf: boolean;
  disc_art_accepted: boolean;
  /** The first step the album waits on; null when the Discman shows it. */
  blocker: ShelfBlocker | null;
  /** The provider or discovery code behind a disc-art blocker. */
  detail: string | null;
  apple_music_id: number | null;
  apple_music_pinned: boolean;
  catalog_link_checked_at: string | null;
  tracklist_synced_at: string | null;
  disc_art_outcome: string | null;
  disc_art_checked_at: string | null;
  disc_art_next_check: string | null;
}

interface StatusRow {
  album_id: number;
  album: string;
  artist: string;
  artist_id: number;
  last_played_at: string;
  audible_plays: number;
  filtered: number;
  identity_conflict: number;
  apple_music_id: number | null;
  catalog_linked: number;
  apple_music_pinned: number;
  catalog_link_checked_at: string | null;
  tracklist_synced_at: string | null;
  catalog_tracks: number;
  art_outcome: string | null;
  art_code: string | null;
  art_error_code: string | null;
  art_checked_at: string | null;
  art_next_check: string | null;
}

const PENDING_ART = new Set([
  'generation_queued',
  'generation_pending',
  'generation_retry_pending',
  'generation_needs_review',
]);
const FAILED_ART = new Set(['generation_failed', 'generation_unknown']);

function blockerFor(
  row: StatusRow,
  shelf: {
    onShelf: boolean;
    candidate: boolean;
    split: boolean;
    playable: boolean;
    hasArt: boolean;
  }
): Pick<ShelfAlbumStatus, 'blocker' | 'detail'> {
  if (shelf.onShelf && shelf.hasArt) return { blocker: null, detail: null };
  if (row.filtered || !row.audible_plays)
    return { blocker: 'filtered', detail: null };
  if (row.identity_conflict)
    return { blocker: 'identity_conflict', detail: null };
  if (!shelf.onShelf) {
    // A recent unfiltered album misses the candidates either as an art-less
    // title shared with another artist's album (a split) or past their limit.
    if (!shelf.candidate)
      return {
        blocker: shelf.split ? 'split_title' : 'outside_shelf',
        detail: null,
      };
    if (shelf.playable) return { blocker: 'outside_shelf', detail: null };
    if (!row.catalog_linked)
      return { blocker: 'no_catalog_link', detail: null };
    if (row.catalog_tracks === 0)
      return { blocker: 'no_tracklist', detail: null };
    return { blocker: 'no_previews', detail: null };
  }
  if (row.art_outcome === null)
    return { blocker: 'disc_art_not_checked', detail: null };
  if (PENDING_ART.has(row.art_outcome))
    return { blocker: 'disc_art_pending', detail: row.art_outcome };
  if (FAILED_ART.has(row.art_outcome))
    return {
      blocker: 'disc_art_failed',
      detail: row.art_error_code ?? row.art_outcome,
    };
  return {
    blocker: 'disc_art_unresolved',
    detail: row.art_code ?? row.art_outcome,
  };
}

/** The most recently played albums, newest first, with their shelf blocker. */
export async function discmanStatus(
  db: Database,
  userId: number
): Promise<ShelfAlbumStatus[]> {
  // Plays are attributed to albums exactly as the shelf attributes them.
  const rows = await db.all<StatusRow>(sql`
    WITH recent AS (
      SELECT ${scrobbleAlbumId} AS album_id,
        MAX(lastfm_scrobbles.scrobbled_at) AS last_played_at,
        SUM(lastfm_tracks.is_filtered = 0) AS audible_plays
      FROM lastfm_scrobbles
      JOIN lastfm_tracks ON lastfm_tracks.id = lastfm_scrobbles.track_id
        AND lastfm_tracks.user_id = lastfm_scrobbles.user_id
      WHERE lastfm_scrobbles.user_id = ${userId}
        AND lastfm_scrobbles.scrobbled_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${`-${RECENT_PLAY_DAYS} days`})
        AND ${scrobbleAlbumId} IS NOT NULL
      GROUP BY 1
      ORDER BY last_played_at DESC
      LIMIT ${DISCMAN_CANDIDATE_LIMIT}
    )
    SELECT a.id AS album_id, a.name AS album, r.name AS artist,
      a.artist_id,
      recent.last_played_at, recent.audible_plays,
      (a.is_filtered = 1 OR r.is_filtered = 1) AS filtered,
      (a.identity_conflict = 1 OR r.identity_conflict = 1) AS identity_conflict,
      a.apple_music_id,
      (a.apple_music_id IS NOT NULL OR COALESCE(a.apple_music_url, '') <> '') AS catalog_linked,
      a.apple_music_pinned, a.catalog_link_checked_at,
      a.tracklist_synced_at,
      (SELECT COUNT(*) FROM lastfm_album_tracks t
        WHERE t.user_id = a.user_id AND t.album_id = a.id) AS catalog_tracks,
      c.discovery_outcome AS art_outcome,
      json_extract(c.discovery_evidence, '$.code') AS art_code,
      json_extract(c.discovery_evidence, '$.generation_error_code') AS art_error_code,
      c.last_checked_at AS art_checked_at,
      c.next_check AS art_next_check
    FROM recent
    JOIN lastfm_albums a ON a.id = recent.album_id AND a.user_id = ${userId}
    JOIN lastfm_artists r ON r.id = a.artist_id AND r.user_id = a.user_id
    LEFT JOIN cd_artwork_albums c ON c.album_id = a.id AND c.user_id = a.user_id
    ORDER BY recent.last_played_at DESC, a.id DESC`);
  const snapshot = await readDiscmanSnapshot(db, userId);
  const shelf = new Set(snapshot?.albums.map((album) => album.id) ?? []);
  const selected = await selectRecentAlbums(db, userId);
  const candidates = new Set(selected.map((album) => album.albumId));
  // Whether a candidate off the shelf has a song to play, decided by building
  // its disc exactly as the shelf would (filtered songs, played-song fallback).
  const playable = new Set<number>();
  for (const album of selected) {
    if (shelf.has(album.albumId)) continue;
    const built = await buildDiscmanSnapshot(db, userId, new Date(), [album]);
    if (built.albums.length) playable.add(album.albumId);
  }
  const withArtwork = await albumsWithArtwork(db, userId);
  // Titles compared the way selectRecentAlbums compares them, across every
  // unfiltered album played in the window: a split's partner can be older
  // than the albums this report lists.
  const titleKey = (name: string) =>
    name.normalize('NFKC').trim().toLocaleLowerCase('en-US');
  const titled = await db.all<{ album: string; artist_id: number }>(sql`
    SELECT DISTINCT a.name AS album, a.artist_id
    FROM lastfm_scrobbles
    JOIN lastfm_tracks ON lastfm_tracks.id = lastfm_scrobbles.track_id
      AND lastfm_tracks.user_id = lastfm_scrobbles.user_id
    JOIN lastfm_albums a ON a.id = ${scrobbleAlbumId}
      AND a.user_id = lastfm_scrobbles.user_id
    JOIN lastfm_artists r ON r.id = a.artist_id AND r.user_id = a.user_id
    WHERE lastfm_scrobbles.user_id = ${userId}
      AND lastfm_scrobbles.scrobbled_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${`-${RECENT_PLAY_DAYS} days`})
      AND lastfm_tracks.is_filtered = 0 AND a.is_filtered = 0
      AND r.is_filtered = 0`);
  const artistsByTitle = new Map<string, Set<number>>();
  for (const row of titled) {
    const artists = artistsByTitle.get(titleKey(row.album)) ?? new Set();
    artists.add(row.artist_id);
    artistsByTitle.set(titleKey(row.album), artists);
  }
  return rows.map((row) => {
    const onShelf = shelf.has(row.album_id);
    const hasArt = withArtwork.has(row.album_id);
    const sharedTitle =
      (artistsByTitle.get(titleKey(row.album))?.size ?? 0) >= 2;
    return {
      album_id: row.album_id,
      album: row.album,
      artist: row.artist,
      last_played_at: row.last_played_at,
      on_shelf: onShelf,
      disc_art_accepted: hasArt,
      ...blockerFor(row, {
        onShelf,
        candidate: candidates.has(row.album_id),
        split: !hasArt && sharedTitle,
        playable: playable.has(row.album_id),
        hasArt,
      }),
      apple_music_id: row.apple_music_id,
      apple_music_pinned: row.apple_music_pinned === 1,
      catalog_link_checked_at: row.catalog_link_checked_at,
      tracklist_synced_at: row.tracklist_synced_at,
      disc_art_outcome: row.art_outcome,
      disc_art_checked_at: row.art_checked_at,
      disc_art_next_check: row.art_next_check,
    };
  });
}
