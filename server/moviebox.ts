import crypto from 'node:crypto';
import type { MediaDetail, MediaItem, MediaSeason, StreamBundle, StreamSource, SubtitleTrack } from '../src/shared/types';
import {
  filterSearchItemsForMode,
  HENTAI_QUERY_RE,
  PORN_QUERY_RE,
  type SearchAdultFilter,
} from '../src/shared/searchFilter';
import { validateExternalUrlSyntax } from './security';

const HOST_POOL = [
  'https://apig.inmoviebox.com',
  'https://api6.aoneroom.com',
  'https://api5.aoneroom.com',
  'https://api4.aoneroom.com',
  'https://api4sg.aoneroom.com',
  'https://api3.aoneroom.com',
  'https://api6sg.aoneroom.com',
  'https://api.inmoviebox.com',
];

const RETRY_STATUS_CODES = new Set([403, 406, 407, 429, 500, 502, 503, 504]);
const GATEWAY_SECRET_ONLINE = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
const STOCK_CERT_SHA256 = '03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410';
const BUILD_TAG_SALT = 'oneroom';
const SIGNATURE_BODY_MAX_BYTES = 102_400;

const H5_API_BASE = 'https://h5-api.aoneroom.com';
const H5_FALLBACK_DOMAIN = 'https://123movienow.cc';
const H5_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H5_FETCH_TOKEN = 'h5sec\u00a0';

const DEPRECATION_MARKERS = [
  'notice.mp4',
  '1c7de0bd3393702d9191801f15f88f8d',
  '9a0461bc39da389663bf3dbb17091d3f',
  '80da52722ee7de7a4303290af6783424',
  'b164fbfb4347792950bdfbfb563d39d9',
];

function md5Hex(input: string | Buffer): string {
  if (!input || (typeof input === 'string' && input.length === 0)) return '';
  return crypto.createHash('md5').update(input).digest('hex');
}

function randomHex(len: number): string {
  return crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len);
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function generateClientToken(): string {
  const ts = String(Date.now());
  const reversed = ts.split('').reverse().join('');
  return `${ts},${md5Hex(reversed)}`;
}

function generateXClientBuild(ts = Date.now()): string {
  const rand = Math.floor(Math.random() * 1000);
  const stamp = `${Math.floor(ts / 1000)}${String(ts % 1000).padStart(3, '0')}000${rand}`;
  const hash = md5Hex(`${STOCK_CERT_SHA256}${BUILD_TAG_SALT}${stamp}`);
  return `${stamp}.${hash}`;
}

function randomSpoofedIp(): string {
  const prefixes = ['103.241', '49.36', '117.195', '106.198', '122.162', '157.32', '182.70', '103.58'];
  const prefix = pick(prefixes);
  const c = 1 + Math.floor(Math.random() * 252);
  const d = 1 + Math.floor(Math.random() * 252);
  return `${prefix}.${c}.${d}`;
}

function generateTrSignature(method: string, fullUrl: string, bodyData = '', ts = Date.now()): string {
  const parsed = new URL(fullUrl);
  const params: Array<[string, string]> = [];
  parsed.searchParams.forEach((v, k) => params.push([k, v]));
  params.sort((a, b) => a[0].localeCompare(b[0]));

  const resource = params.length
    ? `${parsed.pathname}?${params.map(([k, v]) => `${k}=${v}`).join('&')}`
    : parsed.pathname;

  const bodyBytes = Buffer.from(bodyData, 'utf-8');
  const bodyForMd5 = bodyBytes.subarray(0, SIGNATURE_BODY_MAX_BYTES);
  const bodyMd5 = bodyBytes.length ? md5Hex(bodyForMd5) : '';

  const canonical = [
    method.toUpperCase(),
    'application/json',
    'application/json;charset=UTF-8',
    bodyBytes.length ? String(bodyBytes.length) : '',
    String(ts),
    bodyMd5,
    resource,
  ].join('\n');

  const key = Buffer.from(GATEWAY_SECRET_ONLINE, 'base64');
  const digest = crypto.createHmac('md5', key).update(canonical, 'utf-8').digest('base64');
  return `${ts}|2|${digest}`;
}

function isTrapUrl(url: string): boolean {
  if (!url) return true;
  const lower = url.toLowerCase();
  if (lower.includes('macdn.aoneroom.com') && lower.includes('/other/')) return true;
  return DEPRECATION_MARKERS.some((marker) => lower.includes(marker));
}

export function parseMaxResolution(quality: string): number {
  const matches = String(quality || '').match(/\d{3,4}/g);
  if (!matches) return 0;
  return matches.reduce((max, n) => {
    const val = parseInt(n, 10);
    return Number.isFinite(val) && val > max ? val : max;
  }, 0);
}

export function normalizeStreamQuality(rawQuality: string, url: string): string {
  const lowerUrl = String(url || '').toLowerCase();
  // MovieBox play-info/v2 lists "1080,720,480" on guest MPD URLs served from /low/480p/, which only contain 480p tracks.
  const lowPathMatch = lowerUrl.match(/\/low\/(\d{3,4})p\//i);
  if (lowPathMatch?.[1]) {
    return `${lowPathMatch[1]}p`;
  }
  const clean = String(rawQuality || '').trim();
  if (!clean) return 'Auto';
  if (/^\d{3,4}$/.test(clean)) return `${clean}p`;
  return clean;
}

export function ensure720pSource(sources: StreamSource[]): StreamSource[] {
  if (sources.length === 0) return sources;
  if (sources.some((s) => parseMaxResolution(s.quality) === 720)) {
    return sources;
  }

  const hdBase = sources.find((s) => parseMaxResolution(s.quality) > 720 && s.compatUrl);
  if (!hdBase || !hdBase.compatUrl) {
    return sources;
  }

  const sep = hdBase.compatUrl.includes('?') ? '&' : '?';
  const hd720Url = `${hdBase.compatUrl}${sep}q=720`;
  const derived720: StreamSource = {
    ...hdBase,
    id: `${hdBase.id}-720p`,
    label: 'Mirror · 720p',
    proxiedUrl: hd720Url,
    compatUrl: hd720Url,
    needsCompat: true,
    quality: '720p',
    codec: 'h264',
    isHls: false,
    isDash: false,
  };

  let insertIdx = sources.findIndex((s) => {
    const res = parseMaxResolution(s.quality);
    return res > 0 && res < 720;
  });
  if (insertIdx === -1) insertIdx = sources.length;

  const combined = [
    ...sources.slice(0, insertIdx),
    derived720,
    ...sources.slice(insertIdx),
  ];

  return combined.map((src, idx) => ({
    ...src,
    label: `Mirror ${idx + 1} · ${src.quality || 'Auto'}${src.isDash ? ' · DASH' : ''}`,
  }));
}

function safePosterUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let trimmed = raw.trim();
  if (trimmed.startsWith('//')) trimmed = `https:${trimmed}`;
  if (!validateExternalUrlSyntax(trimmed)) return '';
  return `/api/poster-proxy?u=${encodeURIComponent(trimmed)}`;
}

function extractImage(item: Record<string, any>): string {
  const terms = ['poster', 'cover', 'horizontalPoster', 'horizontalCover', 'image', 'img', 'thumb', 'thumbnail', 'banner', 'pic', 'picture'];
  for (const key of terms) {
    const val = item[key];
    if (typeof val === 'string' && (val.startsWith('http') || val.startsWith('//'))) {
      return val;
    }
    if (val && typeof val === 'object') {
      if (typeof val.url === 'string' && val.url) return val.url;
      if (val.image && typeof val.image.url === 'string' && val.image.url) return val.image.url;
    }
  }
  return '';
}

function extractItems(node: unknown, depth = 0): Array<Record<string, any>> {
  if (depth > 5 || !node) return [];
  if (Array.isArray(node)) {
    const out: Array<Record<string, any>> = [];
    for (const entry of node) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, any>;
      if (obj.subjectId || obj.subject || (obj.title && (obj.cover || obj.poster || obj.id))) {
        out.push(obj);
      } else {
        out.push(...extractItems(obj.items || obj.subjects || obj.list || obj.content, depth + 1));
      }
    }
    return out;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, any>;
    const keys = ['items', 'subjects', 'list', 'results', 'data', 'operateList', 'sections', 'content', 'banner'];
    const out: Array<Record<string, any>> = [];
    for (const k of keys) {
      if (obj[k]) out.push(...extractItems(obj[k], depth + 1));
    }
    return out;
  }
  return [];
}

function mapMediaItem(src: Record<string, any>): MediaItem | null {
  const item: Record<string, any> =
    src.subject && typeof src.subject === 'object' ? src.subject : src;
  const id = String(item.subjectId || item.id || '').trim();
  const title = String(
    item.title || item.name || item.subjectName || item.subject_name || '',
  ).trim();
  if (!id || id === '0' || !title) return null;

  const rawType = Number(item.subjectType || item.type || item.subject_type || 0);
  const subjectType: 1 | 2 =
    rawType === 2 || item.episodeCount || item.seasonCount || item.totalEpisode ? 2 : 1;

  const rel = String(item.releaseDate || item.releaseTime || item.year || '');
  const year = rel.length >= 4 ? rel.slice(0, 4) : '';
  const score = String(item.imdbRatingValue || item.imdbRate || item.starRating || item.score || '');

  let runtime: string | undefined;
  if (typeof item.duration === 'number' && item.duration > 0) {
    const mins = item.duration > 600 ? Math.round(item.duration / 60) : item.duration;
    runtime = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
  } else if (typeof item.duration === 'string' && item.duration.trim()) {
    runtime = item.duration.trim();
  }

  const country = String(item.countryName || item.country || item.area || '').trim() || undefined;

  return {
    id,
    title,
    poster: safePosterUrl(extractImage(item)),
    year: /^\d{4}$/.test(year) ? year : '',
    score: score && score !== '0' && score !== '0.0' ? score : '',
    subjectType,
    runtime,
    country,
    genre: typeof item.genre === 'string' ? item.genre : undefined,
    description: typeof item.description === 'string' ? item.description : '',
  };
}

const INDIAN_CONTENT_REGEX =
  /\b(india|indian|hindi|tamil|telugu|malayalam|kannada|punjabi|bengali|marathi|bhojpuri|gujarati|bollywood|tollywood|kollywood|mollywood)\b/i;

export function isNonIndianTitle(item: MediaItem): boolean {
  const combined = `${item.country || ''} ${item.genre || ''} ${item.title} ${item.description || ''}`;
  return !INDIAN_CONTENT_REGEX.test(combined);
}

export function isPureAiReel(item: MediaItem): boolean {
  if (!isNonIndianTitle(item)) return false;
  const title = item.title.trim();
  if (!title || title.length > 140) return false;
  if (/violates public order|inappropriate and vulgar themes/i.test(title)) return false;
  if (/\b(?:sirf|ki\s+kahani|seekho)\b/i.test(title)) return false;

  const genre = (item.genre || '').toLowerCase();
  if (genre === 'aiadult') return true;
  if (
    genre.includes('minitv') ||
    genre.includes('mobile game') ||
    genre.includes('gameplay') ||
    genre.includes('wrestling') ||
    genre.includes('lecture') ||
    genre.includes('afrobeats')
  ) {
    return false;
  }

  // Reject French "ai" ("have"), e.g. "JE LUI AI TOUT RETIRÉ", "JE VOUS AI CHOISIS"
  if (/\b(?:je|j['’]|tu|nous|vous|ils?|elles?|on)\b(?:\s+[\w'’-]+){0,4}\s+ai\b/i.test(title)) {
    return false;
  }

  if (/自制\s*ai|ai漫剧|ai短剧/i.test(title)) return true;

  if (genre.includes('modern drama') || genre.includes('short')) {
    return /\b(ai|a\.i\.|artificial intelligence)\b/i.test(title);
  }

  // For regular movies/series/anime, require explicit uppercase AI / A.I. to avoid Chinese/Japanese "Ai" ("love")
  return /(?:\bAI\b|\bA\.I\.|\bArtificial Intelligence\b|（AI|\(AI)/.test(title);
}

export function matchesFeedCategory(item: MediaItem, category: string): boolean {
  if (!isNonIndianTitle(item)) return false;
  const genre = (item.genre || '').toLowerCase();
  const country = (item.country || '').toLowerCase();
  switch (category) {
    case 'aireels':
      return isPureAiReel(item);
    case 'movie':
      return item.subjectType === 1;
    case 'tv':
      return item.subjectType === 2;
    case 'kdrama':
      return (
        item.subjectType === 2 &&
        !/united states|united kingdom|canada|australia|nigeria|germany|france/.test(country)
      );
    case 'anime':
      return genre.includes('anime') || genre.includes('animation') || country.includes('japan');
    case 'action':
      return /\baction\b/i.test(genre);
    case 'horror':
      return /\bhorror\b/i.test(genre);
    case 'comedy':
      return /\bcomedy\b/i.test(genre);
    case 'romance':
      return /\bromance\b/i.test(genre);
    default:
      return true;
  }
}

function dedupeMedia(items: MediaItem[]): MediaItem[] {
  const seen = new Set<string>();
  const out: MediaItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function parseReleaseYear(year: string | undefined): number {
  const match = String(year || '').match(/\b(19\d{2}|20\d{2})\b/);
  if (!match) return 0;
  const num = parseInt(match[1], 10);
  return Number.isFinite(num) ? num : 0;
}

export function sortByYearDesc(items: MediaItem[]): MediaItem[] {
  return items
    .map((item, idx) => ({ item, idx, year: parseReleaseYear(item.year) }))
    .sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\bs\d{1,2}(?:\s*-\s*s\d{1,2})?\b/gi, ' ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SEARCH_NOISE_REGEX =
  /\b(official\s+(?:teaser|trailer)|parody\s+trailer|vfx\s+breakdown|red\s+carpet|live\s+premiere|highlights|full\s+match|gameplay|remix|ost|extended\s+ver|theme\s+song|full\s+song|reaction|explained|recap|in\s+conversation|first\s+look|making\s+(?:of|season)|behind\s+the\s+scenes)\b/i;

export function scoreSearchItem(item: MediaItem, query: string): number {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) return 0;
  const tNorm = normalizeSearchText(item.title);
  const tStripped = tNorm.replace(/^(the|a|an)\s+/, '');
  const qStripped = qNorm.replace(/^(the|a|an)\s+/, '');
  const qTokens = qNorm.split(' ').filter(Boolean);

  let score = 0;

  if (tNorm === qNorm || (qStripped && tStripped === qStripped)) {
    score += 1200;
  } else if (tNorm.startsWith(`${qNorm} `) || (qStripped && tStripped.startsWith(`${qStripped} `))) {
    score += 900;
  } else if (new RegExp(`\\b${escapeRegex(qNorm)}\\b`).test(tNorm)) {
    score += 750;
  } else if (qTokens.length > 0 && qTokens.every((tok) => new RegExp(`\\b${escapeRegex(tok)}\\b`).test(tNorm))) {
    score += 600;
  } else if (qTokens.length > 0) {
    let wholeMatches = 0;
    let prefixMatches = 0;
    for (const tok of qTokens) {
      if (new RegExp(`\\b${escapeRegex(tok)}\\b`).test(tNorm)) {
        wholeMatches++;
      } else if (new RegExp(`\\b${escapeRegex(tok)}`).test(tNorm)) {
        prefixMatches++;
      }
    }
    if (wholeMatches > 0 || prefixMatches > 0) {
      score += (wholeMatches * 180 + prefixMatches * 60) / qTokens.length;
    } else if (tNorm.includes(qNorm)) {
      score += 80;
    } else {
      score -= 200;
    }
  }

  // Slight length tie-breaker so tighter title matches beat cluttered subtitles
  if (tNorm.length > qNorm.length) {
    score -= Math.min(45, (tNorm.length - qNorm.length) * 0.6);
  }

  const rating = parseFloat(item.score || '');
  if (Number.isFinite(rating) && rating > 0) {
    score += rating * 32;
    if (rating >= 7.5) score += 80;
    else if (rating >= 6.5) score += 35;
    else if (rating < 4.5) score -= 90;
  } else {
    // Unrated entries are often fan edits, knockoffs, or teasers
    score -= 110;
  }

  if (SEARCH_NOISE_REGEX.test(item.title)) {
    score -= 420;
  }

  const year = parseReleaseYear(item.year);
  if (year >= 2000) {
    score += Math.min(40, (year - 1995) * 1.2);
  }

  return score;
}

export function rankSearchResults(items: MediaItem[], query: string): MediaItem[] {
  return dedupeMedia(items)
    .map((item, idx) => ({
      item,
      idx,
      relevance: scoreSearchItem(item, query),
      year: parseReleaseYear(item.year),
      rating: parseFloat(item.score || '') || 0,
    }))
    .sort((a, b) => {
      if (Math.abs(b.relevance - a.relevance) > 0.01) return b.relevance - a.relevance;
      if (b.year !== a.year) return b.year - a.year;
      if (b.rating !== a.rating) return b.rating - a.rating;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class MovieBoxService {
  private activeHostIdx = 0;
  private token = '';
  private userId = '';
  private spoofedIp = randomSpoofedIp();
  private deviceInfo: Record<string, string | number>;
  private cache = new Map<string, CacheEntry<unknown>>();
  private visitorBootstrapped = false;
  private h5Uuid = crypto.randomUUID();

  constructor() {
    const [osVer, buildId] = pick([
      ['11', 'RP1A.200720.011'],
      ['12', 'S1B.220414.015'],
      ['13', 'TQ2A.230405.003'],
    ]);
    const [model, brand] = pick([
      ['23078RKD5C', 'Redmi'],
      ['2201117TY', 'Redmi'],
      ['22101316G', 'Redmi'],
      ['M2012K11AG', 'Redmi'],
    ]);
    this.deviceInfo = {
      package_name: 'com.community.oneroom',
      version_name: '4.0.03.0930.03',
      version_code: 50020132,
      os: 'android',
      os_version: osVer,
      install_ch: 'ps',
      device_id: randomHex(32),
      install_store: 'ps',
      gaid: `${randomHex(8)}-${randomHex(4)}-${randomHex(4)}-${randomHex(4)}-${randomHex(12)}`,
      brand,
      model,
      system_language: 'en',
      net: 'NETWORK_WIFI',
      region: 'PH',
      timezone: 'Asia/Manila',
      sp_code: '51502',
      'X-Play-Mode': '2',
      _build_id: buildId,
    };
  }

  private getCached<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  private setCached<T>(key: string, value: T, ttlMs: number): T {
    this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
    if (this.cache.size > 250) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    return value;
  }

  private buildHeaders(baseUrl: string, ts: number, extra?: Record<string, string>): Record<string, string> {
    const buildTag = generateXClientBuild(ts);
    const publicInfo: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(this.deviceInfo)) {
      if (!k.startsWith('_')) publicInfo[k] = v;
    }
    publicInfo['X-Client-Build'] = buildTag;

    const ua = `com.community.oneroom/${this.deviceInfo.version_code} (Linux; U; Android ${this.deviceInfo.os_version}; en_US; ${this.deviceInfo.model}; Build/${this.deviceInfo._build_id}; Cronet/135.0.7012.3)`;
    const headers: Record<string, string> = {
      'User-Agent': ua,
      Accept: 'application/json',
      'Content-Type': 'application/json;charset=UTF-8',
      'X-M-Version': String(this.deviceInfo.version_name),
      Referer: `${baseUrl}/`,
      'X-Sign-Version': '2.0',
      'X-Client-Token': generateClientToken(),
      'X-Client-Build': buildTag,
      'X-Client-Info': JSON.stringify(publicInfo),
      'X-Client-Status': '0',
      'X-Play-Mode': '2',
      'X-Forwarded-For': this.spoofedIp,
      appid: '4U01pxRu278GqCZKY9',
      region: 'PH',
      lang: 'en',
      os: 'android',
      'X-Timestamp': String(ts),
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (this.userId) {
      headers['X-User-Id'] = this.userId;
    }
    if (extra) {
      Object.assign(headers, extra);
    }
    return headers;
  }

  private async sendToHost(
    baseUrl: string,
    method: 'GET' | 'POST',
    endpoint: string,
    params: Record<string, string | number | undefined>,
    bodyStr: string,
    timeoutMs: number,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    const parsedBase = new URL(baseUrl);
    const reqParams = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v) !== '') {
        reqParams.set(k, String(v));
      }
    }
    if (!reqParams.has('host')) {
      reqParams.set('host', parsedBase.hostname);
    }

    const run = async (path: string) => {
      const ts = Date.now();
      const sortedEntries = Array.from(reqParams.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      const query = sortedEntries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
      const sigQuery = sortedEntries.map(([k, v]) => `${k}=${v}`).join('&');
      const url = `${baseUrl}${path}?${query}`;
      const sigUrl = `${baseUrl}${path}?${sigQuery}`;
      const headers = this.buildHeaders(baseUrl, ts, extraHeaders);
      headers.Host = parsedBase.hostname;
      headers['x-tr-signature'] = generateTrSignature(method, sigUrl, bodyStr, ts);
      if (bodyStr && method === 'POST') {
        headers['Content-Length'] = String(Buffer.byteLength(bodyStr, 'utf-8'));
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(url, {
          method,
          headers,
          body: method === 'POST' ? bodyStr : undefined,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await run(endpoint);
    if (res.status === 404) {
      const altEndpoint = endpoint.includes('/wefeed-mobile-bff')
        ? endpoint.replace('/wefeed-mobile-bff', '')
        : `/wefeed-mobile-bff${endpoint}`;
      if (altEndpoint && altEndpoint !== endpoint) {
        res = await run(altEndpoint);
      }
    }
    return res;
  }

  public getActiveHost(): string {
    return HOST_POOL[this.activeHostIdx] || HOST_POOL[0];
  }

  public getHostCount(): number {
    return HOST_POOL.length;
  }

  private async request(
    method: 'GET' | 'POST',
    endpoint: string,
    options: {
      params?: Record<string, string | number | undefined>;
      data?: Record<string, unknown>;
      headers?: Record<string, string>;
      timeoutMs?: number;
    } = {},
  ): Promise<{ json: any; host: string }> {
    const bodyStr = options.data ? JSON.stringify(options.data) : '';
    const timeoutMs = options.timeoutMs ?? 8000;
    const startIdx = this.activeHostIdx;
    let lastError: unknown = null;

    for (let offset = 0; offset < HOST_POOL.length; offset++) {
      const idx = (startIdx + offset) % HOST_POOL.length;
      const baseUrl = HOST_POOL[idx];
      try {
        const res = await this.sendToHost(
          baseUrl,
          method,
          endpoint,
          options.params || {},
          bodyStr,
          timeoutMs,
          options.headers,
        );

        const xUser = res.headers.get('x-user');
        if (xUser) {
          try {
            const parsed = JSON.parse(xUser);
            if (parsed.token) this.token = String(parsed.token);
            if (parsed.userId || parsed.uid) this.userId = String(parsed.userId || parsed.uid);
          } catch {
            // ignore malformed x-user
          }
        }

        if (RETRY_STATUS_CODES.has(res.status) || res.status === 404) {
          lastError = new Error(`Host ${baseUrl} returned HTTP ${res.status}`);
          continue;
        }

        const text = await res.text();
        if (!text.trim()) {
          lastError = new Error(`Empty response from ${baseUrl}`);
          continue;
        }

        const json = JSON.parse(text);
        this.activeHostIdx = idx;
        return { json, host: new URL(baseUrl).hostname };
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('All MovieBox mirror hosts are currently unreachable.');
  }

  private async ensureGuestSession(): Promise<void> {
    if (this.visitorBootstrapped && this.token) return;
    this.visitorBootstrapped = true;
    try {
      const { json } = await this.request('POST', '/wefeed-mobile-bff/user-api/visitor-login', {
        data: {},
        timeoutMs: 5000,
      });
      const data = json?.data;
      if (data?.token) this.token = String(data.token);
      if (data?.userId || data?.uid) this.userId = String(data.userId || data.uid);
    } catch {
      // Proceed anonymously; many endpoints respond without visitor-login
    }
  }

  private async discoverH5Domain(): Promise<string> {
    const cacheKey = 'h5:domain';
    const hit = this.getCached<string>(cacheKey);
    if (hit) return hit;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${H5_API_BASE}/wefeed-h5api-bff/media-player/get-domain`, {
        headers: {
          'User-Agent': H5_USER_AGENT,
          'X-Client-Type': 'h5',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: string };
        const raw = typeof body?.data === 'string' ? body.data.trim().replace(/\/+$/, '') : '';
        if (raw && validateExternalUrlSyntax(raw)) {
          return this.setCached(cacheKey, raw, 10 * 60_000);
        }
      }
    } catch {
      // Fallback to default H5 play domain
    } finally {
      clearTimeout(timer);
    }
    return this.setCached(cacheKey, H5_FALLBACK_DOMAIN, 2 * 60_000);
  }

  private async getH5DetailMeta(
    subjectId: string,
    domain: string,
  ): Promise<{ detailPath: string; subjectType?: number; durationSec?: number }> {
    const cacheKey = `h5:detail:${subjectId}`;
    const hit = this.getCached<{ detailPath: string; subjectType?: number; durationSec?: number }>(cacheKey);
    if (hit) return hit;

    const headers: Record<string, string> = {
      'User-Agent': H5_USER_AGENT,
      Accept: 'application/json',
      'x-request-lang': 'en',
      'X-No-High-Risk-Restrict': '0',
      'x-fetc-url': H5_FETCH_TOKEN,
    };

    for (const host of [H5_API_BASE, domain]) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(
          `${host}/wefeed-h5api-bff/detail?subjectId=${encodeURIComponent(subjectId)}`,
          { headers, signal: controller.signal },
        );
        if (!res.ok) continue;
        const json = (await res.json()) as Record<string, any>;
        const sub = json?.data?.subject;
        const detailPath = typeof sub?.detailPath === 'string' ? sub.detailPath.trim() : '';
        if (detailPath) {
          const subjectType = Number(sub?.subjectType || 0) || undefined;
          const durationSec = Number(sub?.durationSeconds || sub?.duration || 0) || undefined;
          return this.setCached(cacheKey, { detailPath, subjectType, durationSec }, 15 * 60_000);
        }
      } catch {
        // try next host
      } finally {
        clearTimeout(timer);
      }
    }

    return { detailPath: '' };
  }

  private async fetchH5PlayAndCaptions(
    subjectId: string,
    isMovieHint: boolean,
    season: number,
    episode: number,
    detailData: Record<string, any>,
  ): Promise<{
    streams: Array<{
      url: string;
      quality: string;
      codec: string;
      cookie: string;
      id: string;
      durationSec?: number;
      referer?: string;
    }>;
    captions: Array<Record<string, any>>;
    durationSec?: number;
  }> {
    try {
      const domain = await this.discoverH5Domain();
      let detailPath =
        typeof detailData?.detailPath === 'string' ? detailData.detailPath.trim() : '';
      let h5SubjectType: number | undefined;
      let h5DurationSec: number | undefined;

      if (!detailPath) {
        const meta = await this.getH5DetailMeta(subjectId, domain);
        detailPath = meta.detailPath;
        h5SubjectType = meta.subjectType;
        h5DurationSec = meta.durationSec;
      }

      if (!detailPath) {
        return { streams: [], captions: [] };
      }

      const resolvedIsMovie = h5SubjectType ? h5SubjectType === 1 : isMovieHint;
      const se = resolvedIsMovie ? 0 : Math.max(1, season);
      const ep = resolvedIsMovie ? 0 : Math.max(1, episode);

      const callPlay = async (qSe: number, qEp: number) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const playUrl = `${domain}/wefeed-h5api-bff/subject/play?subjectId=${encodeURIComponent(subjectId)}&se=${qSe}&ep=${qEp}&detailPath=${encodeURIComponent(detailPath)}`;
          const res = await fetch(playUrl, {
            headers: {
              Accept: 'application/json',
              Referer: `${domain}/spa/videoPlayPage/movies/${detailPath}`,
              'x-client-info': '{"timezone":"Asia/Manila"}',
              Cookie: `uuid=${this.h5Uuid}`,
              'User-Agent': H5_USER_AGENT,
              'x-request-lang': 'en',
              'X-No-High-Risk-Restrict': '0',
              'x-fetc-url': H5_FETCH_TOKEN,
            },
            signal: controller.signal,
          });
          if (!res.ok) return null;
          return (await res.json()) as Record<string, any>;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      const callDownload = async (qSe: number, qEp: number) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const dlUrl = `${domain}/wefeed-h5api-bff/subject/download?subjectId=${encodeURIComponent(subjectId)}&se=${qSe}&ep=${qEp}&detailPath=${encodeURIComponent(detailPath)}`;
          const res = await fetch(dlUrl, {
            headers: {
              Accept: 'application/json',
              Referer: `${domain}/spa/videoPlayPage/movies/${detailPath}`,
              'x-client-info': '{"timezone":"Asia/Manila"}',
              Cookie: `uuid=${this.h5Uuid}`,
              'User-Agent': H5_USER_AGENT,
              'x-request-lang': 'en',
              'X-No-High-Risk-Restrict': '0',
              'x-fetc-url': H5_FETCH_TOKEN,
            },
            signal: controller.signal,
          });
          if (!res.ok) return null;
          return (await res.json()) as Record<string, any>;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      const [playFirst, dlFirst] = await Promise.all([callPlay(se, ep), callDownload(se, ep)]);
      let rawList: any[] = Array.isArray(playFirst?.data?.streams) ? playFirst.data.streams : [];
      let dlList: any[] = Array.isArray(dlFirst?.data?.downloads) ? dlFirst.data.downloads : [];
      if (rawList.length === 0 && dlList.length === 0 && se === 0 && ep === 0) {
        const fallbackSe = Math.max(1, season);
        const fallbackEp = Math.max(1, episode);
        const [playRetry, dlRetry] = await Promise.all([
          callPlay(fallbackSe, fallbackEp),
          callDownload(fallbackSe, fallbackEp),
        ]);
        rawList = Array.isArray(playRetry?.data?.streams) ? playRetry.data.streams : [];
        dlList = Array.isArray(dlRetry?.data?.downloads) ? dlRetry.data.downloads : [];
      }

      const streams: Array<{
        url: string;
        quality: string;
        codec: string;
        cookie: string;
        id: string;
        durationSec?: number;
        referer?: string;
      }> = [];

      for (const st of [...rawList, ...dlList]) {
        if (!st || typeof st !== 'object' || st.vipLocked) continue;
        const url = String(st.url || '').trim();
        if (!url || !validateExternalUrlSyntax(url) || isTrapUrl(url)) continue;
        const rawQuality = st.resolutions
          ? `${st.resolutions}`
          : st.resolution
            ? `${st.resolution}`
            : String(st.quality || 'Auto');
        const dur = Number(st.duration || 0) || h5DurationSec || undefined;
        streams.push({
          url,
          quality: normalizeStreamQuality(rawQuality, url),
          codec: String(st.codecName || st.codec || st.format || ''),
          cookie: String(st.signCookie || ''),
          id: String(st.id || ''),
          durationSec: dur && dur > 0 ? dur : undefined,
          referer: `${domain}/`,
        });
      }

      const captions: Array<Record<string, any>> = [];
      const primaryStreamId = streams[0]?.id;
      if (primaryStreamId) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const capUrl = `${domain}/wefeed-h5api-bff/subject/caption?subjectId=${encodeURIComponent(subjectId)}&id=${encodeURIComponent(primaryStreamId)}&detailPath=${encodeURIComponent(detailPath)}`;
          const capRes = await fetch(capUrl, {
            headers: {
              Accept: 'application/json',
              Referer: `${domain}/spa/videoPlayPage/movies/${detailPath}`,
              'x-client-info': '{"timezone":"Asia/Manila"}',
              Cookie: `uuid=${this.h5Uuid}`,
              'User-Agent': H5_USER_AGENT,
              'x-request-lang': 'en',
              'X-No-High-Risk-Restrict': '0',
            },
            signal: controller.signal,
          });
          if (capRes.ok) {
            const capJson = (await capRes.json()) as Record<string, any>;
            const list = capJson?.data?.captions || capJson?.data?.subtitles || [];
            if (Array.isArray(list)) {
              for (const cap of list) {
                if (cap && typeof cap === 'object') {
                  captions.push({ ...cap, _resourceId: primaryStreamId });
                }
              }
            }
          }
        } catch {
          // optional captions failure must not fail stream resolution
        } finally {
          clearTimeout(timer);
        }
      }

      return { streams, captions, durationSec: h5DurationSec };
    } catch {
      return { streams: [], captions: [] };
    }
  }

  private async fetchRankingPage(
    tabId: number,
    categoryType: string,
    page: number,
    perPage = 30,
  ): Promise<{ items: MediaItem[]; hasMore: boolean; host: string }> {
    const { json, host } = await this.request('GET', '/wefeed-mobile-bff/tab/ranking-list', {
      params: { tabId, categoryType, page, perPage },
    });
    const raw = extractItems(json?.data?.subjects || json?.data || json);
    const items = dedupeMedia(
      raw
        .map(mapMediaItem)
        .filter((item): item is MediaItem => item !== null && isNonIndianTitle(item)),
    );
    const hasMore = Boolean(json?.data?.pager?.hasMore) && items.length > 0;
    return { items, hasMore, host };
  }

  private async fetchTabOperatingItems(tabId: number): Promise<{ items: MediaItem[]; host: string }> {
    const cacheKey = `tabop:${tabId}`;
    const hit = this.getCached<{ items: MediaItem[]; host: string }>(cacheKey);
    if (hit) return hit;

    const { json, host } = await this.request('GET', '/wefeed-mobile-bff/tab-operating', {
      params: { tabId, page: 1, pageSize: 50 },
    });
    const sections = Array.isArray(json?.data?.items) ? json.data.items : [];
    const collected: Array<Record<string, any>> = [];
    for (const sec of sections) {
      const title = String(sec?.title || '').toLowerCase();
      if (
        title.includes('18+') ||
        title.includes('porn') ||
        title.includes('hentai') ||
        title.includes('music') ||
        title.includes('adults only')
      ) {
        continue;
      }
      const list = sec?.subjects || sec?.items || sec?.banner?.items || [];
      if (Array.isArray(list)) collected.push(...list);
    }
    if (collected.length === 0) {
      collected.push(...extractItems(json?.data || json));
    }
    const items = dedupeMedia(
      collected
        .map(mapMediaItem)
        .filter((item): item is MediaItem => item !== null && isNonIndianTitle(item)),
    );
    return this.setCached(cacheKey, { items, host }, 5 * 60_000);
  }

  public async getFeed(
    category = 'trending',
    page = 1,
  ): Promise<{ items: MediaItem[]; host: string; hasMore: boolean }> {
    const safePage = Math.max(1, page);
    const cacheKey = `feed:${category}:${safePage}`;
    const hit = this.getCached<{ items: MediaItem[]; host: string; hasMore: boolean }>(cacheKey);
    if (hit) return hit;

    await this.ensureGuestSession();

    const interleave = (groups: MediaItem[][]): MediaItem[] => {
      const out: MediaItem[] = [];
      const maxLen = Math.max(0, ...groups.map((g) => g.length));
      for (let i = 0; i < maxLen; i++) {
        for (const g of groups) {
          if (g[i]) out.push(g[i]);
        }
      }
      return dedupeMedia(out);
    };

    type SourceSpec =
      | { kind: 'rank'; tabId: number; categoryType: string; perPage?: number }
      | { kind: 'tabop'; tabId: number };

    const specsByCategory: Record<string, SourceSpec[]> = {
      trending: [
        { kind: 'rank', tabId: 2, categoryType: '997144265920760504', perPage: 24 }, // Popular Movies
        { kind: 'rank', tabId: 5, categoryType: '1232643093049001320', perPage: 24 }, // Popular TV
        { kind: 'rank', tabId: 5, categoryType: '4380734070238626200', perPage: 16 }, // K-Drama
        { kind: 'tabop', tabId: 1 },
      ],
      all: [
        { kind: 'rank', tabId: 2, categoryType: '997144265920760504', perPage: 24 },
        { kind: 'rank', tabId: 5, categoryType: '1232643093049001320', perPage: 24 },
        { kind: 'rank', tabId: 8, categoryType: '1513079728666723416', perPage: 16 },
      ],
      movie: [
        { kind: 'rank', tabId: 2, categoryType: '997144265920760504', perPage: 30 }, // Popular Movies
        { kind: 'rank', tabId: 2, categoryType: '8049887023940913872', perPage: 20 }, // BoxOffice TOP200
        { kind: 'tabop', tabId: 2 },
      ],
      tv: [
        { kind: 'rank', tabId: 5, categoryType: '1232643093049001320', perPage: 30 }, // Popular TV
        { kind: 'rank', tabId: 5, categoryType: '6159907949583500480', perPage: 20 }, // TV TOP100
        { kind: 'tabop', tabId: 5 },
      ],
      kdrama: [
        { kind: 'rank', tabId: 5, categoryType: '4380734070238626200', perPage: 30 }, // K-Drama
        { kind: 'rank', tabId: 5, categoryType: '173752404280836544', perPage: 18 }, // C-Drama
        { kind: 'rank', tabId: 5, categoryType: '1164329479448281992', perPage: 15 }, // Thai-Drama
      ],
      anime: [
        { kind: 'rank', tabId: 8, categoryType: '1513079728666723416', perPage: 30 }, // Anime TOP100
        { kind: 'tabop', tabId: 8 },
      ],
      action: [
        { kind: 'rank', tabId: 2, categoryType: '7269188813871016696', perPage: 30 }, // Action Movies
        { kind: 'rank', tabId: 5, categoryType: '6978603205429526968', perPage: 20 }, // Action TV
      ],
      horror: [
        { kind: 'rank', tabId: 2, categoryType: '8614980535946986176', perPage: 36 }, // Horror Movies
      ],
      comedy: [
        { kind: 'rank', tabId: 2, categoryType: '8599868521717400352', perPage: 28 }, // Comedy Movies
        { kind: 'rank', tabId: 5, categoryType: '8785384881686725944', perPage: 18 }, // Comedy TV
      ],
      romance: [
        { kind: 'rank', tabId: 2, categoryType: '9139789616411735224', perPage: 28 }, // Romance Movies
        { kind: 'rank', tabId: 5, categoryType: '2389813900859556536', perPage: 18 }, // Romance TV
      ],
      top: [
        { kind: 'rank', tabId: 2, categoryType: '6831003342882626360', perPage: 28 }, // IMDB TOP250
        { kind: 'rank', tabId: 2, categoryType: '8049887023940913872', perPage: 24 }, // BoxOffice TOP200
      ],
    };

    if (category === 'aireels') {
      const pageSize = 36;
      const poolCacheKey = 'aireels:pool:v2';
      let pool = this.getCached<{ items: MediaItem[]; host: string }>(poolCacheKey);

      if (!pool) {
        const fetchOperatingSection = async (tabId: number, matchTitle: string): Promise<MediaItem[]> => {
          try {
            const { json } = await this.request('GET', '/wefeed-mobile-bff/tab-operating', {
              params: { tabId, page: 1, pageSize: 50 },
              timeoutMs: 6500,
            });
            const sections = Array.isArray(json?.data?.items) ? json.data.items : [];
            const out: MediaItem[] = [];
            for (const sec of sections) {
              const secTitle = String(sec?.title || '').toLowerCase();
              if (!secTitle.includes(matchTitle.toLowerCase())) continue;
              const list = sec?.subjects || sec?.items || sec?.banner?.items || [];
              if (Array.isArray(list)) {
                for (const rawEntry of list) {
                  const mapped = mapMediaItem(rawEntry);
                  if (mapped && isPureAiReel(mapped)) out.push(mapped);
                }
              }
            }
            return dedupeMedia(out);
          } catch {
            return [];
          }
        };

        const searchAiItems = async (
          keyword: string,
          subjectType: number,
          pageNum: number,
        ): Promise<{ items: MediaItem[]; host: string }> => {
          try {
            const { json, host } = await this.request('POST', '/wefeed-mobile-bff/subject-api/search', {
              data: { keyword, page: pageNum, perPage: 20, subjectType },
              timeoutMs: 6500,
            });
            const raw = extractItems(json?.data || json);
            const allowedRaw = raw.filter((entry) => {
              const node = entry.subject && typeof entry.subject === 'object' ? entry.subject : entry;
              const st = Number(node.subjectType || node.type || node.subject_type || 0);
              return st === 1 || st === 2 || st === 7 || st === 0;
            });
            const items = dedupeMedia(
              allowedRaw
                .map(mapMediaItem)
                .filter((item): item is MediaItem => item !== null && isPureAiReel(item)),
            );
            return { items, host };
          } catch {
            return { items: [], host: new URL(this.getActiveHost()).hostname };
          }
        };

        const [
          sec7Res,
          sec9Res,
          adultKwResults,
          shortAiResults,
          filmSeriesResults,
        ] = await Promise.all([
          fetchOperatingSection(7, 'adults only'),
          fetchOperatingSection(9, 'late-night'),
          Promise.allSettled([
            searchAiItems('secretary', 7, 1),
            searchAiItems('adult', 7, 1),
            searchAiItems('18+', 7, 1),
            searchAiItems('cyberpunk', 7, 1),
          ]),
          Promise.allSettled([
            searchAiItems('ai', 7, 1),
            searchAiItems('ai', 7, 2),
            searchAiItems('ai', 7, 3),
            searchAiItems('ai', 7, 4),
            searchAiItems('ai generated', 7, 1),
            searchAiItems('ai wife', 7, 1),
            searchAiItems('ai boyfriend', 7, 1),
            searchAiItems('ai girlfriend', 7, 1),
            searchAiItems('ai漫剧', 7, 1),
          ]),
          Promise.allSettled([
            searchAiItems('ai', 1, 1),
            searchAiItems('ai', 1, 2),
            searchAiItems('ai', 1, 3),
            searchAiItems('ai', 2, 1),
            searchAiItems('ai', 2, 2),
            searchAiItems('a.i.', 0, 1),
            searchAiItems('artificial intelligence', 0, 1),
          ]),
        ]);

        let activeHost = new URL(this.getActiveHost()).hostname;

        const adultGroupItems: MediaItem[] = [...sec7Res, ...sec9Res];
        for (const res of adultKwResults) {
          if (res.status === 'fulfilled') {
            activeHost = res.value.host || activeHost;
            for (const item of res.value.items) {
              if ((item.genre || '').toLowerCase() === 'aiadult') {
                adultGroupItems.push(item);
              }
            }
          }
        }

        const shortAiItems: MediaItem[] = [];
        for (const res of shortAiResults) {
          if (res.status === 'fulfilled') {
            activeHost = res.value.host || activeHost;
            shortAiItems.push(...res.value.items);
          }
        }

        const filmSeriesItems: MediaItem[] = [];
        for (const res of filmSeriesResults) {
          if (res.status === 'fulfilled') {
            activeHost = res.value.host || activeHost;
            filmSeriesItems.push(...res.value.items);
          }
        }

        const adultPool = sortByYearDesc(dedupeMedia(adultGroupItems));
        const shortPool = sortByYearDesc(dedupeMedia(shortAiItems));
        const filmPool = sortByYearDesc(dedupeMedia(filmSeriesItems));

        // Interleave newest 2026+ AiAdult, ShortTV AI Reels, and AI movies/anime
        const ordered: MediaItem[] = [];
        let aiIdx = 0;
        let shortIdx = 0;
        let filmIdx = 0;
        while (aiIdx < adultPool.length || shortIdx < shortPool.length || filmIdx < filmPool.length) {
          if (aiIdx < adultPool.length) ordered.push(adultPool[aiIdx++]);
          if (shortIdx < shortPool.length) ordered.push(shortPool[shortIdx++]);
          if (shortIdx < shortPool.length) ordered.push(shortPool[shortIdx++]);
          if (filmIdx < filmPool.length) ordered.push(filmPool[filmIdx++]);
        }

        const dedupedPool = dedupeMedia(ordered);
        if (dedupedPool.length > 0) {
          pool = this.setCached(poolCacheKey, { items: dedupedPool, host: activeHost }, 5 * 60_000);
        }
      }

      if (pool && pool.items.length > 0) {
        const start = (safePage - 1) * pageSize;
        const pageItems = pool.items.slice(start, start + pageSize);
        const hasMore = start + pageSize < pool.items.length;
        return this.setCached(
          cacheKey,
          { items: pageItems, host: pool.host, hasMore },
          3 * 60_000,
        );
      }
    }

    const specs = specsByCategory[category] || specsByCategory.trending;
    const settled = await Promise.allSettled(
      specs.map(async (spec) => {
        if (spec.kind === 'rank') {
          return this.fetchRankingPage(spec.tabId, spec.categoryType, safePage, spec.perPage ?? 30);
        }
        const tabop = await this.fetchTabOperatingItems(spec.tabId);
        const sliceSize = 24;
        const start = (safePage - 1) * sliceSize;
        const slice = tabop.items.slice(start, start + sliceSize);
        return {
          items: slice,
          hasMore: tabop.items.length > start + sliceSize,
          host: tabop.host,
        };
      }),
    );

    const groups: MediaItem[][] = [];
    let hasMore = false;
    let activeHost = new URL(this.getActiveHost()).hostname;

    for (const res of settled) {
      if (res.status === 'fulfilled') {
        activeHost = res.value.host || activeHost;
        if (res.value.items.length > 0) {
          groups.push(res.value.items);
        }
        if (res.value.hasMore) {
          hasMore = true;
        }
      }
    }

    const combined = sortByYearDesc(
      interleave(groups).filter((item) => matchesFeedCategory(item, category)),
    );
    if (combined.length > 0) {
      return this.setCached(
        cacheKey,
        { items: combined.slice(0, 48), host: activeHost, hasMore },
        3 * 60_000,
      );
    }

    // Legacy fallback if primary endpoints fail
    const { json, host } = await this.request('POST', '/wefeed-mobile-bff/subject-api/daily-movie-rec', {
      data: { page: safePage, perPage: 30 },
    });
    const raw = extractItems(json?.data || json);
    const items = sortByYearDesc(
      dedupeMedia(
        raw
          .map(mapMediaItem)
          .filter((item): item is MediaItem => item !== null && isNonIndianTitle(item)),
      ),
    );
    return this.setCached(cacheKey, { items, host, hasMore: items.length >= 20 }, 3 * 60_000);
  }

  private isSafeTitle(item: MediaItem): boolean {
    if (!isNonIndianTitle(item)) return false;
    const text = `${item.title} ${item.genre || ''}`.toLowerCase();
    const blocked: string[] = [];
    return !blocked.some((kw) => text.includes(kw));
  }

  public async search(
    query: string,
    page = 1,
    subjectType = 0,
    adultFilter: SearchAdultFilter = 'all',
  ): Promise<{ items: MediaItem[]; host: string; hasMore: boolean; totalCount: number }> {
    const rawQuery = query.trim();
    const q =
      rawQuery ||
      (adultFilter === 'hentai' ? 'hentai' : adultFilter === 'porn' ? 'porn' : '');
    if (!q) {
      return { items: [], host: new URL(this.getActiveHost()).hostname, hasMore: false, totalCount: 0 };
    }

    const safePage = Math.max(1, page);
    const normalizedQuery = q.toLowerCase();
    if (
      adultFilter === 'all' &&
      (normalizedQuery === 'ai reels' || normalizedQuery === 'ai reel' || normalizedQuery === 'aireels')
    ) {
      const feed = await this.getFeed('aireels', safePage);
      return {
        items: feed.items,
        host: feed.host,
        hasMore: feed.hasMore,
        totalCount: feed.items.length,
      };
    }

    const cacheKey = `search:${normalizedQuery}:${safePage}:${subjectType}:${adultFilter}`;
    const hit = this.getCached<{
      items: MediaItem[];
      host: string;
      hasMore: boolean;
      totalCount: number;
    }>(cacheKey);
    if (hit) return hit;

    await this.ensureGuestSession();

    const baseUpstreamPage = (safePage - 1) * 5 + 1;
    const upstreamPages = [
      baseUpstreamPage,
      baseUpstreamPage + 1,
      baseUpstreamPage + 2,
      baseUpstreamPage + 3,
      baseUpstreamPage + 4,
    ];

    const calls: Array<Promise<{ json: any; host: string }>> = upstreamPages.map((p) =>
      this.request('POST', '/wefeed-mobile-bff/subject-api/search', {
        data: { keyword: q, page: p, perPage: 20, subjectType },
      }),
    );

    // On first page of "All" search, explicitly pull Movies (1) & Series (2) so music/sports/clip noise never crowds out real titles
    if (safePage === 1 && subjectType === 0) {
      calls.unshift(
        this.request('POST', '/wefeed-mobile-bff/subject-api/search', {
          data: { keyword: q, page: 1, perPage: 20, subjectType: 1 },
        }),
        this.request('POST', '/wefeed-mobile-bff/subject-api/search', {
          data: { keyword: q, page: 2, perPage: 20, subjectType: 1 },
        }),
        this.request('POST', '/wefeed-mobile-bff/subject-api/search', {
          data: { keyword: q, page: 1, perPage: 20, subjectType: 2 },
        }),
      );
      if (adultFilter === 'hentai' && !HENTAI_QUERY_RE.test(q)) {
        calls.push(
          this.request('POST', '/wefeed-mobile-bff/subject-api/search', {
            data: { keyword: `${q} hentai`, page: 1, perPage: 20, subjectType: 0 },
          }),
        );
      } else if (adultFilter === 'porn') {
        calls.push(
          this.request('POST', '/wefeed-mobile-bff/subject-api/search', {
            data: { keyword: q, page: 1, perPage: 20, subjectType: 7 },
          }),
        );
        if (!PORN_QUERY_RE.test(q)) {
          calls.push(
            this.request('POST', '/wefeed-mobile-bff/subject-api/search', {
              data: { keyword: `${q} porn`, page: 1, perPage: 20, subjectType: 0 },
            }),
          );
        }
      }
    }

    const settled = await Promise.allSettled(calls);
    const collected: MediaItem[] = [];
    let activeHost = new URL(this.getActiveHost()).hostname;
    let totalCount = 0;
    let anyHasMore = false;

    for (const res of settled) {
      if (res.status !== 'fulfilled') continue;
      const { json, host } = res.value;
      activeHost = host || activeHost;
      const data = json?.data || json;
      const pager = data?.pager;
      if (pager) {
        const tc = Number(pager.totalCount || 0);
        if (tc > totalCount) totalCount = tc;
        if (pager.hasMore) anyHasMore = true;
      }
      const raw = extractItems(data);
      for (const entry of raw) {
        const node = entry.subject && typeof entry.subject === 'object' ? entry.subject : entry;
        const rawSt = Number(node.subjectType || node.type || node.subject_type || 0);
        // Filter out non-movie/series/short upstream types (audiobook=4, kids=5, music=6, clips/games=8, sports=9, recipes=10)
        if (subjectType === 0 && rawSt !== 0 && rawSt !== 1 && rawSt !== 2 && rawSt !== 7) {
          continue;
        }
        const mapped = mapMediaItem(entry);
        if (mapped && this.isSafeTitle(mapped)) {
          collected.push(mapped);
        }
      }
    }

    const ranked = rankSearchResults(collected, q);
    const items = filterSearchItemsForMode(ranked, q, adultFilter);
    const hasMore = anyHasMore && items.length > 0 && baseUpstreamPage + 4 < 100;
    const resolvedTotal =
      adultFilter === 'all'
        ? totalCount || items.length
        : hasMore
          ? Math.max(items.length, totalCount)
          : items.length;

    return this.setCached(
      cacheKey,
      { items, host: activeHost, hasMore, totalCount: resolvedTotal },
      2 * 60_000,
    );
  }

  public async getSearchRank(): Promise<{ items: MediaItem[]; host: string }> {
    const cacheKey = 'search-rank';
    const hit = this.getCached<{ items: MediaItem[]; host: string }>(cacheKey);
    if (hit) return hit;

    await this.ensureGuestSession();
    try {
      const { json, host } = await this.request('GET', '/wefeed-mobile-bff/subject-api/search-rank', {});
      const data = json?.data || {};
      const movies = Array.isArray(data.movie) ? data.movie : [];
      const tv = Array.isArray(data.tv) ? data.tv : [];
      const interleaved: Array<Record<string, any>> = [];
      const max = Math.max(movies.length, tv.length);
      for (let i = 0; i < max; i++) {
        if (movies[i]) interleaved.push(movies[i]);
        if (tv[i]) interleaved.push(tv[i]);
      }
      const items = dedupeMedia(
        interleaved
          .map(mapMediaItem)
          .filter((item): item is MediaItem => item !== null && this.isSafeTitle(item)),
      ).slice(0, 24);
      return this.setCached(cacheKey, { items, host }, 5 * 60_000);
    } catch {
      return { items: [], host: new URL(this.getActiveHost()).hostname };
    }
  }

  public async getDetail(subjectId: string): Promise<MediaDetail> {
    const cacheKey = `detail:${subjectId}`;
    const hit = this.getCached<MediaDetail>(cacheKey);
    if (hit) return hit;

    await this.ensureGuestSession();

    const [detailSettled, seasonsSettled] = await Promise.allSettled([
      this.request('GET', '/wefeed-mobile-bff/subject-api/get', {
        params: { subjectId },
      }),
      this.request('GET', '/wefeed-mobile-bff/subject-api/season-info', {
        params: { subjectId },
      }),
    ]);

    const detailData =
      detailSettled.status === 'fulfilled'
        ? detailSettled.value.json?.data?.subject || detailSettled.value.json?.data || {}
        : {};

    const mapped = mapMediaItem({ ...detailData, subjectId }) || {
      id: subjectId,
      title: 'Selected Title',
      poster: '',
      year: '',
      score: '',
      subjectType: 1 as const,
      description: '',
    };

    const seasonsData =
      seasonsSettled.status === 'fulfilled' ? seasonsSettled.value.json?.data || {} : {};
    const rawSeasons = seasonsData.seasons || seasonsData.seasonList || seasonsData.list || [];
    const seasons: MediaSeason[] = [];

    if (Array.isArray(rawSeasons)) {
      for (const sRaw of rawSeasons) {
        if (!sRaw || typeof sRaw !== 'object') continue;
        const seasonNumber = Number(sRaw.se || sRaw.seasonNumber || 1) || 1;
        const episodes: Array<{ episodeNumber: number; title: string; id: string }> = [];

        for (const key of ['allEp', 'epList', 'episodeList', 'episodes', 'list', 'items']) {
          const pool = sRaw[key];
          if (!pool) continue;
          if (typeof pool === 'string') {
            for (const part of pool.split(',')) {
              const num = Number(part.trim());
              if (num > 0) {
                episodes.push({
                  episodeNumber: num,
                  title: `Episode ${num}`,
                  id: `${subjectId}_${seasonNumber}_${num}`,
                });
              }
            }
          } else if (Array.isArray(pool)) {
            for (const ep of pool) {
              const num =
                typeof ep === 'object' && ep !== null
                  ? Number(ep.ep || ep.episodeNumber || ep.episode_number || 0)
                  : Number(ep || 0);
              if (num > 0) {
                episodes.push({
                  episodeNumber: num,
                  title:
                    (typeof ep === 'object' && ep?.title) || `Episode ${num}`,
                  id: `${subjectId}_${seasonNumber}_${num}`,
                });
              }
            }
          }
          if (episodes.length) break;
        }

        if (!episodes.length) {
          const maxEp = Number(sRaw.maxEp || sRaw.max_ep || 0);
          for (let i = 1; i <= Math.min(maxEp, 100); i++) {
            episodes.push({
              episodeNumber: i,
              title: `Episode ${i}`,
              id: `${subjectId}_${seasonNumber}_${i}`,
            });
          }
        }

        if (episodes.length) {
          seasons.push({ seasonNumber, episodes });
        }
      }
    }

    const staff = Array.isArray(detailData.staffList) ? detailData.staffList : [];
    const actors = staff.slice(0, 10).map((a: Record<string, any>) => ({
      name: String(a.name || a.actorName || 'Cast'),
      role: String(a.character || a.role || 'Cast'),
      avatar: safePosterUrl(a.avatarUrl || a.avatar || ''),
    }));

    const result: MediaDetail = {
      ...mapped,
      subjectType: seasons.length > 0 ? 2 : mapped.subjectType,
      seasons,
      actors,
    };
    return this.setCached(cacheKey, result, 5 * 60_000);
  }

  public async getStreamBundle(
    subjectId: string,
    season = 1,
    episode = 1,
  ): Promise<StreamBundle> {
    await this.ensureGuestSession();

    const playHeaders = {
      'User-Agent': 'MovieBox/4.0.02 (Android 14; Pixel 6)',
      'X-M-Version': '4.0.02',
    };
    const subHeaders = {
      'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 13; SM-S918B Build/TP1A.220624.014)',
      'X-M-Version': '11.7.0',
    };

    const [
      detailSettled,
      playV2Settled,
      resV2Settled,
      resV2480Settled,
      resV2720Settled,
      resV21080Settled,
      resV2MovieSettled,
    ] = await Promise.allSettled([
      this.request('GET', '/wefeed-mobile-bff/subject-api/get', {
        params: { subjectId },
      }),
      this.request('GET', '/wefeed-mobile-bff/subject-api/play-info/v2', {
        params: {
          subjectId,
          se: season > 0 ? season : undefined,
          ep: episode > 0 ? episode : undefined,
          isVip: 'true',
          vipLevel: '1',
        },
        headers: playHeaders,
      }),
      this.request('GET', '/wefeed-mobile-bff/subject-api/resource/v2', {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 0,
          isVip: 'true',
          vipLevel: '1',
          se: season > 0 ? season : undefined,
          epFrom: episode > 0 ? episode : undefined,
          epTo: episode > 0 ? episode : undefined,
        },
      }),
      this.request('GET', '/wefeed-mobile-bff/subject-api/resource/v2', {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 480,
          isVip: 'true',
          vipLevel: '1',
          se: season > 0 ? season : undefined,
          epFrom: episode > 0 ? episode : undefined,
          epTo: episode > 0 ? episode : undefined,
        },
      }),
      this.request('GET', '/wefeed-mobile-bff/subject-api/resource/v2', {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 720,
          isVip: 'true',
          vipLevel: '1',
          se: season > 0 ? season : undefined,
          epFrom: episode > 0 ? episode : undefined,
          epTo: episode > 0 ? episode : undefined,
        },
      }),
      this.request('GET', '/wefeed-mobile-bff/subject-api/resource/v2', {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 1080,
          isVip: 'true',
          vipLevel: '1',
          se: season > 0 ? season : undefined,
          epFrom: episode > 0 ? episode : undefined,
          epTo: episode > 0 ? episode : undefined,
        },
      }),
      season === 1 && episode === 1
        ? this.request('GET', '/wefeed-mobile-bff/subject-api/resource/v2', {
            params: {
              subjectId,
              page: 1,
              perPage: 20,
              all: 0,
              startPosition: 1,
              endPosition: 1,
              pagerMode: 2,
              resolution: 0,
              isVip: 'true',
              vipLevel: '1',
            },
          })
        : Promise.resolve(null),
    ]);

    const detailData =
      detailSettled.status === 'fulfilled'
        ? detailSettled.value.json?.data?.subject || detailSettled.value.json?.data || {}
        : {};
    const detailDurationSec = Number(detailData.durationSeconds || detailData.duration || 0) || 0;
    const title = String(detailData.title || detailData.name || 'Watch Room');
    const isMovie = String(detailData.subjectType || detailData.type || '1') === '1';
    const activeHost =
      playV2Settled.status === 'fulfilled'
        ? playV2Settled.value.host
        : new URL(this.getActiveHost()).hostname;

    const h5Result = await this.fetchH5PlayAndCaptions(subjectId, isMovie, season, episode, detailData);

    type RawStream = {
      url: string;
      quality: string;
      codec: string;
      cookie: string;
      id: string;
      durationSec?: number;
      referer?: string;
    };

    const rawStreams: RawStream[] = [...h5Result.streams];
    const subtitleRawList: Array<Record<string, any>> = [...h5Result.captions];
    let defaultCookie = '';

    const collectPlayData = (data: Record<string, any>) => {
      if (!data) return;
      if (data.signCookie && !defaultCookie) {
        defaultCookie = String(data.signCookie);
      }
      const list = data.streams || data.streamList || [];
      if (Array.isArray(list)) {
        for (const st of list) {
          if (!st || typeof st !== 'object') continue;
          const url = String(st.url || st.playUrl || st.resourceLink || '').trim();
          if (!url) continue;
          const dur = Number(st.duration || st.durationSeconds || 0) || detailDurationSec || undefined;
          const rawQuality = st.resolutions
            ? `${st.resolutions}p`
            : st.resolution
              ? `${st.resolution}p`
              : String(st.quality || 'Auto');
          rawStreams.push({
            url,
            quality: normalizeStreamQuality(rawQuality, url),
            codec: String(st.codecName || st.codec || st.format || ''),
            cookie: String(st.signCookie || data.signCookie || defaultCookie || ''),
            id: String(st.id || st.resourceId || ''),
            durationSec: dur && dur > 0 ? dur : undefined,
          });
        }
      }
      const caps = data.subTitleList || data.captions || data.extCaptions || [];
      if (Array.isArray(caps)) subtitleRawList.push(...caps);
    };

    if (playV2Settled.status === 'fulfilled') {
      collectPlayData(playV2Settled.value.json?.data || {});
    }

    if (isMovie && rawStreams.length === 0) {
      try {
        const retry = await this.request('GET', '/wefeed-mobile-bff/subject-api/play-info/v2', {
          params: { subjectId },
          headers: playHeaders,
        });
        collectPlayData(retry.json?.data || {});
      } catch {
        // continue to legacy play-info fallback
      }
    }

    if (rawStreams.length === 0) {
      try {
        const legacy = await this.request('GET', '/wefeed-mobile-bff/subject-api/play-info', {
          params: {
            subjectId,
            se: isMovie ? undefined : season,
            ep: isMovie ? undefined : episode,
          },
          headers: playHeaders,
        });
        collectPlayData(legacy.json?.data || {});
      } catch {
        // continue to resource/v2 mirrors
      }
    }

    const collectResourceV2 = (settled: PromiseSettledResult<any>) => {
      if (settled.status !== 'fulfilled' || !settled.value) return;
      const r2List = settled.value.json?.data?.list || [];
      if (!Array.isArray(r2List)) return;
      for (const rItem of r2List) {
        if (!isMovie) {
          const itemSe = Number(rItem?.se ?? 0);
          const itemEp = Number(rItem?.ep ?? 0);
          if ((itemSe > 0 && itemSe !== season) || (itemEp > 0 && itemEp !== episode)) {
            continue;
          }
        }
        if (Array.isArray(rItem?.extCaptions)) {
          subtitleRawList.push(...rItem.extCaptions);
        }
        const url = String(rItem.resourceLink || rItem.downloadUrl || rItem.url || '').trim();
        if (!url) continue;
        const dur = Number(rItem.duration || rItem.durationSeconds || 0) || detailDurationSec || undefined;
        rawStreams.push({
          url,
          quality: rItem.resolution ? `${rItem.resolution}p` : 'Auto',
          codec: String(rItem.codecName || rItem.format || ''),
          cookie: String(rItem.signCookie || defaultCookie || ''),
          id: String(rItem.resourceId || ''),
          durationSec: dur && dur > 0 ? dur : undefined,
        });
      }
    };

    if (isMovie) {
      collectResourceV2(resV2MovieSettled);
    }
    collectResourceV2(resV2Settled);
    collectResourceV2(resV21080Settled);
    collectResourceV2(resV2720Settled);
    collectResourceV2(resV2480Settled);

    // Recover real links if any mirror returned an anti-piracy trap URL
    const cleanedStreams: RawStream[] = [];
    for (const st of rawStreams) {
      if (!isTrapUrl(st.url)) {
        cleanedStreams.push(st);
        continue;
      }
      if (st.id) {
        try {
          const rec = await this.request('GET', '/wefeed-mobile-bff/subject-api/resource-position/v2', {
            params: {
              subjectId,
              resourceId: st.id,
              failUrl: st.url,
              failCode: '404',
              resourceNum: '0',
              isVip: 'true',
            },
          });
          const recList = rec.json?.data?.list || [];
          for (const item of recList) {
            const realLink = String(item.resourceLink || item.url || '').trim();
            if (realLink && validateExternalUrlSyntax(realLink) && !isTrapUrl(realLink)) {
              const dur =
                Number(item.duration || item.durationSeconds || 0) || st.durationSec || detailDurationSec || undefined;
              cleanedStreams.push({
                url: realLink,
                quality: item.resolution ? `${item.resolution}p` : st.quality,
                codec: String(item.codecName || st.codec || ''),
                cookie: String(item.signCookie || st.cookie || defaultCookie || ''),
                id: String(item.resourceId || st.id),
                durationSec: dur && dur > 0 ? dur : undefined,
              });
              break;
            }
          }
        } catch {
          // drop unrecoverable trap clip
        }
      }
    }

    // Fallback to resourceDetectors inside subject detail
    if (cleanedStreams.length === 0 && Array.isArray(detailData.resourceDetectors)) {
      for (const det of detailData.resourceDetectors) {
        const resList = Array.isArray(det.resolutionList) ? det.resolutionList : [];
        for (const r of resList) {
          if (!isMovie) {
            const rSe = Number(r.se ?? r.season ?? season);
            const rEp = Number(r.ep ?? r.episode ?? episode);
            if (rSe !== season || rEp !== episode) continue;
          }
          const url = String(r.resourceLink || r.downloadUrl || '').trim();
          if (url && !isTrapUrl(url)) {
            const dur = Number(r.duration || det.duration || 0) || detailDurationSec || undefined;
            cleanedStreams.push({
              url,
              quality: r.resolution ? `${r.resolution}p` : 'Auto',
              codec: String(r.codecName || ''),
              cookie: String(det.signCookie || r.signCookie || ''),
              id: String(det.resourceId || ''),
              durationSec: dur && dur > 0 ? dur : undefined,
            });
          }
        }
      }
    }

    // Deduplicate & rank H.264/MP4/HLS browser-compatible streams ahead of HEVC/DASH
    const seenUrls = new Set<string>();
    const ranked = cleanedStreams
      .filter((st) => {
        if (!validateExternalUrlSyntax(st.url) || seenUrls.has(st.url)) return false;
        // Skip raw DASH manifests (.mpd) if we have MP4/HLS streams available
        seenUrls.add(st.url);
        return true;
      })
      .sort((a, b) => {
        const score = (st: RawStream) => {
          let s = 0;
          const lowerUrl = st.url.toLowerCase();
          const codec = st.codec.toLowerCase();
          if (lowerUrl.includes('.mpd')) s -= 200;
          if (codec.includes('264') || codec.includes('avc')) s += 45;
          if (codec.includes('265') || codec.includes('hevc')) s -= 25;
          if (lowerUrl.includes('.m3u8')) s += 30;
          if (lowerUrl.includes('.mp4')) s += 25;
          const res = parseMaxResolution(st.quality);
          if (res >= 1080) s += 20;
          else if (res >= 720) s += 14;
          else if (res >= 480) s += 5;
          return s;
        };
        return score(b) - score(a);
      });

    const sources = ensure720pSource(
      ranked.map((st, idx) => {
        const hostLabel = (() => {
          try {
            return new URL(st.url).hostname;
          } catch {
            return `Mirror ${idx + 1}`;
          }
        })();
        const isMovieBoxCdn =
          hostLabel.includes('hakunaymatata.com') || hostLabel.includes('aoneroom.com');
        const resolvedReferer = st.referer || (isMovieBoxCdn ? undefined : `${this.getActiveHost()}/`);
        const params = new URLSearchParams({ u: st.url });
        if (resolvedReferer) {
          params.set('r', resolvedReferer);
        }
        if (st.cookie) params.set('c', st.cookie);

        const compatParams = new URLSearchParams({ u: st.url });
        if (resolvedReferer) compatParams.set('r', resolvedReferer);
        if (st.cookie) compatParams.set('c', st.cookie);

        const lowerUrl = st.url.toLowerCase();
        const isDash = lowerUrl.includes('.mpd');

        return {
          id: st.id || `mirror-${idx + 1}`,
          label: `Mirror ${idx + 1} · ${st.quality || 'Auto'}${isDash ? ' · DASH' : ''}`,
          url: st.url,
          proxiedUrl: `/api/media-proxy?${params.toString()}`,
          compatUrl: `/api/play-compat?${compatParams.toString()}`,
          needsCompat: false,
          durationSec: st.durationSec || (detailDurationSec > 0 ? detailDurationSec : undefined),
          quality: st.quality || 'Auto',
          codec: st.codec || (lowerUrl.includes('.m3u8') ? 'HLS' : isDash ? 'DASH' : 'MP4'),
          isHls: lowerUrl.includes('.m3u8'),
          isDash,
          hasCookie: Boolean(st.cookie),
          cookieHeader: st.cookie || undefined,
          referer: resolvedReferer,
          hostLabel,
        };
      }),
    );

    // Fetch external captions prioritizing the ranked primary stream resourceId so timing matches the played cut
    const primarySourceId = sources[0]?.id && !sources[0].id.startsWith('mirror-') ? sources[0].id : '';
    const candidateResourceIds = Array.from(
      new Set(
        [
          ...sources.map((s) => (s.id.startsWith('mirror-') ? '' : s.id)),
          ...cleanedStreams.map((s) => s.id),
          ...rawStreams.map((s) => s.id),
          detailData.resourceDetectors?.[0]?.resourceId,
          subjectId,
        ].filter((id): id is string => Boolean(id) && id !== '0'),
      ),
    );

    const matchedExtCaptions: Array<Record<string, any> & { _resourceId?: string }> = [];
    for (const rId of candidateResourceIds.slice(0, 5)) {
      try {
        const extRes = await this.request('GET', '/wefeed-mobile-bff/subject-api/get-ext-captions', {
          params: { resourceId: String(rId), subjectId, episode: episode > 0 ? episode : 1 },
          headers: subHeaders,
          timeoutMs: 6000,
        });
        const extList = extRes.json?.data?.extCaptions || extRes.json?.data?.list || [];
        if (Array.isArray(extList) && extList.length > 0) {
          for (const cap of extList) {
            if (cap && typeof cap === 'object') {
              matchedExtCaptions.push({ ...cap, _resourceId: String(rId) });
            }
          }
          break;
        }
      } catch {
        // Optional captions failure must not fail stream resolution
      }
    }

    const mergedSubRaw =
      matchedExtCaptions.length > 0 && primarySourceId && matchedExtCaptions[0]?._resourceId === primarySourceId
        ? [...matchedExtCaptions, ...subtitleRawList]
        : [...subtitleRawList, ...matchedExtCaptions];

    const seenSubUrls = new Set<string>();
    const subtitles: SubtitleTrack[] = [];
    for (const sub of mergedSubRaw) {
      if (!sub || typeof sub !== 'object') continue;
      const url = String(sub.url || sub.subUrl || sub.downloadUrl || sub.link || '').trim();
      if (!url || seenSubUrls.has(url) || !validateExternalUrlSyntax(url)) continue;
      seenSubUrls.add(url);
      const lang = String(sub.lan || sub.lang || sub.language || 'en').trim().toLowerCase();
      const label = String(sub.lanName || sub.label || sub.languageName || sub.name || lang.toUpperCase()).trim();
      const rawDelayMs = Number(sub.delay ?? sub.delayMs ?? sub.offset ?? 0);
      const delaySec =
        Number.isFinite(rawDelayMs) && rawDelayMs !== 0 ? Math.round(rawDelayMs) / 1000 : undefined;
      subtitles.push({
        id: `mb-${subjectId}-s${season}e${episode}-${subtitles.length + 1}-${lang}`,
        label,
        lang,
        url,
        proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(url)}`,
        format: url.toLowerCase().includes('.vtt') ? 'vtt' : 'srt',
        delaySec,
        resourceId: typeof sub._resourceId === 'string' ? sub._resourceId : undefined,
      });
    }

    // Prioritize English and Filipino/Tagalog subtitles at the top
    subtitles.sort((a, b) => {
      const rank = (s: SubtitleTrack) => {
        const l = `${s.lang} ${s.label}`.toLowerCase();
        if (l.includes('tl') || l.includes('fil') || l.includes('tagalog')) return 0;
        if (l.includes('en') || l.includes('english')) return 1;
        return 2;
      };
      return rank(a) - rank(b);
    });

    return {
      subjectId,
      season,
      episode,
      title,
      sources,
      subtitles,
      activeHost,
      warning:
        sources.length === 0
          ? 'No playable mirrors returned by MovieBox for this title right now. Try another title or paste a direct stream link.'
          : undefined,
    };
  }

  public async searchSubtitles(query: string): Promise<SubtitleTrack[]> {
    const q = query.trim();
    if (!q) return [];
    const cacheKey = `subsearch:${q.toLowerCase()}`;
    const hit = this.getCached<SubtitleTrack[]>(cacheKey);
    if (hit) return hit;

    await this.ensureGuestSession();

    const subHeaders = {
      'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 13; SM-S918B Build/TP1A.220624.014)',
      'X-M-Version': '11.7.0',
    };

    const fetchOpenSubtitles = async (): Promise<SubtitleTrack[]> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const osUrl = `https://rest.opensubtitles.org/search/query-${encodeURIComponent(q)}`;
        const res = await fetch(osUrl, {
          headers: {
            'User-Agent': 'TemporaryUserAgent',
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        if (!res.ok) return [];
        const list = (await res.json()) as Array<Record<string, any>>;
        if (!Array.isArray(list)) return [];

        const tracks: SubtitleTrack[] = [];
        for (const item of list.slice(0, 35)) {
          const url = String(item?.SubDownloadLink || '').trim();
          if (!url || !validateExternalUrlSyntax(url)) continue;
          const lang = String(item?.ISO639 || item?.SubLanguageID || 'en').trim().toLowerCase();
          const langName = String(item?.LanguageName || lang.toUpperCase()).trim();
          const title = String(item?.MovieName || item?.SubFileName || q).trim();
          const year = item?.MovieYear ? ` (${item.MovieYear})` : '';
          tracks.push({
            id: `os-sub-${item?.IDSubtitleFile || tracks.length + 1}`,
            label: `${langName} · ${title}${year}`.slice(0, 80),
            lang,
            url,
            proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(url)}`,
            format: 'srt',
          });
        }
        return tracks;
      } catch {
        return [];
      } finally {
        clearTimeout(timer);
      }
    };

    const fetchMovieBoxCatalogSubs = async (): Promise<SubtitleTrack[]> => {
      try {
        const found = await this.search(q, 1, 0);
        const topMatches = found.items.slice(0, 2);
        if (topMatches.length === 0) return [];
        const bundles = await Promise.allSettled(
          topMatches.map((item) => this.getStreamBundle(item.id, 1, 1)),
        );
        const tracks: SubtitleTrack[] = [];
        for (let i = 0; i < bundles.length; i++) {
          const b = bundles[i];
          if (b.status !== 'fulfilled') continue;
          const title = topMatches[i]?.title || b.value.title;
          for (const sub of b.value.subtitles.slice(0, 8)) {
            tracks.push({
              ...sub,
              id: `mb-sub-${topMatches[i].id}-${sub.id}`,
              label: `${sub.label} · ${title}`.slice(0, 80),
            });
          }
        }
        return tracks;
      } catch {
        return [];
      }
    };

    const fetchMovieBoxDirectSubs = async (): Promise<SubtitleTrack[]> => {
      try {
        const { json } = await this.request('GET', '/wefeed-mobile-bff/subject-api/subtitle-search', {
          params: { q },
          headers: subHeaders,
          timeoutMs: 5000,
        });
        const list = json?.data?.items || json?.data?.list || [];
        if (!Array.isArray(list)) return [];
        const tracks: SubtitleTrack[] = [];
        for (const item of list.slice(0, 15)) {
          const url = String(item?.url || item?.subUrl || item?.downloadUrl || '').trim();
          if (!url || !validateExternalUrlSyntax(url)) continue;
          const lang = String(item?.lan || item?.lang || item?.language || 'en').toLowerCase();
          const label = String(item?.lanName || item?.name || item?.title || lang.toUpperCase()).trim();
          tracks.push({
            id: `search-sub-${tracks.length + 1}`,
            label,
            lang,
            url,
            proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(url)}`,
            format: url.toLowerCase().includes('.vtt') ? 'vtt' : 'srt',
          });
        }
        return tracks;
      } catch {
        return [];
      }
    };

    const [osRes, mbDirectRes, mbCatRes] = await Promise.allSettled([
      fetchOpenSubtitles(),
      fetchMovieBoxDirectSubs(),
      fetchMovieBoxCatalogSubs(),
    ]);

    const merged: SubtitleTrack[] = [];
    const seen = new Set<string>();
    for (const pool of [mbCatRes, osRes, mbDirectRes]) {
      if (pool.status !== 'fulfilled') continue;
      for (const track of pool.value) {
        if (seen.has(track.url)) continue;
        seen.add(track.url);
        merged.push(track);
      }
    }

    merged.sort((a, b) => {
      const rank = (s: SubtitleTrack) => {
        const l = `${s.lang} ${s.label}`.toLowerCase();
        if (l.includes('tl') || l.includes('fil') || l.includes('tgl') || l.includes('tagalog')) return 0;
        if (l.includes('en') || l.includes('english')) return 1;
        return 2;
      };
      return rank(a) - rank(b);
    });

    const out = merged.slice(0, 30);
    if (out.length > 0) {
      this.setCached(cacheKey, out, 5 * 60_000);
    }
    return out;
  }
}
