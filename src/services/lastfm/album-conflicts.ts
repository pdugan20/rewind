/**
 * Album identity conflicts that MusicBrainz can settle.
 *
 * Last.fm attaches a MusicBrainz release id to each play. When a later play of
 * an album carries a different id, sync marks the album as a conflict, which
 * holds back catalog linking, tracklists and disc art: the name might cover two
 * different records. Usually it is the same record in another edition (a
 * single's digital and 7" releases), and MusicBrainz files both under one
 * release group. Such a conflict is settled by adopting the id Last.fm now
 * reports, so its next play does not raise the conflict again. Ids from
 * different release groups stay in conflict for an admin to resolve.
 */

import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { lastfmAlbums } from '../../db/schema/lastfm.js';
import { enrollForDiscArt } from '../itunes/album-enrich.js';

// Two MusicBrainz requests per conflict; the refresh runs every 15 minutes.
const CONFLICTS_PER_REFRESH = 1;
// MusicBrainz allows one request per second per client.
const MUSICBRAINZ_SPACING_MS = 1100;
const RELEASE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The release group of a MusicBrainz release: its id, null when MusicBrainz
 * has no such release (400 for a malformed id, 404 for an unknown one), or
 * undefined when the lookup should be tried again.
 */
async function releaseGroupOf(
  mbid: string
): Promise<string | null | undefined> {
  if (!RELEASE_ID.test(mbid)) return null;
  const response = await fetch(
    `https://musicbrainz.org/ws/2/release/${mbid}?inc=release-groups&fmt=json`,
    {
      headers: {
        'User-Agent': 'Rewind/1.0 (https://rewind.rest)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10000),
    }
  ).catch(() => undefined);
  if (!response) return undefined;
  if (response.status === 400 || response.status === 404) return null;
  if (!response.ok) return undefined;
  const body = await response
    .json<{ 'release-group'?: { id?: string } }>()
    .catch(() => undefined);
  if (!body) return undefined;
  return body['release-group']?.id ?? null;
}

export async function settleAlbumConflicts(
  db: Database,
  userId = 1
): Promise<{ checked: number; settled: number }> {
  const totals = { checked: 0, settled: 0 };
  const conflicts = await db
    .select({
      id: lastfmAlbums.id,
      mbid: lastfmAlbums.mbid,
      conflictingMbid: lastfmAlbums.conflictingMbid,
    })
    .from(lastfmAlbums)
    .where(
      and(
        eq(lastfmAlbums.userId, userId),
        eq(lastfmAlbums.identityConflict, 1),
        isNotNull(lastfmAlbums.mbid),
        isNotNull(lastfmAlbums.conflictingMbid)
      )
    )
    // Least recently attempted first: a failed lookup moves to the back, so
    // one release MusicBrainz keeps failing on cannot hold up the others.
    .orderBy(asc(lastfmAlbums.updatedAt))
    .limit(CONFLICTS_PER_REFRESH);
  for (const album of conflicts) {
    // Only the conflict that was compared; a newer play may have changed it.
    const unchanged = and(
      eq(lastfmAlbums.id, album.id),
      eq(lastfmAlbums.userId, userId),
      eq(lastfmAlbums.identityConflict, 1),
      eq(lastfmAlbums.mbid, album.mbid!),
      eq(lastfmAlbums.conflictingMbid, album.conflictingMbid!)
    );
    const updatedAt = new Date().toISOString();
    const stored = await releaseGroupOf(album.mbid!);
    await new Promise((resolve) => setTimeout(resolve, MUSICBRAINZ_SPACING_MS));
    const reported =
      stored === undefined
        ? undefined
        : await releaseGroupOf(album.conflictingMbid!);
    if (reported === undefined) {
      await db.update(lastfmAlbums).set({ updatedAt }).where(unchanged);
      continue;
    }
    totals.checked++;
    const sameRecord = stored !== null && stored === reported;
    if (!sameRecord) {
      // A real conflict: keep the hold, and stop comparing the same pair.
      await db
        .update(lastfmAlbums)
        .set({ conflictingMbid: null, updatedAt })
        .where(unchanged);
      console.log(
        `[INFO] Album ${album.id} identity conflict kept: different MusicBrainz release groups`
      );
      continue;
    }
    const settled = await db
      .update(lastfmAlbums)
      .set({
        mbid: album.conflictingMbid,
        identityConflict: 0,
        conflictingMbid: null,
        updatedAt,
      })
      .where(unchanged)
      .returning({ id: lastfmAlbums.id });
    if (!settled.length) continue;
    totals.settled++;
    // The hold also skipped disc-art checks; changed identity admits one now.
    await enrollForDiscArt(db, userId, album.id);
    console.log(
      `[ENRICH] album ${album.id} identity conflict settled: same release group`
    );
  }
  return totals;
}
