import { isBilibiliVideoUrl } from '../src/shared/videoLinks';
import type { StreamSource, SubtitleTrack } from '../src/shared/types';
import { assertSafeExternalUrl, validateExternalUrlSyntax } from './security';

const BILI_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://www.bilibili.tv/',
};

const BILI_REFERER = 'https://www.bilibili.tv/';
const ALLOWED_BILI_CDN_SUFFIXES = [
  '.bilivideo.com',
  '.akamaized.net',
  '.bstarstatic.com',
  '.hdslb.com',
  '.bilibili.tv',
  '.biliintl.com',
];

export interface BilibiliIds {
  aid?: string;
  epId?: string;
}

export interface BilibiliSegmentBase {
  range?: string;
  index_range?: string;
}

export interface BilibiliMediaResource {
  id?: string;
  quality?: number;
  bandwidth?: number;
  codec_id?: number;
  duration?: number;
  size?: number;
  url?: string;
  backup_url?: string[];
  codecs?: string;
  width?: number;
  height?: number;
  mime_type?: string;
  frame_rate?: string;
  segment_base?: BilibiliSegmentBase;
}

export interface BilibiliVideoEntry {
  video_resource?: BilibiliMediaResource;
  stream_info?: {
    quality?: number;
    desc_text?: string;
    desc_words?: string;
  };
}

export interface BilibiliPlayurlPayload {
  quality?: number;
  duration?: number;
  expire_at?: number;
  video?: BilibiliVideoEntry[];
  audio_resource?: BilibiliMediaResource[];
}

export interface ResolvedBilibiliVideo {
  provider: 'bilibili';
  title: string;
  poster: string;
  canonicalUrl: string;
  ids: BilibiliIds;
  sources: StreamSource[];
  subtitles: SubtitleTrack[];
}

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isAllowedBilibiliCdnUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const parsed = validateExternalUrlSyntax(rawUrl);
  if (!parsed || parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_BILI_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix))
    ? parsed.toString()
    : null;
}

/**
 * Akamai mirror URLs often return 403 to server proxies due to client-IP pinning (`uipk`/`oi`),
 * whereas `*.bilivideo.com` backup mirrors allow clean HTTP 206 Range requests with `Referer: https://www.bilibili.tv/`.
 */
export function pickPreferredBilibiliCdnUrl(resource: BilibiliMediaResource | undefined | null): string | null {
  if (!resource) return null;
  const candidates: string[] = [];
  if (Array.isArray(resource.backup_url)) {
    for (const u of resource.backup_url) {
      if (typeof u === 'string' && u.trim()) candidates.push(u.trim());
    }
  }
  if (typeof resource.url === 'string' && resource.url.trim()) {
    candidates.push(resource.url.trim());
  }

  const validUrls: string[] = [];
  for (const c of candidates) {
    const safe = isAllowedBilibiliCdnUrl(c);
    if (safe && !validUrls.includes(safe)) {
      validUrls.push(safe);
    }
  }
  if (validUrls.length === 0) return null;

  const bilivideoFirst = validUrls.find((u) => {
    try {
      return new URL(u).hostname.toLowerCase().endsWith('.bilivideo.com');
    } catch {
      return false;
    }
  });
  return bilivideoFirst || validUrls[0];
}

export function parseBilibiliIdsFromUrl(rawUrl: string): BilibiliIds | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const videoMatch = parsed.pathname.match(/\/video\/(\d{4,24})(?:\/|$)/i);
  if (videoMatch?.[1]) {
    return { aid: videoMatch[1] };
  }

  const playMatch = parsed.pathname.match(/\/play\/\d+\/(\d{2,24})(?:\/|$)/i);
  if (playMatch?.[1]) {
    return { epId: playMatch[1] };
  }

  const qAid = parsed.searchParams.get('aid');
  if (qAid && /^\d{4,24}$/.test(qAid)) {
    return { aid: qAid };
  }

  const qEp = parsed.searchParams.get('ep_id');
  if (qEp && /^\d{2,24}$/.test(qEp)) {
    return { epId: qEp };
  }

  return null;
}

function toProxiedM4sUrl(cdnUrl: string): string {
  const params = new URLSearchParams({
    u: cdnUrl,
    r: BILI_REFERER,
  });
  return `/api/media-proxy?${params.toString()}`;
}

function isHevcCodec(codecs: string | undefined): boolean {
  const c = String(codecs || '').toLowerCase();
  return c.startsWith('hvc1') || c.startsWith('hev1') || c.includes('hevc') || c.includes('265');
}

function rankVideoEntries(entries: BilibiliVideoEntry[]): BilibiliVideoEntry[] {
  return [...entries]
    .filter((entry) => Boolean(pickPreferredBilibiliCdnUrl(entry.video_resource)))
    .sort((a, b) => {
      const aHevc = isHevcCodec(a.video_resource?.codecs) ? 1 : 0;
      const bHevc = isHevcCodec(b.video_resource?.codecs) ? 1 : 0;
      if (aHevc !== bHevc) return aHevc - bHevc; // H.264 before HEVC
      const qA = Number(a.stream_info?.quality ?? a.video_resource?.quality ?? 0);
      const qB = Number(b.stream_info?.quality ?? b.video_resource?.quality ?? 0);
      return qB - qA;
    });
}

function buildIdQueryParam(ids: BilibiliIds): string {
  if (ids.aid) return `aid=${encodeURIComponent(ids.aid)}`;
  if (ids.epId) return `ep_id=${encodeURIComponent(ids.epId)}`;
  throw new Error('Missing Bilibili video or episode ID.');
}

function normalizeByteRange(raw: string | undefined): string | null {
  const clean = String(raw || '').trim();
  return /^\d+-\d+$/.test(clean) ? clean : null;
}

export function selectBilibiliVideoAndAudio(
  playurl: BilibiliPlayurlPayload,
  targetQn?: number,
): {
  video: BilibiliMediaResource;
  videoUrl: string;
  qualityLabel: string;
  qualityNum: number;
  isHevc: boolean;
  audio: BilibiliMediaResource | null;
  audioUrl: string | null;
} {
  const ranked = rankVideoEntries(Array.isArray(playurl.video) ? playurl.video : []);
  if (ranked.length === 0) {
    throw new Error('Bilibili did not return any playable video streams for this link.');
  }

  let chosen = ranked[0];
  if (targetQn && Number.isFinite(targetQn)) {
    const exact = ranked.find(
      (entry) => Number(entry.stream_info?.quality ?? entry.video_resource?.quality ?? 0) === targetQn,
    );
    if (exact) chosen = exact;
  }

  const video = chosen.video_resource!;
  const videoUrl = pickPreferredBilibiliCdnUrl(video);
  if (!videoUrl) {
    throw new Error('No accessible Bilibili CDN URL returned for this video.');
  }

  const audios = Array.isArray(playurl.audio_resource) ? playurl.audio_resource : [];
  const audio = audios.find((a) => Boolean(pickPreferredBilibiliCdnUrl(a))) || null;
  const audioUrl = audio ? pickPreferredBilibiliCdnUrl(audio) : null;

  const qualityNum = Number(chosen.stream_info?.quality ?? video.quality ?? 16);
  const qualityLabel =
    String(chosen.stream_info?.desc_words || chosen.stream_info?.desc_text || '').trim() ||
    (video.height ? `${Math.min(video.width || video.height, video.height)}P` : 'SD');

  return {
    video,
    videoUrl,
    qualityLabel,
    qualityNum,
    isHevc: isHevcCodec(video.codecs),
    audio,
    audioUrl,
  };
}

export function buildBilibiliMpdXml(playurl: BilibiliPlayurlPayload, targetQn?: number): string {
  const selected = selectBilibiliVideoAndAudio(playurl, targetQn);
  const v = selected.video;
  const vInit = normalizeByteRange(v.segment_base?.range);
  const vIdx = normalizeByteRange(v.segment_base?.index_range);
  if (!vInit || !vIdx) {
    throw new Error('Bilibili DASH video segment ranges are unavailable for this stream.');
  }

  const durationMs = Number(playurl.duration ?? v.duration ?? 0);
  const durationSec = durationMs > 0 ? Math.max(1, durationMs / 1000) : 60;
  const isoDur = `PT${durationSec.toFixed(3)}S`;

  const videoWidth = Math.max(64, Number(v.width || 640));
  const videoHeight = Math.max(64, Number(v.height || 360));
  const videoBandwidth = Math.max(64_000, Number(v.bandwidth || 350_000));
  const videoCodecs = escapeXml(String(v.codecs || 'avc1.64001E'));
  const videoProxy = escapeXml(toProxiedM4sUrl(selected.videoUrl));

  let audioSetXml = '';
  if (selected.audio && selected.audioUrl) {
    const a = selected.audio;
    const aInit = normalizeByteRange(a.segment_base?.range);
    const aIdx = normalizeByteRange(a.segment_base?.index_range);
    if (aInit && aIdx) {
      const audioBandwidth = Math.max(32_000, Number(a.bandwidth || 96_000));
      const audioCodecs = escapeXml(String(a.codecs || 'mp4a.40.2'));
      const audioProxy = escapeXml(toProxiedM4sUrl(selected.audioUrl));
      audioSetXml = `
    <AdaptationSet id="2" contentType="audio" mimeType="audio/mp4" segmentAlignment="true">
      <Representation id="audio-${escapeXml(String(a.quality || 30216))}" bandwidth="${audioBandwidth}" codecs="${audioCodecs}" audioSamplingRate="44100">
        <BaseURL>${audioProxy}</BaseURL>
        <SegmentBase indexRange="${aIdx}">
          <Initialization range="${aInit}" />
        </SegmentBase>
      </Representation>
    </AdaptationSet>`;
    }
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" mediaPresentationDuration="${isoDur}" minBufferTime="PT2.000S">
  <Period id="0" duration="${isoDur}">
    <AdaptationSet id="1" contentType="video" mimeType="video/mp4" segmentAlignment="true">
      <Representation id="video-${selected.qualityNum}" bandwidth="${videoBandwidth}" width="${videoWidth}" height="${videoHeight}" codecs="${videoCodecs}">
        <BaseURL>${videoProxy}</BaseURL>
        <SegmentBase indexRange="${vIdx}">
          <Initialization range="${vInit}" />
        </SegmentBase>
      </Representation>
    </AdaptationSet>${audioSetXml}
  </Period>
</MPD>`;
}

export async function followBilibiliUrlRedirects(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 12_000,
): Promise<{ canonicalUrl: string; ids: BilibiliIds }> {
  const trimmed = String(rawUrl || '').trim();
  if (!isBilibiliVideoUrl(trimmed)) {
    throw new Error('Paste a valid bili.im or bilibili.tv video link.');
  }

  let currentUrl = trimmed;
  const maxRedirects = 6;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isBilibiliVideoUrl(currentUrl)) {
      throw new Error('Bilibili link redirected to an unsupported host.');
    }
    const directIds = parseBilibiliIdsFromUrl(currentUrl);
    if (directIds) {
      return { canonicalUrl: currentUrl, ids: directIds };
    }

    await assertSafeExternalUrl(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(currentUrl, {
        method: 'GET',
        headers: BILI_BROWSER_HEADERS,
        redirect: 'manual',
        signal: controller.signal,
      });

      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});

      if (response.status >= 300 && response.status < 400 && location) {
        const nextUrl = new URL(location, currentUrl).toString();
        if (!isBilibiliVideoUrl(nextUrl)) {
          throw new Error('Bilibili link redirected to an unsupported host.');
        }
        currentUrl = nextUrl;
        continue;
      }

      throw new Error('Could not find a Bilibili video ID from this share link.');
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Too many redirects from Bilibili short link.');
}

export async function fetchBilibiliPlayurl(
  ids: BilibiliIds,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<BilibiliPlayurlPayload> {
  const candidates: string[] = [];
  if (ids.aid) {
    candidates.push(
      `https://api.bilibili.tv/intl/gateway/web/playurl?s_locale=en_US&platform=web&aid=${encodeURIComponent(
        ids.aid,
      )}&qn=80&type=0&device=wap&tf=0&spm_id=bstar-web.ugc-video-detail.0.0&from_spm_id=`,
    );
  } else if (ids.epId) {
    candidates.push(
      `https://api.bilibili.tv/intl/gateway/web/v2/ogv/playurl?s_locale=en_US&platform=web&ep_id=${encodeURIComponent(
        ids.epId,
      )}&qn=80&type=0&device=wap`,
      `https://api.bilibili.tv/intl/gateway/web/playurl?s_locale=en_US&platform=web&ep_id=${encodeURIComponent(
        ids.epId,
      )}&qn=80&type=0&device=wap`,
    );
  } else {
    throw new Error('Missing Bilibili video ID.');
  }

  let lastError = 'Bilibili stream API did not return playback data.';

  for (const apiUrl of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(apiUrl, {
        method: 'GET',
        headers: BILI_BROWSER_HEADERS,
        signal: controller.signal,
      });
      if (!response.ok) {
        lastError = `Bilibili API returned HTTP ${response.status}.`;
        continue;
      }
      const json = (await response.json()) as {
        code?: number;
        message?: string;
        data?: { playurl?: BilibiliPlayurlPayload };
      };
      if (json.code !== 0 || !json.data?.playurl) {
        lastError = json.message || `Bilibili API returned code ${json.code ?? 'unknown'}.`;
        continue;
      }
      return json.data.playurl;
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(lastError);
}

async function fetchBilibiliSubtitles(
  ids: BilibiliIds,
  fetchImpl: typeof fetch = fetch,
): Promise<SubtitleTrack[]> {
  const episodeId = ids.epId || ids.aid;
  if (!episodeId) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://api.bilibili.tv/intl/gateway/web/v2/subtitle?s_locale=en_US&platform=web&episode_id=${encodeURIComponent(
      episodeId,
    )}`;
    const res = await fetchImpl(url, { headers: BILI_BROWSER_HEADERS, signal: controller.signal });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: {
        subtitles?: Array<{ key?: string; lang?: string; url?: string; title?: string }>;
        video_subtitle?: Array<{ lang_key?: string; lang?: string; srt?: { url?: string } }>;
      };
    };
    const tracks: SubtitleTrack[] = [];
    const seen = new Set<string>();
    const pushTrack = (id: string, label: string, lang: string, rawSubUrl: string) => {
      if (!rawSubUrl || seen.has(rawSubUrl)) return;
      if (!/\.(srt|vtt)(\?|$)/i.test(rawSubUrl)) return;
      const safe = validateExternalUrlSyntax(rawSubUrl);
      if (!safe) return;
      seen.add(rawSubUrl);
      tracks.push({
        id,
        label,
        lang: lang || 'en',
        url: safe.toString(),
        proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(safe.toString())}`,
        format: safe.pathname.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt',
      });
    };

    for (const s of json.data?.subtitles || []) {
      if (s?.url) {
        pushTrack(
          `bili-sub-${s.key || tracks.length}`,
          s.title || s.lang || 'Subtitle',
          s.key || 'en',
          s.url,
        );
      }
    }
    for (const s of json.data?.video_subtitle || []) {
      if (s?.srt?.url) {
        pushTrack(
          `bili-vsub-${s.lang_key || tracks.length}`,
          s.lang || s.lang_key || 'Subtitle',
          s.lang_key || 'en',
          s.srt.url,
        );
      }
    }
    return tracks;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export function buildBilibiliStreamSources(
  ids: BilibiliIds,
  playurl: BilibiliPlayurlPayload,
): StreamSource[] {
  const ranked = rankVideoEntries(Array.isArray(playurl.video) ? playurl.video : []);
  const idParam = buildIdQueryParam(ids);
  const durationSec =
    Number(playurl.duration || 0) > 0 ? Math.round(Number(playurl.duration) / 1000) : undefined;

  const sources: StreamSource[] = [];
  const seenKey = new Set<string>();

  for (const entry of ranked) {
    const v = entry.video_resource;
    if (!v) continue;
    const qn = Number(entry.stream_info?.quality ?? v.quality ?? 0);
    if (!qn) continue;
    const hevc = isHevcCodec(v.codecs);
    const dedupeKey = `${qn}:${hevc ? 'hevc' : 'h264'}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    const desc =
      String(entry.stream_info?.desc_words || entry.stream_info?.desc_text || '').trim() ||
      (v.height ? `${Math.min(v.width || v.height, v.height)}P` : 'SD');
    const codecLabel = hevc ? 'HEVC' : 'H.264';
    const mpdPath = `/api/bilibili/stream.mpd?${idParam}&qn=${qn}`;
    const compatPath = `/api/bilibili/compat?${idParam}&qn=${qn}`;

    sources.push({
      id: `bili-${ids.aid || ids.epId}-${qn}-${hevc ? 'hevc' : 'h264'}`,
      label: `Bilibili ${desc} (${codecLabel})`,
      url: mpdPath,
      proxiedUrl: mpdPath,
      compatUrl: compatPath,
      quality: desc,
      codec: codecLabel,
      isHls: false,
      isDash: true,
      hasCookie: false,
      durationSec,
      hostLabel: 'bilibili.tv',
    });
  }

  return sources;
}

export async function resolveBilibiliVideo(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<{ resolved: ResolvedBilibiliVideo; playurl: BilibiliPlayurlPayload }> {
  const { canonicalUrl, ids } = await followBilibiliUrlRedirects(rawUrl, fetchImpl, timeoutMs);
  const [playurl, subtitles] = await Promise.all([
    fetchBilibiliPlayurl(ids, fetchImpl, timeoutMs),
    fetchBilibiliSubtitles(ids, fetchImpl),
  ]);

  const sources = buildBilibiliStreamSources(ids, playurl);
  if (sources.length === 0) {
    throw new Error('No playable streams returned by Bilibili for this link.');
  }

  const labelId = ids.aid || ids.epId || 'Video';
  return {
    resolved: {
      provider: 'bilibili',
      title: `Bilibili ${ids.epId ? `Episode ${labelId}` : `Video ${labelId}`}`,
      poster: '',
      canonicalUrl,
      ids,
      sources,
      subtitles,
    },
    playurl,
  };
}
