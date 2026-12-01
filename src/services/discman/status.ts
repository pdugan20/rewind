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
import {
  DISCMAN_CANDIDATE_LIMIT,
  albumsWithArtwork,
  readDiscmanSnapshot,
} from './snapshot.js';

const RECENT_PLAY_DAYS = 60;

export type ShelfBlocker =
  | 'filtered'
  | 'identity_conflict'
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
  last_played_at: string;
  filtered: number;
  identity_conflict: number;
  apple_music_id: number | null;
  apple_music_pinned: number;
  catalog_link_checked_at: string | null;
  tracklist_synced_at: string | null;
  catalog_tracks: number;
  catalog_previews: number;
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
  onShelf: boolean,
  hasArt: boolean
): Pick<ShelfAlbumStatus, 'blocker' | 'detail'> {
  if (row.filtered) return { blocker: 'filtered', detail: null };
  if (row.identity_conflict)
    return { blocker: 'identity_conflict', detail: null };
  if (!onShelf) {
    if (row.catalog_previews > 0)
      return { blocker: 'outside_shelf', detail: null };
    if (row.apple_music_id === null)
      return { blocker: 'no_catalog_link', detail: null };
    if (row.catalog_tracks === 0)
      return { blocker: 'no_tracklist', detail: null };
    return { blocker: 'no_previews', detail: null };
  }
  if (hasArt) return { blocker: null, detail: null };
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
  const rows = await db.all<StatusRow>(sql`
    WITH recent AS (
      SELECT s.album_id, MAX(s.scrobbled_at) AS last_played_at
      FROM lastfm_scrobbles s
      WHERE s.user_id = ${userId} AND s.album_recorded = 1
        AND s.album_id IS NOT NULL
        AND s.scrobbled_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${`-${RECENT_PLAY_DAYS} days`})
      GROUP BY s.album_id
      ORDER BY last_played_at DESC
      LIMIT ${DISCMAN_CANDIDATE_LIMIT}
    )
    SELECT a.id AS album_id, a.name AS album, r.name AS artist,
      recent.last_played_at,
      (a.is_filtered = 1 OR r.is_filtered = 1 OR NOT EXISTS (
        SELECT 1 FROM lastfm_scrobbles s
        JOIN lastfm_tracks t ON t.id = s.track_id AND t.user_id = s.user_id
        WHERE s.user_id = a.user_id AND s.album_id = a.id
          AND s.album_recorded = 1 AND t.is_filtered = 0)) AS filtered,
      (a.identity_conflict = 1 OR r.identity_conflict = 1) AS identity_conflict,
      a.apple_music_id, a.apple_music_pinned, a.catalog_link_checked_at,
      a.tracklist_synced_at,
      (SELECT COUNT(*) FROM lastfm_album_tracks t
        WHERE t.user_id = a.user_id AND t.album_id = a.id) AS catalog_tracks,
      (SELECT COUNT(*) FROM lastfm_album_tracks t
        WHERE t.user_id = a.user_id AND t.album_id = a.id
          AND t.preview_url IS NOT NULL) AS catalog_previews,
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
  const withArtwork = await albumsWithArtwork(db, userId);
  return rows.map((row) => {
    const onShelf = shelf.has(row.album_id);
    const hasArt = withArtwork.has(row.album_id);
    return {
      album_id: row.album_id,
      album: row.album,
      artist: row.artist,
      last_played_at: row.last_played_at,
      on_shelf: onShelf,
      disc_art_accepted: hasArt,
      ...blockerFor(row, onShelf, hasArt),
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
