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

const PORNHUB_HOSTNAMES = new Set([
  'pornhub.com',
  'www.pornhub.com',
  'm.pornhub.com',
  'rt.pornhub.com',
  'cn.pornhub.com',
  'jp.pornhub.com',
  'de.pornhub.com',
  'fr.pornhub.com',
  'es.pornhub.com',
  'pt.pornhub.com',
  'it.pornhub.com',
  'pl.pornhub.com',
  'nl.pornhub.com',
  'cz.pornhub.com',
  'pornhubpremium.com',
  'www.pornhubpremium.com',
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

/**
 * Returns true only for HTTPS/HTTP URLs pointing to an official Pornhub video/embed page.
 */
export function isPornhubVideoUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase();
  if (!PORNHUB_HOSTNAMES.has(host)) return false;
  const path = parsed.pathname.toLowerCase();
  return (
    (path.includes('view_video.php') && parsed.searchParams.has('viewkey')) ||
    /^\/embed\/[a-z0-9]+/i.test(path)
  );
}

export function isResolvableVideoPageUrl(rawUrl: string): boolean {
  return isFacebookVideoUrl(rawUrl) || isBilibiliVideoUrl(rawUrl) || isPornhubVideoUrl(rawUrl);
}
