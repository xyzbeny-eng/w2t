import type { MediaItem } from './types';

export type SearchFilterType = 0 | 1 | 2 | 7 | 'livetv' | 'hentai' | 'porn';
export type SearchAdultFilter = 'all' | 'hentai' | 'porn';
export type SearchAdultKind = 'hentai' | 'porn' | 'general';
export type SearchQueryIntent = 'hentai' | 'porn' | 'mixed' | 'general';

const ANIMATED_GENRE_RE = /\b(anime|animation|hentai|ecchi|cartoon)\b/i;
const ANIMATED_TITLE_RE = /\b(hentai|ecchi|doujin|the\s+animation)\b/i;
const ADULT_GENRE_RE = /(?:\b18\+|\b(?:adult|aiadult|erotic|porn|xxx|jav|nsfw)\b)/i;
const HENTAI_SIGNAL_RE =
  /\b(hentai|ecchi|doujin|ahegao|oppai|waifu|imouto|tsurezure|harem|overflow|the\s+animation|succubus|shishunki|futanari)\b/i;
const PORN_TITLE_RE =
  /\b(porn|pornhub|xvideos|xnxx|brazzers|bangbros|blacked|naughty\s*america|onlyfans|inkaporn|jav|xxx|nsfw|creampie|creampied|cumshot|cumming|cumms|cum|blowjob|handjob|pegging|amateur|stepsis|stepsister|stepmom|stepmother|stepbro|pawg|anal|pussy|cock|dick|tits|milf|orgasm|slut|whore|gangbang|threesome|deepthroat|fucked|fucking)\b/i;
const NON_ADULT_MAINSTREAM_GENRE_RE =
  /\b(comedy|drama|documentary|mystery|horror|thriller|sci-fi|action|adventure|family|crime|war|history|sport|music|western|biography)\b/i;

export const HENTAI_QUERY_RE = /\b(hentai|ecchi|doujin|ahegao|oppai|futanari|yaoi|yuri)\b/i;
export const PORN_QUERY_RE =
  /\b(porn|pornhub|xvideos|xnxx|brazzers|bangbros|onlyfans|inkaporn|jav|xxx|nsfw|creampie|blowjob|handjob|pegging|amateur|pawg|milf|stepsis|stepsister|stepmom|stepbro|anal)\b/i;
const ADULT_MIXED_QUERY_RE =
  /(?:\b18\+|\b(?:adult|sex|erotic|nude|uncensored|hot|waifu|harem|schoolgirl|teacher|maid|secretary|nurse)\b)/i;

export function detectSearchQueryIntent(query: string): SearchQueryIntent {
  const q = query.trim();
  if (!q) return 'general';
  const hasHentai = HENTAI_QUERY_RE.test(q);
  const hasPorn = PORN_QUERY_RE.test(q);
  if (hasHentai && !hasPorn) return 'hentai';
  if (hasPorn && !hasHentai) return 'porn';
  if (hasHentai && hasPorn) return 'mixed';
  if (ADULT_MIXED_QUERY_RE.test(q)) return 'mixed';
  return 'general';
}

export function isAnimatedMedia(item: MediaItem): boolean {
  const genre = (item.genre || '').trim();
  const title = (item.title || '').trim();
  return ANIMATED_GENRE_RE.test(genre) || ANIMATED_TITLE_RE.test(title);
}

export function classifySearchMedia(
  item: MediaItem,
  query = '',
  forcedMode?: 'hentai' | 'porn',
): SearchAdultKind {
  const genre = (item.genre || '').trim();
  const title = (item.title || '').trim();
  const desc = (item.description || '').trim();

  const animated = isAnimatedMedia(item);
  const hasAdultGenre = ADULT_GENRE_RE.test(genre);
  const hasHentaiSignal =
    HENTAI_SIGNAL_RE.test(title) || HENTAI_SIGNAL_RE.test(genre) || HENTAI_SIGNAL_RE.test(desc);
  const hasPornTitle = PORN_TITLE_RE.test(title) || PORN_TITLE_RE.test(desc);
  const intent = detectSearchQueryIntent(query);

  if (animated) {
    if (forcedMode === 'porn') {
      return 'general';
    }
    if (
      forcedMode === 'hentai' ||
      hasAdultGenre ||
      hasHentaiSignal ||
      intent === 'hentai' ||
      intent === 'mixed' ||
      intent === 'porn'
    ) {
      return 'hentai';
    }
    return 'general';
  }

  if (hasAdultGenre) {
    return 'porn';
  }

  if (hasPornTitle && !NON_ADULT_MAINSTREAM_GENRE_RE.test(genre)) {
    return 'porn';
  }

  if (
    forcedMode === 'porn' &&
    hasPornTitle &&
    !/\b(comedy|documentary|mystery|horror|war|history)\b/i.test(genre)
  ) {
    return 'porn';
  }

  return 'general';
}

export function filterSearchItemsForMode(
  items: MediaItem[],
  query: string,
  adultFilter: SearchAdultFilter,
): MediaItem[] {
  if (adultFilter === 'hentai') {
    return items.filter((item) => classifySearchMedia(item, query, 'hentai') === 'hentai');
  }

  if (adultFilter === 'porn') {
    return items.filter((item) => classifySearchMedia(item, query, 'porn') === 'porn');
  }

  const intent = detectSearchQueryIntent(query);
  if (intent === 'hentai') {
    const withoutPorn = items.filter((item) => classifySearchMedia(item, query) !== 'porn');
    const hentaiOnly = withoutPorn.filter((item) => {
      if (classifySearchMedia(item, query) === 'hentai') return true;
      const text = `${item.title} ${item.genre || ''}`;
      return HENTAI_QUERY_RE.test(text);
    });
    return hentaiOnly.length > 0 ? hentaiOnly : withoutPorn;
  }

  if (intent === 'porn') {
    const withoutHentai = items.filter((item) => classifySearchMedia(item, query) !== 'hentai');
    const pornOnly = withoutHentai.filter((item) => classifySearchMedia(item, query) === 'porn');
    if (pornOnly.length > 0) {
      const rest = withoutHentai.filter((item) => classifySearchMedia(item, query) !== 'porn');
      return [...pornOnly, ...rest];
    }
    return withoutHentai;
  }

  return items;
}

export interface SplitSearchResults {
  general: MediaItem[];
  hentai: MediaItem[];
  porn: MediaItem[];
  shouldSeparate: boolean;
}

export function splitSearchResultsByKind(items: MediaItem[], query: string): SplitSearchResults {
  const general: MediaItem[] = [];
  const hentai: MediaItem[] = [];
  const porn: MediaItem[] = [];

  for (const item of items) {
    const kind = classifySearchMedia(item, query);
    if (kind === 'hentai') {
      hentai.push(item);
    } else if (kind === 'porn') {
      porn.push(item);
    } else {
      general.push(item);
    }
  }

  const shouldSeparate =
    (hentai.length > 0 && porn.length > 0) ||
    (porn.length > 0 && general.length > 0);

  return { general, hentai, porn, shouldSeparate };
}
