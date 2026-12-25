const FACEBOOK_HOSTNAMES = new Set([
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'web.facebook.com',
  'mbasic.facebook.com',
  'fb.watch',
  'www.fb.watch',
]);

const BILIBILI_HOSTNAMES = new Set([
  'bili.im',
  'www.bili.im',
  'bilibili.tv',
  'www.bilibili.tv',
  'm.bilibili.tv',
]);

/**
 * Returns true only for HTTPS/HTTP URLs pointing to an official Facebook video/share host.
 * Rejects spoofed domains like `evilfacebook.com` or `facebook.com.evil.com`.
 */
export function isFacebookVideoUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase();
  if (!FACEBOOK_HOSTNAMES.has(host)) return false;
  // Require a non-root path or a ?v= video query param
  return parsed.pathname.length > 1 || parsed.searchParams.has('v');
}

/**
 * Returns true for official Bilibili Global / Bstation share and video links (`bili.im`, `bilibili.tv`).
 * Rejects spoofed hosts like `evilbilibili.tv` or `bili.im.evil.com`.
 */
export function isBilibiliVideoUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase();
  if (!BILIBILI_HOSTNAMES.has(host)) return false;
  return parsed.pathname.length > 1 || parsed.searchParams.has('aid') || parsed.searchParams.has('ep_id');
}

export function isResolvableVideoPageUrl(rawUrl: string): boolean {
  return isFacebookVideoUrl(rawUrl) || isBilibiliVideoUrl(rawUrl);
}
