import { isPornhubVideoUrl } from '../src/shared/videoLinks';
import type { StreamSource } from '../src/shared/types';
import { decodeHtmlEntities } from './facebook';
import { assertSafeExternalUrl, validateExternalUrlSyntax } from './security';

const PH_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  Cookie: 'age_verified=1; accessAgeDisclaimerPH=1; platform=pc',
  'Upgrade-Insecure-Requests': '1',
};

const MAX_HTML_BYTES = 4 * 1024 * 1024;
const ALLOWED_PH_CDN_SUFFIXES = ['.phncdn.com', '.pornhub.com', '.pornhubpremium.com'];

export interface ResolvedPornhubVideo {
  provider: 'pornhub';
  title: string;
  poster: string;
  canonicalUrl: string;
  sources: StreamSource[];
}

interface MediaDefEntry {
  format?: string;
  quality?: string | number | unknown[];
  height?: number;
  videoUrl?: string;
  defaultQuality?: boolean;
}

function isAllowedPhCdnUrl(raw: string): URL | null {
  const parsed = validateExternalUrlSyntax(raw);
  if (!parsed || parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  const ok = ALLOWED_PH_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix));
  return ok ? parsed : null;
}

function extractMetaProperty(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m1 = html.match(
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i'),
  );
  if (m1?.[1]) return decodeHtmlEntities(m1[1]).trim();
  const m2 = html.match(
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`, 'i'),
  );
  if (m2?.[1]) return decodeHtmlEntities(m2[1]).trim();
  return null;
}

function cleanPornhubTitle(rawTitle: string | null): string {
  if (!rawTitle) return 'Direct Video';
  const cleaned = decodeHtmlEntities(rawTitle)
    .replace(/\s*-\s*Pornhub(?:\.com)?$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 140) || 'Direct Video';
}

function extractJsonArrayAfterKey(html: string, key: string): unknown[] {
  const marker = `"${key}"`;
  const keyIdx = html.indexOf(marker);
  if (keyIdx === -1) return [];
  const colonIdx = html.indexOf(':', keyIdx + marker.length);
  if (colonIdx === -1) return [];
  const start = html.indexOf('[', colonIdx);
  if (start === -1) return [];

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(start, i + 1));
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
    }
  }
  return [];
}

function buildPhStreamSource(
  id: string,
  qualityLabel: string,
  rawUrl: string,
  isHls: boolean,
): StreamSource | null {
  const safe = isAllowedPhCdnUrl(rawUrl);
  if (!safe) return null;
  const params = new URLSearchParams({
    u: safe.toString(),
    r: 'https://www.pornhub.com/',
  });
  const proxiedUrl = `/api/media-proxy?${params.toString()}`;
  return {
    id,
    label: `Direct · ${qualityLabel}`,
    url: proxiedUrl,
    proxiedUrl,
    quality: qualityLabel,
    codec: isHls ? 'HLS' : 'MP4',
    isHls,
    hasCookie: false,
    referer: 'https://www.pornhub.com/',
    hostLabel: safe.hostname,
  };
}

export function extractPornhubVideoFromHtml(
  html: string,
  fallbackUrl: string,
): ResolvedPornhubVideo {
  const canonicalRaw = extractMetaProperty(html, 'og:url') || fallbackUrl;
  const canonicalParsed = validateExternalUrlSyntax(canonicalRaw);
  const canonicalUrl =
    canonicalParsed && isPornhubVideoUrl(canonicalParsed.toString())
      ? canonicalParsed.toString()
      : fallbackUrl;

  const rawTitle =
    extractMetaProperty(html, 'og:title') ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ||
    null;
  const title = cleanPornhubTitle(rawTitle);

  const posterRaw =
    extractMetaProperty(html, 'og:image') ||
    extractMetaProperty(html, 'twitter:image') ||
    '';
  const posterSafe = posterRaw ? validateExternalUrlSyntax(posterRaw) : null;
  const poster = posterSafe ? posterSafe.toString() : '';

  const defs = extractJsonArrayAfterKey(html, 'mediaDefinitions') as MediaDefEntry[];
  const candidates: Array<{ score: number; source: StreamSource }> = [];
  const seenUrls = new Set<string>();

  for (const def of defs) {
    if (!def || typeof def !== 'object') continue;
    const rawUrl = typeof def.videoUrl === 'string' ? def.videoUrl.trim() : '';
    if (!rawUrl || seenUrls.has(rawUrl)) continue;
    const fmt = String(def.format || '').toLowerCase();
    const isHls = fmt === 'hls' || rawUrl.toLowerCase().includes('.m3u8');
    if (!isHls && fmt !== 'mp4') continue;
    if (rawUrl.includes('/video/get_media')) continue;

    const rawQ =
      typeof def.quality === 'string' || typeof def.quality === 'number'
        ? String(def.quality).trim()
        : def.height
          ? String(def.height)
          : '';
    const numQ = parseInt(rawQ, 10) || Number(def.height) || 0;
    const qualityLabel = numQ > 0 ? `${numQ}p` : 'Auto';
    const src = buildPhStreamSource(
      `ph-${qualityLabel}-${candidates.length + 1}`,
      qualityLabel,
      rawUrl,
      isHls,
    );
    if (!src) continue;
    seenUrls.add(rawUrl);
    // Prefer 720p/1080p HLS streams cleanly at the top
    const score = (isHls ? 10000 : 0) + numQ;
    candidates.push({ score, source: src });
  }

  candidates.sort((a, b) => b.score - a.score);

  return {
    provider: 'pornhub',
    title,
    poster,
    canonicalUrl,
    sources: candidates.map((c) => c.source),
  };
}

export async function resolvePornhubVideo(rawUrl: string): Promise<ResolvedPornhubVideo> {
  if (!isPornhubVideoUrl(rawUrl)) {
    throw new Error('Please paste a valid video link.');
  }

  const safeTarget = await assertSafeExternalUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  let html = '';
  let finalUrl = safeTarget.toString();
  try {
    const res = await fetch(safeTarget.toString(), {
      method: 'GET',
      headers: PH_BROWSER_HEADERS,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Upstream returned HTTP ${res.status} for this video link.`);
    }
    finalUrl = res.url || finalUrl;
    await assertSafeExternalUrl(finalUrl);

    const reader = res.body?.getReader();
    if (reader) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > MAX_HTML_BYTES) {
          chunks.push(value.subarray(0, value.byteLength - (total - MAX_HTML_BYTES)));
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(Math.min(total, MAX_HTML_BYTES));
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      html = new TextDecoder('utf-8', { fatal: false }).decode(merged);
    } else {
      html = (await res.text()).slice(0, MAX_HTML_BYTES);
    }
  } finally {
    clearTimeout(timer);
  }

  const resolved = extractPornhubVideoFromHtml(html, finalUrl);
  if (resolved.sources.length === 0) {
    throw new Error('Could not extract a playable stream from this link.');
  }
  return resolved;
}
