import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { lastfmFilters } from '../../db/schema/lastfm.js';

export interface FilterableItem {
  artistName: string;
  albumName?: string;
  trackName?: string;
}

interface FilterRule {
  filterType: string;
  pattern: string;
  scope: string | null;
}

/**
 * In-memory filter cache loaded from DB at sync start.
 * Avoids per-item DB queries during bulk operations.
 */
let cachedFilters: FilterRule[] | null = null;

/**
 * Load filter rules from DB into memory.
 * Call once at the start of a sync run.
 */
export async function loadFilters(db: Database): Promise<void> {
  const rows = await db
    .select({
      filterType: lastfmFilters.filterType,
      pattern: lastfmFilters.pattern,
      scope: lastfmFilters.scope,
    })
    .from(lastfmFilters)
    .where(eq(lastfmFilters.userId, 1));

  cachedFilters = rows;
}

/**
 * Clear the in-memory filter cache.
 */
export function clearFilterCache(): void {
  cachedFilters = null;
}

/**
 * Seed the in-memory filter cache directly (for testing).
 */
export function seedFilterCache(filters: FilterRule[]): void {
  cachedFilters = filters;
}

function getFilters(): FilterRule[] {
  if (!cachedFilters) {
    throw new Error(
      'Filters not loaded. Call loadFilters(db) before using isFiltered().'
    );
  }
  return cachedFilters;
}

export function isHolidayMusic(item: FilterableItem): boolean {
  const albumLower = (item.albumName ?? '').toLowerCase();
  const trackLower = (item.trackName ?? '').toLowerCase();
  const artistLower = item.artistName.toLowerCase();

  for (const rule of getFilters()) {
    if (rule.filterType !== 'holiday') continue;

    if (rule.scope === 'album' && albumLower.includes(rule.pattern)) {
      return true;
    }
    if (rule.scope === 'track' && trackLower.includes(rule.pattern)) {
      return true;
    }
    if (rule.scope === 'artist_track') {
      const [artist, track] = rule.pattern.split('||');
      if (artistLower.includes(artist) && trackLower === track) {
        return true;
      }
    }
  }

  return false;
}

export function hasNumberedAudiobookSignature(item: FilterableItem): boolean {
  const albumName = item.albumName ?? '';
  const trackName = item.trackName ?? '';

  // Prologue/Plex audiobook files commonly prefix the repeated book title
  // with either a zero-padded sequence ("006 - The Odyssey ...") or a part
  // counter ("(03 of 21) - Zen And The Art *"). Require title overlap after
  // the counter so similarly numbered music files do not get excluded.
  const match = trackName.match(
    /^(?:\d{3}|\(\s*\d{1,3}\s+of\s+\d{1,3}\s*\))\s*-\s*(.+)$/i
  );
  if (!match) return false;

  const normalizeTitle = (value: string): string =>
    value
      .toLowerCase()
      .replace(/\*/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const album = normalizeTitle(albumName);
  const trackTitle = normalizeTitle(match[1]);

  return (
    album.length >= 5 &&
    trackTitle.length >= 8 &&
    (album.includes(trackTitle) || trackTitle.includes(album))
  );
}

/** libby-downloader names a book's file "Libby--Open", alone or with a suffix. */
export const LIBBY_FILE = /^libby--open(?:-|$)/i;

export function isAudiobook(item: FilterableItem): boolean {
  const artistLower = item.artistName.toLowerCase();
  const albumLower = (item.albumName ?? '').toLowerCase();
  const trackLower = (item.trackName ?? '').toLowerCase();
  const trackName = item.trackName ?? '';

  if (LIBBY_FILE.test(trackName.trim())) return true;
  if (hasNumberedAudiobookSignature(item)) return true;

  for (const rule of getFilters()) {
    if (rule.filterType !== 'audiobook') continue;

    if (rule.scope === 'artist' && artistLower === rule.pattern) {
      return true;
    }
    if (rule.scope === 'album' && albumLower.includes(rule.pattern)) {
      return true;
    }
    if (rule.scope === 'track' && trackLower.includes(rule.pattern)) {
      return true;
    }
    if (rule.scope === 'track_regex') {
      try {
        // SQLite string literals preserve backslashes. The original seed
        // migration therefore stored regex escapes doubled ("\\\\d"), while
        // rules created through the API contain a single slash. Accept both.
        const pattern = rule.pattern.replace(/\\\\/g, '\\');
        const regex = new RegExp(pattern, 'i');
        if (regex.test(trackName)) return true;
      } catch {
        // Invalid regex pattern, skip
      }
    }
  }

  return false;
}

export function isFiltered(item: FilterableItem): boolean {
  return isHolidayMusic(item) || isAudiobook(item);
}

/**
 * Audiobook-indicating Last.fm tags (lowercased).
 * Used to auto-detect audiobook artists from their Last.fm tag data
 * so we don't have to manually add every author to the filter list.
 */
const AUDIOBOOK_TAGS = new Set([
  'audiobook',
  'audiobooks',
  'spoken word',
  'spoken',
  'hoerbuch',
  'hörbuch',
  'audio book',
  'audio books',
  // Literary/written-word tags. Book authors (e.g. Thomas Pynchon, Robert A.
  // Caro) are rarely tagged "audiobook" on Last.fm, but the crowd reliably
  // tags them as literature/fiction/etc. Their "music" is an audiobook
  // scrobbled by Plex/Audiobookshelf, so treat these as audiobook signals.
  'literature',
  'literary',
  'novel',
  'novels',
  'fiction',
  'non-fiction',
  'nonfiction',
  'author',
  'authors',
  'writer',
  'writers',
  'poetry',
  'poet',
  'short stories',
  'essays',
]);

/**
 * Check if raw Last.fm tags indicate an audiobook/spoken-word artist.
 * Returns true if any tag with sufficient weight matches. The weight floor
 * (25) keeps a stray low-confidence tag on a music artist from tripping it.
 */
export function hasAudiobookTags(
  tags: { name: string; count: number }[]
): boolean {
  return tags.some(
    (t) => t.count >= 25 && AUDIOBOOK_TAGS.has(t.name.toLowerCase())
  );
}

/**
 * Over-fetch, filter, and re-rank strategy for top lists.
 * Takes the raw (over-fetched) list, filters out matched items,
 * re-ranks the remaining, and returns the desired count.
 */
export function filterAndRerank<T extends FilterableItem>(
  items: T[],
  limit: number
): T[] {
  const filtered = items.filter((item) => !isFiltered(item));
  return filtered.slice(0, limit);
}
