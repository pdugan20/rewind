import { searchItunesArtist } from './enrich.js';

const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';

interface AudiobookSearchResponse {
  results: Array<{ collectionName?: string }>;
}

function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/\((?:un)?abridged\)/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Whether a played album is an Apple Books audiobook credited to a name that
 * Apple Music does not list as a recording artist.
 *
 * Single-file audiobooks reach Last.fm as one track named after the book,
 * often credited to a narrator, so neither filename counters nor Last.fm tags
 * identify them. The played album must match an audiobook title, with or
 * without its subtitle. A matching Apple Music artist keeps records that share
 * a book's title. Lookup failures admit the play, as a failed tag lookup does.
 */
export async function isAppleBooksAudiobook(
  artistName: string,
  albumName: string
): Promise<boolean> {
  const album = normalizeTitle(albumName);
  if (!album) return false;

  try {
    const url = new URL(ITUNES_SEARCH_URL);
    url.searchParams.set('term', albumName);
    url.searchParams.set('media', 'audiobook');
    url.searchParams.set('entity', 'audiobook');
    url.searchParams.set('limit', '10');
    const response = await fetch(url.toString());
    if (!response.ok) return false;

    const data = (await response.json()) as AudiobookSearchResponse;
    const titleMatches = data.results.some((result) => {
      const title = result.collectionName ?? '';
      return (
        normalizeTitle(title) === album ||
        normalizeTitle(title.split(':')[0]) === album
      );
    });
    if (!titleMatches) return false;

    const musicArtist = await searchItunesArtist(artistName);
    return musicArtist.status === 'no_match';
  } catch {
    return false;
  }
}
