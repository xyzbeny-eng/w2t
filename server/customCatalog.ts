import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MediaItem } from '../src/shared/types';
import { isBilibiliVideoUrl, isFacebookVideoUrl, isPornhubVideoUrl } from '../src/shared/videoLinks';
import { resolveBilibiliVideo } from './bilibili';
import { decodeHtmlEntities, resolveFacebookVideo } from './facebook';
import { resolvePornhubVideo } from './pornhub';
import { validateExternalUrlSyntax } from './security';

export const CUSTOM_CATALOG_CATEGORIES = [
  'trending',
  'aireels',
  'porn',
  'pornai',
  'movie',
  'tv',
  'kdrama',
  'anime',
  'action',
  'horror',
  'comedy',
  'romance',
  'top',
] as const;

export type CustomCatalogCategory = (typeof CUSTOM_CATALOG_CATEGORIES)[number];

export const CUSTOM_ITEM_ID_RE = /^custom-[a-zA-Z0-9_-]{4,64}$/;
const MAX_CUSTOM_ITEMS = 200;
const MAX_PREVIEW_HTML_BYTES = 1_500_000;
const MAX_TITLE_LEN = 140;
const MAX_URL_LEN = 2048;

const PREVIEW_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

export type SafeFetchFn = (
  initialUrl: string,
  headers: Record<string, string>,
  timeoutMs?: number,
  maxRedirects?: number,
) => Promise<{ response: globalThis.Response; finalUrl: string }>;

export interface LinkPreviewResult {
  title: string;
  bannerUrl: string;
  poster: string;
  isFacebook: boolean;
  warning?: string;
}

export interface AddCustomCatalogInput {
  videoUrl: string;
  category: string;
  title?: string;
  subtitleUrl?: string;
  bannerUrl?: string;
  addedByName?: string;
}

interface StoredCustomRecord extends MediaItem {
  customUrl: string;
  catalogCategory: CustomCatalogCategory;
  createdAtMs: number;
}

export function isValidCustomCategory(raw: string): raw is CustomCatalogCategory {
  const clean = String(raw || '').trim().toLowerCase();
  return (CUSTOM_CATALOG_CATEGORIES as readonly string[]).includes(clean);
}

export function toProxiedPosterUrl(rawBannerUrl: string): string {
  const trimmed = String(rawBannerUrl || '').trim();
  if (!trimmed || trimmed.length > MAX_URL_LEN) return '';
  const parsed = validateExternalUrlSyntax(trimmed);
  if (!parsed) return '';
  return `/api/poster-proxy?u=${encodeURIComponent(parsed.toString())}`;
}

function cleanText(raw: string | null | undefined, maxLen = MAX_TITLE_LEN): string {
  if (!raw) return '';
  return decodeHtmlEntities(String(raw)).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function extractMetaContent(html: string, attrName: 'property' | 'name', attrValue: string): string | null {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m1 = html.match(
    new RegExp(`<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i'),
  );
  if (m1?.[1]) return m1[1];
  const m2 = html.match(
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${escaped}["']`, 'i'),
  );
  if (m2?.[1]) return m2[1];
  return null;
}

function extractLinkHref(html: string, relValue: string): string | null {
  const escaped = relValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m1 = html.match(
    new RegExp(`<link[^>]+rel=["']${escaped}["'][^>]+href=["']([^"']+)["']`, 'i'),
  );
  if (m1?.[1]) return m1[1];
  const m2 = html.match(
    new RegExp(`<link[^>]+href=["']([^"']+)["'][^>]+rel=["']${escaped}["']`, 'i'),
  );
  if (m2?.[1]) return m2[1];
  return null;
}

export function extractMetadataFromHtml(html: string, baseUrl: string): { title: string; bannerUrl: string } {
  const rawTitle =
    extractMetaContent(html, 'property', 'og:title') ||
    extractMetaContent(html, 'name', 'twitter:title') ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ||
    '';

  const rawImageCandidates = [
    extractMetaContent(html, 'property', 'og:image:secure_url'),
    extractMetaContent(html, 'property', 'og:image'),
    extractMetaContent(html, 'name', 'twitter:image:src'),
    extractMetaContent(html, 'name', 'twitter:image'),
    extractLinkHref(html, 'image_src'),
  ];

  let bannerUrl = '';
  for (const candidate of rawImageCandidates) {
    if (!candidate) continue;
    const decoded = decodeHtmlEntities(candidate).trim();
    if (!decoded || decoded.length > MAX_URL_LEN) continue;
    try {
      const resolved = new URL(decoded, baseUrl).toString();
      if (validateExternalUrlSyntax(resolved)) {
        bannerUrl = resolved;
        break;
      }
    } catch {
      // try next candidate
    }
  }

  return {
    title: cleanText(rawTitle, MAX_TITLE_LEN),
    bannerUrl,
  };
}

async function readBoundedText(response: globalThis.Response, maxBytes: number): Promise<string> {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Preview page is too large to inspect.');
  }

  const reader = response.body?.getReader();
  if (!reader) return '';

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      chunks.push(value.subarray(0, value.byteLength - (total - maxBytes)));
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

export async function resolveCustomLinkMetadata(
  rawUrl: string,
  safeFetch: SafeFetchFn,
): Promise<LinkPreviewResult> {
  const parsed = validateExternalUrlSyntax(rawUrl);
  if (!parsed) {
    return {
      title: '',
      bannerUrl: '',
      poster: '',
      isFacebook: false,
      warning: 'Invalid or restricted URL.',
    };
  }

  const normalizedUrl = parsed.toString();
  if (isFacebookVideoUrl(normalizedUrl)) {
    try {
      const fb = await resolveFacebookVideo(normalizedUrl);
      const validBanner = fb.poster && validateExternalUrlSyntax(fb.poster) ? fb.poster : '';
      return {
        title: cleanText(fb.title, MAX_TITLE_LEN),
        bannerUrl: validBanner,
        poster: toProxiedPosterUrl(validBanner),
        isFacebook: true,
      };
    } catch (err) {
      return {
        title: '',
        bannerUrl: '',
        poster: '',
        isFacebook: true,
        warning: err instanceof Error ? err.message : 'Could not fetch Facebook preview.',
      };
    }
  }

  if (isBilibiliVideoUrl(normalizedUrl)) {
    try {
      const { resolved } = await resolveBilibiliVideo(normalizedUrl);
      return {
        title: cleanText(resolved.title, MAX_TITLE_LEN),
        bannerUrl: '',
        poster: '',
        isFacebook: false,
      };
    } catch (err) {
      return {
        title: '',
        bannerUrl: '',
        poster: '',
        isFacebook: false,
        warning: err instanceof Error ? err.message : 'Could not inspect Bilibili link.',
      };
    }
  }

  if (isPornhubVideoUrl(normalizedUrl)) {
    try {
      const ph = await resolvePornhubVideo(normalizedUrl);
      const validBanner = ph.poster && validateExternalUrlSyntax(ph.poster) ? ph.poster : '';
      return {
        title: cleanText(ph.title, MAX_TITLE_LEN),
        bannerUrl: validBanner,
        poster: toProxiedPosterUrl(validBanner),
        isFacebook: false,
      };
    } catch (err) {
      return {
        title: '',
        bannerUrl: '',
        poster: '',
        isFacebook: false,
        warning: err instanceof Error ? err.message : 'Could not inspect this video link.',
      };
    }
  }

  try {
    const { response, finalUrl } = await safeFetch(normalizedUrl, PREVIEW_HEADERS, 6500, 4);
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return {
        title: '',
        bannerUrl: '',
        poster: '',
        isFacebook: false,
        warning: 'Could not read banner from this link.',
      };
    }

    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      await response.body?.cancel().catch(() => {});
      return {
        title: '',
        bannerUrl: '',
        poster: '',
        isFacebook: false,
      };
    }

    const html = await readBoundedText(response, MAX_PREVIEW_HTML_BYTES);
    const meta = extractMetadataFromHtml(html, finalUrl || normalizedUrl);
    return {
      title: meta.title,
      bannerUrl: meta.bannerUrl,
      poster: toProxiedPosterUrl(meta.bannerUrl),
      isFacebook: false,
    };
  } catch (err) {
    return {
      title: '',
      bannerUrl: '',
      poster: '',
      isFacebook: false,
      warning: err instanceof Error ? err.message : 'Could not inspect this link.',
    };
  }
}

function sanitizeStoredRecord(raw: unknown): StoredCustomRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || '').trim();
  const customUrl = String(r.customUrl || '').trim();
  const catalogCategory = String(r.catalogCategory || '').trim().toLowerCase();
  if (!CUSTOM_ITEM_ID_RE.test(id)) return null;
  if (!validateExternalUrlSyntax(customUrl)) return null;
  if (!isValidCustomCategory(catalogCategory)) return null;

  const rawPoster = String(r.poster || '').trim();
  const rawBanner = String(r.banner || '').trim();
  const sanitizePoster = (rawVal: string): string => {
    if (!rawVal) return '';
    if (rawVal.startsWith('/api/poster-proxy?u=')) {
      try {
        const inner = decodeURIComponent(rawVal.slice('/api/poster-proxy?u='.length));
        return toProxiedPosterUrl(inner);
      } catch {
        return '';
      }
    }
    return toProxiedPosterUrl(rawVal);
  };
  const safePoster = sanitizePoster(rawPoster);
  const safeBanner = sanitizePoster(rawBanner) || safePoster;

  const rawSub = String(r.customSubtitleUrl || '').trim();
  const safeSub = rawSub && validateExternalUrlSyntax(rawSub) ? rawSub : undefined;

  return {
    id,
    title: cleanText(String(r.title || 'Saved Stream')) || 'Saved Stream',
    poster: safePoster,
    banner: safeBanner || safePoster,
    year: /^\d{4}$/.test(String(r.year || '')) ? String(r.year) : String(new Date().getUTCFullYear()),
    score: '',
    subjectType: 1,
    isCustom: true,
    customUrl,
    customSubtitleUrl: safeSub,
    catalogCategory,
    runtime: r.runtime ? cleanText(String(r.runtime), 32) : 'Direct Link',
    addedByName: r.addedByName ? cleanText(String(r.addedByName), 40) : undefined,
    createdAtMs: Number.isFinite(Number(r.createdAtMs)) ? Number(r.createdAtMs) : Date.now(),
  };
}

function deriveFallbackTitle(videoUrl: string): string {
  if (isFacebookVideoUrl(videoUrl)) return 'Facebook Video';
  if (isBilibiliVideoUrl(videoUrl)) return 'Bilibili Video';
  if (isPornhubVideoUrl(videoUrl)) return 'Direct Video';
  try {
    const parsed = new URL(videoUrl);
    const tail = parsed.pathname.split('/').filter(Boolean).pop() || '';
    const cleaned = decodeURIComponent(tail)
      .replace(/\.(mp4|m3u8|webm|mkv|mov)$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (cleaned.length >= 3 && !/^[a-f0-9]{12,}$/i.test(cleaned)) {
      return cleaned.slice(0, MAX_TITLE_LEN);
    }
    return parsed.hostname.replace(/^www\./i, '') || 'Saved Stream';
  } catch {
    return 'Saved Stream';
  }
}

export class CustomCatalogStore {
  private readonly filePath: string;
  private items: StoredCustomRecord[] = [];
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath?: string) {
    this.filePath = filePath || path.resolve(process.cwd(), 'data', 'custom-catalog.json');
    this.loadSync();
  }

  private loadSync(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.items = [];
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        this.items = [];
        return;
      }
      const valid: StoredCustomRecord[] = [];
      for (const entry of parsed) {
        const sanitized = sanitizeStoredRecord(entry);
        if (sanitized) valid.push(sanitized);
      }
      valid.sort((a, b) => b.createdAtMs - a.createdAtMs);
      this.items = valid.slice(0, MAX_CUSTOM_ITEMS);
    } catch {
      this.items = [];
    }
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.items, null, 2);
    const targetPath = this.filePath;
    const dirPath = path.dirname(targetPath);

    this.writeQueue = this.writeQueue.then(async () => {
      await fs.promises.mkdir(dirPath, { recursive: true });
      const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmpPath, snapshot, 'utf-8');
      await fs.promises.rename(tmpPath, targetPath);
    });
    return this.writeQueue;
  }

  list(category?: string): MediaItem[] {
    if (!category || category === 'all') {
      return this.items.map((item) => ({ ...item }));
    }
    const cleanCat = String(category).trim().toLowerCase();
    return this.items
      .filter((item) => item.catalogCategory === cleanCat)
      .map((item) => ({ ...item }));
  }

  async add(input: AddCustomCatalogInput): Promise<MediaItem> {
    const cleanCat = String(input.category || '').trim().toLowerCase();
    if (!isValidCustomCategory(cleanCat)) {
      throw new Error('Please select a valid catalog category first.');
    }

    const parsedVideo = validateExternalUrlSyntax(String(input.videoUrl || '').trim());
    if (!parsedVideo || parsedVideo.toString().length > MAX_URL_LEN) {
      throw new Error('Please provide a valid http:// or https:// video link.');
    }
    const videoUrl = parsedVideo.toString();

    let subtitleUrl: string | undefined;
    const rawSub = String(input.subtitleUrl || '').trim();
    if (rawSub) {
      const parsedSub = validateExternalUrlSyntax(rawSub);
      if (!parsedSub || parsedSub.toString().length > MAX_URL_LEN) {
        throw new Error('Subtitle URL must be a valid http:// or https:// link.');
      }
      subtitleUrl = parsedSub.toString();
    }

    let poster = '';
    const rawBanner = String(input.bannerUrl || '').trim();
    if (rawBanner) {
      const parsedBanner = validateExternalUrlSyntax(rawBanner);
      if (!parsedBanner || parsedBanner.toString().length > MAX_URL_LEN) {
        throw new Error('Banner URL must be a valid http:// or https:// image link.');
      }
      poster = toProxiedPosterUrl(parsedBanner.toString());
    }

    const nowMs = Date.now();
    const title = cleanText(input.title, MAX_TITLE_LEN) || deriveFallbackTitle(videoUrl);
    const addedByName = input.addedByName ? cleanText(input.addedByName, 40) : undefined;

    const existingIdx = this.items.findIndex(
      (item) => item.customUrl === videoUrl && item.catalogCategory === cleanCat,
    );

    let saved: StoredCustomRecord;
    if (existingIdx >= 0) {
      const prev = this.items[existingIdx];
      saved = {
        ...prev,
        title,
        poster: poster || prev.poster,
        banner: poster || prev.banner || prev.poster,
        customSubtitleUrl: subtitleUrl ?? prev.customSubtitleUrl,
        addedByName: addedByName || prev.addedByName,
        createdAtMs: nowMs,
      };
      this.items.splice(existingIdx, 1);
      this.items.unshift(saved);
    } else {
      saved = {
        id: `custom-${crypto.randomBytes(6).toString('hex')}`,
        title,
        poster,
        banner: poster,
        year: String(new Date(nowMs).getUTCFullYear()),
        score: '',
        subjectType: 1,
        isCustom: true,
        customUrl: videoUrl,
        customSubtitleUrl: subtitleUrl,
        catalogCategory: cleanCat,
        runtime: isFacebookVideoUrl(videoUrl)
          ? 'Facebook'
          : isBilibiliVideoUrl(videoUrl)
            ? 'Bilibili'
            : isPornhubVideoUrl(videoUrl)
              ? 'Direct Link'
              : 'Direct Link',
        addedByName,
        createdAtMs: nowMs,
      };
      this.items.unshift(saved);
      if (this.items.length > MAX_CUSTOM_ITEMS) {
        this.items = this.items.slice(0, MAX_CUSTOM_ITEMS);
      }
    }

    await this.persist();
    return { ...saved };
  }

  async remove(id: string): Promise<boolean> {
    const cleanId = String(id || '').trim();
    if (!CUSTOM_ITEM_ID_RE.test(cleanId)) return false;
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== cleanId);
    if (this.items.length === before) return false;
    await this.persist();
    return true;
  }
}
