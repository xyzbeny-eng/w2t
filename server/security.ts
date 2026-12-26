import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '');
  if (ip === '::1' || ip === '::') return true;
  if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
  if (ip.startsWith('::ffff:')) {
    return isPrivateIpv4(ip.slice('::ffff:'.length));
  }
  return false;
}

export function isPrivateIpAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true;
}

export function validateExternalUrlSyntax(rawUrl: string): URL | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return null;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return null;
  }

  if (net.isIP(host) !== 0 && isPrivateIpAddress(host)) {
    return null;
  }

  return parsed;
}

const DNS_CACHE_TTL_MS = 60_000;
const DNS_CACHE_MAX_ENTRIES = 256;
const safeDnsCache = new Map<string, number>();

/**
 * Validates both syntax and resolved DNS addresses to block requests aimed at
 * loopback, link-local metadata, or internal RFC1918 networks.
 */
export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = validateExternalUrlSyntax(rawUrl);
  if (!parsed) {
    throw new Error('Blocked or invalid external URL.');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(host) === 0) {
    const now = Date.now();
    const cachedUntil = safeDnsCache.get(host);
    if (cachedUntil && cachedUntil > now) {
      return parsed;
    }

    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (!records.length) {
      throw new Error('Could not resolve target host.');
    }
    for (const rec of records) {
      if (isPrivateIpAddress(rec.address)) {
        safeDnsCache.delete(host);
        throw new Error('Target host resolves to a restricted address.');
      }
    }

    if (safeDnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
      for (const [k, exp] of safeDnsCache) {
        if (exp <= now) safeDnsCache.delete(k);
      }
      if (safeDnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
        safeDnsCache.clear();
      }
    }
    safeDnsCache.set(host, now + DNS_CACHE_TTL_MS);
  }

  return parsed;
}

/**
 * Rewrites relative/absolute segment and key URLs inside an HLS .m3u8 playlist
 * so they pass through `/api/media-proxy` with the original cookie/referer context.
 */
export function rewriteHlsPlaylist(
  playlist: string,
  baseUrl: string,
  extraQuery: { cookie?: string; referer?: string },
): string {
  const makeProxyUrl = (candidate: string): string => {
    let absolute: string;
    try {
      absolute = new URL(candidate, baseUrl).toString();
    } catch {
      return candidate;
    }
    if (!validateExternalUrlSyntax(absolute)) {
      return candidate;
    }
    const params = new URLSearchParams({ u: absolute });
    if (extraQuery.cookie) params.set('c', extraQuery.cookie);
    if (extraQuery.referer) params.set('r', extraQuery.referer);
    return `/api/media-proxy?${params.toString()}`;
  };

  return playlist
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." attributes inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA
        return line.replace(/URI="([^"]+)"/gi, (_m, uri: string) => `URI="${makeProxyUrl(uri)}"`);
      }
      return makeProxyUrl(trimmed);
    })
    .join('\n');
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function decodeBasicXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function encodeDashTemplateSegmentParam(segPart: string): string {
  return segPart
    .split(/(\$[A-Za-z0-9_%-]+\$)/g)
    .map((chunk, idx) => (idx % 2 === 1 ? chunk : encodeURIComponent(chunk)))
    .join('');
}

/**
 * Safely resolves a DASH segment template path (e.g. `chunk-stream1-00001.m4s`)
 * against an encoded base directory URL while rejecting traversal attempts.
 */
export function resolveDashProxySegmentUrl(baseUrl: string, segmentPath: string): string {
  const cleanSeg = String(segmentPath || '').trim();
  const segPathname = cleanSeg.split(/[?#]/)[0] || '';
  if (!cleanSeg || cleanSeg.includes('\\') || cleanSeg.includes('\0') || /(^|[\\/])\.\.([\\/]|$)/.test(segPathname)) {
    throw new Error('Invalid segment path.');
  }
  const safeBase = validateExternalUrlSyntax(baseUrl);
  if (!safeBase) {
    throw new Error('Invalid base URL.');
  }
  const resolved = new URL(cleanSeg, safeBase).toString();
  if (!validateExternalUrlSyntax(resolved)) {
    throw new Error('Resolved segment URL is not allowed.');
  }
  return resolved;
}

/**
 * Rewrites DASH (.mpd) manifests so dash.js loads initialization and media
 * segment templates through `/api/media-proxy?base=...&seg=...` with cookies/referer intact.
 */
export function rewriteDashManifest(
  mpdXml: string,
  manifestUrl: string,
  extraQuery: { cookie?: string; referer?: string },
): string {
  let manifestDir: string;
  try {
    manifestDir = new URL('.', manifestUrl).toString();
  } catch {
    return mpdXml;
  }

  let effectiveBase = manifestDir;
  let output = mpdXml.replace(/<BaseURL([^>]*)>([^<]+)<\/BaseURL>/gi, (full, attrs: string, rawInner: string) => {
    const inner = decodeBasicXmlEntities(rawInner.trim());
    if (!inner) return full;
    let resolved: string;
    try {
      resolved = new URL(inner, manifestDir).toString();
    } catch {
      return full;
    }
    if (!validateExternalUrlSyntax(resolved)) return full;

    // Single-file SegmentBase MPDs point directly to .mp4/.webm/.m4s files; proxy the URL itself.
    if (/\.(mp4|m4v|m4s|webm|mpd)(\?|$)/i.test(resolved)) {
      const params = new URLSearchParams({ u: resolved });
      if (extraQuery.cookie) params.set('c', extraQuery.cookie);
      if (extraQuery.referer) params.set('r', extraQuery.referer);
      return `<BaseURL${attrs}>${escapeXmlAttr(`/api/media-proxy?${params.toString()}`)}</BaseURL>`;
    }

    // Directory BaseURL: fold it into effectiveBase and drop the external BaseURL so root-relative
    // `/api/media-proxy?...` URLs resolve against our origin rather than the CDN host.
    effectiveBase = resolved.endsWith('/') ? resolved : `${resolved}/`;
    return '';
  });

  const makeTemplateProxyUrl = (candidate: string): string => {
    const trimmed = decodeBasicXmlEntities(candidate.trim());
    if (!trimmed) return candidate;

    // Preserve DASH template tokens ($RepresentationID$, $Number%05d$, $Time$) unencoded in `seg=`.
    let baseDir = effectiveBase;
    let segPart = trimmed;

    if (/^https?:\/\//i.test(trimmed)) {
      const pathBoundary = trimmed.split(/[?#]/)[0];
      const lastSlash = pathBoundary.lastIndexOf('/');
      if (lastSlash <= 8) return candidate;
      const prefix = trimmed.slice(0, lastSlash + 1);
      if (!validateExternalUrlSyntax(prefix)) return candidate;
      baseDir = prefix;
      segPart = trimmed.slice(lastSlash + 1);
    } else if (trimmed.startsWith('/')) {
      try {
        const originBase = new URL(trimmed, effectiveBase);
        const fullHref = originBase.href;
        const pathBoundary = fullHref.split(/[?#]/)[0];
        const lastSlash = pathBoundary.lastIndexOf('/');
        baseDir = fullHref.slice(0, lastSlash + 1);
        segPart = fullHref.slice(lastSlash + 1);
      } catch {
        return candidate;
      }
    }

    const params = new URLSearchParams({ base: baseDir });
    if (extraQuery.cookie) params.set('c', extraQuery.cookie);
    if (extraQuery.referer) params.set('r', extraQuery.referer);
    const rawUrl = `/api/media-proxy?${params.toString()}&seg=${encodeDashTemplateSegmentParam(segPart)}`;
    return escapeXmlAttr(rawUrl);
  };

  output = output.replace(
    /\b(initialization|media)="([^"]+)"/gi,
    (_m, attr: string, val: string) => `${attr}="${makeTemplateProxyUrl(val)}"`,
  );

  return output;
}

