import { isFacebookVideoUrl } from '../src/shared/videoLinks';
import type { StreamSource } from '../src/shared/types';
import { assertSafeExternalUrl, validateExternalUrlSyntax } from './security';

const FB_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Upgrade-Insecure-Requests': '1',
};

const MAX_HTML_BYTES = 4 * 1024 * 1024;
const ALLOWED_FB_CDN_SUFFIXES = ['.fbcdn.net', '.facebook.com'];

export interface ResolvedFacebookVideo {
  provider: 'facebook';
  title: string;
  poster: string;
  canonicalUrl: string;
  sources: StreamSource[];
}

export function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#([0-9]+);/g, (_m, dec: string) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function isAllowedFbCdnUrl(raw: string): URL | null {
  const parsed = validateExternalUrlSyntax(raw);
  if (!parsed || parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  const ok = ALLOWED_FB_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix));
  return ok ? parsed : null;
}

function extractJsonStringField(html: string, fieldName: string): string | null {
  const re = new RegExp(`"${fieldName}"\\s*:\\s*"((?:\\\\.|[^"\\\\])+)"`);
  const match = html.match(re);
  if (!match) return null;
  try {
    const decoded = JSON.parse(`"${match[1]}"`);
    return typeof decoded === 'string' && decoded.trim() ? decoded.trim() : null;
  } catch {
    return null;
  }
}

function extractMetaProperty(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m1 = html.match(new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i'));
  if (m1?.[1]) return decodeHtmlEntities(m1[1]).trim();
  const m2 = html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`, 'i'));
  if (m2?.[1]) return decodeHtmlEntities(m2[1]).trim();
  return null;
}

function cleanFacebookTitle(rawTitle: string | null): string {
  if (!rawTitle) return 'Facebook Video';
  let t = rawTitle.replace(/\s+/g, ' ').trim();
  // Strip Facebook's leading "228K views · 2.1K reactions | " prefix when present
  const pipeParts = t.split(/\s*\|\s*/);
  if (pipeParts.length >= 2 && /views?|reactions?|shares?|comments?/i.test(pipeParts[0])) {
    t = pipeParts.slice(1).join(' | ').trim();
  }
  // Remove trailing " | Facebook"
  t = t.replace(/\s*\|\s*Facebook$/i, '').trim();
  return t.slice(0, 140) || 'Facebook Video';
}

function buildFbStreamSource(
  id: string,
  label: string,
  quality: string,
  rawUrl: string,
  refererUrl: string,
): StreamSource | null {
  const safe = isAllowedFbCdnUrl(rawUrl);
  if (!safe) return null;
  const params = new URLSearchParams({
    u: safe.toString(),
    r: refererUrl || 'https://www.facebook.com/',
  });
  return {
    id,
    label,
    url: safe.toString(),
    proxiedUrl: `/api/media-proxy?${params.toString()}`,
    quality,
    codec: 'MP4',
    isHls: false,
    hasCookie: false,
    hostLabel: safe.hostname,
  };
}

export function extractFacebookVideoFromHtml(
  html: string,
  fallbackUrl: string,
): ResolvedFacebookVideo {
  const canonicalRaw = extractMetaProperty(html, 'og:url') || fallbackUrl;
  const canonicalParsed = validateExternalUrlSyntax(canonicalRaw);
  const canonicalUrl =
    canonicalParsed && isFacebookVideoUrl(canonicalParsed.toString())
      ? canonicalParsed.toString()
      : fallbackUrl;

  const title = cleanFacebookTitle(extractMetaProperty(html, 'og:title'));
  const posterRaw = extractMetaProperty(html, 'og:image') || '';
  const safePoster = posterRaw ? isAllowedFbCdnUrl(posterRaw)?.toString() || '' : '';

  const hdRaw =
    extractJsonStringField(html, 'browser_native_hd_url') ||
    extractJsonStringField(html, 'playable_url_quality_hd');
  const sdRaw =
    extractJsonStringField(html, 'browser_native_sd_url') ||
    extractJsonStringField(html, 'playable_url');

  const sources: StreamSource[] = [];
  const seen = new Set<string>();
  const addSource = (id: string, label: string, quality: string, url: string | null) => {
    if (!url || seen.has(url)) return;
    const src = buildFbStreamSource(id, label, quality, url, 'https://www.facebook.com/');
    if (!src) return;
    seen.add(src.url);
    sources.push(src);
  };

  addSource('fb-hd', 'Facebook HD (MP4)', 'HD', hdRaw);
  addSource('fb-sd', 'Facebook SD (MP4)', 'SD', sdRaw);

  if (sources.length === 0) {
    const isLoginWall = /login_form|name="email"|You must log in/i.test(html);
    throw new Error(
      isLoginWall
        ? 'This Facebook video requires login or is private. Only public Facebook videos/reels can be resolved.'
        : 'Could not extract a playable MP4 stream from this Facebook link. Make sure the video is public.',
    );
  }

  return {
    provider: 'facebook',
    title,
    poster: safePoster,
    canonicalUrl,
    sources,
  };
}

export async function resolveFacebookVideo(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<ResolvedFacebookVideo> {
  const trimmed = String(rawUrl || '').trim();
  if (!isFacebookVideoUrl(trimmed)) {
    throw new Error('Paste a valid Facebook video, reel, watch, or share URL.');
  }

  let currentUrl = trimmed;
  const maxRedirects = 5;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isFacebookVideoUrl(currentUrl)) {
      throw new Error('Facebook redirected to an unsupported host.');
    }
    await assertSafeExternalUrl(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(currentUrl, {
        method: 'GET',
        headers: FB_BROWSER_HEADERS,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location) {
          throw new Error('Facebook returned an empty redirect.');
        }
        const nextUrl = new URL(location, currentUrl).toString();
        if (!isFacebookVideoUrl(nextUrl)) {
          throw new Error('Facebook redirected to an unsupported host.');
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!response.ok) {
        throw new Error(`Facebook returned HTTP ${response.status}. Try again or check if the video is public.`);
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > MAX_HTML_BYTES) {
        throw new Error('Facebook response was unexpectedly large.');
      }

      const html = await response.text();
      if (html.length > MAX_HTML_BYTES) {
        throw new Error('Facebook response exceeded size limit.');
      }

      return extractFacebookVideoFromHtml(html, currentUrl);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Too many redirects from Facebook.');
}
