import type { MediaDetail, MediaItem, MediaSeason, StreamBundle, StreamSource, SubtitleTrack } from '../src/shared/types';
import { validateExternalUrlSyntax } from './security';

const REELSHORT_BASE = 'https://www.reelshort.com';
const REELSHORT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const FEED_DISCOVERY_KEYWORDS = [
  'love',
  'billionaire',
  'secret',
  'revenge',
  'marriage',
  'alpha',
  'ceo',
  'baby',
];

interface CachedEntry<T> {
  value: T;
  expiresAt: number;
}

interface ReelShortMeta {
  bookId: string;
  slug: string;
  title: string;
  poster: string;
  description: string;
  genre: string;
  year: string;
  chapterCount: number;
  paidStart?: number;
  firstChapterId?: string;
  episodesByNum?: Map<number, string>; // epNum -> full /episodes/... path
}

export function slugifyReelShortTitle(title: string): string {
  const clean = String(title || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'drama';
}

export function toReelShortId(bookId: string): string {
  return `rs_${String(bookId || '').replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

export function parseReelShortBookId(rawId: string): string | null {
  const trimmed = String(rawId || '').trim();
  if (!trimmed.startsWith('rs_')) return null;
  const bookId = trimmed.slice(3);
  return /^[a-zA-Z0-9_-]{6,48}$/.test(bookId) ? bookId : null;
}

function toSafePosterProxy(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  let trimmed = rawUrl.trim();
  if (trimmed.startsWith('//')) trimmed = `https:${trimmed}`;
  if (!validateExternalUrlSyntax(trimmed)) return '';
  return `/api/poster-proxy?u=${encodeURIComponent(trimmed)}`;
}

function toMediaProxyUrl(rawUrl: string): string {
  const params = new URLSearchParams({
    u: rawUrl,
    r: `${REELSHORT_BASE}/`,
  });
  return `/api/media-proxy?${params.toString()}`;
}

export function extractNextDataFromHtml(html: string): Record<string, any> | null {
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!match?.[1]) return null;
  try {
    return JSON.parse(match[1]) as Record<string, any>;
  } catch {
    return null;
  }
}

export function extractReelShortEpisodePaths(html: string, bookId: string): Map<number, string> {
  const episodes = new Map<number, string>();
  const escapedBookId = bookId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`href="(/episodes/episode-(\\d+)-[^"]*?-${escapedBookId}-[a-zA-Z0-9_-]+)"`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const epPath = m[1];
    const epNum = Number(m[2]);
    if (epNum > 0 && !episodes.has(epNum)) {
      episodes.set(epNum, epPath);
    }
  }
  return episodes;
}

function yearFromUnixSeconds(raw: unknown): string {
  const num = Number(raw || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  const ms = num > 1e12 ? num : num * 1000;
  const year = new Date(ms).getUTCFullYear();
  if (year >= 2015 && year <= 2030) {
    return String(year);
  }
  return '';
}

function mapReelShortBook(book: Record<string, any>): { item: MediaItem; meta: ReelShortMeta } | null {
  const bookId = String(book.book_id || book._id || '').trim();
  const title = String(book.book_title || book.title || '').trim();
  if (!bookId || !title) return null;

  const tags = Array.isArray(book.tag)
    ? book.tag.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : Array.isArray(book.tag_list)
      ? book.tag_list
          .map((t: any) => String(t?.tag_name || '').trim())
          .filter(Boolean)
      : [];

  const genre = tags.length > 0 ? tags.slice(0, 3).join(', ') : 'Short Drama';
  const chapterCount = Number(book.chapter_count || 0) || 0;
  const poster = toSafePosterProxy(book.book_pic || book.video_pic || book.start_play?.video_pic || '');
  const description = String(book.special_desc || book.share_text || book.book_sub_title || '').trim();
  const year = yearFromUnixSeconds(book.publish_at || book.online_at) || '2025';
  const firstChapterId = String(book.first_chapter_id || book.start_play?.chapter_id || '').trim() || undefined;
  const paidStart = Number(book.paid_start || 0) || undefined;
  const slug = slugifyReelShortTitle(title);

  const item: MediaItem = {
    id: toReelShortId(bookId),
    title,
    poster,
    year,
    score: '',
    subjectType: 2,
    runtime: chapterCount > 0 ? `${chapterCount} eps` : 'Reel',
    genre,
    country: 'ReelShort',
    description,
  };

  const meta: ReelShortMeta = {
    bookId,
    slug,
    title,
    poster,
    description,
    genre,
    year,
    chapterCount,
    paidStart,
    firstChapterId,
  };

  return { item, meta };
}

export class ReelShortService {
  private readonly cache = new Map<string, CachedEntry<any>>();
  private readonly metaByBookId = new Map<string, ReelShortMeta>();

  private getCached<T>(key: string): T | null {
    const hit = this.cache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return null;
    }
    return hit.value as T;
  }

  private setCached<T>(key: string, value: T, ttlMs: number): T {
    if (this.cache.size > 500) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
    return value;
  }

  private rememberMeta(meta: ReelShortMeta): void {
    const existing = this.metaByBookId.get(meta.bookId);
    if (existing) {
      this.metaByBookId.set(meta.bookId, {
        ...existing,
        ...meta,
        episodesByNum: meta.episodesByNum?.size ? meta.episodesByNum : existing.episodesByNum,
      });
    } else {
      if (this.metaByBookId.size > 2000) {
        const oldest = this.metaByBookId.keys().next().value;
        if (oldest) this.metaByBookId.delete(oldest);
      }
      this.metaByBookId.set(meta.bookId, meta);
    }
  }

  private async fetchHtml(url: string, timeoutMs = 10_000): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: REELSHORT_HEADERS,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`ReelShort returned HTTP ${res.status}`);
      }
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchHomepageItems(): Promise<MediaItem[]> {
    const cacheKey = 'rs:homepage:v1';
    const hit = this.getCached<MediaItem[]>(cacheKey);
    if (hit) return hit;

    const html = await this.fetchHtml(`${REELSHORT_BASE}/`, 10_000);
    const nextData = extractNextDataFromHtml(html);
    const hall = nextData?.props?.pageProps?.fallback?.['/api/ms/hall/webInfo'];
    const shelves = Array.isArray(hall?.bookShelfList) ? hall.bookShelfList : [];
    const banners = Array.isArray(hall?.banners) ? hall.banners : [];

    const items: MediaItem[] = [];
    const seen = new Set<string>();

    const pushBook = (rawBook: any) => {
      if (!rawBook || typeof rawBook !== 'object') return;
      const mapped = mapReelShortBook(rawBook);
      if (!mapped || seen.has(mapped.item.id)) return;
      seen.add(mapped.item.id);
      this.rememberMeta(mapped.meta);
      items.push(mapped.item);
    };

    for (const banner of banners) {
      const jp = banner?.jump_param;
      if (jp?.book_id) {
        pushBook({
          book_id: jp.book_id,
          book_title: String(banner.title || '').replace(/^高清/, '').trim(),
          book_pic: banner.pic || jp.start_play?.video_pic || '',
          start_play: jp.start_play,
        });
      }
    }

    for (const shelf of shelves) {
      const books = Array.isArray(shelf?.books)
        ? shelf.books
        : Array.isArray(shelf?.book_list)
          ? shelf.book_list
          : [];
      for (const book of books) {
        pushBook(book);
      }
    }

    return this.setCached(cacheKey, items, 5 * 60_000);
  }

  public async search(
    query: string,
    page = 1,
  ): Promise<{ items: MediaItem[]; hasMore: boolean; totalCount: number }> {
    const q = String(query || '').trim();
    const safePage = Math.max(1, page);
    if (!q) {
      return { items: [], hasMore: false, totalCount: 0 };
    }

    const cacheKey = `rs:search:${q.toLowerCase()}:${safePage}`;
    const hit = this.getCached<{ items: MediaItem[]; hasMore: boolean; totalCount: number }>(cacheKey);
    if (hit) return hit;

    const url = `${REELSHORT_BASE}/search?keywords=${encodeURIComponent(q)}&page=${safePage}`;
    const html = await this.fetchHtml(url, 10_000);
    const nextData = extractNextDataFromHtml(html);
    const pageProps = nextData?.props?.pageProps || {};
    const books = Array.isArray(pageProps.books) ? pageProps.books : [];
    const totalCount = Number(pageProps.total || books.length) || 0;
    const totalPage = Number(pageProps.totalPage || 1) || 1;

    const items: MediaItem[] = [];
    const seen = new Set<string>();
    for (const book of books) {
      const mapped = mapReelShortBook(book);
      if (!mapped || seen.has(mapped.item.id)) continue;
      seen.add(mapped.item.id);
      this.rememberMeta(mapped.meta);
      items.push(mapped.item);
    }

    return this.setCached(
      cacheKey,
      {
        items,
        hasMore: safePage < totalPage && items.length > 0,
        totalCount,
      },
      4 * 60_000,
    );
  }

  public async getFeed(page = 1): Promise<{ items: MediaItem[]; hasMore: boolean }> {
    const safePage = Math.max(1, page);
    const pageSize = 24;
    const cacheKey = `rs:feed:${safePage}`;
    const hit = this.getCached<{ items: MediaItem[]; hasMore: boolean }>(cacheKey);
    if (hit) return hit;

    if (safePage <= 4) {
      const homeItems = await this.fetchHomepageItems();
      const start = (safePage - 1) * pageSize;
      const slice = homeItems.slice(start, start + pageSize);
      if (slice.length > 0) {
        return this.setCached(
          cacheKey,
          { items: slice, hasMore: true },
          5 * 60_000,
        );
      }
    }

    // Beyond homepage shelves, pull live paginated results across curated ReelShort search feeds
    const searchOffset = Math.max(0, safePage - 5);
    const kwIdx = searchOffset % FEED_DISCOVERY_KEYWORDS.length;
    const kwPage = Math.floor(searchOffset / FEED_DISCOVERY_KEYWORDS.length) + 1;
    const keyword = FEED_DISCOVERY_KEYWORDS[kwIdx];
    const [resA, resB] = await Promise.allSettled([
      this.search(keyword, kwPage),
      this.search(FEED_DISCOVERY_KEYWORDS[(kwIdx + 1) % FEED_DISCOVERY_KEYWORDS.length], kwPage),
    ]);

    const merged: MediaItem[] = [];
    const seen = new Set<string>();
    for (const res of [resA, resB]) {
      if (res.status !== 'fulfilled') continue;
      for (const item of res.value.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
    }

    return this.setCached(
      cacheKey,
      { items: merged, hasMore: merged.length > 0 && safePage < 40 },
      4 * 60_000,
    );
  }

  public async getDetail(rawId: string): Promise<MediaDetail> {
    const bookId = parseReelShortBookId(rawId);
    if (!bookId) {
      throw new Error('Invalid ReelShort title ID.');
    }

    const cacheKey = `rs:detail:${bookId}`;
    const hit = this.getCached<MediaDetail>(cacheKey);
    if (hit) return hit;

    const known = this.metaByBookId.get(bookId);
    const slug = known?.slug || 'drama';
    const movieUrl = `${REELSHORT_BASE}/movie/${slug}-${bookId}`;
    const html = await this.fetchHtml(movieUrl, 10_000);
    const episodesByNum = extractReelShortEpisodePaths(html, bookId);
    const nextData = extractNextDataFromHtml(html);
    const pageProps = nextData?.props?.pageProps || {};
    const rawDetail =
      pageProps.data ||
      Object.values(pageProps.fallback || {}).find(
        (v: any) => v && typeof v === 'object' && (v.book_id || v.book_title),
      ) ||
      {};

    const mapped = mapReelShortBook({
      ...rawDetail,
      book_id: bookId,
      book_title: rawDetail.book_title || known?.title || 'ReelShort Drama',
      book_pic: rawDetail.book_pic || known?.poster || '',
      special_desc: rawDetail.special_desc || known?.description || '',
    });

    const title = mapped?.item.title || known?.title || 'ReelShort Drama';
    const poster = mapped?.item.poster || known?.poster || '';
    const chapterCount =
      Number(rawDetail.chapter_count || known?.chapterCount || episodesByNum.size || 1) || 1;
    const paidStart = Number(rawDetail.paid_start || known?.paidStart || 0) || undefined;
    const firstChapterId =
      String(rawDetail.first_chapter_id || known?.firstChapterId || '').trim() || undefined;

    if (episodesByNum.size === 0 && firstChapterId) {
      episodesByNum.set(
        1,
        `/episodes/episode-1-${slugifyReelShortTitle(title)}-${bookId}-${firstChapterId}`,
      );
    }

    this.rememberMeta({
      bookId,
      slug: slugifyReelShortTitle(title),
      title,
      poster,
      description: mapped?.item.description || known?.description || '',
      genre: mapped?.item.genre || known?.genre || 'Short Drama',
      year: mapped?.item.year || known?.year || '2025',
      chapterCount,
      paidStart,
      firstChapterId,
      episodesByNum,
    });

    const sortedEps = Array.from(episodesByNum.keys())
      .sort((a, b) => a - b)
      .map((epNum) => ({
        episodeNumber: epNum,
        title:
          paidStart && epNum >= paidStart
            ? `Episode ${epNum} (VIP)`
            : `Episode ${epNum}`,
        id: `${toReelShortId(bookId)}_1_${epNum}`,
      }));

    const seasons: MediaSeason[] =
      sortedEps.length > 0
        ? [{ seasonNumber: 1, episodes: sortedEps }]
        : [
            {
              seasonNumber: 1,
              episodes: [
                {
                  episodeNumber: 1,
                  title: 'Episode 1',
                  id: `${toReelShortId(bookId)}_1_1`,
                },
              ],
            },
          ];

    const actorsRaw = Array.isArray(rawDetail.actor_info) ? rawDetail.actor_info : [];
    const actors = actorsRaw.slice(0, 10).map((a: any) => ({
      name: String(a?.actor_name || a?.name || 'Cast'),
      role: String(a?.role_name || a?.role || 'Cast'),
      avatar: toSafePosterProxy(a?.actor_pic || a?.avatar || ''),
    }));

    const detail: MediaDetail = {
      id: toReelShortId(bookId),
      title,
      poster,
      year: mapped?.item.year || known?.year || '2025',
      score: '',
      subjectType: 2,
      runtime: `${sortedEps.length || chapterCount} eps`,
      genre: mapped?.item.genre || known?.genre || 'Short Drama',
      country: 'ReelShort',
      description: mapped?.item.description || known?.description || '',
      seasons,
      actors,
    };

    return this.setCached(cacheKey, detail, 5 * 60_000);
  }

  public async getStreamBundle(
    rawId: string,
    season = 1,
    episode = 1,
  ): Promise<StreamBundle> {
    const bookId = parseReelShortBookId(rawId);
    if (!bookId) {
      throw new Error('Invalid ReelShort title ID.');
    }
    const safeEp = Math.max(1, episode);
    const cacheKey = `rs:stream:${bookId}:${safeEp}`;
    const hit = this.getCached<StreamBundle>(cacheKey);
    if (hit) return hit;

    let meta = this.metaByBookId.get(bookId);
    if (!meta?.episodesByNum || !meta.episodesByNum.has(safeEp)) {
      await this.getDetail(rawId);
      meta = this.metaByBookId.get(bookId);
    }

    let epPath = meta?.episodesByNum?.get(safeEp);
    if (!epPath && safeEp === 1 && meta?.firstChapterId) {
      epPath = `/episodes/episode-1-${meta.slug}-${bookId}-${meta.firstChapterId}`;
    }

    const sources: StreamSource[] = [];
    const subtitles: SubtitleTrack[] = [];
    let warning: string | undefined;
    let title = meta?.title || 'ReelShort Drama';

    if (epPath) {
      const epHtml = await this.fetchHtml(`${REELSHORT_BASE}${epPath}`, 10_000);
      const nextData = extractNextDataFromHtml(epHtml);
      const epData = nextData?.props?.pageProps?.data || {};
      if (typeof epData.book_title === 'string' && epData.book_title.trim()) {
        title = epData.book_title.trim();
      }

      const candidateUrls: Array<{ url: string; quality: string }> = [];
      if (typeof epData.video_url === 'string' && epData.video_url.trim()) {
        candidateUrls.push({ url: epData.video_url.trim(), quality: 'Auto' });
      }
      if (Array.isArray(epData.MultiBit)) {
        for (const entry of epData.MultiBit) {
          const u = typeof entry?.url === 'string' ? entry.url.trim() : '';
          const q = String(entry?.quality || entry?.clarity || entry?.dpi || 'HD').trim();
          if (u) candidateUrls.push({ url: u, quality: q });
        }
      }

      const seen = new Set<string>();
      for (let i = 0; i < candidateUrls.length; i++) {
        const candidate = candidateUrls[i];
        const parsed = validateExternalUrlSyntax(candidate.url);
        if (!parsed || seen.has(parsed.toString())) continue;
        seen.add(parsed.toString());
        const absUrl = parsed.toString();
        const isHls = absUrl.toLowerCase().includes('.m3u8');
        sources.push({
          id: `rs-${bookId}-${safeEp}-${i}`,
          label: `ReelShort · ${candidate.quality}`,
          url: absUrl,
          proxiedUrl: toMediaProxyUrl(absUrl),
          durationSec: Number(epData.duration || 0) || undefined,
          quality: candidate.quality,
          codec: isHls ? 'HLS' : 'MP4',
          isHls,
          hasCookie: false,
          referer: `${REELSHORT_BASE}/`,
          hostLabel: parsed.hostname,
        });
      }

      if (sources.length === 0) {
        const paidStart = Number(epData.paid_start || meta?.paidStart || 0) || 0;
        if (paidStart > 0 && safeEp >= paidStart) {
          warning = `Episode ${safeEp} requires ReelShort VIP unlock (free preview ends before Episode ${paidStart}). Try Episodes 1–${Math.max(1, paidStart - 1)}.`;
        } else {
          warning = 'ReelShort did not return a playable stream for this episode.';
        }
      }
    } else {
      warning = `Episode ${safeEp} path was not found on ReelShort.`;
    }

    const bundle: StreamBundle = {
      subjectId: toReelShortId(bookId),
      season,
      episode: safeEp,
      title,
      sources,
      subtitles,
      activeHost: 'www.reelshort.com',
      warning,
    };

    return this.setCached(cacheKey, bundle, 3 * 60_000);
  }
}
