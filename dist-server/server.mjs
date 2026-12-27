// server.ts
import http from "node:http";
import crypto5 from "node:crypto";
import path3 from "node:path";
import fs3 from "node:fs";
import { Readable } from "node:stream";
import zlib from "node:zlib";
import express from "express";
import dotenv from "dotenv";
import { WebSocketServer, WebSocket } from "ws";

// server/moviebox.ts
import crypto from "node:crypto";

// src/shared/searchFilter.ts
var ANIMATED_GENRE_RE = /\b(anime|animation|hentai|ecchi|cartoon)\b/i;
var ANIMATED_TITLE_RE = /\b(hentai|ecchi|doujin|the\s+animation)\b/i;
var ADULT_GENRE_RE = /(?:\b18\+|\b(?:adult|aiadult|erotic|porn|xxx|jav|nsfw)\b)/i;
var HENTAI_SIGNAL_RE = /\b(hentai|ecchi|doujin|ahegao|oppai|waifu|imouto|tsurezure|harem|overflow|the\s+animation|succubus|shishunki|futanari)\b/i;
var PORN_TITLE_RE = /\b(porn|pornhub|xvideos|xnxx|brazzers|bangbros|blacked|naughty\s*america|onlyfans|inkaporn|jav|xxx|nsfw|creampie|creampied|cumshot|cumming|cumms|cum|blowjob|handjob|pegging|amateur|stepsis|stepsister|stepmom|stepmother|stepbro|pawg|anal|pussy|cock|dick|tits|milf|orgasm|slut|whore|gangbang|threesome|deepthroat|fucked|fucking)\b/i;
var NON_ADULT_MAINSTREAM_GENRE_RE = /\b(comedy|drama|documentary|mystery|horror|thriller|sci-fi|action|adventure|family|crime|war|history|sport|music|western|biography)\b/i;
var HENTAI_QUERY_RE = /\b(hentai|ecchi|doujin|ahegao|oppai|futanari|yaoi|yuri)\b/i;
var PORN_QUERY_RE = /\b(porn|pornhub|xvideos|xnxx|brazzers|bangbros|onlyfans|inkaporn|jav|xxx|nsfw|creampie|blowjob|handjob|pegging|amateur|pawg|milf|stepsis|stepsister|stepmom|stepbro|anal)\b/i;
var ADULT_MIXED_QUERY_RE = /(?:\b18\+|\b(?:adult|sex|erotic|nude|uncensored|hot|waifu|harem|schoolgirl|teacher|maid|secretary|nurse)\b)/i;
function detectSearchQueryIntent(query) {
  const q = query.trim();
  if (!q) return "general";
  const hasHentai = HENTAI_QUERY_RE.test(q);
  const hasPorn = PORN_QUERY_RE.test(q);
  if (hasHentai && !hasPorn) return "hentai";
  if (hasPorn && !hasHentai) return "porn";
  if (hasHentai && hasPorn) return "mixed";
  if (ADULT_MIXED_QUERY_RE.test(q)) return "mixed";
  return "general";
}
function isAnimatedMedia(item) {
  const genre = (item.genre || "").trim();
  const title = (item.title || "").trim();
  return ANIMATED_GENRE_RE.test(genre) || ANIMATED_TITLE_RE.test(title);
}
function classifySearchMedia(item, query = "", forcedMode) {
  const genre = (item.genre || "").trim();
  const title = (item.title || "").trim();
  const desc = (item.description || "").trim();
  const animated = isAnimatedMedia(item);
  const hasAdultGenre = ADULT_GENRE_RE.test(genre);
  const hasHentaiSignal = HENTAI_SIGNAL_RE.test(title) || HENTAI_SIGNAL_RE.test(genre) || HENTAI_SIGNAL_RE.test(desc);
  const hasPornTitle = PORN_TITLE_RE.test(title) || PORN_TITLE_RE.test(desc);
  const intent = detectSearchQueryIntent(query);
  if (animated) {
    if (forcedMode === "porn") {
      return "general";
    }
    if (forcedMode === "hentai" || hasAdultGenre || hasHentaiSignal || intent === "hentai" || intent === "mixed" || intent === "porn") {
      return "hentai";
    }
    return "general";
  }
  if (hasAdultGenre) {
    return "porn";
  }
  if (hasPornTitle && !NON_ADULT_MAINSTREAM_GENRE_RE.test(genre)) {
    return "porn";
  }
  if (forcedMode === "porn" && hasPornTitle && !/\b(comedy|documentary|mystery|horror|war|history)\b/i.test(genre)) {
    return "porn";
  }
  return "general";
}
function filterSearchItemsForMode(items, query, adultFilter) {
  if (adultFilter === "hentai") {
    return items.filter((item) => classifySearchMedia(item, query, "hentai") === "hentai");
  }
  if (adultFilter === "porn") {
    return items.filter((item) => classifySearchMedia(item, query, "porn") === "porn");
  }
  const intent = detectSearchQueryIntent(query);
  if (intent === "hentai") {
    const withoutPorn = items.filter((item) => classifySearchMedia(item, query) !== "porn");
    const hentaiOnly = withoutPorn.filter((item) => {
      if (classifySearchMedia(item, query) === "hentai") return true;
      const text = `${item.title} ${item.genre || ""}`;
      return HENTAI_QUERY_RE.test(text);
    });
    return hentaiOnly.length > 0 ? hentaiOnly : withoutPorn;
  }
  if (intent === "porn") {
    const withoutHentai = items.filter((item) => classifySearchMedia(item, query) !== "hentai");
    const pornOnly = withoutHentai.filter((item) => classifySearchMedia(item, query) === "porn");
    if (pornOnly.length > 0) {
      const rest = withoutHentai.filter((item) => classifySearchMedia(item, query) !== "porn");
      return [...pornOnly, ...rest];
    }
    return withoutHentai;
  }
  return items;
}

// server/security.ts
import dns from "node:dns/promises";
import net from "node:net";
function isPrivateIpv4(ip) {
  const parts = ip.split(".").map(Number);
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
function isPrivateIpv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::1" || ip === "::") return true;
  if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) return true;
  if (ip.startsWith("::ffff:")) {
    return isPrivateIpv4(ip.slice("::ffff:".length));
  }
  return false;
}
function isPrivateIpAddress(ip) {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true;
}
function validateExternalUrlSyntax(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") {
    return null;
  }
  if (net.isIP(host) !== 0 && isPrivateIpAddress(host)) {
    return null;
  }
  return parsed;
}
var DNS_CACHE_TTL_MS = 6e4;
var DNS_CACHE_MAX_ENTRIES = 256;
var safeDnsCache = /* @__PURE__ */ new Map();
async function assertSafeExternalUrl(rawUrl) {
  const parsed = validateExternalUrlSyntax(rawUrl);
  if (!parsed) {
    throw new Error("Blocked or invalid external URL.");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIP(host) === 0) {
    const now = Date.now();
    const cachedUntil = safeDnsCache.get(host);
    if (cachedUntil && cachedUntil > now) {
      return parsed;
    }
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (!records.length) {
      throw new Error("Could not resolve target host.");
    }
    for (const rec of records) {
      if (isPrivateIpAddress(rec.address)) {
        safeDnsCache.delete(host);
        throw new Error("Target host resolves to a restricted address.");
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
function rewriteHlsPlaylist(playlist, baseUrl, extraQuery) {
  const makeProxyUrl = (candidate) => {
    let absolute;
    try {
      absolute = new URL(candidate, baseUrl).toString();
    } catch {
      return candidate;
    }
    if (!validateExternalUrlSyntax(absolute)) {
      return candidate;
    }
    const params = new URLSearchParams({ u: absolute });
    if (extraQuery.cookie) params.set("c", extraQuery.cookie);
    if (extraQuery.referer) params.set("r", extraQuery.referer);
    return `/api/media-proxy?${params.toString()}`;
  };
  return playlist.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith("#")) {
      return line.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${makeProxyUrl(uri)}"`);
    }
    return makeProxyUrl(trimmed);
  }).join("\n");
}
function escapeXmlAttr(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}
function decodeBasicXmlEntities(value) {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
function encodeDashTemplateSegmentParam(segPart) {
  return segPart.split(/(\$[A-Za-z0-9_%-]+\$)/g).map((chunk, idx) => idx % 2 === 1 ? chunk : encodeURIComponent(chunk)).join("");
}
function resolveDashProxySegmentUrl(baseUrl, segmentPath) {
  const cleanSeg = String(segmentPath || "").trim();
  const segPathname = cleanSeg.split(/[?#]/)[0] || "";
  if (!cleanSeg || cleanSeg.includes("\\") || cleanSeg.includes("\0") || /(^|[\\/])\.\.([\\/]|$)/.test(segPathname)) {
    throw new Error("Invalid segment path.");
  }
  const safeBase = validateExternalUrlSyntax(baseUrl);
  if (!safeBase) {
    throw new Error("Invalid base URL.");
  }
  const resolved = new URL(cleanSeg, safeBase).toString();
  if (!validateExternalUrlSyntax(resolved)) {
    throw new Error("Resolved segment URL is not allowed.");
  }
  return resolved;
}
function rewriteDashManifest(mpdXml, manifestUrl, extraQuery) {
  let manifestDir;
  try {
    manifestDir = new URL(".", manifestUrl).toString();
  } catch {
    return mpdXml;
  }
  let effectiveBase = manifestDir;
  let output = mpdXml.replace(/<BaseURL([^>]*)>([^<]+)<\/BaseURL>/gi, (full, attrs, rawInner) => {
    const inner = decodeBasicXmlEntities(rawInner.trim());
    if (!inner) return full;
    let resolved;
    try {
      resolved = new URL(inner, manifestDir).toString();
    } catch {
      return full;
    }
    if (!validateExternalUrlSyntax(resolved)) return full;
    if (/\.(mp4|m4v|m4s|webm|mpd)(\?|$)/i.test(resolved)) {
      const params = new URLSearchParams({ u: resolved });
      if (extraQuery.cookie) params.set("c", extraQuery.cookie);
      if (extraQuery.referer) params.set("r", extraQuery.referer);
      return `<BaseURL${attrs}>${escapeXmlAttr(`/api/media-proxy?${params.toString()}`)}</BaseURL>`;
    }
    effectiveBase = resolved.endsWith("/") ? resolved : `${resolved}/`;
    return "";
  });
  const makeTemplateProxyUrl = (candidate) => {
    const trimmed = decodeBasicXmlEntities(candidate.trim());
    if (!trimmed) return candidate;
    let baseDir = effectiveBase;
    let segPart = trimmed;
    if (/^https?:\/\//i.test(trimmed)) {
      const pathBoundary = trimmed.split(/[?#]/)[0];
      const lastSlash = pathBoundary.lastIndexOf("/");
      if (lastSlash <= 8) return candidate;
      const prefix = trimmed.slice(0, lastSlash + 1);
      if (!validateExternalUrlSyntax(prefix)) return candidate;
      baseDir = prefix;
      segPart = trimmed.slice(lastSlash + 1);
    } else if (trimmed.startsWith("/")) {
      try {
        const originBase = new URL(trimmed, effectiveBase);
        const fullHref = originBase.href;
        const pathBoundary = fullHref.split(/[?#]/)[0];
        const lastSlash = pathBoundary.lastIndexOf("/");
        baseDir = fullHref.slice(0, lastSlash + 1);
        segPart = fullHref.slice(lastSlash + 1);
      } catch {
        return candidate;
      }
    }
    const params = new URLSearchParams({ base: baseDir });
    if (extraQuery.cookie) params.set("c", extraQuery.cookie);
    if (extraQuery.referer) params.set("r", extraQuery.referer);
    const rawUrl = `/api/media-proxy?${params.toString()}&seg=${encodeDashTemplateSegmentParam(segPart)}`;
    return escapeXmlAttr(rawUrl);
  };
  output = output.replace(
    /\b(initialization|media)="([^"]+)"/gi,
    (_m, attr, val) => `${attr}="${makeTemplateProxyUrl(val)}"`
  );
  return output;
}

// server/moviebox.ts
var HOST_POOL = [
  "https://apig.inmoviebox.com",
  "https://api6.aoneroom.com",
  "https://api5.aoneroom.com",
  "https://api4.aoneroom.com",
  "https://api4sg.aoneroom.com",
  "https://api3.aoneroom.com",
  "https://api6sg.aoneroom.com",
  "https://api.inmoviebox.com"
];
var RETRY_STATUS_CODES = /* @__PURE__ */ new Set([403, 406, 407, 429, 500, 502, 503, 504]);
var GATEWAY_SECRET_ONLINE = "76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O";
var STOCK_CERT_SHA256 = "03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410";
var BUILD_TAG_SALT = "oneroom";
var SIGNATURE_BODY_MAX_BYTES = 102400;
var H5_API_BASE = "https://h5-api.aoneroom.com";
var H5_FALLBACK_DOMAIN = "https://123movienow.cc";
var H5_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var H5_FETCH_TOKEN = "h5sec\xA0";
var DEPRECATION_MARKERS = [
  "notice.mp4",
  "1c7de0bd3393702d9191801f15f88f8d",
  "9a0461bc39da389663bf3dbb17091d3f",
  "80da52722ee7de7a4303290af6783424",
  "b164fbfb4347792950bdfbfb563d39d9"
];
function md5Hex(input) {
  if (!input || typeof input === "string" && input.length === 0) return "";
  return crypto.createHash("md5").update(input).digest("hex");
}
function randomHex(len) {
  return crypto.randomBytes(Math.ceil(len / 2)).toString("hex").slice(0, len);
}
function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
function generateClientToken() {
  const ts = String(Date.now());
  const reversed = ts.split("").reverse().join("");
  return `${ts},${md5Hex(reversed)}`;
}
function generateXClientBuild(ts = Date.now()) {
  const rand = Math.floor(Math.random() * 1e3);
  const stamp = `${Math.floor(ts / 1e3)}${String(ts % 1e3).padStart(3, "0")}000${rand}`;
  const hash = md5Hex(`${STOCK_CERT_SHA256}${BUILD_TAG_SALT}${stamp}`);
  return `${stamp}.${hash}`;
}
function randomSpoofedIp() {
  const prefixes = ["103.241", "49.36", "117.195", "106.198", "122.162", "157.32", "182.70", "103.58"];
  const prefix = pick(prefixes);
  const c = 1 + Math.floor(Math.random() * 252);
  const d = 1 + Math.floor(Math.random() * 252);
  return `${prefix}.${c}.${d}`;
}
function generateTrSignature(method, fullUrl, bodyData = "", ts = Date.now()) {
  const parsed = new URL(fullUrl);
  const params = [];
  parsed.searchParams.forEach((v, k) => params.push([k, v]));
  params.sort((a, b) => a[0].localeCompare(b[0]));
  const resource = params.length ? `${parsed.pathname}?${params.map(([k, v]) => `${k}=${v}`).join("&")}` : parsed.pathname;
  const bodyBytes = Buffer.from(bodyData, "utf-8");
  const bodyForMd5 = bodyBytes.subarray(0, SIGNATURE_BODY_MAX_BYTES);
  const bodyMd5 = bodyBytes.length ? md5Hex(bodyForMd5) : "";
  const canonical = [
    method.toUpperCase(),
    "application/json",
    "application/json;charset=UTF-8",
    bodyBytes.length ? String(bodyBytes.length) : "",
    String(ts),
    bodyMd5,
    resource
  ].join("\n");
  const key = Buffer.from(GATEWAY_SECRET_ONLINE, "base64");
  const digest = crypto.createHmac("md5", key).update(canonical, "utf-8").digest("base64");
  return `${ts}|2|${digest}`;
}
function isTrapUrl(url) {
  if (!url) return true;
  const lower = url.toLowerCase();
  if (lower.includes("macdn.aoneroom.com") && lower.includes("/other/")) return true;
  return DEPRECATION_MARKERS.some((marker) => lower.includes(marker));
}
function parseMaxResolution(quality) {
  const matches = String(quality || "").match(/\d{3,4}/g);
  if (!matches) return 0;
  return matches.reduce((max, n) => {
    const val = parseInt(n, 10);
    return Number.isFinite(val) && val > max ? val : max;
  }, 0);
}
function normalizeStreamQuality(rawQuality, url) {
  const lowerUrl = String(url || "").toLowerCase();
  const lowPathMatch = lowerUrl.match(/\/low\/(\d{3,4})p\//i);
  if (lowPathMatch?.[1]) {
    return `${lowPathMatch[1]}p`;
  }
  const clean = String(rawQuality || "").trim();
  if (!clean) return "Auto";
  if (/^\d{3,4}$/.test(clean)) return `${clean}p`;
  return clean;
}
function ensure720pSource(sources) {
  if (sources.length === 0) return sources;
  if (sources.some((s) => parseMaxResolution(s.quality) === 720)) {
    return sources;
  }
  const hdBase = sources.find((s) => parseMaxResolution(s.quality) > 720 && s.compatUrl);
  if (!hdBase || !hdBase.compatUrl) {
    return sources;
  }
  const sep = hdBase.compatUrl.includes("?") ? "&" : "?";
  const hd720Url = `${hdBase.compatUrl}${sep}q=720`;
  const derived720 = {
    ...hdBase,
    id: `${hdBase.id}-720p`,
    label: "Mirror \xB7 720p",
    proxiedUrl: hd720Url,
    compatUrl: hd720Url,
    needsCompat: true,
    quality: "720p",
    codec: "h264",
    isHls: false,
    isDash: false
  };
  let insertIdx = sources.findIndex((s) => {
    const res = parseMaxResolution(s.quality);
    return res > 0 && res < 720;
  });
  if (insertIdx === -1) insertIdx = sources.length;
  const combined = [
    ...sources.slice(0, insertIdx),
    derived720,
    ...sources.slice(insertIdx)
  ];
  return combined.map((src, idx) => ({
    ...src,
    label: `Mirror ${idx + 1} \xB7 ${src.quality || "Auto"}${src.isDash ? " \xB7 DASH" : ""}`
  }));
}
function safePosterUrl(raw) {
  if (typeof raw !== "string") return "";
  let trimmed = raw.trim();
  if (trimmed.startsWith("//")) trimmed = `https:${trimmed}`;
  if (!validateExternalUrlSyntax(trimmed)) return "";
  return `/api/poster-proxy?u=${encodeURIComponent(trimmed)}`;
}
function extractImage(item) {
  const terms = ["poster", "cover", "horizontalPoster", "horizontalCover", "image", "img", "thumb", "thumbnail", "banner", "pic", "picture"];
  for (const key of terms) {
    const val = item[key];
    if (typeof val === "string" && (val.startsWith("http") || val.startsWith("//"))) {
      return val;
    }
    if (val && typeof val === "object") {
      if (typeof val.url === "string" && val.url) return val.url;
      if (val.image && typeof val.image.url === "string" && val.image.url) return val.image.url;
    }
  }
  return "";
}
function extractItems(node, depth = 0) {
  if (depth > 5 || !node) return [];
  if (Array.isArray(node)) {
    const out = [];
    for (const entry of node) {
      if (!entry || typeof entry !== "object") continue;
      const obj = entry;
      if (obj.subjectId || obj.subject || obj.title && (obj.cover || obj.poster || obj.id)) {
        out.push(obj);
      } else {
        out.push(...extractItems(obj.items || obj.subjects || obj.list || obj.content, depth + 1));
      }
    }
    return out;
  }
  if (typeof node === "object") {
    const obj = node;
    const keys = ["items", "subjects", "list", "results", "data", "operateList", "sections", "content", "banner"];
    const out = [];
    for (const k of keys) {
      if (obj[k]) out.push(...extractItems(obj[k], depth + 1));
    }
    return out;
  }
  return [];
}
function mapMediaItem(src) {
  const item = src.subject && typeof src.subject === "object" ? src.subject : src;
  const id = String(item.subjectId || item.id || "").trim();
  const title = String(
    item.title || item.name || item.subjectName || item.subject_name || ""
  ).trim();
  if (!id || id === "0" || !title) return null;
  const rawType = Number(item.subjectType || item.type || item.subject_type || 0);
  const subjectType = rawType === 2 || item.episodeCount || item.seasonCount || item.totalEpisode ? 2 : 1;
  const rel = String(item.releaseDate || item.releaseTime || item.year || "");
  const year = rel.length >= 4 ? rel.slice(0, 4) : "";
  const score = String(item.imdbRatingValue || item.imdbRate || item.starRating || item.score || "");
  let runtime;
  if (typeof item.duration === "number" && item.duration > 0) {
    const mins = item.duration > 600 ? Math.round(item.duration / 60) : item.duration;
    runtime = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
  } else if (typeof item.duration === "string" && item.duration.trim()) {
    runtime = item.duration.trim();
  }
  const country = String(item.countryName || item.country || item.area || "").trim() || void 0;
  return {
    id,
    title,
    poster: safePosterUrl(extractImage(item)),
    year: /^\d{4}$/.test(year) ? year : "",
    score: score && score !== "0" && score !== "0.0" ? score : "",
    subjectType,
    runtime,
    country,
    genre: typeof item.genre === "string" ? item.genre : void 0,
    description: typeof item.description === "string" ? item.description : ""
  };
}
var INDIAN_CONTENT_REGEX = /\b(india|indian|hindi|tamil|telugu|malayalam|kannada|punjabi|bengali|marathi|bhojpuri|gujarati|bollywood|tollywood|kollywood|mollywood)\b/i;
function isNonIndianTitle(item) {
  const combined = `${item.country || ""} ${item.genre || ""} ${item.title} ${item.description || ""}`;
  return !INDIAN_CONTENT_REGEX.test(combined);
}
function isPureAiReel(item) {
  if (!isNonIndianTitle(item)) return false;
  const title = item.title.trim();
  if (!title || title.length > 140) return false;
  if (/violates public order|inappropriate and vulgar themes/i.test(title)) return false;
  if (/\b(?:sirf|ki\s+kahani|seekho)\b/i.test(title)) return false;
  const genre = (item.genre || "").toLowerCase();
  if (genre === "aiadult") return true;
  if (genre.includes("minitv") || genre.includes("mobile game") || genre.includes("gameplay") || genre.includes("wrestling") || genre.includes("lecture") || genre.includes("afrobeats")) {
    return false;
  }
  if (/\b(?:je|j['’]|tu|nous|vous|ils?|elles?|on)\b(?:\s+[\w'’-]+){0,4}\s+ai\b/i.test(title)) {
    return false;
  }
  if (/自制\s*ai|ai漫剧|ai短剧/i.test(title)) return true;
  if (genre.includes("modern drama") || genre.includes("short")) {
    return /\b(ai|a\.i\.|artificial intelligence)\b/i.test(title);
  }
  return /(?:\bAI\b|\bA\.I\.|\bArtificial Intelligence\b|（AI|\(AI)/.test(title);
}
function matchesFeedCategory(item, category) {
  if (!isNonIndianTitle(item)) return false;
  const genre = (item.genre || "").toLowerCase();
  const country = (item.country || "").toLowerCase();
  switch (category) {
    case "aireels":
      return isPureAiReel(item);
    case "movie":
      return item.subjectType === 1;
    case "tv":
      return item.subjectType === 2;
    case "kdrama":
      return item.subjectType === 2 && !/united states|united kingdom|canada|australia|nigeria|germany|france/.test(country);
    case "anime":
      return genre.includes("anime") || genre.includes("animation") || country.includes("japan");
    case "action":
      return /\baction\b/i.test(genre);
    case "horror":
      return /\bhorror\b/i.test(genre);
    case "comedy":
      return /\bcomedy\b/i.test(genre);
    case "romance":
      return /\bromance\b/i.test(genre);
    default:
      return true;
  }
}
function dedupeMedia(items) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
function parseReleaseYear(year) {
  const match = String(year || "").match(/\b(19\d{2}|20\d{2})\b/);
  if (!match) return 0;
  const num = parseInt(match[1], 10);
  return Number.isFinite(num) ? num : 0;
}
function sortByYearDesc(items) {
  return items.map((item, idx) => ({ item, idx, year: parseReleaseYear(item.year) })).sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    return a.idx - b.idx;
  }).map((entry) => entry.item);
}
function normalizeSearchText(input) {
  return input.toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\bs\d{1,2}(?:\s*-\s*s\d{1,2})?\b/gi, " ").replace(/['’]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
var SEARCH_NOISE_REGEX = /\b(official\s+(?:teaser|trailer)|parody\s+trailer|vfx\s+breakdown|red\s+carpet|live\s+premiere|highlights|full\s+match|gameplay|remix|ost|extended\s+ver|theme\s+song|full\s+song|reaction|explained|recap|in\s+conversation|first\s+look|making\s+(?:of|season)|behind\s+the\s+scenes)\b/i;
function scoreSearchItem(item, query) {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) return 0;
  const tNorm = normalizeSearchText(item.title);
  const tStripped = tNorm.replace(/^(the|a|an)\s+/, "");
  const qStripped = qNorm.replace(/^(the|a|an)\s+/, "");
  const qTokens = qNorm.split(" ").filter(Boolean);
  let score = 0;
  if (tNorm === qNorm || qStripped && tStripped === qStripped) {
    score += 1200;
  } else if (tNorm.startsWith(`${qNorm} `) || qStripped && tStripped.startsWith(`${qStripped} `)) {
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
  if (tNorm.length > qNorm.length) {
    score -= Math.min(45, (tNorm.length - qNorm.length) * 0.6);
  }
  const rating = parseFloat(item.score || "");
  if (Number.isFinite(rating) && rating > 0) {
    score += rating * 32;
    if (rating >= 7.5) score += 80;
    else if (rating >= 6.5) score += 35;
    else if (rating < 4.5) score -= 90;
  } else {
    score -= 110;
  }
  if (SEARCH_NOISE_REGEX.test(item.title)) {
    score -= 420;
  }
  const year = parseReleaseYear(item.year);
  if (year >= 2e3) {
    score += Math.min(40, (year - 1995) * 1.2);
  }
  return score;
}
function rankSearchResults(items, query) {
  return dedupeMedia(items).map((item, idx) => ({
    item,
    idx,
    relevance: scoreSearchItem(item, query),
    year: parseReleaseYear(item.year),
    rating: parseFloat(item.score || "") || 0
  })).sort((a, b) => {
    if (Math.abs(b.relevance - a.relevance) > 0.01) return b.relevance - a.relevance;
    if (b.year !== a.year) return b.year - a.year;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.idx - b.idx;
  }).map((entry) => entry.item);
}
var MovieBoxService = class {
  constructor() {
    this.activeHostIdx = 0;
    this.token = "";
    this.userId = "";
    this.spoofedIp = randomSpoofedIp();
    this.cache = /* @__PURE__ */ new Map();
    this.visitorBootstrapped = false;
    this.h5Uuid = crypto.randomUUID();
    const [osVer, buildId] = pick([
      ["11", "RP1A.200720.011"],
      ["12", "S1B.220414.015"],
      ["13", "TQ2A.230405.003"]
    ]);
    const [model, brand] = pick([
      ["23078RKD5C", "Redmi"],
      ["2201117TY", "Redmi"],
      ["22101316G", "Redmi"],
      ["M2012K11AG", "Redmi"]
    ]);
    this.deviceInfo = {
      package_name: "com.community.oneroom",
      version_name: "4.0.03.0930.03",
      version_code: 50020132,
      os: "android",
      os_version: osVer,
      install_ch: "ps",
      device_id: randomHex(32),
      install_store: "ps",
      gaid: `${randomHex(8)}-${randomHex(4)}-${randomHex(4)}-${randomHex(4)}-${randomHex(12)}`,
      brand,
      model,
      system_language: "en",
      net: "NETWORK_WIFI",
      region: "PH",
      timezone: "Asia/Manila",
      sp_code: "51502",
      "X-Play-Mode": "2",
      _build_id: buildId
    };
  }
  getCached(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }
  setCached(key, value, ttlMs) {
    this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
    if (this.cache.size > 250) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    return value;
  }
  buildHeaders(baseUrl, ts, extra) {
    const buildTag = generateXClientBuild(ts);
    const publicInfo = {};
    for (const [k, v] of Object.entries(this.deviceInfo)) {
      if (!k.startsWith("_")) publicInfo[k] = v;
    }
    publicInfo["X-Client-Build"] = buildTag;
    const ua = `com.community.oneroom/${this.deviceInfo.version_code} (Linux; U; Android ${this.deviceInfo.os_version}; en_US; ${this.deviceInfo.model}; Build/${this.deviceInfo._build_id}; Cronet/135.0.7012.3)`;
    const headers = {
      "User-Agent": ua,
      Accept: "application/json",
      "Content-Type": "application/json;charset=UTF-8",
      "X-M-Version": String(this.deviceInfo.version_name),
      Referer: `${baseUrl}/`,
      "X-Sign-Version": "2.0",
      "X-Client-Token": generateClientToken(),
      "X-Client-Build": buildTag,
      "X-Client-Info": JSON.stringify(publicInfo),
      "X-Client-Status": "0",
      "X-Play-Mode": "2",
      "X-Forwarded-For": this.spoofedIp,
      appid: "4U01pxRu278GqCZKY9",
      region: "PH",
      lang: "en",
      os: "android",
      "X-Timestamp": String(ts)
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (this.userId) {
      headers["X-User-Id"] = this.userId;
    }
    if (extra) {
      Object.assign(headers, extra);
    }
    return headers;
  }
  async sendToHost(baseUrl, method, endpoint, params, bodyStr, timeoutMs, extraHeaders) {
    const parsedBase = new URL(baseUrl);
    const reqParams = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== void 0 && v !== null && String(v) !== "") {
        reqParams.set(k, String(v));
      }
    }
    if (!reqParams.has("host")) {
      reqParams.set("host", parsedBase.hostname);
    }
    const run = async (path4) => {
      const ts = Date.now();
      const sortedEntries = Array.from(reqParams.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      const query = sortedEntries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
      const sigQuery = sortedEntries.map(([k, v]) => `${k}=${v}`).join("&");
      const url = `${baseUrl}${path4}?${query}`;
      const sigUrl = `${baseUrl}${path4}?${sigQuery}`;
      const headers = this.buildHeaders(baseUrl, ts, extraHeaders);
      headers.Host = parsedBase.hostname;
      headers["x-tr-signature"] = generateTrSignature(method, sigUrl, bodyStr, ts);
      if (bodyStr && method === "POST") {
        headers["Content-Length"] = String(Buffer.byteLength(bodyStr, "utf-8"));
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(url, {
          method,
          headers,
          body: method === "POST" ? bodyStr : void 0,
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }
    };
    let res = await run(endpoint);
    if (res.status === 404) {
      const altEndpoint = endpoint.includes("/wefeed-mobile-bff") ? endpoint.replace("/wefeed-mobile-bff", "") : `/wefeed-mobile-bff${endpoint}`;
      if (altEndpoint && altEndpoint !== endpoint) {
        res = await run(altEndpoint);
      }
    }
    return res;
  }
  getActiveHost() {
    return HOST_POOL[this.activeHostIdx] || HOST_POOL[0];
  }
  getHostCount() {
    return HOST_POOL.length;
  }
  async request(method, endpoint, options = {}) {
    const bodyStr = options.data ? JSON.stringify(options.data) : "";
    const timeoutMs = options.timeoutMs ?? 8e3;
    const startIdx = this.activeHostIdx;
    let lastError = null;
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
          options.headers
        );
        const xUser = res.headers.get("x-user");
        if (xUser) {
          try {
            const parsed = JSON.parse(xUser);
            if (parsed.token) this.token = String(parsed.token);
            if (parsed.userId || parsed.uid) this.userId = String(parsed.userId || parsed.uid);
          } catch {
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
    throw lastError instanceof Error ? lastError : new Error("All MovieBox mirror hosts are currently unreachable.");
  }
  async ensureGuestSession() {
    if (this.visitorBootstrapped && this.token) return;
    this.visitorBootstrapped = true;
    try {
      const { json } = await this.request("POST", "/wefeed-mobile-bff/user-api/visitor-login", {
        data: {},
        timeoutMs: 5e3
      });
      const data = json?.data;
      if (data?.token) this.token = String(data.token);
      if (data?.userId || data?.uid) this.userId = String(data.userId || data.uid);
    } catch {
    }
  }
  async discoverH5Domain() {
    const cacheKey = "h5:domain";
    const hit = this.getCached(cacheKey);
    if (hit) return hit;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5e3);
    try {
      const res = await fetch(`${H5_API_BASE}/wefeed-h5api-bff/media-player/get-domain`, {
        headers: {
          "User-Agent": H5_USER_AGENT,
          "X-Client-Type": "h5",
          Accept: "application/json"
        },
        signal: controller.signal
      });
      if (res.ok) {
        const body = await res.json();
        const raw = typeof body?.data === "string" ? body.data.trim().replace(/\/+$/, "") : "";
        if (raw && validateExternalUrlSyntax(raw)) {
          return this.setCached(cacheKey, raw, 10 * 6e4);
        }
      }
    } catch {
    } finally {
      clearTimeout(timer);
    }
    return this.setCached(cacheKey, H5_FALLBACK_DOMAIN, 2 * 6e4);
  }
  async getH5DetailMeta(subjectId, domain) {
    const cacheKey = `h5:detail:${subjectId}`;
    const hit = this.getCached(cacheKey);
    if (hit) return hit;
    const headers = {
      "User-Agent": H5_USER_AGENT,
      Accept: "application/json",
      "x-request-lang": "en",
      "X-No-High-Risk-Restrict": "0",
      "x-fetc-url": H5_FETCH_TOKEN
    };
    for (const host of [H5_API_BASE, domain]) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6e3);
      try {
        const res = await fetch(
          `${host}/wefeed-h5api-bff/detail?subjectId=${encodeURIComponent(subjectId)}`,
          { headers, signal: controller.signal }
        );
        if (!res.ok) continue;
        const json = await res.json();
        const sub = json?.data?.subject;
        const detailPath = typeof sub?.detailPath === "string" ? sub.detailPath.trim() : "";
        if (detailPath) {
          const subjectType = Number(sub?.subjectType || 0) || void 0;
          const durationSec = Number(sub?.durationSeconds || sub?.duration || 0) || void 0;
          return this.setCached(cacheKey, { detailPath, subjectType, durationSec }, 15 * 6e4);
        }
      } catch {
      } finally {
        clearTimeout(timer);
      }
    }
    return { detailPath: "" };
  }
  async fetchH5PlayAndCaptions(subjectId, isMovieHint, season, episode, detailData) {
    try {
      const domain = await this.discoverH5Domain();
      let detailPath = typeof detailData?.detailPath === "string" ? detailData.detailPath.trim() : "";
      let h5SubjectType;
      let h5DurationSec;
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
      const callPlay = async (qSe, qEp) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7e3);
        try {
          const playUrl = `${domain}/wefeed-h5api-bff/subject/play?subjectId=${encodeURIComponent(subjectId)}&se=${qSe}&ep=${qEp}&detailPath=${encodeURIComponent(detailPath)}`;
          const res = await fetch(playUrl, {
            headers: {
              Accept: "application/json",
              Referer: `${domain}/spa/videoPlayPage/movies/${detailPath}`,
              "x-client-info": '{"timezone":"Asia/Manila"}',
              Cookie: `uuid=${this.h5Uuid}`,
              "User-Agent": H5_USER_AGENT,
              "x-request-lang": "en",
              "X-No-High-Risk-Restrict": "0",
              "x-fetc-url": H5_FETCH_TOKEN
            },
            signal: controller.signal
          });
          if (!res.ok) return null;
          return await res.json();
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };
      const callDownload = async (qSe, qEp) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7e3);
        try {
          const dlUrl = `${domain}/wefeed-h5api-bff/subject/download?subjectId=${encodeURIComponent(subjectId)}&se=${qSe}&ep=${qEp}&detailPath=${encodeURIComponent(detailPath)}`;
          const res = await fetch(dlUrl, {
            headers: {
              Accept: "application/json",
              Referer: `${domain}/spa/videoPlayPage/movies/${detailPath}`,
              "x-client-info": '{"timezone":"Asia/Manila"}',
              Cookie: `uuid=${this.h5Uuid}`,
              "User-Agent": H5_USER_AGENT,
              "x-request-lang": "en",
              "X-No-High-Risk-Restrict": "0",
              "x-fetc-url": H5_FETCH_TOKEN
            },
            signal: controller.signal
          });
          if (!res.ok) return null;
          return await res.json();
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };
      const [playFirst, dlFirst] = await Promise.all([callPlay(se, ep), callDownload(se, ep)]);
      let rawList = Array.isArray(playFirst?.data?.streams) ? playFirst.data.streams : [];
      let dlList = Array.isArray(dlFirst?.data?.downloads) ? dlFirst.data.downloads : [];
      if (rawList.length === 0 && dlList.length === 0 && se === 0 && ep === 0) {
        const fallbackSe = Math.max(1, season);
        const fallbackEp = Math.max(1, episode);
        const [playRetry, dlRetry] = await Promise.all([
          callPlay(fallbackSe, fallbackEp),
          callDownload(fallbackSe, fallbackEp)
        ]);
        rawList = Array.isArray(playRetry?.data?.streams) ? playRetry.data.streams : [];
        dlList = Array.isArray(dlRetry?.data?.downloads) ? dlRetry.data.downloads : [];
      }
      const streams = [];
      for (const st of [...rawList, ...dlList]) {
        if (!st || typeof st !== "object" || st.vipLocked) continue;
        const url = String(st.url || "").trim();
        if (!url || !validateExternalUrlSyntax(url) || isTrapUrl(url)) continue;
        const rawQuality = st.resolutions ? `${st.resolutions}` : st.resolution ? `${st.resolution}` : String(st.quality || "Auto");
        const dur = Number(st.duration || 0) || h5DurationSec || void 0;
        streams.push({
          url,
          quality: normalizeStreamQuality(rawQuality, url),
          codec: String(st.codecName || st.codec || st.format || ""),
          cookie: String(st.signCookie || ""),
          id: String(st.id || ""),
          durationSec: dur && dur > 0 ? dur : void 0,
          referer: `${domain}/`
        });
      }
      const captions = [];
      const primaryStreamId = streams[0]?.id;
      if (primaryStreamId) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5e3);
        try {
          const capUrl = `${domain}/wefeed-h5api-bff/subject/caption?subjectId=${encodeURIComponent(subjectId)}&id=${encodeURIComponent(primaryStreamId)}&detailPath=${encodeURIComponent(detailPath)}`;
          const capRes = await fetch(capUrl, {
            headers: {
              Accept: "application/json",
              Referer: `${domain}/spa/videoPlayPage/movies/${detailPath}`,
              "x-client-info": '{"timezone":"Asia/Manila"}',
              Cookie: `uuid=${this.h5Uuid}`,
              "User-Agent": H5_USER_AGENT,
              "x-request-lang": "en",
              "X-No-High-Risk-Restrict": "0"
            },
            signal: controller.signal
          });
          if (capRes.ok) {
            const capJson = await capRes.json();
            const list = capJson?.data?.captions || capJson?.data?.subtitles || [];
            if (Array.isArray(list)) {
              for (const cap of list) {
                if (cap && typeof cap === "object") {
                  captions.push({ ...cap, _resourceId: primaryStreamId });
                }
              }
            }
          }
        } catch {
        } finally {
          clearTimeout(timer);
        }
      }
      return { streams, captions, durationSec: h5DurationSec };
    } catch {
      return { streams: [], captions: [] };
    }
  }
  async fetchRankingPage(tabId, categoryType, page, perPage = 30) {
    const { json, host } = await this.request("GET", "/wefeed-mobile-bff/tab/ranking-list", {
      params: { tabId, categoryType, page, perPage }
    });
    const raw = extractItems(json?.data?.subjects || json?.data || json);
    const items = dedupeMedia(
      raw.map(mapMediaItem).filter((item) => item !== null && isNonIndianTitle(item))
    );
    const hasMore = Boolean(json?.data?.pager?.hasMore) && items.length > 0;
    return { items, hasMore, host };
  }
  async fetchTabOperatingItems(tabId) {
    const cacheKey = `tabop:${tabId}`;
    const hit = this.getCached(cacheKey);
    if (hit) return hit;
    const { json, host } = await this.request("GET", "/wefeed-mobile-bff/tab-operating", {
      params: { tabId, page: 1, pageSize: 50 }
    });
    const sections = Array.isArray(json?.data?.items) ? json.data.items : [];
    const collected = [];
    for (const sec of sections) {
      const title = String(sec?.title || "").toLowerCase();
      if (title.includes("18+") || title.includes("porn") || title.includes("hentai") || title.includes("music") || title.includes("adults only")) {
        continue;
      }
      const list = sec?.subjects || sec?.items || sec?.banner?.items || [];
      if (Array.isArray(list)) collected.push(...list);
    }
    if (collected.length === 0) {
      collected.push(...extractItems(json?.data || json));
    }
    const items = dedupeMedia(
      collected.map(mapMediaItem).filter((item) => item !== null && isNonIndianTitle(item))
    );
    return this.setCached(cacheKey, { items, host }, 5 * 6e4);
  }
  async getFeed(category = "trending", page = 1) {
    const safePage = Math.max(1, page);
    const cacheKey = `feed:${category}:${safePage}`;
    const hit = this.getCached(cacheKey);
    if (hit) return hit;
    await this.ensureGuestSession();
    const interleave = (groups2) => {
      const out = [];
      const maxLen = Math.max(0, ...groups2.map((g) => g.length));
      for (let i = 0; i < maxLen; i++) {
        for (const g of groups2) {
          if (g[i]) out.push(g[i]);
        }
      }
      return dedupeMedia(out);
    };
    const specsByCategory = {
      trending: [
        { kind: "rank", tabId: 2, categoryType: "997144265920760504", perPage: 24 },
        // Popular Movies
        { kind: "rank", tabId: 5, categoryType: "1232643093049001320", perPage: 24 },
        // Popular TV
        { kind: "rank", tabId: 5, categoryType: "4380734070238626200", perPage: 16 },
        // K-Drama
        { kind: "tabop", tabId: 1 }
      ],
      all: [
        { kind: "rank", tabId: 2, categoryType: "997144265920760504", perPage: 24 },
        { kind: "rank", tabId: 5, categoryType: "1232643093049001320", perPage: 24 },
        { kind: "rank", tabId: 8, categoryType: "1513079728666723416", perPage: 16 }
      ],
      movie: [
        { kind: "rank", tabId: 2, categoryType: "997144265920760504", perPage: 30 },
        // Popular Movies
        { kind: "rank", tabId: 2, categoryType: "8049887023940913872", perPage: 20 },
        // BoxOffice TOP200
        { kind: "tabop", tabId: 2 }
      ],
      tv: [
        { kind: "rank", tabId: 5, categoryType: "1232643093049001320", perPage: 30 },
        // Popular TV
        { kind: "rank", tabId: 5, categoryType: "6159907949583500480", perPage: 20 },
        // TV TOP100
        { kind: "tabop", tabId: 5 }
      ],
      kdrama: [
        { kind: "rank", tabId: 5, categoryType: "4380734070238626200", perPage: 30 },
        // K-Drama
        { kind: "rank", tabId: 5, categoryType: "173752404280836544", perPage: 18 },
        // C-Drama
        { kind: "rank", tabId: 5, categoryType: "1164329479448281992", perPage: 15 }
        // Thai-Drama
      ],
      anime: [
        { kind: "rank", tabId: 8, categoryType: "1513079728666723416", perPage: 30 },
        // Anime TOP100
        { kind: "tabop", tabId: 8 }
      ],
      action: [
        { kind: "rank", tabId: 2, categoryType: "7269188813871016696", perPage: 30 },
        // Action Movies
        { kind: "rank", tabId: 5, categoryType: "6978603205429526968", perPage: 20 }
        // Action TV
      ],
      horror: [
        { kind: "rank", tabId: 2, categoryType: "8614980535946986176", perPage: 36 }
        // Horror Movies
      ],
      comedy: [
        { kind: "rank", tabId: 2, categoryType: "8599868521717400352", perPage: 28 },
        // Comedy Movies
        { kind: "rank", tabId: 5, categoryType: "8785384881686725944", perPage: 18 }
        // Comedy TV
      ],
      romance: [
        { kind: "rank", tabId: 2, categoryType: "9139789616411735224", perPage: 28 },
        // Romance Movies
        { kind: "rank", tabId: 5, categoryType: "2389813900859556536", perPage: 18 }
        // Romance TV
      ],
      top: [
        { kind: "rank", tabId: 2, categoryType: "6831003342882626360", perPage: 28 },
        // IMDB TOP250
        { kind: "rank", tabId: 2, categoryType: "8049887023940913872", perPage: 24 }
        // BoxOffice TOP200
      ]
    };
    if (category === "aireels") {
      const pageSize = 36;
      const poolCacheKey = "aireels:pool:v2";
      let pool = this.getCached(poolCacheKey);
      if (!pool) {
        const fetchOperatingSection = async (tabId, matchTitle) => {
          try {
            const { json: json2 } = await this.request("GET", "/wefeed-mobile-bff/tab-operating", {
              params: { tabId, page: 1, pageSize: 50 },
              timeoutMs: 6500
            });
            const sections = Array.isArray(json2?.data?.items) ? json2.data.items : [];
            const out = [];
            for (const sec of sections) {
              const secTitle = String(sec?.title || "").toLowerCase();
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
        const searchAiItems = async (keyword, subjectType, pageNum) => {
          try {
            const { json: json2, host: host2 } = await this.request("POST", "/wefeed-mobile-bff/subject-api/search", {
              data: { keyword, page: pageNum, perPage: 20, subjectType },
              timeoutMs: 6500
            });
            const raw2 = extractItems(json2?.data || json2);
            const allowedRaw = raw2.filter((entry) => {
              const node = entry.subject && typeof entry.subject === "object" ? entry.subject : entry;
              const st = Number(node.subjectType || node.type || node.subject_type || 0);
              return st === 1 || st === 2 || st === 7 || st === 0;
            });
            const items2 = dedupeMedia(
              allowedRaw.map(mapMediaItem).filter((item) => item !== null && isPureAiReel(item))
            );
            return { items: items2, host: host2 };
          } catch {
            return { items: [], host: new URL(this.getActiveHost()).hostname };
          }
        };
        const [
          sec7Res,
          sec9Res,
          adultKwResults,
          shortAiResults,
          filmSeriesResults
        ] = await Promise.all([
          fetchOperatingSection(7, "adults only"),
          fetchOperatingSection(9, "late-night"),
          Promise.allSettled([
            searchAiItems("secretary", 7, 1),
            searchAiItems("adult", 7, 1),
            searchAiItems("18+", 7, 1),
            searchAiItems("cyberpunk", 7, 1)
          ]),
          Promise.allSettled([
            searchAiItems("ai", 7, 1),
            searchAiItems("ai", 7, 2),
            searchAiItems("ai", 7, 3),
            searchAiItems("ai", 7, 4),
            searchAiItems("ai generated", 7, 1),
            searchAiItems("ai wife", 7, 1),
            searchAiItems("ai boyfriend", 7, 1),
            searchAiItems("ai girlfriend", 7, 1),
            searchAiItems("ai\u6F2B\u5267", 7, 1)
          ]),
          Promise.allSettled([
            searchAiItems("ai", 1, 1),
            searchAiItems("ai", 1, 2),
            searchAiItems("ai", 1, 3),
            searchAiItems("ai", 2, 1),
            searchAiItems("ai", 2, 2),
            searchAiItems("a.i.", 0, 1),
            searchAiItems("artificial intelligence", 0, 1)
          ])
        ]);
        let activeHost2 = new URL(this.getActiveHost()).hostname;
        const adultGroupItems = [...sec7Res, ...sec9Res];
        for (const res of adultKwResults) {
          if (res.status === "fulfilled") {
            activeHost2 = res.value.host || activeHost2;
            for (const item of res.value.items) {
              if ((item.genre || "").toLowerCase() === "aiadult") {
                adultGroupItems.push(item);
              }
            }
          }
        }
        const shortAiItems = [];
        for (const res of shortAiResults) {
          if (res.status === "fulfilled") {
            activeHost2 = res.value.host || activeHost2;
            shortAiItems.push(...res.value.items);
          }
        }
        const filmSeriesItems = [];
        for (const res of filmSeriesResults) {
          if (res.status === "fulfilled") {
            activeHost2 = res.value.host || activeHost2;
            filmSeriesItems.push(...res.value.items);
          }
        }
        const adultPool = sortByYearDesc(dedupeMedia(adultGroupItems));
        const shortPool = sortByYearDesc(dedupeMedia(shortAiItems));
        const filmPool = sortByYearDesc(dedupeMedia(filmSeriesItems));
        const ordered = [];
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
          pool = this.setCached(poolCacheKey, { items: dedupedPool, host: activeHost2 }, 5 * 6e4);
        }
      }
      if (pool && pool.items.length > 0) {
        const start2 = (safePage - 1) * pageSize;
        const pageItems = pool.items.slice(start2, start2 + pageSize);
        const hasMore2 = start2 + pageSize < pool.items.length;
        return this.setCached(
          cacheKey,
          { items: pageItems, host: pool.host, hasMore: hasMore2 },
          3 * 6e4
        );
      }
    }
    const specs = specsByCategory[category] || specsByCategory.trending;
    const settled = await Promise.allSettled(
      specs.map(async (spec) => {
        if (spec.kind === "rank") {
          return this.fetchRankingPage(spec.tabId, spec.categoryType, safePage, spec.perPage ?? 30);
        }
        const tabop = await this.fetchTabOperatingItems(spec.tabId);
        const sliceSize = 24;
        const start2 = (safePage - 1) * sliceSize;
        const slice = tabop.items.slice(start2, start2 + sliceSize);
        return {
          items: slice,
          hasMore: tabop.items.length > start2 + sliceSize,
          host: tabop.host
        };
      })
    );
    const groups = [];
    let hasMore = false;
    let activeHost = new URL(this.getActiveHost()).hostname;
    for (const res of settled) {
      if (res.status === "fulfilled") {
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
      interleave(groups).filter((item) => matchesFeedCategory(item, category))
    );
    if (combined.length > 0) {
      return this.setCached(
        cacheKey,
        { items: combined.slice(0, 48), host: activeHost, hasMore },
        3 * 6e4
      );
    }
    const { json, host } = await this.request("POST", "/wefeed-mobile-bff/subject-api/daily-movie-rec", {
      data: { page: safePage, perPage: 30 }
    });
    const raw = extractItems(json?.data || json);
    const items = sortByYearDesc(
      dedupeMedia(
        raw.map(mapMediaItem).filter((item) => item !== null && isNonIndianTitle(item))
      )
    );
    return this.setCached(cacheKey, { items, host, hasMore: items.length >= 20 }, 3 * 6e4);
  }
  isSafeTitle(item) {
    if (!isNonIndianTitle(item)) return false;
    const text = `${item.title} ${item.genre || ""}`.toLowerCase();
    const blocked = [];
    return !blocked.some((kw) => text.includes(kw));
  }
  async search(query, page = 1, subjectType = 0, adultFilter = "all") {
    const rawQuery = query.trim();
    const q = rawQuery || (adultFilter === "hentai" ? "hentai" : adultFilter === "porn" ? "porn" : "");
    if (!q) {
      return { items: [], host: new URL(this.getActiveHost()).hostname, hasMore: false, totalCount: 0 };
    }
    const safePage = Math.max(1, page);
    const normalizedQuery = q.toLowerCase();
    if (adultFilter === "all" && (normalizedQuery === "ai reels" || normalizedQuery === "ai reel" || normalizedQuery === "aireels")) {
      const feed = await this.getFeed("aireels", safePage);
      return {
        items: feed.items,
        host: feed.host,
        hasMore: feed.hasMore,
        totalCount: feed.items.length
      };
    }
    const cacheKey = `search:${normalizedQuery}:${safePage}:${subjectType}:${adultFilter}`;
    const hit = this.getCached(cacheKey);
    if (hit) return hit;
    await this.ensureGuestSession();
    const baseUpstreamPage = (safePage - 1) * 5 + 1;
    const upstreamPages = [
      baseUpstreamPage,
      baseUpstreamPage + 1,
      baseUpstreamPage + 2,
      baseUpstreamPage + 3,
      baseUpstreamPage + 4
    ];
    const calls = upstreamPages.map(
      (p) => this.request("POST", "/wefeed-mobile-bff/subject-api/search", {
        data: { keyword: q, page: p, perPage: 20, subjectType }
      })
    );
    if (safePage === 1 && subjectType === 0) {
      calls.unshift(
        this.request("POST", "/wefeed-mobile-bff/subject-api/search", {
          data: { keyword: q, page: 1, perPage: 20, subjectType: 1 }
        }),
        this.request("POST", "/wefeed-mobile-bff/subject-api/search", {
          data: { keyword: q, page: 2, perPage: 20, subjectType: 1 }
        }),
        this.request("POST", "/wefeed-mobile-bff/subject-api/search", {
          data: { keyword: q, page: 1, perPage: 20, subjectType: 2 }
        })
      );
      if (adultFilter === "hentai" && !HENTAI_QUERY_RE.test(q)) {
        calls.push(
          this.request("POST", "/wefeed-mobile-bff/subject-api/search", {
            data: { keyword: `${q} hentai`, page: 1, perPage: 20, subjectType: 0 }
          })
        );
      } else if (adultFilter === "porn") {
        calls.push(
          this.request("POST", "/wefeed-mobile-bff/subject-api/search", {
            data: { keyword: q, page: 1, perPage: 20, subjectType: 7 }
          })
        );
        if (!PORN_QUERY_RE.test(q)) {
          calls.push(
            this.request("POST", "/wefeed-mobile-bff/subject-api/search", {
              data: { keyword: `${q} porn`, page: 1, perPage: 20, subjectType: 0 }
            })
          );
        }
      }
    }
    const settled = await Promise.allSettled(calls);
    const collected = [];
    let activeHost = new URL(this.getActiveHost()).hostname;
    let totalCount = 0;
    let anyHasMore = false;
    for (const res of settled) {
      if (res.status !== "fulfilled") continue;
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
        const node = entry.subject && typeof entry.subject === "object" ? entry.subject : entry;
        const rawSt = Number(node.subjectType || node.type || node.subject_type || 0);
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
    const resolvedTotal = adultFilter === "all" ? totalCount || items.length : hasMore ? Math.max(items.length, totalCount) : items.length;
    return this.setCached(
      cacheKey,
      { items, host: activeHost, hasMore, totalCount: resolvedTotal },
      2 * 6e4
    );
  }
  async getSearchRank() {
    const cacheKey = "search-rank";
    const hit = this.getCached(cacheKey);
    if (hit) return hit;
    await this.ensureGuestSession();
    try {
      const { json, host } = await this.request("GET", "/wefeed-mobile-bff/subject-api/search-rank", {});
      const data = json?.data || {};
      const movies = Array.isArray(data.movie) ? data.movie : [];
      const tv = Array.isArray(data.tv) ? data.tv : [];
      const interleaved = [];
      const max = Math.max(movies.length, tv.length);
      for (let i = 0; i < max; i++) {
        if (movies[i]) interleaved.push(movies[i]);
        if (tv[i]) interleaved.push(tv[i]);
      }
      const items = dedupeMedia(
        interleaved.map(mapMediaItem).filter((item) => item !== null && this.isSafeTitle(item))
      ).slice(0, 24);
      return this.setCached(cacheKey, { items, host }, 5 * 6e4);
    } catch {
      return { items: [], host: new URL(this.getActiveHost()).hostname };
    }
  }
  async getDetail(subjectId) {
    const cacheKey = `detail:${subjectId}`;
    const hit = this.getCached(cacheKey);
    if (hit) return hit;
    await this.ensureGuestSession();
    const [detailSettled, seasonsSettled] = await Promise.allSettled([
      this.request("GET", "/wefeed-mobile-bff/subject-api/get", {
        params: { subjectId }
      }),
      this.request("GET", "/wefeed-mobile-bff/subject-api/season-info", {
        params: { subjectId }
      })
    ]);
    const detailData = detailSettled.status === "fulfilled" ? detailSettled.value.json?.data?.subject || detailSettled.value.json?.data || {} : {};
    const mapped = mapMediaItem({ ...detailData, subjectId }) || {
      id: subjectId,
      title: "Selected Title",
      poster: "",
      year: "",
      score: "",
      subjectType: 1,
      description: ""
    };
    const seasonsData = seasonsSettled.status === "fulfilled" ? seasonsSettled.value.json?.data || {} : {};
    const rawSeasons = seasonsData.seasons || seasonsData.seasonList || seasonsData.list || [];
    const seasons = [];
    if (Array.isArray(rawSeasons)) {
      for (const sRaw of rawSeasons) {
        if (!sRaw || typeof sRaw !== "object") continue;
        const seasonNumber = Number(sRaw.se || sRaw.seasonNumber || 1) || 1;
        const episodes = [];
        for (const key of ["allEp", "epList", "episodeList", "episodes", "list", "items"]) {
          const pool = sRaw[key];
          if (!pool) continue;
          if (typeof pool === "string") {
            for (const part of pool.split(",")) {
              const num = Number(part.trim());
              if (num > 0) {
                episodes.push({
                  episodeNumber: num,
                  title: `Episode ${num}`,
                  id: `${subjectId}_${seasonNumber}_${num}`
                });
              }
            }
          } else if (Array.isArray(pool)) {
            for (const ep of pool) {
              const num = typeof ep === "object" && ep !== null ? Number(ep.ep || ep.episodeNumber || ep.episode_number || 0) : Number(ep || 0);
              if (num > 0) {
                episodes.push({
                  episodeNumber: num,
                  title: typeof ep === "object" && ep?.title || `Episode ${num}`,
                  id: `${subjectId}_${seasonNumber}_${num}`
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
              id: `${subjectId}_${seasonNumber}_${i}`
            });
          }
        }
        if (episodes.length) {
          seasons.push({ seasonNumber, episodes });
        }
      }
    }
    const staff = Array.isArray(detailData.staffList) ? detailData.staffList : [];
    const actors = staff.slice(0, 10).map((a) => ({
      name: String(a.name || a.actorName || "Cast"),
      role: String(a.character || a.role || "Cast"),
      avatar: safePosterUrl(a.avatarUrl || a.avatar || "")
    }));
    const result = {
      ...mapped,
      subjectType: seasons.length > 0 ? 2 : mapped.subjectType,
      seasons,
      actors
    };
    return this.setCached(cacheKey, result, 5 * 6e4);
  }
  async getStreamBundle(subjectId, season = 1, episode = 1) {
    await this.ensureGuestSession();
    const playHeaders = {
      "User-Agent": "MovieBox/4.0.02 (Android 14; Pixel 6)",
      "X-M-Version": "4.0.02"
    };
    const subHeaders = {
      "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 13; SM-S918B Build/TP1A.220624.014)",
      "X-M-Version": "11.7.0"
    };
    const [
      detailSettled,
      playV2Settled,
      resV2Settled,
      resV2480Settled,
      resV2720Settled,
      resV21080Settled,
      resV2MovieSettled
    ] = await Promise.allSettled([
      this.request("GET", "/wefeed-mobile-bff/subject-api/get", {
        params: { subjectId }
      }),
      this.request("GET", "/wefeed-mobile-bff/subject-api/play-info/v2", {
        params: {
          subjectId,
          se: season > 0 ? season : void 0,
          ep: episode > 0 ? episode : void 0,
          isVip: "true",
          vipLevel: "1"
        },
        headers: playHeaders
      }),
      this.request("GET", "/wefeed-mobile-bff/subject-api/resource/v2", {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 0,
          isVip: "true",
          vipLevel: "1",
          se: season > 0 ? season : void 0,
          epFrom: episode > 0 ? episode : void 0,
          epTo: episode > 0 ? episode : void 0
        }
      }),
      this.request("GET", "/wefeed-mobile-bff/subject-api/resource/v2", {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 480,
          isVip: "true",
          vipLevel: "1",
          se: season > 0 ? season : void 0,
          epFrom: episode > 0 ? episode : void 0,
          epTo: episode > 0 ? episode : void 0
        }
      }),
      this.request("GET", "/wefeed-mobile-bff/subject-api/resource/v2", {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 720,
          isVip: "true",
          vipLevel: "1",
          se: season > 0 ? season : void 0,
          epFrom: episode > 0 ? episode : void 0,
          epTo: episode > 0 ? episode : void 0
        }
      }),
      this.request("GET", "/wefeed-mobile-bff/subject-api/resource/v2", {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 1080,
          isVip: "true",
          vipLevel: "1",
          se: season > 0 ? season : void 0,
          epFrom: episode > 0 ? episode : void 0,
          epTo: episode > 0 ? episode : void 0
        }
      }),
      season === 1 && episode === 1 ? this.request("GET", "/wefeed-mobile-bff/subject-api/resource/v2", {
        params: {
          subjectId,
          page: 1,
          perPage: 20,
          all: 0,
          startPosition: 1,
          endPosition: 1,
          pagerMode: 2,
          resolution: 0,
          isVip: "true",
          vipLevel: "1"
        }
      }) : Promise.resolve(null)
    ]);
    const detailData = detailSettled.status === "fulfilled" ? detailSettled.value.json?.data?.subject || detailSettled.value.json?.data || {} : {};
    const detailDurationSec = Number(detailData.durationSeconds || detailData.duration || 0) || 0;
    const title = String(detailData.title || detailData.name || "Watch Room");
    const isMovie = String(detailData.subjectType || detailData.type || "1") === "1";
    const activeHost = playV2Settled.status === "fulfilled" ? playV2Settled.value.host : new URL(this.getActiveHost()).hostname;
    const h5Result = await this.fetchH5PlayAndCaptions(subjectId, isMovie, season, episode, detailData);
    const rawStreams = [...h5Result.streams];
    const subtitleRawList = [...h5Result.captions];
    let defaultCookie = "";
    const collectPlayData = (data) => {
      if (!data) return;
      if (data.signCookie && !defaultCookie) {
        defaultCookie = String(data.signCookie);
      }
      const list = data.streams || data.streamList || [];
      if (Array.isArray(list)) {
        for (const st of list) {
          if (!st || typeof st !== "object") continue;
          const url = String(st.url || st.playUrl || st.resourceLink || "").trim();
          if (!url) continue;
          const dur = Number(st.duration || st.durationSeconds || 0) || detailDurationSec || void 0;
          const rawQuality = st.resolutions ? `${st.resolutions}p` : st.resolution ? `${st.resolution}p` : String(st.quality || "Auto");
          rawStreams.push({
            url,
            quality: normalizeStreamQuality(rawQuality, url),
            codec: String(st.codecName || st.codec || st.format || ""),
            cookie: String(st.signCookie || data.signCookie || defaultCookie || ""),
            id: String(st.id || st.resourceId || ""),
            durationSec: dur && dur > 0 ? dur : void 0
          });
        }
      }
      const caps = data.subTitleList || data.captions || data.extCaptions || [];
      if (Array.isArray(caps)) subtitleRawList.push(...caps);
    };
    if (playV2Settled.status === "fulfilled") {
      collectPlayData(playV2Settled.value.json?.data || {});
    }
    if (isMovie && rawStreams.length === 0) {
      try {
        const retry = await this.request("GET", "/wefeed-mobile-bff/subject-api/play-info/v2", {
          params: { subjectId },
          headers: playHeaders
        });
        collectPlayData(retry.json?.data || {});
      } catch {
      }
    }
    if (rawStreams.length === 0) {
      try {
        const legacy = await this.request("GET", "/wefeed-mobile-bff/subject-api/play-info", {
          params: {
            subjectId,
            se: isMovie ? void 0 : season,
            ep: isMovie ? void 0 : episode
          },
          headers: playHeaders
        });
        collectPlayData(legacy.json?.data || {});
      } catch {
      }
    }
    const collectResourceV2 = (settled) => {
      if (settled.status !== "fulfilled" || !settled.value) return;
      const r2List = settled.value.json?.data?.list || [];
      if (!Array.isArray(r2List)) return;
      for (const rItem of r2List) {
        if (!isMovie) {
          const itemSe = Number(rItem?.se ?? 0);
          const itemEp = Number(rItem?.ep ?? 0);
          if (itemSe > 0 && itemSe !== season || itemEp > 0 && itemEp !== episode) {
            continue;
          }
        }
        if (Array.isArray(rItem?.extCaptions)) {
          subtitleRawList.push(...rItem.extCaptions);
        }
        const url = String(rItem.resourceLink || rItem.downloadUrl || rItem.url || "").trim();
        if (!url) continue;
        const dur = Number(rItem.duration || rItem.durationSeconds || 0) || detailDurationSec || void 0;
        rawStreams.push({
          url,
          quality: rItem.resolution ? `${rItem.resolution}p` : "Auto",
          codec: String(rItem.codecName || rItem.format || ""),
          cookie: String(rItem.signCookie || defaultCookie || ""),
          id: String(rItem.resourceId || ""),
          durationSec: dur && dur > 0 ? dur : void 0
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
    const cleanedStreams = [];
    for (const st of rawStreams) {
      if (!isTrapUrl(st.url)) {
        cleanedStreams.push(st);
        continue;
      }
      if (st.id) {
        try {
          const rec = await this.request("GET", "/wefeed-mobile-bff/subject-api/resource-position/v2", {
            params: {
              subjectId,
              resourceId: st.id,
              failUrl: st.url,
              failCode: "404",
              resourceNum: "0",
              isVip: "true"
            }
          });
          const recList = rec.json?.data?.list || [];
          for (const item of recList) {
            const realLink = String(item.resourceLink || item.url || "").trim();
            if (realLink && validateExternalUrlSyntax(realLink) && !isTrapUrl(realLink)) {
              const dur = Number(item.duration || item.durationSeconds || 0) || st.durationSec || detailDurationSec || void 0;
              cleanedStreams.push({
                url: realLink,
                quality: item.resolution ? `${item.resolution}p` : st.quality,
                codec: String(item.codecName || st.codec || ""),
                cookie: String(item.signCookie || st.cookie || defaultCookie || ""),
                id: String(item.resourceId || st.id),
                durationSec: dur && dur > 0 ? dur : void 0
              });
              break;
            }
          }
        } catch {
        }
      }
    }
    if (cleanedStreams.length === 0 && Array.isArray(detailData.resourceDetectors)) {
      for (const det of detailData.resourceDetectors) {
        const resList = Array.isArray(det.resolutionList) ? det.resolutionList : [];
        for (const r of resList) {
          if (!isMovie) {
            const rSe = Number(r.se ?? r.season ?? season);
            const rEp = Number(r.ep ?? r.episode ?? episode);
            if (rSe !== season || rEp !== episode) continue;
          }
          const url = String(r.resourceLink || r.downloadUrl || "").trim();
          if (url && !isTrapUrl(url)) {
            const dur = Number(r.duration || det.duration || 0) || detailDurationSec || void 0;
            cleanedStreams.push({
              url,
              quality: r.resolution ? `${r.resolution}p` : "Auto",
              codec: String(r.codecName || ""),
              cookie: String(det.signCookie || r.signCookie || ""),
              id: String(det.resourceId || ""),
              durationSec: dur && dur > 0 ? dur : void 0
            });
          }
        }
      }
    }
    const seenUrls = /* @__PURE__ */ new Set();
    const ranked = cleanedStreams.filter((st) => {
      if (!validateExternalUrlSyntax(st.url) || seenUrls.has(st.url)) return false;
      seenUrls.add(st.url);
      return true;
    }).sort((a, b) => {
      const score = (st) => {
        let s = 0;
        const lowerUrl = st.url.toLowerCase();
        const codec = st.codec.toLowerCase();
        if (lowerUrl.includes(".mpd")) s -= 200;
        if (codec.includes("264") || codec.includes("avc")) s += 45;
        if (codec.includes("265") || codec.includes("hevc")) s -= 25;
        if (lowerUrl.includes(".m3u8")) s += 30;
        if (lowerUrl.includes(".mp4")) s += 25;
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
        const isMovieBoxCdn = hostLabel.includes("hakunaymatata.com") || hostLabel.includes("aoneroom.com");
        const resolvedReferer = st.referer || (isMovieBoxCdn ? void 0 : `${this.getActiveHost()}/`);
        const params = new URLSearchParams({ u: st.url });
        if (resolvedReferer) {
          params.set("r", resolvedReferer);
        }
        if (st.cookie) params.set("c", st.cookie);
        const compatParams = new URLSearchParams({ u: st.url });
        if (resolvedReferer) compatParams.set("r", resolvedReferer);
        if (st.cookie) compatParams.set("c", st.cookie);
        const lowerUrl = st.url.toLowerCase();
        const isDash = lowerUrl.includes(".mpd");
        return {
          id: st.id || `mirror-${idx + 1}`,
          label: `Mirror ${idx + 1} \xB7 ${st.quality || "Auto"}${isDash ? " \xB7 DASH" : ""}`,
          url: st.url,
          proxiedUrl: `/api/media-proxy?${params.toString()}`,
          compatUrl: `/api/play-compat?${compatParams.toString()}`,
          needsCompat: false,
          durationSec: st.durationSec || (detailDurationSec > 0 ? detailDurationSec : void 0),
          quality: st.quality || "Auto",
          codec: st.codec || (lowerUrl.includes(".m3u8") ? "HLS" : isDash ? "DASH" : "MP4"),
          isHls: lowerUrl.includes(".m3u8"),
          isDash,
          hasCookie: Boolean(st.cookie),
          cookieHeader: st.cookie || void 0,
          referer: resolvedReferer,
          hostLabel
        };
      })
    );
    const primarySourceId = sources[0]?.id && !sources[0].id.startsWith("mirror-") ? sources[0].id : "";
    const candidateResourceIds = Array.from(
      new Set(
        [
          ...sources.map((s) => s.id.startsWith("mirror-") ? "" : s.id),
          ...cleanedStreams.map((s) => s.id),
          ...rawStreams.map((s) => s.id),
          detailData.resourceDetectors?.[0]?.resourceId,
          subjectId
        ].filter((id) => Boolean(id) && id !== "0")
      )
    );
    const matchedExtCaptions = [];
    for (const rId of candidateResourceIds.slice(0, 5)) {
      try {
        const extRes = await this.request("GET", "/wefeed-mobile-bff/subject-api/get-ext-captions", {
          params: { resourceId: String(rId), subjectId, episode: episode > 0 ? episode : 1 },
          headers: subHeaders,
          timeoutMs: 6e3
        });
        const extList = extRes.json?.data?.extCaptions || extRes.json?.data?.list || [];
        if (Array.isArray(extList) && extList.length > 0) {
          for (const cap of extList) {
            if (cap && typeof cap === "object") {
              matchedExtCaptions.push({ ...cap, _resourceId: String(rId) });
            }
          }
          break;
        }
      } catch {
      }
    }
    const mergedSubRaw = matchedExtCaptions.length > 0 && primarySourceId && matchedExtCaptions[0]?._resourceId === primarySourceId ? [...matchedExtCaptions, ...subtitleRawList] : [...subtitleRawList, ...matchedExtCaptions];
    const seenSubUrls = /* @__PURE__ */ new Set();
    const subtitles = [];
    for (const sub of mergedSubRaw) {
      if (!sub || typeof sub !== "object") continue;
      const url = String(sub.url || sub.subUrl || sub.downloadUrl || sub.link || "").trim();
      if (!url || seenSubUrls.has(url) || !validateExternalUrlSyntax(url)) continue;
      seenSubUrls.add(url);
      const lang = String(sub.lan || sub.lang || sub.language || "en").trim().toLowerCase();
      const label = String(sub.lanName || sub.label || sub.languageName || sub.name || lang.toUpperCase()).trim();
      const rawDelayMs = Number(sub.delay ?? sub.delayMs ?? sub.offset ?? 0);
      const delaySec = Number.isFinite(rawDelayMs) && rawDelayMs !== 0 ? Math.round(rawDelayMs) / 1e3 : void 0;
      subtitles.push({
        id: `mb-${subjectId}-s${season}e${episode}-${subtitles.length + 1}-${lang}`,
        label,
        lang,
        url,
        proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(url)}`,
        format: url.toLowerCase().includes(".vtt") ? "vtt" : "srt",
        delaySec,
        resourceId: typeof sub._resourceId === "string" ? sub._resourceId : void 0
      });
    }
    subtitles.sort((a, b) => {
      const rank = (s) => {
        const l = `${s.lang} ${s.label}`.toLowerCase();
        if (l.includes("tl") || l.includes("fil") || l.includes("tagalog")) return 0;
        if (l.includes("en") || l.includes("english")) return 1;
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
      warning: sources.length === 0 ? "No playable mirrors returned by MovieBox for this title right now. Try another title or paste a direct stream link." : void 0
    };
  }
  async searchSubtitles(query) {
    const q = query.trim();
    if (!q) return [];
    const cacheKey = `subsearch:${q.toLowerCase()}`;
    const hit = this.getCached(cacheKey);
    if (hit) return hit;
    await this.ensureGuestSession();
    const subHeaders = {
      "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 13; SM-S918B Build/TP1A.220624.014)",
      "X-M-Version": "11.7.0"
    };
    const fetchOpenSubtitles = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7e3);
      try {
        const osUrl = `https://rest.opensubtitles.org/search/query-${encodeURIComponent(q)}`;
        const res = await fetch(osUrl, {
          headers: {
            "User-Agent": "TemporaryUserAgent",
            Accept: "application/json"
          },
          signal: controller.signal
        });
        if (!res.ok) return [];
        const list = await res.json();
        if (!Array.isArray(list)) return [];
        const tracks = [];
        for (const item of list.slice(0, 35)) {
          const url = String(item?.SubDownloadLink || "").trim();
          if (!url || !validateExternalUrlSyntax(url)) continue;
          const lang = String(item?.ISO639 || item?.SubLanguageID || "en").trim().toLowerCase();
          const langName = String(item?.LanguageName || lang.toUpperCase()).trim();
          const title = String(item?.MovieName || item?.SubFileName || q).trim();
          const year = item?.MovieYear ? ` (${item.MovieYear})` : "";
          tracks.push({
            id: `os-sub-${item?.IDSubtitleFile || tracks.length + 1}`,
            label: `${langName} \xB7 ${title}${year}`.slice(0, 80),
            lang,
            url,
            proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(url)}`,
            format: "srt"
          });
        }
        return tracks;
      } catch {
        return [];
      } finally {
        clearTimeout(timer);
      }
    };
    const fetchMovieBoxCatalogSubs = async () => {
      try {
        const found = await this.search(q, 1, 0);
        const topMatches = found.items.slice(0, 2);
        if (topMatches.length === 0) return [];
        const bundles = await Promise.allSettled(
          topMatches.map((item) => this.getStreamBundle(item.id, 1, 1))
        );
        const tracks = [];
        for (let i = 0; i < bundles.length; i++) {
          const b = bundles[i];
          if (b.status !== "fulfilled") continue;
          const title = topMatches[i]?.title || b.value.title;
          for (const sub of b.value.subtitles.slice(0, 8)) {
            tracks.push({
              ...sub,
              id: `mb-sub-${topMatches[i].id}-${sub.id}`,
              label: `${sub.label} \xB7 ${title}`.slice(0, 80)
            });
          }
        }
        return tracks;
      } catch {
        return [];
      }
    };
    const fetchMovieBoxDirectSubs = async () => {
      try {
        const { json } = await this.request("GET", "/wefeed-mobile-bff/subject-api/subtitle-search", {
          params: { q },
          headers: subHeaders,
          timeoutMs: 5e3
        });
        const list = json?.data?.items || json?.data?.list || [];
        if (!Array.isArray(list)) return [];
        const tracks = [];
        for (const item of list.slice(0, 15)) {
          const url = String(item?.url || item?.subUrl || item?.downloadUrl || "").trim();
          if (!url || !validateExternalUrlSyntax(url)) continue;
          const lang = String(item?.lan || item?.lang || item?.language || "en").toLowerCase();
          const label = String(item?.lanName || item?.name || item?.title || lang.toUpperCase()).trim();
          tracks.push({
            id: `search-sub-${tracks.length + 1}`,
            label,
            lang,
            url,
            proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(url)}`,
            format: url.toLowerCase().includes(".vtt") ? "vtt" : "srt"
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
      fetchMovieBoxCatalogSubs()
    ]);
    const merged = [];
    const seen = /* @__PURE__ */ new Set();
    for (const pool of [mbCatRes, osRes, mbDirectRes]) {
      if (pool.status !== "fulfilled") continue;
      for (const track of pool.value) {
        if (seen.has(track.url)) continue;
        seen.add(track.url);
        merged.push(track);
      }
    }
    merged.sort((a, b) => {
      const rank = (s) => {
        const l = `${s.lang} ${s.label}`.toLowerCase();
        if (l.includes("tl") || l.includes("fil") || l.includes("tgl") || l.includes("tagalog")) return 0;
        if (l.includes("en") || l.includes("english")) return 1;
        return 2;
      };
      return rank(a) - rank(b);
    });
    const out = merged.slice(0, 30);
    if (out.length > 0) {
      this.setCached(cacheKey, out, 5 * 6e4);
    }
    return out;
  }
};

// server/livetv.ts
var DIZON_PH_PLAYLIST_URL = "https://raw.githubusercontent.com/Michael01-cmyk/DizonPHTVplaylist/main/phtv2.m3u";
var IPTV_PILIPINAS_PLAYLIST_URL = "https://raw.githubusercontent.com/IPTV-Philippinesofficial/IPTV-Pilipinas/main/ph.m3u";
var PH_PLAYLIST_URL = "https://iptv-org.github.io/iptv/countries/ph.m3u";
var CACHE_TTL_MS = 15 * 6e4;
var PROBE_CACHE_TTL_MS = 9e4;
var EXCLUDED_STREAM_HOSTS = ["omxx.net"];
var CHANNEL_ENRICHMENTS = {
  kapamilya_channel_hd: {
    canonicalId: "iptv_ph_kapamilya_channel_hd",
    group: "ABS-CBN",
    aliases: ["abs cbn", "abs-cbn", "abscbn", "kapamilya", "channel 2", "pinoy"],
    priority: 100,
    descriptionNote: "ABS-CBN flagship entertainment & primetime channel."
  },
  kapamilya_channel: {
    canonicalId: "iptv_ph_kapamilya_channel_hd",
    group: "ABS-CBN",
    aliases: ["abs cbn", "abs-cbn", "abscbn", "kapamilya", "channel 2", "pinoy"],
    priority: 100
  },
  gma_7: {
    canonicalId: "iptv_ph_gma_7",
    group: "GMA",
    aliases: ["gma", "gma 7", "gma7", "gma-7", "kapuso", "channel 7", "pinoy"],
    priority: 99,
    descriptionNote: "GMA Network flagship Kapuso broadcast channel."
  },
  a2z: {
    canonicalId: "iptv_ph_a2z",
    group: "ABS-CBN",
    aliases: ["abs cbn", "abs-cbn", "abscbn", "a2z", "kapamilya", "zoe", "channel 11"],
    priority: 96,
    descriptionNote: "A2Z free-to-air channel carrying ABS-CBN Kapamilya shows."
  },
  tv5: {
    canonicalId: "iptv_ph_tv5",
    group: "Free TV",
    aliases: ["tv5", "tv 5", "kapatid", "channel 5", "pinoy"],
    priority: 95,
    descriptionNote: "TV5 Kapatid free-to-air entertainment, news, and sports."
  },
  alltv: {
    canonicalId: "iptv_ph_alltv",
    group: "Free TV",
    aliases: ["alltv", "all tv", "abs cbn", "kapamilya", "channel 2"],
    priority: 93,
    descriptionNote: "ALLTV free-to-air Channel 2."
  },
  cinemo: {
    canonicalId: "iptv_ph_cinemo",
    group: "Movies",
    aliases: ["abs cbn", "abs-cbn", "abscbn", "cinemo", "kapamilya", "movies", "pinoy"],
    priority: 91,
    descriptionNote: "CineMo! ABS-CBN all-day action & comedy movie channel."
  },
  cinema_one: {
    canonicalId: "iptv_ph_cinema_one",
    group: "Movies",
    aliases: ["abs cbn", "abs-cbn", "abscbn", "cinema one", "cinema 1", "c1", "kapamilya", "movies"],
    priority: 89,
    descriptionNote: "Cinema One classic and blockbuster Filipino movies."
  },
  cinema_one_global: {
    canonicalId: "iptv_ph_cinema_one",
    group: "Movies",
    aliases: ["abs cbn", "abs-cbn", "cinema one", "c1", "kapamilya", "movies"],
    priority: 88
  },
  tagalized_movie_channel: {
    canonicalId: "iptv_ph_tagalized_movie_channel",
    group: "Movies",
    aliases: ["tmc", "tagalized movie channel", "tagalog", "movies"],
    priority: 87,
    descriptionNote: "Tagalized Movie Channel \u2014 dubbed Hollywood & Asian hits."
  },
  pbo: {
    canonicalId: "iptv_ph_pbo",
    group: "Movies",
    aliases: ["pbo", "pinoy box office", "viva", "movies", "pinoy"],
    priority: 86,
    descriptionNote: "Pinoy Box Office \u2014 Filipino movies 24/7."
  },
  viva_cinema: {
    canonicalId: "iptv_ph_viva_cinema",
    group: "Movies",
    aliases: ["viva cinema", "viva", "movies", "pinoy"],
    priority: 85,
    descriptionNote: "Viva Cinema \u2014 Pinoy films and entertainment."
  },
  bilyonaryo_news_channel: {
    canonicalId: "iptv_ph_bilyonaryo_news_channel",
    group: "News",
    aliases: ["bilyonaryo", "bnc", "news", "ph news"],
    priority: 83
  },
  bilyonaryonews_channel: {
    canonicalId: "iptv_ph_bilyonaryo_news_channel",
    group: "News",
    aliases: ["bilyonaryo", "bnc", "news", "ph news"],
    priority: 83
  },
  abante_news_tv: {
    canonicalId: "iptv_ph_abantenewstv_ph",
    group: "News",
    aliases: ["abante", "abante news", "news", "pinoy"],
    priority: 81
  },
  abantenewstv_ph: {
    canonicalId: "iptv_ph_abantenewstv_ph",
    group: "News",
    aliases: ["abante", "abante news", "news", "pinoy"],
    priority: 81
  },
  cartoon_network: {
    canonicalId: "iptv_cable_cartoon_network",
    group: "Kids",
    aliases: ["cartoon network", "cn", "cartoons", "kids", "cable", "anime"],
    priority: 90,
    descriptionNote: "Cartoon Network animated series and classic cartoons."
  },
  cartoon_network_asia_hd: {
    canonicalId: "iptv_cable_cartoon_network",
    group: "Kids",
    aliases: ["cartoon network", "cn", "cartoons", "kids", "cable"],
    priority: 90
  },
  one_sports: {
    canonicalId: "iptv_ph_one_sports",
    group: "Sports",
    aliases: ["one sports", "pba", "sports", "tv5", "pinoy"],
    priority: 84,
    descriptionNote: "One Sports Philippine live sports and basketball coverage."
  },
  metro_channel: {
    canonicalId: "iptv_ph_metro_channel",
    group: "Free TV",
    aliases: ["metro channel", "abs cbn", "abs-cbn", "lifestyle", "kapamilya"],
    priority: 82
  },
  ibc_13: {
    canonicalId: "iptv_ph_ibc_13",
    group: "Free TV",
    aliases: ["ibc", "ibc 13", "channel 13", "pinoy"],
    priority: 80
  },
  dzrh_tv: {
    canonicalId: "iptv_ph_dzrh_tv",
    group: "News",
    aliases: ["dzrh", "news", "radio tv", "pinoy"],
    priority: 79
  },
  hbo: {
    canonicalId: "iptv_cable_hbo",
    group: "Cable Movies",
    aliases: ["hbo", "hbo asia", "movies", "cable", "hollywood", "series"],
    priority: 98,
    descriptionNote: "HBO \u2014 blockbuster movies, Hollywood hits, and original series."
  },
  hbo_asia_hd: {
    canonicalId: "iptv_cable_hbo",
    group: "Cable Movies",
    aliases: ["hbo", "hbo asia", "movies", "cable"],
    priority: 98
  },
  hbo_latin_america: {
    canonicalId: "iptv_cable_hbo",
    group: "Cable Movies",
    aliases: ["hbo", "movies", "cable"],
    priority: 98
  },
  hbo_2: {
    canonicalId: "iptv_cable_hbo_2",
    group: "Cable Movies",
    aliases: ["hbo", "hbo 2", "hbo2", "movies", "cable"],
    priority: 92,
    descriptionNote: "HBO 2 \u2014 nonstop movies and HBO dramas."
  },
  hbo_family: {
    canonicalId: "iptv_cable_hbo_family",
    group: "Cable Movies",
    aliases: ["hbo", "hbo family", "family", "movies", "cable"],
    priority: 88,
    descriptionNote: "HBO Family \u2014 family-friendly blockbusters and animated films."
  },
  hbo_comedy: {
    canonicalId: "iptv_cable_hbo_comedy",
    group: "Cable Movies",
    aliases: ["hbo", "hbo comedy", "comedy", "movies", "cable"],
    priority: 89,
    descriptionNote: "HBO Comedy \u2014 24/7 comedy movies and specials."
  },
  hbo_3: {
    canonicalId: "iptv_cable_hbo_3",
    group: "Cable Movies",
    aliases: ["hbo", "hbo 3", "hbo3", "movies", "cable"],
    priority: 86
  },
  cinemax: {
    canonicalId: "iptv_cable_cinemax",
    group: "Cable Movies",
    aliases: ["cinemax", "max", "hbo", "action", "movies", "cable"],
    priority: 97,
    descriptionNote: "Cinemax \u2014 action, thriller, and blockbuster cinema 24/7."
  },
  cinemax_asia_hd: {
    canonicalId: "iptv_cable_cinemax",
    group: "Cable Movies",
    aliases: ["cinemax", "cinemax asia", "movies", "cable"],
    priority: 97
  },
  cinemax_hits: {
    canonicalId: "iptv_cable_cinemax_hits",
    group: "Cable Movies",
    aliases: ["cinemax", "cinemax hits", "moremax", "movies", "cable"],
    priority: 89
  },
  cinemax_classics: {
    canonicalId: "iptv_cable_cinemax_classics",
    group: "Cable Movies",
    aliases: ["cinemax", "cinemax classics", "5starmax", "movies", "cable"],
    priority: 88
  },
  animax_asia: {
    canonicalId: "iptv_cable_animax",
    group: "Anime",
    aliases: ["animax", "anime", "cable", "japan", "cartoons"],
    priority: 94,
    descriptionNote: "Animax Asia anime channel (may require regional PH/IN IP if geo-blocked)."
  },
  anime_x_hidive: {
    canonicalId: "iptv_cable_anime_hidive",
    group: "Anime",
    aliases: ["animax", "anime", "hidive", "subbed", "dubbed", "cable"],
    priority: 95,
    descriptionNote: "Anime x HIDIVE \u2014 24/7 curated anime series and simulcast hits."
  },
  crunchyroll: {
    canonicalId: "iptv_cable_crunchyroll",
    group: "Anime",
    aliases: ["animax", "anime", "crunchyroll", "shonen", "cable"],
    priority: 94,
    descriptionNote: "Crunchyroll Live \u2014 nonstop anime episodes and fan favorites."
  },
  retrocrush: {
    canonicalId: "iptv_cable_retrocrush",
    group: "Anime",
    aliases: ["animax", "anime", "retrocrush", "classic anime", "cable"],
    priority: 91,
    descriptionNote: "RetroCrush \u2014 classic 80s, 90s, and 2000s anime series and films."
  },
  pluto_tv_anime: {
    canonicalId: "iptv_cable_pluto_anime",
    group: "Anime",
    aliases: ["animax", "anime", "pluto anime", "cable"],
    priority: 89
  },
  pluto_tv_anime_movies: {
    canonicalId: "iptv_cable_pluto_anime_movies",
    group: "Anime",
    aliases: ["animax", "anime", "anime movies", "cable"],
    priority: 88
  },
  japanim_tv: {
    canonicalId: "iptv_cable_japanim_tv",
    group: "Anime",
    aliases: ["animax", "anime", "japanim", "cable"],
    priority: 84
  },
  toonami_aftermath: {
    canonicalId: "iptv_cable_toonami_aftermath",
    group: "Anime",
    aliases: ["animax", "anime", "toonami", "cartoon network", "cable"],
    priority: 85
  },
  warner_tv_asia: {
    canonicalId: "iptv_cable_warner_tv",
    group: "Cable Movies",
    aliases: ["warner", "warner tv", "wb", "movies", "series", "cable"],
    priority: 93,
    descriptionNote: "Warner TV Asia \u2014 Hollywood movies, DC series, and sitcoms."
  },
  axn: {
    canonicalId: "iptv_cable_axn",
    group: "Cable Movies",
    aliases: ["axn", "action", "cable", "series", "movies"],
    priority: 92,
    descriptionNote: "AXN \u2014 high-octane action dramas, movies, and reality hits."
  },
  fx: {
    canonicalId: "iptv_cable_fx",
    group: "Cable Movies",
    aliases: ["fx", "fox", "movies", "series", "cable"],
    priority: 89
  },
  amc_thrillers: {
    canonicalId: "iptv_cable_amc_thrillers",
    group: "Cable Movies",
    aliases: ["amc", "thrillers", "movies", "cable"],
    priority: 87
  },
  moviesphere: {
    canonicalId: "iptv_cable_moviesphere",
    group: "Movies",
    aliases: ["moviesphere", "movies", "hollywood", "cable"],
    priority: 86
  },
  starz: {
    canonicalId: "iptv_cable_starz",
    group: "Cable Movies",
    aliases: ["starz", "movies", "hbo", "cinemax", "cable"],
    priority: 88
  },
  discovery_channel: {
    canonicalId: "iptv_cable_discovery",
    group: "Cable",
    aliases: ["discovery", "documentary", "science", "cable"],
    priority: 87
  },
  national_geographic_wild: {
    canonicalId: "iptv_cable_nat_geo_wild",
    group: "Cable",
    aliases: ["nat geo", "national geographic", "wild", "documentary", "cable"],
    priority: 86
  },
  comedy_central: {
    canonicalId: "iptv_cable_comedy_central",
    group: "Cable",
    aliases: ["comedy central", "comedy", "cable"],
    priority: 85
  },
  nba_tv: {
    canonicalId: "iptv_cable_nba_tv",
    group: "Sports",
    aliases: ["nba", "nba tv", "basketball", "sports", "cable"],
    priority: 88
  },
  espn: {
    canonicalId: "iptv_cable_espn",
    group: "Sports",
    aliases: ["espn", "sports", "nba", "cable"],
    priority: 87
  }
};
var FALLBACK_DIZON_M3U = `#EXTM3U
#EXTINF:90,A2Z
http://136.239.173.2:6610/001/2/ch00000090990000001087/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BqHRrK8UUahwItHhKpXgPXKytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001176&contentid=ch00000000000000001176&videoid=ch00000090990000001087&recommendtype=0&userid=1287297673984&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=U4DB4Z0H2EXXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:0,ALLTV
http://136.239.158.10:6610/001/2/ch00000090990000001179/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2Bow35sHUcBhGBpxqddBGYEnytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001415&contentid=ch00000000000000001415&videoid=ch00000090990000001179&recommendtype=0&userid=1205050496206&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=02WMA0HI2O3AXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:90,Kapamilya Channel HD
http://136.239.173.2:6610/001/2/ch00000090990000001286/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2Bqw65FFCygtQMRRIUPF0xuXytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001694&contentid=ch00000000000000001694&videoid=ch00000090990000001286&recommendtype=0&userid=1004802317138&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=CCJLYZ04O9IXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:36,TV5
http://136.239.158.30:6610/001/2/ch00000090990000001088/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2Boh0xOsaoSFLqA0PEh9gVjiytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001213&contentid=ch00000000000000001213&videoid=ch00000090990000001088&recommendtype=0&userid=1150006064464&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=J62NMXIGLTMXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:1284,GMA 7
http://136.158.97.2:6610/001/2/ch00000090990000001093/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BoLvT86fM74ocVChyFS93HUytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001214&contentid=ch00000000000000001214&videoid=ch00000090990000001093&recommendtype=0&userid=1084724632836&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=FGE3OISG4KGXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:42,Tagalized Movie Channel
http://136.239.159.20:6610/001/2/ch00000090990000001080/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BrHx%2Fyl86rMkFVqtHp1NtQIytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001153&contentid=ch00000000000000001153&videoid=ch00000090990000001080&recommendtype=0&userid=1123674387331&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=OWFM2G9EILPXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:36,PBO
http://136.239.173.10:6610/001/2/ch00000090990000001078/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2Bq9SZLE5HgafIcQ2VcLQB9EytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001137&contentid=ch00000000000000001137&videoid=ch00000090990000001078&recommendtype=0&userid=1302493816250&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=52Y01DLD7HXXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:36,CineMo!
http://136.239.158.30:6610/001/2/ch00000090990000001254/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BpP1%2FTBq4G4yW%2Bysf7XC2GUytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001547&contentid=ch00000000000000001547&videoid=ch00000090990000001254&recommendtype=0&userid=1828619826254&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=RW7BWNI1AISXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:72,Viva Cinema
http://136.239.158.18:6610/001/2/ch00000090990000001079/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BoglCgy7TAZamPXsCV8PgebytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001138&contentid=ch00000000000000001138&videoid=ch00000090990000001079&recommendtype=0&userid=1897516127558&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=1Z8S6AOLQ8XXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:37,Cinema One
http://edge02.cdn.omxx.net/live/ar/ae/osn/c1/index.m3u8
#EXTINF:0,Bilyonaryo News Channel (1080p) [Geo-blocked]
https://amg19223-amg19223c11-amgplt0352.playout.now3.amagi.tv/playlist/amg19223-amg19223c11-amgplt0352/playlist.m3u8
`;
var FALLBACK_PUBLIC_PH_M3U = `#EXTM3U
#EXTINF:-1 tvg-id="AbanteNewsTV.ph@HD" tvg-logo="https://i.imgur.com/1h0XQlb.png" group-title="News",Abante News TV (1080p)
https://amg19223-amg19223c12-amgplt0352.playout.now3.amagi.tv/playlist/amg19223-amg19223c12-amgplt0352/playlist.m3u8
#EXTINF:-1 tvg-id="CLTV36.ph@SD" tvg-logo="https://i.imgur.com/2fGhl7q.png" group-title="General",CLTV 36 (720p) [Not 24/7]
https://live.cltv36.tv:5443/LiveApp/streams/cltvlive.m3u8
#EXTINF:-1 tvg-id="HopeChannelPhilippines.ph@SD" tvg-logo="https://i.imgur.com/LB2vmMt.png" group-title="Religious",Hope Channel Philippines (1080p)
https://jstre.am/live/jsl:nX5eC7gQvZb.m3u8
#EXTINF:-1 tvg-id="INCTV.ph@SD" tvg-logo="https://i.imgur.com/iC11uWK.png" group-title="Religious",INC TV (1080p)
https://stream-243529.castr.net/6842a712b68c56f675d988f1/live_f5ac22b0566511f0805217b960326aaa/rewind-1800.m3u8
`;
var FALLBACK_CABLE_AND_ANIME_M3U = `#EXTM3U
#EXTINF:-1 tvg-id="HBOAsia.sg@HD" group-title="Cable Movies",HBO (1080p)
https://cri-streamer3.cdn.3bbtv.com:8443/3bb/live/103/103.mpd
#EXTINF:-1 tvg-id="HBOLatinAmerica.us@SD" group-title="Cable Movies",HBO (720p)
https://streaming.onnethn.com/HBO/playlist.m3u8
#EXTINF:-1 tvg-id="HBO.cz@SD" group-title="Cable Movies",HBO (1080p)
http://88.212.15.50/live/test_hbo_hd_hevc/playlist.m3u8
#EXTINF:-1 tvg-id="HBO2.us@HD" group-title="Cable Movies",HBO 2 (1080p)
http://45.171.64.30:6060/play/a00i/index.m3u8
#EXTINF:-1 tvg-id="HBO2.pl@SD" group-title="Cable Movies",HBO 2 (1080p)
http://185.227.34.179:8080/hbo-2-hd/index.m3u8
#EXTINF:-1 tvg-id="HBO2.cz@SD" group-title="Cable Movies",HBO 2 (1080p)
http://88.212.15.50/live/test_hbo2_hd_hevc/playlist.m3u8
#EXTINF:-1 tvg-id="HBOComedy.us@East" group-title="Cable Movies",HBO Comedy (1080p)
http://edge02.cdn.omxx.net/live/en/us/unit/hbo_comedy/index.m3u8
#EXTINF:-1 tvg-id="HBOFamily.us@SD" group-title="Cable Movies",HBO Family (1080p)
http://45.171.64.30:6060/play/a00k/index.m3u8
#EXTINF:-1 tvg-id="HBO3.pl@SD" group-title="Cable Movies",HBO 3 (1080p)
http://185.227.34.179:8080/hbo-3-hd/index.m3u8
#EXTINF:-1 tvg-id="CinemaxAsia.sg@HD" group-title="Cable Movies",Cinemax (1080p)
https://cri-streamer3.cdn.3bbtv.com:8443/3bb/live/107/107.mpd
#EXTINF:-1 tvg-id="Cinemax.us@West" group-title="Cable Movies",Cinemax (1080p)
http://23.237.104.106:8080/USA_CINEMAX_WEST/index.m3u8
#EXTINF:-1 tvg-id="CinemaxLatinAmerica.us@SD" group-title="Cable Movies",Cinemax (720p)
https://streaming.onnethn.com/CINEMAX/playlist.m3u8
#EXTINF:-1 tvg-id="Cinemax.cz@Czechia" group-title="Cable Movies",Cinemax (1080p)
http://88.212.15.50/live/test_cinemax_hd_hevc/playlist.m3u8
#EXTINF:-1 tvg-id="CinemaxHits.us@East" group-title="Cable Movies",Cinemax Hits (720p)
http://23.237.104.106:8080/USA_MOREMAX/index.m3u8
#EXTINF:-1 tvg-id="CinemaxClassics.us@East" group-title="Cable Movies",Cinemax Classics (1080p)
http://23.237.104.106:8080/USA_5STARMAX/index.m3u8
#EXTINF:-1 tvg-id="AnimexHIDIVE.us@SD" group-title="Anime",Anime x HIDIVE (1080p)
https://jmp2.uk/plu-6793eaa4bc03978b9bc63db1.m3u8
#EXTINF:-1 tvg-id="Crunchyroll.us@SD" group-title="Anime",Crunchyroll (720p)
https://jmp2.uk/plu-65652f7fc0fc88000883537a.m3u8
#EXTINF:-1 tvg-id="RetroCrush.us@SD" group-title="Anime",RetroCrush (1080p)
https://linear-899.frequency.stream/dist/cineverse/899/hls/master/playlist.m3u8
#EXTINF:-1 tvg-id="PlutoTVAnime.us@SD" group-title="Anime",Pluto TV Anime (720p)
https://jmp2.uk/plu-5812b7d3249444e05d09cc49.m3u8
#EXTINF:-1 tvg-id="PlutoTVAnimeMovies.us@SD" group-title="Anime",Pluto TV Anime Movies (720p)
https://jmp2.uk/plu-67ed8f7e443f0671bc2b2368.m3u8
#EXTINF:-1 tvg-id="ToonamiAftermath.us@SD" group-title="Anime",Toonami Aftermath (480p)
http://api.toonamiaftermath.com:3000/est/playlist.m3u8
#EXTINF:-1 tvg-id="AnimaxAsia.in@SD" group-title="Anime",Animax Asia (1080p) [Geo-blocked]
https://amg02159-kcglobal-amg02159c1-samsung-in-521.playouts.now.amagi.tv/playlist/amg02159-kcglobal-animax-samsungin/playlist.m3u8
#EXTINF:-1 tvg-id="WarnerTVAsia.us@SD" group-title="Cable Movies",Warner TV Asia (720p)
https://cdn4.skygo.mn/live/disk1/Warner/HLSv3-FTA/Warner.m3u8
#EXTINF:-1 tvg-id="CartoonNetworkAsia.sg@HD" group-title="Kids",Cartoon Network (720p)
https://cdn4.skygo.mn/live/disk1/Cartoon_Network/HLSv3-FTA/Cartoon_Network.m3u8
#EXTINF:-1 tvg-id="CartoonNetwork.us@East" group-title="Kids",Cartoon Network (1080p)
http://edge02.cdn.omxx.net/live/en/us/unit/cartoon_network/index.m3u8
#EXTINF:-1 tvg-id="AXN.us@SD" group-title="Cable Movies",AXN (720p)
http://50.7.120.34:8080/AXN_BLACK/index.m3u8
#EXTINF:-1 tvg-id="AXNLatinAmerica.us@CentralAmerica" group-title="Cable Movies",AXN (1080p)
http://138.121.15.230:9002/AXN/index.m3u8
#EXTINF:-1 tvg-id="FX.us@East" group-title="Cable Movies",FX (720p)
http://23.237.104.27:8080/USA_FX/index.m3u8
#EXTINF:-1 tvg-id="AMCThrillers.us@SD" group-title="Cable Movies",AMC Thrillers (1080p)
https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8
#EXTINF:-1 tvg-id="Starz.us@East" group-title="Cable Movies",Starz (720p)
http://23.237.104.27:8080/USA_STARZ/index.m3u8
#EXTINF:-1 tvg-id="DiscoveryChannel.us@East" group-title="Cable",Discovery Channel (1080p)
http://23.237.104.27:8080/USA_DISCOVERY/index.m3u8
#EXTINF:-1 tvg-id="NationalGeographicWild.us@East" group-title="Cable",National Geographic Wild (1080p)
http://23.237.104.106:8080/USA_NAT_GEO_WILD/index.m3u8
#EXTINF:-1 tvg-id="ComedyCentral.us@East" group-title="Cable",Comedy Central (1080p)
http://23.237.104.27:8080/USA_COMEDY_CENTRAL/index.m3u8
#EXTINF:-1 tvg-id="ESPN.us@East" group-title="Sports",ESPN (1080p)
http://23.237.104.27:8080/USA_ESPN1/index.m3u8
#EXTINF:-1 tvg-id="NBATV.us@East" group-title="Sports",NBA TV (720p)
http://23.237.104.106:8080/USA_NBA/index.m3u8
`;
function isLiveTvId(id) {
  return String(id || "").trim().startsWith("iptv_");
}
function slugifyChannelId(raw) {
  const clean = String(raw || "").toLowerCase().replace(/@[a-z0-9]+$/i, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
  return clean || "channel";
}
function normalizeMergeKey(title) {
  return slugifyChannelId(title).replace(/_(hd|sd|global)$/i, "");
}
function toSafePosterProxy(rawUrl) {
  const parsed = validateExternalUrlSyntax(rawUrl);
  if (!parsed) return "";
  return `/api/poster-proxy?u=${encodeURIComponent(parsed.toString())}`;
}
function cleanChannelTitle(rawTitle) {
  let title = String(rawTitle || "").trim();
  const isGeoBlocked = /\[geo-blocked\]/i.test(title);
  const isNot247 = /\[not\s*24\/7\]/i.test(title);
  const qualityMatch = title.match(/\((\d{3,4}p)\)/i);
  const quality = qualityMatch?.[1] ? qualityMatch[1].toUpperCase() : "HD";
  title = title.replace(/\[geo-blocked\]/gi, "").replace(/\[not\s*24\/7\]/gi, "").replace(/\(\d{3,4}p\)/gi, "").replace(/\s+/g, " ").trim();
  return {
    title: title || "Live TV Channel",
    quality,
    isGeoBlocked,
    isNot247
  };
}
function extractExtInfAttr(header, attr) {
  const escaped = attr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = header.match(new RegExp(`${escaped}="([^"]*)"`, "i"));
  return m?.[1]?.trim() || "";
}
function isExcludedRestream(parsedUrl, tvgId, allowExcludedHosts) {
  const host = parsedUrl.hostname.toLowerCase();
  const pathLower = parsedUrl.pathname.toLowerCase();
  if (!allowExcludedHosts && EXCLUDED_STREAM_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
    return true;
  }
  if (tvgId && /\.(mn)$/i.test(tvgId.replace(/@.+$/, ""))) {
    return true;
  }
  if (pathLower.endsWith(".mp3") || pathLower.endsWith(".aac") || host.includes("zeno.fm") || host.includes("radioca.st") || host.includes("eradioportal.com") || host.includes("radiojar.com")) {
    return true;
  }
  return false;
}
function parseM3uChannels(m3uText, options = {}) {
  const allowExcludedHosts = Boolean(options.allowExcludedHosts);
  const sourceLabel = options.sourceLabel || "iptv-org";
  const lines = String(m3uText || "").split(/\r?\n/);
  const channels = [];
  const seenIds = /* @__PURE__ */ new Set();
  const seenUrls = /* @__PURE__ */ new Set();
  let pendingHeader = null;
  let pendingUserAgent = "";
  let pendingHasDrm = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      pendingHeader = line;
      pendingUserAgent = extractExtInfAttr(line, "http-user-agent");
      pendingHasDrm = false;
      continue;
    }
    if (line.startsWith("#EXTVLCOPT:")) {
      const uaMatch = line.match(/http-user-agent=(.+)$/i);
      if (uaMatch?.[1]) {
        pendingUserAgent = uaMatch[1].trim();
      }
      continue;
    }
    if (line.startsWith("#KODIPROP:")) {
      if (/license_type|license_key|clearkey|widevine/i.test(line)) {
        pendingHasDrm = true;
      }
      continue;
    }
    if (line.startsWith("#")) {
      continue;
    }
    if (!pendingHeader) continue;
    const header = pendingHeader;
    const userAgent = pendingUserAgent;
    const hasDrm = pendingHasDrm;
    pendingHeader = null;
    pendingUserAgent = "";
    pendingHasDrm = false;
    if (hasDrm) continue;
    const parsedUrl = validateExternalUrlSyntax(line);
    if (!parsedUrl) continue;
    const tvgId = extractExtInfAttr(header, "tvg-id");
    if (isExcludedRestream(parsedUrl, tvgId, allowExcludedHosts)) continue;
    const streamUrl = parsedUrl.toString();
    if (seenUrls.has(streamUrl)) continue;
    seenUrls.add(streamUrl);
    const commaIdx = header.lastIndexOf(",");
    const rawName = commaIdx >= 0 ? header.slice(commaIdx + 1) : "";
    const cleaned = cleanChannelTitle(rawName);
    const titleSlug = slugifyChannelId(cleaned.title);
    const enrichment = CHANNEL_ENRICHMENTS[titleSlug] || CHANNEL_ENRICHMENTS[slugifyChannelId(tvgId)] || CHANNEL_ENRICHMENTS[normalizeMergeKey(cleaned.title)];
    const groupRaw = extractExtInfAttr(header, "group-title");
    if (groupRaw && groupRaw.toLowerCase() === "radio") continue;
    const group = enrichment?.group || (!groupRaw || groupRaw.toLowerCase() === "undefined" ? "General" : groupRaw);
    const logoUrl = extractExtInfAttr(header, "tvg-logo");
    const baseSlug = slugifyChannelId(tvgId || cleaned.title);
    let id = enrichment?.canonicalId || `iptv_ph_${baseSlug}`;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${enrichment?.canonicalId || `iptv_ph_${baseSlug}`}_${suffix++}`;
    }
    seenIds.add(id);
    const lowerPath = parsedUrl.pathname.toLowerCase();
    const isDash = lowerPath.endsWith(".mpd");
    const isHls = !isDash;
    const quality = isDash && cleaned.quality === "HD" ? "1080P" : cleaned.quality;
    const mirror = {
      url: streamUrl,
      sourceLabel,
      isHls,
      isDash,
      quality,
      userAgent: userAgent || void 0
    };
    channels.push({
      id,
      tvgId,
      title: cleaned.title,
      group,
      logoUrl,
      streamUrl,
      mirrors: [mirror],
      sourceLabel,
      aliases: enrichment?.aliases || [],
      priority: enrichment?.priority ?? (sourceLabel === "DizonPHTV" ? 75 : 20),
      isGeoBlocked: cleaned.isGeoBlocked,
      isNot247: cleaned.isNot247,
      isHls,
      isDash,
      quality
    });
  }
  channels.sort((a, b) => {
    const score = (ch) => {
      let s = ch.priority * 10;
      if (!ch.isGeoBlocked) s += 1e4;
      if (ch.streamUrl.startsWith("https://")) s += 4;
      if (!ch.isNot247) s += 1;
      return s;
    };
    return score(b) - score(a);
  });
  return channels;
}
function mergeChannelLists(lists) {
  const byMergeKey = /* @__PURE__ */ new Map();
  const seenIds = /* @__PURE__ */ new Set();
  for (const list of lists) {
    for (const ch of list) {
      const mergeKey = normalizeMergeKey(ch.title);
      const existing = byMergeKey.get(mergeKey);
      if (existing) {
        const existingUrls = new Set(existing.mirrors.map((m) => m.url));
        for (const mirror of ch.mirrors) {
          if (!existingUrls.has(mirror.url)) {
            existing.mirrors.push(mirror);
            existingUrls.add(mirror.url);
          }
        }
        if (!existing.logoUrl && ch.logoUrl) {
          existing.logoUrl = ch.logoUrl;
        }
        if (ch.aliases.length > 0) {
          const aliasSet = /* @__PURE__ */ new Set([...existing.aliases, ...ch.aliases]);
          existing.aliases = Array.from(aliasSet);
        }
        existing.priority = Math.max(existing.priority, ch.priority);
        if (!ch.isGeoBlocked) {
          existing.isGeoBlocked = false;
        }
        continue;
      }
      const enrichment = CHANNEL_ENRICHMENTS[slugifyChannelId(ch.title)] || CHANNEL_ENRICHMENTS[slugifyChannelId(ch.tvgId)] || CHANNEL_ENRICHMENTS[mergeKey];
      const baseId = enrichment?.canonicalId || ch.id;
      let id = baseId;
      let suffix = 2;
      while (seenIds.has(id)) {
        id = `${baseId}_${suffix++}`;
      }
      seenIds.add(id);
      byMergeKey.set(mergeKey, {
        ...ch,
        id,
        mirrors: ch.mirrors.map((m) => ({ ...m })),
        aliases: [...ch.aliases]
      });
    }
  }
  const merged = Array.from(byMergeKey.values());
  merged.sort((a, b) => {
    const score = (ch) => {
      let s = ch.priority * 10;
      if (!ch.isGeoBlocked) s += 1e4;
      if (ch.mirrors.some((m) => m.url.startsWith("https://"))) s += 4;
      if (!ch.isNot247) s += 1;
      return s;
    };
    return score(b) - score(a);
  });
  return merged;
}
function mapChannelToMediaItem(channel) {
  const poster = toSafePosterProxy(channel.logoUrl);
  const tags = ["LIVE", channel.group];
  if (channel.isGeoBlocked) tags.push("PH IP");
  const enrichment = CHANNEL_ENRICHMENTS[slugifyChannelId(channel.title)];
  const note = enrichment?.descriptionNote ? ` ${enrichment.descriptionNote}` : "";
  const isInternationalCable = channel.sourceLabel.includes("Cable/Anime") || channel.id.startsWith("iptv_cable_") || channel.group === "Cable Movies" || channel.group === "Anime" || channel.group === "Cable";
  const regionLabel = isInternationalCable ? "Cable & Anime" : "Philippines";
  return {
    id: channel.id,
    title: channel.title,
    poster,
    year: "LIVE",
    score: "",
    subjectType: 2,
    runtime: tags.join(" \xB7 "),
    genre: `Live TV \xB7 ${channel.group}`,
    country: regionLabel,
    description: `${channel.title} \u2014 Live ${channel.group} TV channel.${note}${channel.isGeoBlocked ? " May require a regional IP address if geo-blocked." : ""}`
  };
}
var LiveTvService = class {
  constructor(playlistUrl = PH_PLAYLIST_URL, dizonPlaylistUrl = DIZON_PH_PLAYLIST_URL, pilipinasPlaylistUrl = IPTV_PILIPINAS_PLAYLIST_URL) {
    this.playlistUrl = playlistUrl;
    this.dizonPlaylistUrl = dizonPlaylistUrl;
    this.pilipinasPlaylistUrl = pilipinasPlaylistUrl;
    this.cachedChannels = null;
    this.inflight = null;
    this.probeCache = /* @__PURE__ */ new Map();
  }
  async fetchPlaylistText(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8e3);
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          "User-Agent": "SabayWatch/1.0",
          Accept: "audio/x-mpegurl, application/x-mpegurl, text/plain, */*"
        },
        signal: controller.signal
      });
      if (!res.ok) {
        throw new Error(`Playlist returned HTTP ${res.status}`);
      }
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }
  async loadChannels() {
    const now = Date.now();
    if (this.cachedChannels && this.cachedChannels.expiresAt > now) {
      return this.cachedChannels.items;
    }
    if (this.inflight) {
      return this.inflight;
    }
    this.inflight = (async () => {
      const cableAnimeChannels = parseM3uChannels(FALLBACK_CABLE_AND_ANIME_M3U, {
        allowExcludedHosts: true,
        sourceLabel: "Cable/Anime"
      });
      try {
        const [dizonRes, pilipinasRes, iptvOrgRes] = await Promise.allSettled([
          this.dizonPlaylistUrl ? this.fetchPlaylistText(this.dizonPlaylistUrl) : Promise.reject(new Error("disabled")),
          this.pilipinasPlaylistUrl ? this.fetchPlaylistText(this.pilipinasPlaylistUrl) : Promise.reject(new Error("disabled")),
          this.playlistUrl ? this.fetchPlaylistText(this.playlistUrl) : Promise.reject(new Error("disabled"))
        ]);
        const dizonChannels = dizonRes.status === "fulfilled" ? parseM3uChannels(dizonRes.value, {
          allowExcludedHosts: true,
          sourceLabel: "DizonPHTV"
        }) : parseM3uChannels(FALLBACK_DIZON_M3U, {
          allowExcludedHosts: true,
          sourceLabel: "DizonPHTV (Backup)"
        });
        const pilipinasChannels = pilipinasRes.status === "fulfilled" ? parseM3uChannels(pilipinasRes.value, {
          allowExcludedHosts: true,
          sourceLabel: "IPTV-Pilipinas"
        }) : [];
        const iptvOrgChannels = iptvOrgRes.status === "fulfilled" ? parseM3uChannels(iptvOrgRes.value, {
          allowExcludedHosts: false,
          sourceLabel: "iptv-org"
        }) : parseM3uChannels(FALLBACK_PUBLIC_PH_M3U, {
          allowExcludedHosts: false,
          sourceLabel: "iptv-org (Backup)"
        });
        const merged = mergeChannelLists([
          dizonChannels.length > 0 ? dizonChannels : parseM3uChannels(FALLBACK_DIZON_M3U, {
            allowExcludedHosts: true,
            sourceLabel: "DizonPHTV (Backup)"
          }),
          cableAnimeChannels,
          pilipinasChannels,
          iptvOrgChannels.length > 0 ? iptvOrgChannels : parseM3uChannels(FALLBACK_PUBLIC_PH_M3U, {
            allowExcludedHosts: false,
            sourceLabel: "iptv-org (Backup)"
          })
        ]);
        if (merged.length > 0) {
          this.cachedChannels = {
            items: merged,
            expiresAt: Date.now() + CACHE_TTL_MS
          };
          return merged;
        }
        if (this.cachedChannels) {
          return this.cachedChannels.items;
        }
        return mergeChannelLists([
          parseM3uChannels(FALLBACK_DIZON_M3U, {
            allowExcludedHosts: true,
            sourceLabel: "Backup"
          }),
          cableAnimeChannels
        ]);
      } catch {
        if (this.cachedChannels) {
          return this.cachedChannels.items;
        }
        return mergeChannelLists([
          parseM3uChannels(FALLBACK_DIZON_M3U, {
            allowExcludedHosts: true,
            sourceLabel: "DizonPHTV (Backup)"
          }),
          cableAnimeChannels,
          parseM3uChannels(FALLBACK_PUBLIC_PH_M3U, {
            allowExcludedHosts: false,
            sourceLabel: "iptv-org (Backup)"
          })
        ]);
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }
  async probeStreamUrl(rawUrl) {
    const now = Date.now();
    const cached = this.probeCache.get(rawUrl);
    if (cached && now - cached.checkedAtMs < PROBE_CACHE_TTL_MS) {
      return cached;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    let result = { ok: false, checkedAtMs: now };
    try {
      const safeUrl = await assertSafeExternalUrl(rawUrl);
      const isZteOtt = safeUrl.port === "6610" || rawUrl.includes("live_hls.zte.com");
      const res = await fetch(rawUrl, {
        method: "GET",
        headers: {
          "User-Agent": isZteOtt ? "ExoPlayerLib/2.18.7" : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept: "*/*"
        },
        redirect: "follow",
        signal: controller.signal
      });
      let validManifest = res.ok || res.status === 206;
      if (validManifest) {
        const snippet = (await res.text()).slice(0, 512);
        const isTextStream = rawUrl.toLowerCase().includes(".m3u8") || rawUrl.toLowerCase().includes(".mpd");
        if (isTextStream && snippet.trim().length > 0) {
          validManifest = snippet.includes("#EXTM3U") || snippet.includes("<MPD") || snippet.includes("<?xml");
        }
      } else {
        await res.body?.cancel().catch(() => {
        });
      }
      result = {
        ok: validManifest,
        status: res.status,
        checkedAtMs: Date.now()
      };
    } catch {
      result = {
        ok: false,
        checkedAtMs: Date.now()
      };
    } finally {
      clearTimeout(timer);
    }
    if (this.probeCache.size > 200) {
      this.probeCache.clear();
    }
    this.probeCache.set(rawUrl, result);
    return result;
  }
  getChannelHealth(channel) {
    const now = Date.now();
    let sawFreshFalse = false;
    for (const mirror of channel.mirrors) {
      const entry = this.probeCache.get(mirror.url);
      if (entry && now - entry.checkedAtMs < PROBE_CACHE_TTL_MS) {
        if (entry.ok) return "online";
        sawFreshFalse = true;
      }
    }
    return sawFreshFalse ? "offline" : "unknown";
  }
  sortChannelsWithHealth(channels) {
    return [...channels].sort((a, b) => {
      const healthRank = (ch) => {
        const h = this.getChannelHealth(ch);
        if (h === "online") return 2;
        if (h === "unknown") return 1;
        return 0;
      };
      const hr = healthRank(b) - healthRank(a);
      if (hr !== 0) return hr;
      return b.priority - a.priority;
    });
  }
  summarizeChannels(channels) {
    return channels.map((ch) => ({
      id: ch.id,
      title: ch.title,
      group: ch.group,
      quality: ch.quality,
      sourceLabel: ch.sourceLabel,
      isGeoBlocked: ch.isGeoBlocked,
      health: this.getChannelHealth(ch),
      mirrorsCount: ch.mirrors.length
    }));
  }
  async getPhChannels() {
    const channels = this.sortChannelsWithHealth(await this.loadChannels());
    return channels.map(mapChannelToMediaItem);
  }
  async getPhChannelDirectory() {
    const channels = this.sortChannelsWithHealth(await this.loadChannels());
    return {
      items: channels.map(mapChannelToMediaItem),
      channels: this.summarizeChannels(channels)
    };
  }
  async probeAllChannelsHealth() {
    const rawChannels = await this.loadChannels();
    const batchSize = 6;
    for (let i = 0; i < rawChannels.length; i += batchSize) {
      const slice = rawChannels.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (ch) => {
          for (const mirror of ch.mirrors) {
            const probe = await this.probeStreamUrl(mirror.url);
            if (probe.ok) break;
          }
        })
      );
    }
    const sorted = this.sortChannelsWithHealth(rawChannels);
    return {
      items: sorted.map(mapChannelToMediaItem),
      channels: this.summarizeChannels(sorted),
      checkedAtMs: Date.now()
    };
  }
  async searchPhChannels(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    const channels = this.sortChannelsWithHealth(await this.loadChannels());
    const normalizedQuery = q.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
    const isGenericLiveQuery = normalizedQuery === "live" || normalizedQuery === "live tv" || normalizedQuery === "livetv" || normalizedQuery === "tv" || normalizedQuery === "ph" || normalizedQuery === "philippines" || normalizedQuery === "ph tv" || normalizedQuery === "pinoy tv" || normalizedQuery === "channel" || normalizedQuery === "channels";
    const matched = isGenericLiveQuery ? channels : channels.filter((ch) => {
      const hay = [
        ch.title,
        ch.group,
        ch.tvgId,
        ...ch.aliases,
        ch.id.startsWith("iptv_ph_") ? "philippines live tv ph" : "live tv cable"
      ].join(" ").toLowerCase();
      return hay.includes(q) || hay.includes(normalizedQuery);
    });
    return matched.map(mapChannelToMediaItem);
  }
  async getDetail(id) {
    const channels = await this.loadChannels();
    const channel = channels.find((ch) => ch.id === id);
    if (!channel) {
      throw new Error("Live TV channel not found.");
    }
    const base = mapChannelToMediaItem(channel);
    return {
      ...base,
      seasons: [],
      actors: []
    };
  }
  async getStreamBundle(id) {
    const channels = await this.loadChannels();
    const channel = channels.find((ch) => ch.id === id);
    if (!channel) {
      throw new Error("Live TV channel not found.");
    }
    const mirrorProbes = await Promise.all(
      channel.mirrors.map(async (mirror, index) => ({
        mirror,
        index,
        probe: await this.probeStreamUrl(mirror.url)
      }))
    );
    const orderedMirrors = [...mirrorProbes].sort((a, b) => {
      if (a.probe.ok !== b.probe.ok) return a.probe.ok ? -1 : 1;
      return a.index - b.index;
    });
    const sources = orderedMirrors.map(({ mirror, probe }, idx) => {
      let hostLabel = mirror.sourceLabel || "Live Stream";
      try {
        hostLabel = new URL(mirror.url).hostname;
      } catch {
      }
      const statusTag = probe.ok ? "Online" : "Backup";
      return {
        id: `${channel.id}-live-${idx + 1}`,
        label: `${mirror.sourceLabel} \xB7 ${mirror.isDash ? "DASH" : "HLS"} ${mirror.quality} (${statusTag})`,
        url: mirror.url,
        proxiedUrl: `/api/media-proxy?u=${encodeURIComponent(mirror.url)}`,
        compatUrl: `/api/play-compat?u=${encodeURIComponent(mirror.url)}`,
        isLive: true,
        quality: mirror.quality,
        codec: mirror.isDash ? "DASH" : "HLS",
        isHls: mirror.isHls,
        isDash: mirror.isDash,
        hasCookie: false,
        hostLabel
      };
    });
    const anyAlive = orderedMirrors.some((m) => m.probe.ok);
    const activeHost = sources[0]?.hostLabel || "Live Stream";
    let warning;
    if (!anyAlive) {
      warning = "This channel link appears offline or blocked from the server right now. Try Retry mirrors or switch to another live PH channel.";
    } else if (channel.isGeoBlocked) {
      warning = "This public broadcast may require a Philippine IP address if it fails to load.";
    }
    return {
      subjectId: channel.id,
      season: 1,
      episode: 1,
      title: channel.title,
      sources,
      subtitles: [],
      activeHost,
      warning
    };
  }
};

// server/rooms.ts
import crypto2 from "node:crypto";

// src/shared/sync.ts
var ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function normalizeRoomCode(raw) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}
function generateRoomCode(length = 6) {
  let code = "";
  for (let i = 0; i < length; i++) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}
function computeExpectedTime(playback, serverNowMs, durationSec) {
  const safeBase = Math.max(0, Number.isFinite(playback.positionSec) ? playback.positionSec : 0);
  if (!playback.isPlaying) {
    return durationSec && durationSec > 0 ? Math.min(safeBase, durationSec) : safeBase;
  }
  const elapsedSec = Math.max(0, (serverNowMs - playback.updatedAtMs) / 1e3);
  const projected = safeBase + elapsedSec * (playback.playbackRate || 1);
  if (durationSec && durationSec > 0 && Number.isFinite(durationSec)) {
    return Math.min(projected, durationSec);
  }
  return projected;
}

// src/shared/avatars.ts
var AVATAR_PRESET_IDS = [
  "cyber-cat",
  "astro-panda",
  "neon-fox",
  "retro-robot",
  "shiba-director",
  "ghost-gamer"
];
var MAX_AVATAR_URL_LENGTH = 512;
var MAX_AVATAR_DATA_URL_LENGTH = 64e3;
var PRESET_ID_SET = new Set(AVATAR_PRESET_IDS);
var SAFE_DATA_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
function sanitizeAvatar(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("preset:")) {
    const id = trimmed.slice("preset:".length);
    return PRESET_ID_SET.has(id) ? `preset:${id}` : "";
  }
  if (trimmed.startsWith("data:image/")) {
    if (trimmed.length > MAX_AVATAR_DATA_URL_LENGTH) return "";
    return SAFE_DATA_IMAGE_RE.test(trimmed) ? trimmed : "";
  }
  if (trimmed.length > MAX_AVATAR_URL_LENGTH) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return "";
  }
  return "";
}

// server/rooms.ts
var MEMBER_COLORS = [
  "#E5484D",
  "#3B82F6",
  "#10B981",
  "#F59E0B",
  "#EC4899",
  "#14B8A6",
  "#F97316",
  "#6366F1"
];
var MAX_CHAT_HISTORY = 120;
var EMPTY_ROOM_TTL_MS = 30 * 60 * 1e3;
function clampMaxMembers(raw) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(2, Math.min(50, n));
}
var RoomManager = class {
  constructor() {
    this.rooms = /* @__PURE__ */ new Map();
  }
  createRoomCode() {
    let code = generateRoomCode(6);
    while (this.rooms.has(code)) {
      code = generateRoomCode(6);
    }
    return code;
  }
  getOrCreateRoom(rawCode, nowMs = Date.now()) {
    const code = normalizeRoomCode(rawCode) || this.createRoomCode();
    let room = this.rooms.get(code);
    if (!room) {
      room = {
        code,
        hostId: "",
        createdAtMs: nowMs,
        lastActivityMs: nowMs,
        isPublic: true,
        maxMembers: 0,
        media: null,
        playback: {
          isPlaying: false,
          positionSec: 0,
          updatedAtMs: nowMs,
          playbackRate: 1,
          version: 1
        },
        members: /* @__PURE__ */ new Map(),
        messages: [],
        seenMessageIds: /* @__PURE__ */ new Set()
      };
      this.rooms.set(code, room);
    }
    room.lastActivityMs = nowMs;
    return room;
  }
  joinMember(rawCode, memberId, rawName, nowMs = Date.now(), rawAvatar) {
    const room = this.getOrCreateRoom(rawCode, nowMs);
    const cleanName = rawName.trim().slice(0, 28) || "Guest";
    const cleanAvatar = sanitizeAvatar(rawAvatar);
    const existing = room.members.get(memberId);
    if (existing) {
      const previousName = existing.name;
      const previousAvatar = existing.avatar || "";
      existing.name = cleanName;
      if (rawAvatar !== void 0) {
        existing.avatar = cleanAvatar || void 0;
      }
      const avatarChanged = (existing.avatar || "") !== previousAvatar;
      if (!room.hostId) {
        room.hostId = existing.id;
        existing.isHost = true;
      }
      const renamedSystemMsg = previousName !== cleanName ? this.appendMessage(room, {
        id: `sys-${crypto2.randomUUID()}`,
        senderId: "system",
        senderName: "Room",
        senderColor: "#71717A",
        text: `${previousName} is now ${cleanName}`,
        timestamp: nowMs,
        kind: "system"
      }) : null;
      return { room, member: existing, joinedSystemMsg: null, renamedSystemMsg, avatarChanged };
    }
    if (room.maxMembers > 0 && room.members.size >= room.maxMembers) {
      return {
        room,
        member: {
          id: memberId,
          name: cleanName,
          color: MEMBER_COLORS[0],
          avatar: cleanAvatar || void 0,
          isHost: false,
          joinedAt: nowMs,
          ready: false
        },
        joinedSystemMsg: null,
        renamedSystemMsg: null,
        rejected: "full"
      };
    }
    const isHost = !room.hostId || room.members.size === 0;
    const color = MEMBER_COLORS[room.members.size % MEMBER_COLORS.length];
    const member = {
      id: memberId,
      name: cleanName,
      color,
      avatar: cleanAvatar || void 0,
      isHost,
      joinedAt: nowMs,
      ready: true
    };
    room.members.set(memberId, member);
    if (isHost) {
      room.hostId = memberId;
    }
    const joinedSystemMsg = this.appendMessage(room, {
      id: `sys-${crypto2.randomUUID()}`,
      senderId: "system",
      senderName: "Room",
      senderColor: "#71717A",
      text: isHost ? `${cleanName} joined as host` : `${cleanName} joined the room`,
      timestamp: nowMs,
      kind: "system"
    });
    return { room, member, joinedSystemMsg, renamedSystemMsg: null };
  }
  removeMember(roomCode, memberId, nowMs = Date.now()) {
    const room = this.rooms.get(roomCode);
    if (!room) return { room: null, leftMember: null, promotedHost: null, leftSystemMsg: null };
    const member = room.members.get(memberId);
    if (!member) return { room, leftMember: null, promotedHost: null, leftSystemMsg: null };
    room.members.delete(memberId);
    room.lastActivityMs = nowMs;
    let promotedHost = null;
    if (room.hostId === memberId) {
      const next = Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt)[0];
      room.hostId = next ? next.id : "";
      promotedHost = next || null;
      for (const m of room.members.values()) {
        m.isHost = m.id === room.hostId;
      }
    }
    const leftText = promotedHost ? `${member.name} left \xB7 ${promotedHost.name} is now host` : `${member.name} left the room`;
    const leftSystemMsg = this.appendMessage(room, {
      id: `sys-${crypto2.randomUUID()}`,
      senderId: "system",
      senderName: "Room",
      senderColor: "#71717A",
      text: leftText,
      timestamp: nowMs,
      kind: "system"
    });
    return { room, leftMember: member, promotedHost, leftSystemMsg };
  }
  updatePlayback(roomCode, update, nowMs = Date.now(), actorId) {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    let safePos = Math.max(0, Number.isFinite(update.positionSec) ? update.positionSec : 0);
    const expected = computeExpectedTime(room.playback, nowMs);
    if (actorId && room.hostId && actorId !== room.hostId) {
      return null;
    }
    const safeRate = update.playbackRate && Number.isFinite(update.playbackRate) ? Math.min(2, Math.max(0.5, update.playbackRate)) : room.playback.playbackRate;
    room.playback = {
      isPlaying: Boolean(update.isPlaying),
      positionSec: safePos,
      updatedAtMs: nowMs,
      playbackRate: safeRate,
      version: room.playback.version + 1
    };
    room.lastActivityMs = nowMs;
    return room.playback;
  }
  heartbeatPlayback(roomCode, actorId, update, nowMs = Date.now()) {
    const room = this.rooms.get(roomCode);
    if (!room || room.hostId !== actorId) return null;
    const safePos = Math.max(0, Number.isFinite(update.positionSec) ? update.positionSec : 0);
    const expected = computeExpectedTime(room.playback, nowMs);
    const playStateChanged = Boolean(update.isPlaying) !== room.playback.isPlaying;
    const driftFromExpected = Math.abs(safePos - expected);
    const shouldBroadcast = playStateChanged || driftFromExpected >= 0.9;
    const safeRate = update.playbackRate && Number.isFinite(update.playbackRate) ? Math.min(2, Math.max(0.5, update.playbackRate)) : room.playback.playbackRate;
    room.playback = {
      isPlaying: Boolean(update.isPlaying),
      positionSec: safePos,
      updatedAtMs: nowMs,
      playbackRate: safeRate,
      version: shouldBroadcast ? room.playback.version + 1 : room.playback.version
    };
    room.lastActivityMs = nowMs;
    return { playback: room.playback, shouldBroadcast };
  }
  seekPlayback(roomCode, positionSec, nowMs = Date.now(), actorId) {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    if (actorId && room.hostId && actorId !== room.hostId) {
      return null;
    }
    return this.updatePlayback(
      roomCode,
      { isPlaying: room.playback.isPlaying, positionSec, playbackRate: room.playback.playbackRate },
      nowMs,
      actorId
    );
  }
  changeMedia(roomCode, media, nowMs = Date.now(), actorId) {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    if (actorId && room.hostId && actorId !== room.hostId) {
      return null;
    }
    room.media = {
      ...media,
      title: media.title.slice(0, 140),
      sourceIndex: Math.max(0, media.sourceIndex || 0),
      season: Math.max(1, media.season || 1),
      episode: Math.max(1, media.episode || 1)
    };
    room.playback = {
      isPlaying: false,
      positionSec: 0,
      updatedAtMs: nowMs,
      playbackRate: 1,
      version: room.playback.version + 1
    };
    room.lastActivityMs = nowMs;
    return { media: room.media, playback: room.playback };
  }
  updateMirror(roomCode, sourceIndex, useProxy, nowMs = Date.now(), actorId) {
    const room = this.rooms.get(roomCode);
    if (!room || !room.media) return null;
    if (actorId && room.hostId && actorId !== room.hostId) {
      return null;
    }
    room.media = {
      ...room.media,
      sourceIndex: Math.max(0, sourceIndex),
      useProxy: Boolean(useProxy)
    };
    room.lastActivityMs = nowMs;
    return room.media;
  }
  selectSubtitle(roomCode, subtitleId, nowMs = Date.now()) {
    const room = this.rooms.get(roomCode);
    if (!room || !room.media) return false;
    room.media.selectedSubtitleId = subtitleId;
    room.lastActivityMs = nowMs;
    return true;
  }
  transferHost(roomCode, targetMemberId, nowMs = Date.now()) {
    const room = this.rooms.get(roomCode);
    const target = room?.members.get(targetMemberId);
    if (!room || !target) return null;
    room.hostId = targetMemberId;
    for (const m of room.members.values()) {
      m.isHost = m.id === targetMemberId;
    }
    const hostSystemMsg = this.appendMessage(room, {
      id: `sys-${crypto2.randomUUID()}`,
      senderId: "system",
      senderName: "Room",
      senderColor: "#71717A",
      text: `${target.name} is now host`,
      timestamp: nowMs,
      kind: "system"
    });
    return { room, hostMember: target, hostSystemMsg };
  }
  updateSettings(roomCode, actorId, next, nowMs = Date.now()) {
    const room = this.rooms.get(roomCode);
    if (!room || room.hostId !== actorId) return null;
    const prevPublic = room.isPublic;
    const prevMax = room.maxMembers;
    if (typeof next.isPublic === "boolean") {
      room.isPublic = next.isPublic;
    }
    if (next.maxMembers !== void 0) {
      room.maxMembers = clampMaxMembers(next.maxMembers);
    }
    room.lastActivityMs = nowMs;
    const settings = { isPublic: room.isPublic, maxMembers: room.maxMembers };
    const changedParts = [];
    if (prevPublic !== room.isPublic) {
      changedParts.push(room.isPublic ? "Public" : "Private");
    }
    if (prevMax !== room.maxMembers) {
      changedParts.push(room.maxMembers > 0 ? `Max ${room.maxMembers} viewers` : "Unlimited viewers");
    }
    const actorName = room.members.get(actorId)?.name || "Host";
    const settingsSystemMsg = changedParts.length > 0 ? this.appendMessage(room, {
      id: `sys-${crypto2.randomUUID()}`,
      senderId: "system",
      senderName: "Room",
      senderColor: "#71717A",
      text: `${actorName} updated room: ${changedParts.join(" \xB7 ")}`,
      timestamp: nowMs,
      kind: "system"
    }) : null;
    return { room, settings, settingsSystemMsg };
  }
  appendMessage(room, message) {
    if (room.seenMessageIds.has(message.id)) return null;
    room.seenMessageIds.add(message.id);
    room.messages.push(message);
    if (room.messages.length > MAX_CHAT_HISTORY) {
      const removed = room.messages.shift();
      if (removed) room.seenMessageIds.delete(removed.id);
    }
    return message;
  }
  getRoomSnapshot(roomCode, nowMs = Date.now()) {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    const expectedPos = computeExpectedTime(room.playback, nowMs);
    return {
      code: room.code,
      hostId: room.hostId,
      createdAtMs: room.createdAtMs,
      settings: {
        isPublic: room.isPublic,
        maxMembers: room.maxMembers
      },
      media: room.media ? { ...room.media } : null,
      playback: {
        ...room.playback,
        positionSec: expectedPos,
        updatedAtMs: nowMs
      },
      members: Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt),
      messages: room.messages.slice(-MAX_CHAT_HISTORY)
    };
  }
  getPublicRoomInfo(rawCode) {
    const code = normalizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) return { exists: false, code, memberCount: 0 };
    return {
      exists: true,
      code: room.code,
      memberCount: room.members.size,
      maxMembers: room.maxMembers,
      isPublic: room.isPublic,
      mediaTitle: room.isPublic ? room.media?.title : void 0
    };
  }
  getColorForMemberId(memberId) {
    let hash = 0;
    for (let i = 0; i < memberId.length; i++) {
      hash = hash * 31 + memberId.charCodeAt(i) | 0;
    }
    return MEMBER_COLORS[Math.abs(hash) % MEMBER_COLORS.length];
  }
  getLiveRooms() {
    const live = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.members.size === 0 || !room.media) continue;
      const hostMember = room.members.get(room.hostId) || Array.from(room.members.values())[0];
      if (!hostMember) continue;
      live.push({
        roomCode: room.code,
        hostId: hostMember.id,
        hostName: hostMember.name,
        hostColor: hostMember.color,
        memberCount: room.members.size,
        maxMembers: room.maxMembers,
        mediaTitle: room.media.title,
        poster: room.media.poster,
        subjectType: room.media.subjectType,
        season: room.media.season,
        episode: room.media.episode,
        isPlaying: room.playback.isPlaying,
        updatedAtMs: room.lastActivityMs
      });
    }
    return live.sort((a, b) => {
      if (b.memberCount !== a.memberCount) return b.memberCount - a.memberCount;
      if (a.isPlaying !== b.isPlaying) return a.isPlaying ? -1 : 1;
      return b.updatedAtMs - a.updatedAtMs;
    });
  }
  getAllActiveRoomMembers() {
    const out = [];
    for (const room of this.rooms.values()) {
      if (room.members.size === 0) continue;
      for (const member of room.members.values()) {
        out.push({
          member,
          roomCode: room.code,
          mediaTitle: room.media?.title
        });
      }
    }
    return out;
  }
  pruneEmptyRooms(nowMs = Date.now()) {
    for (const [code, room] of this.rooms.entries()) {
      if (room.members.size === 0 && nowMs - room.lastActivityMs > EMPTY_ROOM_TTL_MS) {
        this.rooms.delete(code);
      }
    }
  }
};
var WorldChatManager = class {
  constructor() {
    this.messages = [];
    this.seenMessageIds = /* @__PURE__ */ new Set();
  }
  appendMessage(message) {
    if (!message.id || !message.text.trim()) return null;
    if (this.seenMessageIds.has(message.id)) return null;
    this.seenMessageIds.add(message.id);
    this.messages.push(message);
    if (this.messages.length > MAX_CHAT_HISTORY) {
      const removed = this.messages.shift();
      if (removed) this.seenMessageIds.delete(removed.id);
    }
    return message;
  }
  getMessages() {
    return this.messages.slice(-MAX_CHAT_HISTORY);
  }
  buildOnlineUsers(worldClients, roomManager2) {
    const byId = /* @__PURE__ */ new Map();
    for (const client of worldClients) {
      if (!client.memberId) continue;
      const existing = byId.get(client.memberId);
      const cleanName = client.name.trim().slice(0, 28) || "Guest";
      const cleanAvatar = sanitizeAvatar(client.avatar);
      if (!existing) {
        byId.set(client.memberId, {
          memberId: client.memberId,
          name: cleanName,
          color: roomManager2.getColorForMemberId(client.memberId),
          avatar: cleanAvatar || void 0,
          roomCode: client.roomCode || void 0,
          connectedAtMs: client.connectedAtMs
        });
      } else {
        existing.name = cleanName;
        if (client.avatar !== void 0) {
          existing.avatar = cleanAvatar || void 0;
        }
        if (client.roomCode) existing.roomCode = client.roomCode;
        existing.connectedAtMs = Math.min(existing.connectedAtMs, client.connectedAtMs);
      }
    }
    for (const { member, roomCode, mediaTitle } of roomManager2.getAllActiveRoomMembers()) {
      const existing = byId.get(member.id);
      if (existing) {
        existing.name = member.name;
        existing.color = member.color;
        if (member.avatar !== void 0) existing.avatar = member.avatar;
        existing.roomCode = roomCode;
        existing.isHost = member.isHost;
        existing.watchingTitle = mediaTitle;
      } else {
        byId.set(member.id, {
          memberId: member.id,
          name: member.name,
          color: member.color,
          avatar: member.avatar,
          roomCode,
          isHost: member.isHost,
          watchingTitle: mediaTitle,
          connectedAtMs: member.joinedAt
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      const rank = (u) => u.isHost && u.watchingTitle ? 0 : u.watchingTitle ? 1 : u.roomCode ? 2 : 3;
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return a.name.localeCompare(b.name);
    });
  }
};

// server/rewards.ts
import crypto3 from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// src/shared/rewards.ts
var ADMIN_USERNAME = "kiro";
var DEFAULT_WITHDRAWAL_TIERS_PHP = [1, 5, 10, 100];
var DEFAULT_REWARDS_CONFIG = {
  earnCentavosPerMinute: 10,
  dailyEarnCapCentavos: 1e4,
  minWithdrawPhp: 1,
  maxWithdrawPhp: 100,
  withdrawalTiersPhp: [...DEFAULT_WITHDRAWAL_TIERS_PHP],
  maxWithdrawalsPerDay: 1,
  fundingNotice: "Manual GCash payouts are released once daily (Asia/Manila) by the operator."
};
var DEFAULT_GCASH_RECEIVE = {
  gcashNumber: "",
  gcashName: "",
  entranceFeePhp: 10,
  supportNote: "Send your entrance fee via GCash and include your username in the message.",
  qrImageDataUrl: ""
};
function getManilaDayKey(timestampMs = Date.now()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  return formatter.format(new Date(timestampMs));
}
function normalizeGcashNumber(raw) {
  const digits = String(raw || "").replace(/[\s\-()]/g, "");
  if (/^\+639\d{9}$/.test(digits)) {
    return `0${digits.slice(3)}`;
  }
  if (/^639\d{9}$/.test(digits)) {
    return `0${digits.slice(2)}`;
  }
  if (/^09\d{9}$/.test(digits)) {
    return digits;
  }
  if (/^9\d{9}$/.test(digits)) {
    return `0${digits}`;
  }
  return null;
}
function isValidUsername(raw) {
  return /^[a-zA-Z0-9_.-]{3,24}$/.test(String(raw || "").trim());
}
function isAdminUsername(raw) {
  return String(raw || "").trim().toLowerCase() === ADMIN_USERNAME;
}

// server/rewards.ts
var SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var MIN_HEARTBEAT_INTERVAL_MS = 1e4;
var MAX_HEARTBEAT_CREDIT_SEC = 25;
var MAX_EARN_LOGS = 400;
var MAX_WITHDRAWALS = 2e3;
var MAX_INCOME_LOGS = 1e3;
var MAX_QR_DATA_URL_LEN = 5e5;
var SAFE_QR_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
function hashPassword(password) {
  const salt = crypto3.randomBytes(16).toString("hex");
  const derived = crypto3.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !/^[0-9a-fA-F]{128}$/.test(expectedHex)) return false;
  const actualBuf = crypto3.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto3.timingSafeEqual(actualBuf, expectedBuf);
}
function hashToken(rawToken) {
  return crypto3.createHash("sha256").update(rawToken, "utf8").digest("hex");
}
function createEmptyDb() {
  return {
    version: 2,
    config: { ...DEFAULT_REWARDS_CONFIG },
    gcashReceive: { ...DEFAULT_GCASH_RECEIVE },
    users: {},
    withdrawals: [],
    incomeLogs: [],
    earnLogs: [],
    sessions: {}
  };
}
function sanitizeQrDataUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length > MAX_QR_DATA_URL_LEN) {
    throw new Error("QR image is too large. Upload a smaller PNG, JPG, or WebP image (under ~350 KB).");
  }
  if (!SAFE_QR_DATA_URL_RE.test(trimmed)) {
    throw new Error("Invalid QR image format. Only PNG, JPG, or WebP images are allowed.");
  }
  return trimmed;
}
function clampConfig(patch, current) {
  const earnCentavosPerMinute = Number.isFinite(patch.earnCentavosPerMinute) ? Math.max(1, Math.min(5e3, Math.round(Number(patch.earnCentavosPerMinute)))) : current.earnCentavosPerMinute;
  const dailyEarnCapCentavos = Number.isFinite(patch.dailyEarnCapCentavos) ? Math.max(100, Math.min(1e6, Math.round(Number(patch.dailyEarnCapCentavos)))) : current.dailyEarnCapCentavos;
  const minWithdrawPhp = Number.isFinite(patch.minWithdrawPhp) ? Math.max(1, Math.min(1e3, Math.round(Number(patch.minWithdrawPhp)))) : current.minWithdrawPhp;
  const maxWithdrawPhp = Number.isFinite(patch.maxWithdrawPhp) ? Math.max(minWithdrawPhp, Math.min(1e4, Math.round(Number(patch.maxWithdrawPhp)))) : Math.max(minWithdrawPhp, current.maxWithdrawPhp);
  let withdrawalTiersPhp = current.withdrawalTiersPhp;
  if (Array.isArray(patch.withdrawalTiersPhp)) {
    const cleaned = Array.from(
      new Set(
        patch.withdrawalTiersPhp.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= minWithdrawPhp && n <= maxWithdrawPhp)
      )
    ).sort((a, b) => a - b);
    if (cleaned.length > 0 && cleaned.length <= 12) {
      withdrawalTiersPhp = cleaned;
    }
  }
  const fundingNotice = typeof patch.fundingNotice === "string" ? patch.fundingNotice.trim().slice(0, 240) : current.fundingNotice;
  return {
    earnCentavosPerMinute,
    dailyEarnCapCentavos,
    minWithdrawPhp,
    maxWithdrawPhp,
    withdrawalTiersPhp,
    maxWithdrawalsPerDay: 1,
    fundingNotice
  };
}
var RewardsStore = class {
  constructor(storagePath) {
    this.writeQueue = Promise.resolve();
    this.filePath = storagePath || path.resolve(process.cwd(), "data", "rewards-store.json");
    this.db = this.loadFromDisk();
  }
  loadFromDisk() {
    try {
      if (!fs.existsSync(this.filePath)) {
        return createEmptyDb();
      }
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        return createEmptyDb();
      }
      const rawUsers = parsed.users && typeof parsed.users === "object" ? parsed.users : {};
      const users = {};
      for (const [id, u] of Object.entries(rawUsers)) {
        if (!u || typeof u !== "object") continue;
        const userObj = u;
        users[id] = {
          id: String(userObj.id || id),
          username: String(userObj.username || ""),
          usernameLower: String(userObj.usernameLower || userObj.username || "").toLowerCase(),
          passwordHash: String(userObj.passwordHash || ""),
          balanceCentavos: Number(userObj.balanceCentavos) || 0,
          totalEarnedCentavos: Number(userObj.totalEarnedCentavos) || 0,
          totalWithdrawnCentavos: Number(userObj.totalWithdrawnCentavos) || 0,
          dailyEarned: userObj.dailyEarned && typeof userObj.dailyEarned === "object" ? userObj.dailyEarned : {},
          dailyWatchSeconds: userObj.dailyWatchSeconds && typeof userObj.dailyWatchSeconds === "object" ? userObj.dailyWatchSeconds : {},
          dailyResidualUnits: userObj.dailyResidualUnits && typeof userObj.dailyResidualUnits === "object" ? userObj.dailyResidualUnits : userObj.dailyResidualSeconds && typeof userObj.dailyResidualSeconds === "object" ? userObj.dailyResidualSeconds : {},
          lastHeartbeatAtMs: Number(userObj.lastHeartbeatAtMs) || 0,
          lastHeartbeatMediaId: String(userObj.lastHeartbeatMediaId || ""),
          lastHeartbeatPosSec: Number(userObj.lastHeartbeatPosSec) || 0,
          createdAtMs: Number(userObj.createdAtMs) || Date.now()
        };
      }
      const rawSessions = parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {};
      const sessions = {};
      for (const [k, s] of Object.entries(rawSessions)) {
        if (!s || typeof s !== "object") continue;
        const sess = s;
        if (!sess.userId || !users[sess.userId]) continue;
        sessions[k] = {
          tokenHash: String(sess.tokenHash || k),
          userId: String(sess.userId),
          createdAtMs: Number(sess.createdAtMs) || 0,
          expiresAtMs: Number(sess.expiresAtMs) || 0
        };
      }
      const rawGcash = parsed.gcashReceive && typeof parsed.gcashReceive === "object" ? parsed.gcashReceive : {};
      const entranceFeePhp = Number.isFinite(Number(rawGcash.entranceFeePhp)) ? Math.max(0, Math.min(1e5, Math.round(Number(rawGcash.entranceFeePhp)))) : DEFAULT_GCASH_RECEIVE.entranceFeePhp;
      const rawWithdrawals = Array.isArray(parsed.withdrawals) ? parsed.withdrawals : [];
      const withdrawals = rawWithdrawals.map((w) => ({
        id: String(w.id || ""),
        userId: String(w.userId || ""),
        username: String(w.username || ""),
        amountCentavos: Number(w.amountCentavos) || 0,
        amountPhp: Number(w.amountPhp) || 0,
        gcashNumber: String(w.gcashNumber || ""),
        gcashName: String(w.gcashName || ""),
        dayKey: String(w.dayKey || ""),
        status: w.status === "paid" ? "paid" : w.status === "rejected" || w.status === "failed" ? "rejected" : "pending",
        createdAtMs: Number(w.createdAtMs) || 0,
        updatedAtMs: Number(w.updatedAtMs) || 0,
        processedAtMs: w.processedAtMs ? Number(w.processedAtMs) : void 0,
        referenceCode: typeof w.referenceCode === "string" ? w.referenceCode : void 0,
        adminNote: typeof w.adminNote === "string" ? w.adminNote : void 0,
        refunded: Boolean(w.refunded)
      }));
      return {
        version: 2,
        config: clampConfig(parsed.config || {}, DEFAULT_REWARDS_CONFIG),
        gcashReceive: {
          gcashNumber: typeof rawGcash.gcashNumber === "string" ? rawGcash.gcashNumber : "",
          gcashName: typeof rawGcash.gcashName === "string" ? rawGcash.gcashName.slice(0, 80) : "",
          entranceFeePhp,
          supportNote: typeof rawGcash.supportNote === "string" ? rawGcash.supportNote.slice(0, 200) : DEFAULT_GCASH_RECEIVE.supportNote,
          qrImageDataUrl: typeof rawGcash.qrImageDataUrl === "string" && rawGcash.qrImageDataUrl.length <= MAX_QR_DATA_URL_LEN && SAFE_QR_DATA_URL_RE.test(rawGcash.qrImageDataUrl) ? rawGcash.qrImageDataUrl : ""
        },
        users,
        withdrawals,
        incomeLogs: Array.isArray(parsed.incomeLogs) ? parsed.incomeLogs : [],
        earnLogs: Array.isArray(parsed.earnLogs) ? parsed.earnLogs : [],
        sessions
      };
    } catch {
      return createEmptyDb();
    }
  }
  persist() {
    this.writeQueue = this.writeQueue.then(async () => {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      const payload = JSON.stringify(this.db, null, 2);
      await fs.promises.writeFile(tmp, payload, "utf8");
      await fs.promises.rename(tmp, this.filePath);
    });
    return this.writeQueue;
  }
  pruneSessions(nowMs) {
    for (const [k, s] of Object.entries(this.db.sessions)) {
      if (!s || s.expiresAtMs <= nowMs) {
        delete this.db.sessions[k];
      }
    }
  }
  issueSession(userId, nowMs) {
    this.pruneSessions(nowMs);
    const rawToken = crypto3.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);
    this.db.sessions[tokenHash] = {
      tokenHash,
      userId,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + SESSION_TTL_MS
    };
    return rawToken;
  }
  isAdminRegistered() {
    return Object.values(this.db.users).some((u) => u.usernameLower === ADMIN_USERNAME);
  }
  getConfig() {
    return {
      ...this.db.config,
      withdrawalTiersPhp: [...this.db.config.withdrawalTiersPhp]
    };
  }
  async registerUser(usernameRaw, passwordRaw, nowMs = Date.now()) {
    const username = String(usernameRaw || "").trim();
    const password = String(passwordRaw || "");
    if (!isValidUsername(username)) {
      throw new Error("Username must be 3\u201324 characters (letters, numbers, _, ., -).");
    }
    if (password.length < 6 || password.length > 128) {
      throw new Error("Password must be 6\u2013128 characters.");
    }
    const usernameLower = username.toLowerCase();
    const exists = Object.values(this.db.users).some(
      (u) => u.usernameLower === usernameLower
    );
    if (exists) {
      throw new Error(
        usernameLower === ADMIN_USERNAME ? 'The username "kiro" is already registered. Tap Sign In instead with your password.' : "That username is already taken. Choose another name or Sign In."
      );
    }
    const id = `usr_${crypto3.randomBytes(8).toString("hex")}`;
    const user = {
      id,
      username,
      usernameLower,
      passwordHash: hashPassword(password),
      balanceCentavos: 0,
      totalEarnedCentavos: 0,
      totalWithdrawnCentavos: 0,
      dailyEarned: {},
      dailyWatchSeconds: {},
      dailyResidualUnits: {},
      lastHeartbeatAtMs: 0,
      lastHeartbeatMediaId: "",
      lastHeartbeatPosSec: 0,
      createdAtMs: nowMs
    };
    this.db.users[id] = user;
    const token = this.issueSession(id, nowMs);
    await this.persist();
    return { token, user: this.toUserSummary(user, nowMs) };
  }
  async loginUser(usernameRaw, passwordRaw, nowMs = Date.now()) {
    const usernameLower = String(usernameRaw || "").trim().toLowerCase();
    const password = String(passwordRaw || "");
    const user = Object.values(this.db.users).find(
      (u) => u.usernameLower === usernameLower
    );
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new Error("Invalid username or password.");
    }
    const token = this.issueSession(user.id, nowMs);
    await this.persist();
    return { token, user: this.toUserSummary(user, nowMs) };
  }
  async logoutSession(rawToken) {
    if (!rawToken) return;
    delete this.db.sessions[hashToken(rawToken)];
    await this.persist();
  }
  getUserFromToken(rawToken, nowMs = Date.now()) {
    if (!rawToken) return null;
    const session = this.db.sessions[hashToken(rawToken)];
    if (!session || session.expiresAtMs <= nowMs) {
      return null;
    }
    return this.db.users[session.userId] || null;
  }
  isAdminToken(rawToken, nowMs = Date.now()) {
    const user = this.getUserFromToken(rawToken, nowMs);
    return Boolean(user && isAdminUsername(user.usernameLower));
  }
  getUserSummary(userId, nowMs = Date.now()) {
    const user = this.db.users[userId];
    if (!user) throw new Error("User not found.");
    return this.toUserSummary(user, nowMs);
  }
  toUserSummary(user, nowMs) {
    const todayDayKey = getManilaDayKey(nowMs);
    const todayWithdrawal = this.db.withdrawals.find(
      (w) => w.userId === user.id && w.dayKey === todayDayKey && w.status !== "rejected"
    ) || null;
    return {
      id: user.id,
      username: user.username,
      isAdmin: isAdminUsername(user.usernameLower),
      balanceCentavos: user.balanceCentavos,
      totalEarnedCentavos: user.totalEarnedCentavos,
      totalWithdrawnCentavos: user.totalWithdrawnCentavos,
      todayEarnedCentavos: user.dailyEarned[todayDayKey] || 0,
      todayWatchSeconds: user.dailyWatchSeconds[todayDayKey] || 0,
      todayDayKey,
      withdrewToday: Boolean(todayWithdrawal),
      todayWithdrawal,
      createdAtMs: user.createdAtMs
    };
  }
  getUserWithdrawals(userId) {
    return this.db.withdrawals.filter((w) => w.userId === userId).sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, 50);
  }
  getUserEarnLogs(userId) {
    return this.db.earnLogs.filter((l) => l.userId === userId).sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, 40);
  }
  async recordWatchHeartbeat(userId, payload, nowMs = Date.now()) {
    const user = this.db.users[userId];
    if (!user) throw new Error("User not found.");
    const mediaId = String(payload.mediaId || "").trim().slice(0, 80);
    const mediaTitle = String(payload.mediaTitle || "Watch Session").trim().slice(0, 120);
    const positionSec = Number(payload.positionSec);
    if (!payload.isPlaying || !mediaId || !Number.isFinite(positionSec) || positionSec < 0) {
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: "paused",
        user: this.toUserSummary(user, nowMs)
      };
    }
    const dayKey = getManilaDayKey(nowMs);
    const prevEarnedToday = user.dailyEarned[dayKey] || 0;
    const cap = this.db.config.dailyEarnCapCentavos;
    if (prevEarnedToday >= cap) {
      user.lastHeartbeatAtMs = nowMs;
      user.lastHeartbeatMediaId = mediaId;
      user.lastHeartbeatPosSec = positionSec;
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: true,
        reason: "daily_cap",
        user: this.toUserSummary(user, nowMs)
      };
    }
    if (user.lastHeartbeatAtMs <= 0 || user.lastHeartbeatMediaId !== mediaId || nowMs - user.lastHeartbeatAtMs > 6e4) {
      user.lastHeartbeatAtMs = nowMs;
      user.lastHeartbeatMediaId = mediaId;
      user.lastHeartbeatPosSec = positionSec;
      await this.persist();
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: "started",
        user: this.toUserSummary(user, nowMs)
      };
    }
    const elapsedMs = nowMs - user.lastHeartbeatAtMs;
    if (elapsedMs < MIN_HEARTBEAT_INTERVAL_MS) {
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: "too_soon",
        user: this.toUserSummary(user, nowMs)
      };
    }
    const posDelta = positionSec - user.lastHeartbeatPosSec;
    if (posDelta < 1) {
      user.lastHeartbeatAtMs = nowMs;
      user.lastHeartbeatPosSec = positionSec;
      await this.persist();
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: "stalled",
        user: this.toUserSummary(user, nowMs)
      };
    }
    const wallSec = Math.floor(elapsedMs / 1e3);
    const boundedSec = Math.min(wallSec, Math.ceil(posDelta), MAX_HEARTBEAT_CREDIT_SEC);
    user.lastHeartbeatAtMs = nowMs;
    user.lastHeartbeatMediaId = mediaId;
    user.lastHeartbeatPosSec = positionSec;
    if (boundedSec <= 0) {
      return {
        creditedCentavos: 0,
        creditedSeconds: 0,
        cappedToday: false,
        reason: "zero_delta",
        user: this.toUserSummary(user, nowMs)
      };
    }
    user.dailyWatchSeconds[dayKey] = (user.dailyWatchSeconds[dayKey] || 0) + boundedSec;
    const totalUnits = (user.dailyResidualUnits[dayKey] || 0) + boundedSec * this.db.config.earnCentavosPerMinute;
    const rawCentavos = Math.floor(totalUnits / 60);
    user.dailyResidualUnits[dayKey] = totalUnits % 60;
    const remainingCap = Math.max(0, cap - prevEarnedToday);
    const creditedCentavos = Math.min(rawCentavos, remainingCap);
    if (creditedCentavos > 0) {
      user.balanceCentavos += creditedCentavos;
      user.totalEarnedCentavos += creditedCentavos;
      user.dailyEarned[dayKey] = prevEarnedToday + creditedCentavos;
      this.db.earnLogs.unshift({
        id: `earn_${crypto3.randomBytes(6).toString("hex")}`,
        userId: user.id,
        mediaId,
        mediaTitle,
        secondsCredited: boundedSec,
        centavosEarned: creditedCentavos,
        dayKey,
        createdAtMs: nowMs
      });
      if (this.db.earnLogs.length > MAX_EARN_LOGS) {
        this.db.earnLogs.length = MAX_EARN_LOGS;
      }
    }
    await this.persist();
    return {
      creditedCentavos,
      creditedSeconds: boundedSec,
      cappedToday: (user.dailyEarned[dayKey] || 0) >= cap,
      user: this.toUserSummary(user, nowMs)
    };
  }
  async requestWithdrawal(userId, input, nowMs = Date.now()) {
    const user = this.db.users[userId];
    if (!user) throw new Error("User not found.");
    const amountPhp = Math.round(Number(input.amountPhp));
    const { minWithdrawPhp, maxWithdrawPhp, withdrawalTiersPhp } = this.db.config;
    if (!Number.isFinite(amountPhp) || !Number.isInteger(amountPhp)) {
      throw new Error("Withdrawal amount must be a whole PHP amount.");
    }
    if (amountPhp < minWithdrawPhp || amountPhp > maxWithdrawPhp) {
      throw new Error(`Withdrawal must be between \u20B1${minWithdrawPhp} and \u20B1${maxWithdrawPhp} per day.`);
    }
    if (withdrawalTiersPhp.length > 0 && !withdrawalTiersPhp.includes(amountPhp)) {
      throw new Error(
        `Allowed withdrawal amounts are: ${withdrawalTiersPhp.map((t) => `\u20B1${t}`).join(", ")}.`
      );
    }
    const gcashNumber = normalizeGcashNumber(input.gcashNumber);
    if (!gcashNumber) {
      throw new Error("Enter a valid Philippine GCash mobile number (e.g. 09171234567).");
    }
    const gcashName = String(input.gcashName || "").trim().slice(0, 80);
    if (gcashName.length < 2) {
      throw new Error("Enter the registered GCash account name.");
    }
    const dayKey = getManilaDayKey(nowMs);
    const userAlreadyWithdrew = this.db.withdrawals.some(
      (w) => w.userId === user.id && w.dayKey === dayKey && w.status !== "rejected"
    );
    if (userAlreadyWithdrew) {
      throw new Error(
        `Daily withdrawal limit reached (${dayKey}, Asia/Manila). Only 1 withdrawal per day is allowed.`
      );
    }
    const gcashAlreadyUsedToday = this.db.withdrawals.some(
      (w) => w.gcashNumber === gcashNumber && w.dayKey === dayKey && w.status !== "rejected"
    );
    if (gcashAlreadyUsedToday) {
      throw new Error(
        `This GCash number already has a withdrawal for ${dayKey}. Only 1 withdrawal per day is allowed.`
      );
    }
    const amountCentavos = amountPhp * 100;
    if (user.balanceCentavos < amountCentavos) {
      throw new Error("Insufficient balance for this withdrawal amount.");
    }
    user.balanceCentavos -= amountCentavos;
    const withdrawal = {
      id: `wd_${crypto3.randomBytes(6).toString("hex")}`,
      userId: user.id,
      username: user.username,
      amountCentavos,
      amountPhp,
      gcashNumber,
      gcashName,
      dayKey,
      status: "pending",
      createdAtMs: nowMs,
      updatedAtMs: nowMs
    };
    this.db.withdrawals.unshift(withdrawal);
    if (this.db.withdrawals.length > MAX_WITHDRAWALS) {
      this.db.withdrawals.length = MAX_WITHDRAWALS;
    }
    await this.persist();
    return { withdrawal, user: this.toUserSummary(user, nowMs) };
  }
  getAllWithdrawals() {
    return [...this.db.withdrawals].sort((a, b) => b.createdAtMs - a.createdAtMs);
  }
  getGcashReceive() {
    return { ...this.db.gcashReceive };
  }
  async updateGcashReceive(patch) {
    let gcashNumber = this.db.gcashReceive.gcashNumber;
    if (typeof patch.gcashNumber === "string") {
      const trimmed = patch.gcashNumber.trim();
      if (!trimmed) {
        gcashNumber = "";
      } else {
        const normalized = normalizeGcashNumber(trimmed);
        if (!normalized) {
          throw new Error("Enter a valid Philippine GCash number (e.g. 09171234567) or leave it blank.");
        }
        gcashNumber = normalized;
      }
    }
    const gcashName = typeof patch.gcashName === "string" ? patch.gcashName.trim().slice(0, 80) : this.db.gcashReceive.gcashName;
    const entranceFeePhp = patch.entranceFeePhp !== void 0 && Number.isFinite(Number(patch.entranceFeePhp)) ? Math.max(0, Math.min(1e5, Math.round(Number(patch.entranceFeePhp)))) : this.db.gcashReceive.entranceFeePhp;
    const supportNote = typeof patch.supportNote === "string" ? patch.supportNote.trim().slice(0, 200) : this.db.gcashReceive.supportNote;
    const qrImageDataUrl = patch.qrImageDataUrl !== void 0 ? sanitizeQrDataUrl(patch.qrImageDataUrl) : this.db.gcashReceive.qrImageDataUrl;
    this.db.gcashReceive = {
      gcashNumber,
      gcashName,
      entranceFeePhp,
      supportNote,
      qrImageDataUrl
    };
    await this.persist();
    return this.getGcashReceive();
  }
  getIncomeLogs() {
    return [...this.db.incomeLogs].sort((a, b) => b.createdAtMs - a.createdAtMs);
  }
  async addIncomeLog(input, nowMs = Date.now()) {
    const rawAmountPhp = Number(input.amountPhp);
    if (!Number.isFinite(rawAmountPhp) || rawAmountPhp <= 0 || rawAmountPhp > 1e7) {
      throw new Error("Enter a valid positive PHP amount.");
    }
    const amountCentavos = Math.round(rawAmountPhp * 100);
    if (amountCentavos < 1) {
      throw new Error("Income amount must be at least \u20B10.01.");
    }
    const source = String(input.source || "").trim().slice(0, 60);
    if (!source) {
      throw new Error("Specify the income source (e.g. Entrance Fee, VIP, Donation).");
    }
    const entry = {
      id: `inc_${crypto3.randomBytes(6).toString("hex")}`,
      amountCentavos,
      source,
      referenceCode: input.referenceCode ? String(input.referenceCode).trim().slice(0, 64) : void 0,
      note: input.note ? String(input.note).trim().slice(0, 160) : void 0,
      dayKey: getManilaDayKey(nowMs),
      createdAtMs: nowMs
    };
    this.db.incomeLogs.unshift(entry);
    if (this.db.incomeLogs.length > MAX_INCOME_LOGS) {
      this.db.incomeLogs.length = MAX_INCOME_LOGS;
    }
    await this.persist();
    return entry;
  }
  async deleteIncomeLog(id) {
    const idx = this.db.incomeLogs.findIndex((row) => row.id === id);
    if (idx === -1) return false;
    this.db.incomeLogs.splice(idx, 1);
    await this.persist();
    return true;
  }
  getAdminOverview() {
    let pendingCount = 0;
    let pendingCentavos = 0;
    let paidCount = 0;
    let paidCentavos = 0;
    for (const w of this.db.withdrawals) {
      if (w.status === "pending") {
        pendingCount += 1;
        pendingCentavos += w.amountCentavos;
      } else if (w.status === "paid") {
        paidCount += 1;
        paidCentavos += w.amountCentavos;
      }
    }
    const totalIncomeCentavos = this.db.incomeLogs.reduce(
      (sum, entry) => sum + entry.amountCentavos,
      0
    );
    const totalBalanceOwedCentavos = Object.values(this.db.users).reduce(
      (sum, u) => sum + u.balanceCentavos,
      0
    );
    const netCashCentavos = totalIncomeCentavos - paidCentavos;
    const availableAfterPendingCentavos = totalIncomeCentavos - paidCentavos - pendingCentavos;
    return {
      userCount: Object.keys(this.db.users).length,
      pendingCount,
      pendingCentavos,
      paidCount,
      paidCentavos,
      totalBalanceOwedCentavos,
      totalIncomeCentavos,
      incomeCount: this.db.incomeLogs.length,
      netCashCentavos,
      availableAfterPendingCentavos,
      config: this.getConfig(),
      gcashReceive: this.getGcashReceive()
    };
  }
  async updateConfig(patch) {
    this.db.config = clampConfig(patch, this.db.config);
    await this.persist();
    return this.getConfig();
  }
  async markWithdrawalManualPaid(id, referenceCode, adminNote, nowMs = Date.now()) {
    const w = this.db.withdrawals.find((row) => row.id === id);
    if (!w) throw new Error("Withdrawal request not found.");
    if (w.status === "paid") return w;
    if (w.status === "rejected") {
      throw new Error("Cannot mark a refunded withdrawal as paid.");
    }
    w.status = "paid";
    w.referenceCode = String(referenceCode || `GCASH-${nowMs}`).trim().slice(0, 64);
    w.adminNote = adminNote ? String(adminNote).trim().slice(0, 200) : w.adminNote;
    w.processedAtMs = nowMs;
    w.updatedAtMs = nowMs;
    const user = this.db.users[w.userId];
    if (user) {
      user.totalWithdrawnCentavos += w.amountCentavos;
    }
    await this.persist();
    return w;
  }
  async rejectAndRefundWithdrawal(id, reason, nowMs = Date.now()) {
    const w = this.db.withdrawals.find((row) => row.id === id);
    if (!w) throw new Error("Withdrawal request not found.");
    if (w.status === "paid") {
      throw new Error("Cannot reject a withdrawal that is already marked paid.");
    }
    if (w.refunded) return w;
    w.status = "rejected";
    w.refunded = true;
    w.adminNote = String(reason || "Rejected and refunded by kiro").trim().slice(0, 200);
    w.processedAtMs = nowMs;
    w.updatedAtMs = nowMs;
    const user = this.db.users[w.userId];
    if (user) {
      user.balanceCentavos += w.amountCentavos;
    }
    await this.persist();
    return w;
  }
};

// server/customCatalog.ts
import crypto4 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";

// src/shared/videoLinks.ts
var FACEBOOK_HOSTNAMES = /* @__PURE__ */ new Set([
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "web.facebook.com",
  "mbasic.facebook.com",
  "fb.watch",
  "www.fb.watch"
]);
var BILIBILI_HOSTNAMES = /* @__PURE__ */ new Set([
  "bili.im",
  "www.bili.im",
  "bilibili.tv",
  "www.bilibili.tv",
  "m.bilibili.tv"
]);
var PORNHUB_HOSTNAMES = /* @__PURE__ */ new Set([
  "pornhub.com",
  "www.pornhub.com",
  "m.pornhub.com",
  "rt.pornhub.com",
  "cn.pornhub.com",
  "jp.pornhub.com",
  "de.pornhub.com",
  "fr.pornhub.com",
  "es.pornhub.com",
  "pt.pornhub.com",
  "it.pornhub.com",
  "pl.pornhub.com",
  "nl.pornhub.com",
  "cz.pornhub.com",
  "pornhubpremium.com",
  "www.pornhubpremium.com"
]);
function isFacebookVideoUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  if (!FACEBOOK_HOSTNAMES.has(host)) return false;
  return parsed.pathname.length > 1 || parsed.searchParams.has("v");
}
function isBilibiliVideoUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  if (!BILIBILI_HOSTNAMES.has(host)) return false;
  return parsed.pathname.length > 1 || parsed.searchParams.has("aid") || parsed.searchParams.has("ep_id");
}
function isPornhubVideoUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  if (!PORNHUB_HOSTNAMES.has(host)) return false;
  const path4 = parsed.pathname.toLowerCase();
  return path4.includes("view_video.php") && parsed.searchParams.has("viewkey") || /^\/embed\/[a-z0-9]+/i.test(path4);
}

// server/bilibili.ts
var BILI_BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.bilibili.tv/"
};
var BILI_REFERER = "https://www.bilibili.tv/";
var ALLOWED_BILI_CDN_SUFFIXES = [
  ".bilivideo.com",
  ".akamaized.net",
  ".bstarstatic.com",
  ".hdslb.com",
  ".bilibili.tv",
  ".biliintl.com"
];
function escapeXml(value) {
  return String(value || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function isAllowedBilibiliCdnUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const parsed = validateExternalUrlSyntax(rawUrl);
  if (!parsed || parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_BILI_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix)) ? parsed.toString() : null;
}
function pickPreferredBilibiliCdnUrl(resource) {
  if (!resource) return null;
  const candidates = [];
  if (Array.isArray(resource.backup_url)) {
    for (const u of resource.backup_url) {
      if (typeof u === "string" && u.trim()) candidates.push(u.trim());
    }
  }
  if (typeof resource.url === "string" && resource.url.trim()) {
    candidates.push(resource.url.trim());
  }
  const validUrls = [];
  for (const c of candidates) {
    const safe = isAllowedBilibiliCdnUrl(c);
    if (safe && !validUrls.includes(safe)) {
      validUrls.push(safe);
    }
  }
  if (validUrls.length === 0) return null;
  const bilivideoFirst = validUrls.find((u) => {
    try {
      return new URL(u).hostname.toLowerCase().endsWith(".bilivideo.com");
    } catch {
      return false;
    }
  });
  return bilivideoFirst || validUrls[0];
}
function parseBilibiliIdsFromUrl(rawUrl) {
  let parsed;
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
  const qAid = parsed.searchParams.get("aid");
  if (qAid && /^\d{4,24}$/.test(qAid)) {
    return { aid: qAid };
  }
  const qEp = parsed.searchParams.get("ep_id");
  if (qEp && /^\d{2,24}$/.test(qEp)) {
    return { epId: qEp };
  }
  return null;
}
function toProxiedM4sUrl(cdnUrl) {
  const params = new URLSearchParams({
    u: cdnUrl,
    r: BILI_REFERER
  });
  return `/api/media-proxy?${params.toString()}`;
}
function isHevcCodec(codecs) {
  const c = String(codecs || "").toLowerCase();
  return c.startsWith("hvc1") || c.startsWith("hev1") || c.includes("hevc") || c.includes("265");
}
function rankVideoEntries(entries) {
  return [...entries].filter((entry) => Boolean(pickPreferredBilibiliCdnUrl(entry.video_resource))).sort((a, b) => {
    const aHevc = isHevcCodec(a.video_resource?.codecs) ? 1 : 0;
    const bHevc = isHevcCodec(b.video_resource?.codecs) ? 1 : 0;
    if (aHevc !== bHevc) return aHevc - bHevc;
    const qA = Number(a.stream_info?.quality ?? a.video_resource?.quality ?? 0);
    const qB = Number(b.stream_info?.quality ?? b.video_resource?.quality ?? 0);
    return qB - qA;
  });
}
function buildIdQueryParam(ids) {
  if (ids.aid) return `aid=${encodeURIComponent(ids.aid)}`;
  if (ids.epId) return `ep_id=${encodeURIComponent(ids.epId)}`;
  throw new Error("Missing Bilibili video or episode ID.");
}
function normalizeByteRange(raw) {
  const clean = String(raw || "").trim();
  return /^\d+-\d+$/.test(clean) ? clean : null;
}
function selectBilibiliVideoAndAudio(playurl, targetQn) {
  const ranked = rankVideoEntries(Array.isArray(playurl.video) ? playurl.video : []);
  if (ranked.length === 0) {
    throw new Error("Bilibili did not return any playable video streams for this link.");
  }
  let chosen = ranked[0];
  if (targetQn && Number.isFinite(targetQn)) {
    const exact = ranked.find(
      (entry) => Number(entry.stream_info?.quality ?? entry.video_resource?.quality ?? 0) === targetQn
    );
    if (exact) chosen = exact;
  }
  const video = chosen.video_resource;
  const videoUrl = pickPreferredBilibiliCdnUrl(video);
  if (!videoUrl) {
    throw new Error("No accessible Bilibili CDN URL returned for this video.");
  }
  const audios = Array.isArray(playurl.audio_resource) ? playurl.audio_resource : [];
  const audio = audios.find((a) => Boolean(pickPreferredBilibiliCdnUrl(a))) || null;
  const audioUrl = audio ? pickPreferredBilibiliCdnUrl(audio) : null;
  const qualityNum = Number(chosen.stream_info?.quality ?? video.quality ?? 16);
  const qualityLabel = String(chosen.stream_info?.desc_words || chosen.stream_info?.desc_text || "").trim() || (video.height ? `${Math.min(video.width || video.height, video.height)}P` : "SD");
  return {
    video,
    videoUrl,
    qualityLabel,
    qualityNum,
    isHevc: isHevcCodec(video.codecs),
    audio,
    audioUrl
  };
}
function buildBilibiliMpdXml(playurl, targetQn) {
  const selected = selectBilibiliVideoAndAudio(playurl, targetQn);
  const v = selected.video;
  const vInit = normalizeByteRange(v.segment_base?.range);
  const vIdx = normalizeByteRange(v.segment_base?.index_range);
  if (!vInit || !vIdx) {
    throw new Error("Bilibili DASH video segment ranges are unavailable for this stream.");
  }
  const durationMs = Number(playurl.duration ?? v.duration ?? 0);
  const durationSec = durationMs > 0 ? Math.max(1, durationMs / 1e3) : 60;
  const isoDur = `PT${durationSec.toFixed(3)}S`;
  const videoWidth = Math.max(64, Number(v.width || 640));
  const videoHeight = Math.max(64, Number(v.height || 360));
  const videoBandwidth = Math.max(64e3, Number(v.bandwidth || 35e4));
  const videoCodecs = escapeXml(String(v.codecs || "avc1.64001E"));
  const videoProxy = escapeXml(toProxiedM4sUrl(selected.videoUrl));
  let audioSetXml = "";
  if (selected.audio && selected.audioUrl) {
    const a = selected.audio;
    const aInit = normalizeByteRange(a.segment_base?.range);
    const aIdx = normalizeByteRange(a.segment_base?.index_range);
    if (aInit && aIdx) {
      const audioBandwidth = Math.max(32e3, Number(a.bandwidth || 96e3));
      const audioCodecs = escapeXml(String(a.codecs || "mp4a.40.2"));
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
async function followBilibiliUrlRedirects(rawUrl, fetchImpl = fetch, timeoutMs = 12e3) {
  const trimmed = String(rawUrl || "").trim();
  if (!isBilibiliVideoUrl(trimmed)) {
    throw new Error("Paste a valid bili.im or bilibili.tv video link.");
  }
  let currentUrl = trimmed;
  const maxRedirects = 6;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isBilibiliVideoUrl(currentUrl)) {
      throw new Error("Bilibili link redirected to an unsupported host.");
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
        method: "GET",
        headers: BILI_BROWSER_HEADERS,
        redirect: "manual",
        signal: controller.signal
      });
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {
      });
      if (response.status >= 300 && response.status < 400 && location) {
        const nextUrl = new URL(location, currentUrl).toString();
        if (!isBilibiliVideoUrl(nextUrl)) {
          throw new Error("Bilibili link redirected to an unsupported host.");
        }
        currentUrl = nextUrl;
        continue;
      }
      throw new Error("Could not find a Bilibili video ID from this share link.");
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Too many redirects from Bilibili short link.");
}
async function fetchBilibiliPlayurl(ids, fetchImpl = fetch, timeoutMs = 15e3) {
  const candidates = [];
  if (ids.aid) {
    candidates.push(
      `https://api.bilibili.tv/intl/gateway/web/playurl?s_locale=en_US&platform=web&aid=${encodeURIComponent(
        ids.aid
      )}&qn=80&type=0&device=wap&tf=0&spm_id=bstar-web.ugc-video-detail.0.0&from_spm_id=`
    );
  } else if (ids.epId) {
    candidates.push(
      `https://api.bilibili.tv/intl/gateway/web/v2/ogv/playurl?s_locale=en_US&platform=web&ep_id=${encodeURIComponent(
        ids.epId
      )}&qn=80&type=0&device=wap`,
      `https://api.bilibili.tv/intl/gateway/web/playurl?s_locale=en_US&platform=web&ep_id=${encodeURIComponent(
        ids.epId
      )}&qn=80&type=0&device=wap`
    );
  } else {
    throw new Error("Missing Bilibili video ID.");
  }
  let lastError = "Bilibili stream API did not return playback data.";
  for (const apiUrl of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(apiUrl, {
        method: "GET",
        headers: BILI_BROWSER_HEADERS,
        signal: controller.signal
      });
      if (!response.ok) {
        lastError = `Bilibili API returned HTTP ${response.status}.`;
        continue;
      }
      const json = await response.json();
      if (json.code !== 0 || !json.data?.playurl) {
        lastError = json.message || `Bilibili API returned code ${json.code ?? "unknown"}.`;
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
async function fetchBilibiliSubtitles(ids, fetchImpl = fetch) {
  const episodeId = ids.epId || ids.aid;
  if (!episodeId) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5e3);
  try {
    const url = `https://api.bilibili.tv/intl/gateway/web/v2/subtitle?s_locale=en_US&platform=web&episode_id=${encodeURIComponent(
      episodeId
    )}`;
    const res = await fetchImpl(url, { headers: BILI_BROWSER_HEADERS, signal: controller.signal });
    if (!res.ok) return [];
    const json = await res.json();
    const tracks = [];
    const seen = /* @__PURE__ */ new Set();
    const pushTrack = (id, label, lang, rawSubUrl) => {
      if (!rawSubUrl || seen.has(rawSubUrl)) return;
      if (!/\.(srt|vtt)(\?|$)/i.test(rawSubUrl)) return;
      const safe = validateExternalUrlSyntax(rawSubUrl);
      if (!safe) return;
      seen.add(rawSubUrl);
      tracks.push({
        id,
        label,
        lang: lang || "en",
        url: safe.toString(),
        proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(safe.toString())}`,
        format: safe.pathname.toLowerCase().endsWith(".vtt") ? "vtt" : "srt"
      });
    };
    for (const s of json.data?.subtitles || []) {
      if (s?.url) {
        pushTrack(
          `bili-sub-${s.key || tracks.length}`,
          s.title || s.lang || "Subtitle",
          s.key || "en",
          s.url
        );
      }
    }
    for (const s of json.data?.video_subtitle || []) {
      if (s?.srt?.url) {
        pushTrack(
          `bili-vsub-${s.lang_key || tracks.length}`,
          s.lang || s.lang_key || "Subtitle",
          s.lang_key || "en",
          s.srt.url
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
function buildBilibiliStreamSources(ids, playurl) {
  const ranked = rankVideoEntries(Array.isArray(playurl.video) ? playurl.video : []);
  const idParam = buildIdQueryParam(ids);
  const durationSec = Number(playurl.duration || 0) > 0 ? Math.round(Number(playurl.duration) / 1e3) : void 0;
  const sources = [];
  const seenKey = /* @__PURE__ */ new Set();
  for (const entry of ranked) {
    const v = entry.video_resource;
    if (!v) continue;
    const qn = Number(entry.stream_info?.quality ?? v.quality ?? 0);
    if (!qn) continue;
    const hevc = isHevcCodec(v.codecs);
    const dedupeKey = `${qn}:${hevc ? "hevc" : "h264"}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);
    const desc = String(entry.stream_info?.desc_words || entry.stream_info?.desc_text || "").trim() || (v.height ? `${Math.min(v.width || v.height, v.height)}P` : "SD");
    const codecLabel = hevc ? "HEVC" : "H.264";
    const mpdPath = `/api/bilibili/stream.mpd?${idParam}&qn=${qn}`;
    const compatPath = `/api/bilibili/compat?${idParam}&qn=${qn}`;
    sources.push({
      id: `bili-${ids.aid || ids.epId}-${qn}-${hevc ? "hevc" : "h264"}`,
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
      hostLabel: "bilibili.tv"
    });
  }
  return sources;
}
async function resolveBilibiliVideo(rawUrl, fetchImpl = fetch, timeoutMs = 15e3) {
  const { canonicalUrl, ids } = await followBilibiliUrlRedirects(rawUrl, fetchImpl, timeoutMs);
  const [playurl, subtitles] = await Promise.all([
    fetchBilibiliPlayurl(ids, fetchImpl, timeoutMs),
    fetchBilibiliSubtitles(ids, fetchImpl)
  ]);
  const sources = buildBilibiliStreamSources(ids, playurl);
  if (sources.length === 0) {
    throw new Error("No playable streams returned by Bilibili for this link.");
  }
  const labelId = ids.aid || ids.epId || "Video";
  return {
    resolved: {
      provider: "bilibili",
      title: `Bilibili ${ids.epId ? `Episode ${labelId}` : `Video ${labelId}`}`,
      poster: "",
      canonicalUrl,
      ids,
      sources,
      subtitles
    },
    playurl
  };
}

// server/facebook.ts
var FB_BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Upgrade-Insecure-Requests": "1"
};
var MAX_HTML_BYTES = 4 * 1024 * 1024;
var ALLOWED_FB_CDN_SUFFIXES = [".fbcdn.net", ".facebook.com"];
function decodeHtmlEntities(input) {
  return String(input || "").replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
    const cp = parseInt(hex, 16);
    return Number.isFinite(cp) && cp >= 0 && cp <= 1114111 ? String.fromCodePoint(cp) : "";
  }).replace(/&#([0-9]+);/g, (_m, dec) => {
    const cp = parseInt(dec, 10);
    return Number.isFinite(cp) && cp >= 0 && cp <= 1114111 ? String.fromCodePoint(cp) : "";
  }).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function isAllowedFbCdnUrl(raw) {
  const parsed = validateExternalUrlSyntax(raw);
  if (!parsed || parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  const ok = ALLOWED_FB_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix));
  return ok ? parsed : null;
}
function extractJsonStringField(html, fieldName) {
  const re = new RegExp(`"${fieldName}"\\s*:\\s*"((?:\\\\.|[^"\\\\])+)"`);
  const match = html.match(re);
  if (!match) return null;
  try {
    const decoded = JSON.parse(`"${match[1]}"`);
    return typeof decoded === "string" && decoded.trim() ? decoded.trim() : null;
  } catch {
    return null;
  }
}
function extractMetaProperty(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m1 = html.match(new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"));
  if (m1?.[1]) return decodeHtmlEntities(m1[1]).trim();
  const m2 = html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`, "i"));
  if (m2?.[1]) return decodeHtmlEntities(m2[1]).trim();
  return null;
}
function cleanFacebookTitle(rawTitle) {
  if (!rawTitle) return "Facebook Video";
  let t = rawTitle.replace(/\s+/g, " ").trim();
  const pipeParts = t.split(/\s*\|\s*/);
  if (pipeParts.length >= 2 && /views?|reactions?|shares?|comments?/i.test(pipeParts[0])) {
    t = pipeParts.slice(1).join(" | ").trim();
  }
  t = t.replace(/\s*\|\s*Facebook$/i, "").trim();
  return t.slice(0, 140) || "Facebook Video";
}
function buildFbStreamSource(id, label, quality, rawUrl, refererUrl) {
  const safe = isAllowedFbCdnUrl(rawUrl);
  if (!safe) return null;
  const params = new URLSearchParams({
    u: safe.toString(),
    r: refererUrl || "https://www.facebook.com/"
  });
  return {
    id,
    label,
    url: safe.toString(),
    proxiedUrl: `/api/media-proxy?${params.toString()}`,
    quality,
    codec: "MP4",
    isHls: false,
    hasCookie: false,
    hostLabel: safe.hostname
  };
}
function extractFacebookVideoFromHtml(html, fallbackUrl) {
  const canonicalRaw = extractMetaProperty(html, "og:url") || fallbackUrl;
  const canonicalParsed = validateExternalUrlSyntax(canonicalRaw);
  const canonicalUrl = canonicalParsed && isFacebookVideoUrl(canonicalParsed.toString()) ? canonicalParsed.toString() : fallbackUrl;
  const title = cleanFacebookTitle(extractMetaProperty(html, "og:title"));
  const posterRaw = extractMetaProperty(html, "og:image") || "";
  const safePoster = posterRaw ? isAllowedFbCdnUrl(posterRaw)?.toString() || "" : "";
  const hdRaw = extractJsonStringField(html, "browser_native_hd_url") || extractJsonStringField(html, "playable_url_quality_hd");
  const sdRaw = extractJsonStringField(html, "browser_native_sd_url") || extractJsonStringField(html, "playable_url");
  const sources = [];
  const seen = /* @__PURE__ */ new Set();
  const addSource = (id, label, quality, url) => {
    if (!url || seen.has(url)) return;
    const src = buildFbStreamSource(id, label, quality, url, "https://www.facebook.com/");
    if (!src) return;
    seen.add(src.url);
    sources.push(src);
  };
  addSource("fb-hd", "Facebook HD (MP4)", "HD", hdRaw);
  addSource("fb-sd", "Facebook SD (MP4)", "SD", sdRaw);
  if (sources.length === 0) {
    const isLoginWall = /login_form|name="email"|You must log in/i.test(html);
    throw new Error(
      isLoginWall ? "This Facebook video requires login or is private. Only public Facebook videos/reels can be resolved." : "Could not extract a playable MP4 stream from this Facebook link. Make sure the video is public."
    );
  }
  return {
    provider: "facebook",
    title,
    poster: safePoster,
    canonicalUrl,
    sources
  };
}
async function resolveFacebookVideo(rawUrl, fetchImpl = fetch, timeoutMs = 15e3) {
  const trimmed = String(rawUrl || "").trim();
  if (!isFacebookVideoUrl(trimmed)) {
    throw new Error("Paste a valid Facebook video, reel, watch, or share URL.");
  }
  let currentUrl = trimmed;
  const maxRedirects = 5;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isFacebookVideoUrl(currentUrl)) {
      throw new Error("Facebook redirected to an unsupported host.");
    }
    await assertSafeExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(currentUrl, {
        method: "GET",
        headers: FB_BROWSER_HEADERS,
        redirect: "manual",
        signal: controller.signal
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {
        });
        if (!location) {
          throw new Error("Facebook returned an empty redirect.");
        }
        const nextUrl = new URL(location, currentUrl).toString();
        if (!isFacebookVideoUrl(nextUrl)) {
          throw new Error("Facebook redirected to an unsupported host.");
        }
        currentUrl = nextUrl;
        continue;
      }
      if (!response.ok) {
        throw new Error(`Facebook returned HTTP ${response.status}. Try again or check if the video is public.`);
      }
      const contentLength = Number(response.headers.get("content-length") || 0);
      if (contentLength > MAX_HTML_BYTES) {
        throw new Error("Facebook response was unexpectedly large.");
      }
      const html = await response.text();
      if (html.length > MAX_HTML_BYTES) {
        throw new Error("Facebook response exceeded size limit.");
      }
      return extractFacebookVideoFromHtml(html, currentUrl);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Too many redirects from Facebook.");
}

// server/pornhub.ts
var PH_BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  Cookie: "age_verified=1; accessAgeDisclaimerPH=1; platform=pc",
  "Upgrade-Insecure-Requests": "1"
};
var MAX_HTML_BYTES2 = 4 * 1024 * 1024;
var ALLOWED_PH_CDN_SUFFIXES = [".phncdn.com", ".pornhub.com", ".pornhubpremium.com"];
function isAllowedPhCdnUrl(raw) {
  const parsed = validateExternalUrlSyntax(raw);
  if (!parsed || parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  const ok = ALLOWED_PH_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix));
  return ok ? parsed : null;
}
function extractMetaProperty2(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m1 = html.match(
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i")
  );
  if (m1?.[1]) return decodeHtmlEntities(m1[1]).trim();
  const m2 = html.match(
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`, "i")
  );
  if (m2?.[1]) return decodeHtmlEntities(m2[1]).trim();
  return null;
}
function cleanPornhubTitle(rawTitle) {
  if (!rawTitle) return "Direct Video";
  const cleaned = decodeHtmlEntities(rawTitle).replace(/\s*-\s*Pornhub(?:\.com)?$/i, "").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, 140) || "Direct Video";
}
function extractJsonArrayAfterKey(html, key) {
  const marker = `"${key}"`;
  const keyIdx = html.indexOf(marker);
  if (keyIdx === -1) return [];
  const colonIdx = html.indexOf(":", keyIdx + marker.length);
  if (colonIdx === -1) return [];
  const start2 = html.indexOf("[", colonIdx);
  if (start2 === -1) return [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start2; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "[") {
      depth++;
    } else if (ch === "]") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(start2, i + 1));
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
    }
  }
  return [];
}
function buildPhStreamSource(id, qualityLabel, rawUrl, isHls) {
  const safe = isAllowedPhCdnUrl(rawUrl);
  if (!safe) return null;
  const params = new URLSearchParams({
    u: safe.toString(),
    r: "https://www.pornhub.com/"
  });
  const proxiedUrl = `/api/media-proxy?${params.toString()}`;
  return {
    id,
    label: `Direct \xB7 ${qualityLabel}`,
    url: proxiedUrl,
    proxiedUrl,
    quality: qualityLabel,
    codec: isHls ? "HLS" : "MP4",
    isHls,
    hasCookie: false,
    referer: "https://www.pornhub.com/",
    hostLabel: safe.hostname
  };
}
function extractPornhubVideoFromHtml(html, fallbackUrl) {
  const canonicalRaw = extractMetaProperty2(html, "og:url") || fallbackUrl;
  const canonicalParsed = validateExternalUrlSyntax(canonicalRaw);
  const canonicalUrl = canonicalParsed && isPornhubVideoUrl(canonicalParsed.toString()) ? canonicalParsed.toString() : fallbackUrl;
  const rawTitle = extractMetaProperty2(html, "og:title") || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || null;
  const title = cleanPornhubTitle(rawTitle);
  const posterRaw = extractMetaProperty2(html, "og:image") || extractMetaProperty2(html, "twitter:image") || "";
  const posterSafe = posterRaw ? validateExternalUrlSyntax(posterRaw) : null;
  const poster = posterSafe ? posterSafe.toString() : "";
  const defs = extractJsonArrayAfterKey(html, "mediaDefinitions");
  const candidates = [];
  const seenUrls = /* @__PURE__ */ new Set();
  for (const def of defs) {
    if (!def || typeof def !== "object") continue;
    const rawUrl = typeof def.videoUrl === "string" ? def.videoUrl.trim() : "";
    if (!rawUrl || seenUrls.has(rawUrl)) continue;
    const fmt = String(def.format || "").toLowerCase();
    const isHls = fmt === "hls" || rawUrl.toLowerCase().includes(".m3u8");
    if (!isHls && fmt !== "mp4") continue;
    if (rawUrl.includes("/video/get_media")) continue;
    const rawQ = typeof def.quality === "string" || typeof def.quality === "number" ? String(def.quality).trim() : def.height ? String(def.height) : "";
    const numQ = parseInt(rawQ, 10) || Number(def.height) || 0;
    const qualityLabel = numQ > 0 ? `${numQ}p` : "Auto";
    const src = buildPhStreamSource(
      `ph-${qualityLabel}-${candidates.length + 1}`,
      qualityLabel,
      rawUrl,
      isHls
    );
    if (!src) continue;
    seenUrls.add(rawUrl);
    const score = (isHls ? 1e4 : 0) + numQ;
    candidates.push({ score, source: src });
  }
  candidates.sort((a, b) => b.score - a.score);
  return {
    provider: "pornhub",
    title,
    poster,
    canonicalUrl,
    sources: candidates.map((c) => c.source)
  };
}
async function resolvePornhubVideo(rawUrl) {
  if (!isPornhubVideoUrl(rawUrl)) {
    throw new Error("Please paste a valid video link.");
  }
  const safeTarget = await assertSafeExternalUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12e3);
  let html = "";
  let finalUrl = safeTarget.toString();
  try {
    const res = await fetch(safeTarget.toString(), {
      method: "GET",
      headers: PH_BROWSER_HEADERS,
      redirect: "follow",
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`Upstream returned HTTP ${res.status} for this video link.`);
    }
    finalUrl = res.url || finalUrl;
    await assertSafeExternalUrl(finalUrl);
    const reader = res.body?.getReader();
    if (reader) {
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > MAX_HTML_BYTES2) {
          chunks.push(value.subarray(0, value.byteLength - (total - MAX_HTML_BYTES2)));
          await reader.cancel().catch(() => {
          });
          break;
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(Math.min(total, MAX_HTML_BYTES2));
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      html = new TextDecoder("utf-8", { fatal: false }).decode(merged);
    } else {
      html = (await res.text()).slice(0, MAX_HTML_BYTES2);
    }
  } finally {
    clearTimeout(timer);
  }
  const resolved = extractPornhubVideoFromHtml(html, finalUrl);
  if (resolved.sources.length === 0) {
    throw new Error("Could not extract a playable stream from this link.");
  }
  return resolved;
}

// server/customCatalog.ts
var CUSTOM_CATALOG_CATEGORIES = [
  "trending",
  "aireels",
  "porn",
  "pornai",
  "movie",
  "tv",
  "kdrama",
  "anime",
  "action",
  "horror",
  "comedy",
  "romance",
  "top"
];
var CUSTOM_ITEM_ID_RE = /^custom-[a-zA-Z0-9_-]{4,64}$/;
var MAX_CUSTOM_ITEMS = 200;
var MAX_PREVIEW_HTML_BYTES = 15e5;
var MAX_TITLE_LEN = 140;
var MAX_URL_LEN = 2048;
var PREVIEW_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9"
};
function isValidCustomCategory(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  return CUSTOM_CATALOG_CATEGORIES.includes(clean);
}
function toProxiedPosterUrl(rawBannerUrl) {
  const trimmed = String(rawBannerUrl || "").trim();
  if (!trimmed || trimmed.length > MAX_URL_LEN) return "";
  const parsed = validateExternalUrlSyntax(trimmed);
  if (!parsed) return "";
  return `/api/poster-proxy?u=${encodeURIComponent(parsed.toString())}`;
}
function cleanText(raw, maxLen = MAX_TITLE_LEN) {
  if (!raw) return "";
  return decodeHtmlEntities(String(raw)).replace(/\s+/g, " ").trim().slice(0, maxLen);
}
function extractMetaContent(html, attrName, attrValue) {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m1 = html.match(
    new RegExp(`<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i")
  );
  if (m1?.[1]) return m1[1];
  const m2 = html.match(
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${escaped}["']`, "i")
  );
  if (m2?.[1]) return m2[1];
  return null;
}
function extractLinkHref(html, relValue) {
  const escaped = relValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m1 = html.match(
    new RegExp(`<link[^>]+rel=["']${escaped}["'][^>]+href=["']([^"']+)["']`, "i")
  );
  if (m1?.[1]) return m1[1];
  const m2 = html.match(
    new RegExp(`<link[^>]+href=["']([^"']+)["'][^>]+rel=["']${escaped}["']`, "i")
  );
  if (m2?.[1]) return m2[1];
  return null;
}
function extractMetadataFromHtml(html, baseUrl) {
  const rawTitle = extractMetaContent(html, "property", "og:title") || extractMetaContent(html, "name", "twitter:title") || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
  const rawImageCandidates = [
    extractMetaContent(html, "property", "og:image:secure_url"),
    extractMetaContent(html, "property", "og:image"),
    extractMetaContent(html, "name", "twitter:image:src"),
    extractMetaContent(html, "name", "twitter:image"),
    extractLinkHref(html, "image_src")
  ];
  let bannerUrl = "";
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
    }
  }
  return {
    title: cleanText(rawTitle, MAX_TITLE_LEN),
    bannerUrl
  };
}
async function readBoundedText(response, maxBytes) {
  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {
    });
    throw new Error("Preview page is too large to inspect.");
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      chunks.push(value.subarray(0, value.byteLength - (total - maxBytes)));
      await reader.cancel().catch(() => {
      });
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
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}
async function resolveCustomLinkMetadata(rawUrl, safeFetch) {
  const parsed = validateExternalUrlSyntax(rawUrl);
  if (!parsed) {
    return {
      title: "",
      bannerUrl: "",
      poster: "",
      isFacebook: false,
      warning: "Invalid or restricted URL."
    };
  }
  const normalizedUrl = parsed.toString();
  if (isFacebookVideoUrl(normalizedUrl)) {
    try {
      const fb = await resolveFacebookVideo(normalizedUrl);
      const validBanner = fb.poster && validateExternalUrlSyntax(fb.poster) ? fb.poster : "";
      return {
        title: cleanText(fb.title, MAX_TITLE_LEN),
        bannerUrl: validBanner,
        poster: toProxiedPosterUrl(validBanner),
        isFacebook: true
      };
    } catch (err) {
      return {
        title: "",
        bannerUrl: "",
        poster: "",
        isFacebook: true,
        warning: err instanceof Error ? err.message : "Could not fetch Facebook preview."
      };
    }
  }
  if (isBilibiliVideoUrl(normalizedUrl)) {
    try {
      const { resolved } = await resolveBilibiliVideo(normalizedUrl);
      return {
        title: cleanText(resolved.title, MAX_TITLE_LEN),
        bannerUrl: "",
        poster: "",
        isFacebook: false
      };
    } catch (err) {
      return {
        title: "",
        bannerUrl: "",
        poster: "",
        isFacebook: false,
        warning: err instanceof Error ? err.message : "Could not inspect Bilibili link."
      };
    }
  }
  if (isPornhubVideoUrl(normalizedUrl)) {
    try {
      const ph = await resolvePornhubVideo(normalizedUrl);
      const validBanner = ph.poster && validateExternalUrlSyntax(ph.poster) ? ph.poster : "";
      return {
        title: cleanText(ph.title, MAX_TITLE_LEN),
        bannerUrl: validBanner,
        poster: toProxiedPosterUrl(validBanner),
        isFacebook: false
      };
    } catch (err) {
      return {
        title: "",
        bannerUrl: "",
        poster: "",
        isFacebook: false,
        warning: err instanceof Error ? err.message : "Could not inspect this video link."
      };
    }
  }
  try {
    const { response, finalUrl } = await safeFetch(normalizedUrl, PREVIEW_HEADERS, 6500, 4);
    if (!response.ok) {
      await response.body?.cancel().catch(() => {
      });
      return {
        title: "",
        bannerUrl: "",
        poster: "",
        isFacebook: false,
        warning: "Could not read banner from this link."
      };
    }
    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
      await response.body?.cancel().catch(() => {
      });
      return {
        title: "",
        bannerUrl: "",
        poster: "",
        isFacebook: false
      };
    }
    const html = await readBoundedText(response, MAX_PREVIEW_HTML_BYTES);
    const meta = extractMetadataFromHtml(html, finalUrl || normalizedUrl);
    return {
      title: meta.title,
      bannerUrl: meta.bannerUrl,
      poster: toProxiedPosterUrl(meta.bannerUrl),
      isFacebook: false
    };
  } catch (err) {
    return {
      title: "",
      bannerUrl: "",
      poster: "",
      isFacebook: false,
      warning: err instanceof Error ? err.message : "Could not inspect this link."
    };
  }
}
function sanitizeStoredRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const r = raw;
  const id = String(r.id || "").trim();
  const customUrl = String(r.customUrl || "").trim();
  const catalogCategory = String(r.catalogCategory || "").trim().toLowerCase();
  if (!CUSTOM_ITEM_ID_RE.test(id)) return null;
  if (!validateExternalUrlSyntax(customUrl)) return null;
  if (!isValidCustomCategory(catalogCategory)) return null;
  const rawPoster = String(r.poster || "").trim();
  const rawBanner = String(r.banner || "").trim();
  const sanitizePoster = (rawVal) => {
    if (!rawVal) return "";
    if (rawVal.startsWith("/api/poster-proxy?u=")) {
      try {
        const inner = decodeURIComponent(rawVal.slice("/api/poster-proxy?u=".length));
        return toProxiedPosterUrl(inner);
      } catch {
        return "";
      }
    }
    return toProxiedPosterUrl(rawVal);
  };
  const safePoster = sanitizePoster(rawPoster);
  const safeBanner = sanitizePoster(rawBanner) || safePoster;
  const rawSub = String(r.customSubtitleUrl || "").trim();
  const safeSub = rawSub && validateExternalUrlSyntax(rawSub) ? rawSub : void 0;
  return {
    id,
    title: cleanText(String(r.title || "Saved Stream")) || "Saved Stream",
    poster: safePoster,
    banner: safeBanner || safePoster,
    year: /^\d{4}$/.test(String(r.year || "")) ? String(r.year) : String((/* @__PURE__ */ new Date()).getUTCFullYear()),
    score: "",
    subjectType: 1,
    isCustom: true,
    customUrl,
    customSubtitleUrl: safeSub,
    catalogCategory,
    runtime: r.runtime ? cleanText(String(r.runtime), 32) : "Direct Link",
    addedByName: r.addedByName ? cleanText(String(r.addedByName), 40) : void 0,
    createdAtMs: Number.isFinite(Number(r.createdAtMs)) ? Number(r.createdAtMs) : Date.now()
  };
}
function deriveFallbackTitle(videoUrl) {
  if (isFacebookVideoUrl(videoUrl)) return "Facebook Video";
  if (isBilibiliVideoUrl(videoUrl)) return "Bilibili Video";
  if (isPornhubVideoUrl(videoUrl)) return "Direct Video";
  try {
    const parsed = new URL(videoUrl);
    const tail = parsed.pathname.split("/").filter(Boolean).pop() || "";
    const cleaned = decodeURIComponent(tail).replace(/\.(mp4|m3u8|webm|mkv|mov)$/i, "").replace(/[-_]+/g, " ").trim();
    if (cleaned.length >= 3 && !/^[a-f0-9]{12,}$/i.test(cleaned)) {
      return cleaned.slice(0, MAX_TITLE_LEN);
    }
    return parsed.hostname.replace(/^www\./i, "") || "Saved Stream";
  } catch {
    return "Saved Stream";
  }
}
var CustomCatalogStore = class {
  constructor(filePath) {
    this.items = [];
    this.writeQueue = Promise.resolve();
    this.filePath = filePath || path2.resolve(process.cwd(), "data", "custom-catalog.json");
    this.loadSync();
  }
  loadSync() {
    try {
      if (!fs2.existsSync(this.filePath)) {
        this.items = [];
        return;
      }
      const raw = fs2.readFileSync(this.filePath, "utf-8");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        this.items = [];
        return;
      }
      const valid = [];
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
  persist() {
    const snapshot = JSON.stringify(this.items, null, 2);
    const targetPath = this.filePath;
    const dirPath = path2.dirname(targetPath);
    this.writeQueue = this.writeQueue.then(async () => {
      await fs2.promises.mkdir(dirPath, { recursive: true });
      const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
      await fs2.promises.writeFile(tmpPath, snapshot, "utf-8");
      await fs2.promises.rename(tmpPath, targetPath);
    });
    return this.writeQueue;
  }
  list(category) {
    if (!category || category === "all") {
      return this.items.map((item) => ({ ...item }));
    }
    const cleanCat = String(category).trim().toLowerCase();
    return this.items.filter((item) => item.catalogCategory === cleanCat).map((item) => ({ ...item }));
  }
  async add(input) {
    const cleanCat = String(input.category || "").trim().toLowerCase();
    if (!isValidCustomCategory(cleanCat)) {
      throw new Error("Please select a valid catalog category first.");
    }
    const parsedVideo = validateExternalUrlSyntax(String(input.videoUrl || "").trim());
    if (!parsedVideo || parsedVideo.toString().length > MAX_URL_LEN) {
      throw new Error("Please provide a valid http:// or https:// video link.");
    }
    const videoUrl = parsedVideo.toString();
    let subtitleUrl;
    const rawSub = String(input.subtitleUrl || "").trim();
    if (rawSub) {
      const parsedSub = validateExternalUrlSyntax(rawSub);
      if (!parsedSub || parsedSub.toString().length > MAX_URL_LEN) {
        throw new Error("Subtitle URL must be a valid http:// or https:// link.");
      }
      subtitleUrl = parsedSub.toString();
    }
    let poster = "";
    const rawBanner = String(input.bannerUrl || "").trim();
    if (rawBanner) {
      const parsedBanner = validateExternalUrlSyntax(rawBanner);
      if (!parsedBanner || parsedBanner.toString().length > MAX_URL_LEN) {
        throw new Error("Banner URL must be a valid http:// or https:// image link.");
      }
      poster = toProxiedPosterUrl(parsedBanner.toString());
    }
    const nowMs = Date.now();
    const title = cleanText(input.title, MAX_TITLE_LEN) || deriveFallbackTitle(videoUrl);
    const addedByName = input.addedByName ? cleanText(input.addedByName, 40) : void 0;
    const existingIdx = this.items.findIndex(
      (item) => item.customUrl === videoUrl && item.catalogCategory === cleanCat
    );
    let saved;
    if (existingIdx >= 0) {
      const prev = this.items[existingIdx];
      saved = {
        ...prev,
        title,
        poster: poster || prev.poster,
        banner: poster || prev.banner || prev.poster,
        customSubtitleUrl: subtitleUrl ?? prev.customSubtitleUrl,
        addedByName: addedByName || prev.addedByName,
        createdAtMs: nowMs
      };
      this.items.splice(existingIdx, 1);
      this.items.unshift(saved);
    } else {
      saved = {
        id: `custom-${crypto4.randomBytes(6).toString("hex")}`,
        title,
        poster,
        banner: poster,
        year: String(new Date(nowMs).getUTCFullYear()),
        score: "",
        subjectType: 1,
        isCustom: true,
        customUrl: videoUrl,
        customSubtitleUrl: subtitleUrl,
        catalogCategory: cleanCat,
        runtime: isFacebookVideoUrl(videoUrl) ? "Facebook" : isBilibiliVideoUrl(videoUrl) ? "Bilibili" : isPornhubVideoUrl(videoUrl) ? "Direct Link" : "Direct Link",
        addedByName,
        createdAtMs: nowMs
      };
      this.items.unshift(saved);
      if (this.items.length > MAX_CUSTOM_ITEMS) {
        this.items = this.items.slice(0, MAX_CUSTOM_ITEMS);
      }
    }
    await this.persist();
    return { ...saved };
  }
  async remove(id) {
    const cleanId = String(id || "").trim();
    if (!CUSTOM_ITEM_ID_RE.test(cleanId)) return false;
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== cleanId);
    if (this.items.length === before) return false;
    await this.persist();
    return true;
  }
};

// src/shared/subtitles.ts
function srtToVtt(input) {
  const cleaned = input.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!cleaned) return "WEBVTT\n\n";
  if (/^WEBVTT(\s|$)/i.test(cleaned)) {
    return cleaned.replace(/^WEBVTT[^\n]*/i, "WEBVTT") + "\n";
  }
  const tsRegex = /^((?:\d{1,2}:)?\d{1,2}:\d{2})[.,](\d{1,3})\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2})[.,](\d{1,3})(.*)$/;
  const convertedLines = cleaned.split("\n").map((line) => {
    const m = line.trim().match(tsRegex);
    if (m) {
      const startMs = m[2].padEnd(3, "0");
      const endMs = m[4].padEnd(3, "0");
      const trailing = m[5] ? ` ${m[5].trim()}` : "";
      return `${m[1]}.${startMs} --> ${m[3]}.${endMs}${trailing}`;
    }
    return line;
  });
  return `WEBVTT

${convertedLines.join("\n")}
`;
}

// server.ts
dotenv.config();
var PORT = Number(process.env.PORT || 3e3);
var isProduction = process.env.NODE_ENV === "production";
var app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);
app.use(express.json({ limit: "768kb" }));
var moviebox = new MovieBoxService();
var liveTv = new LiveTvService();
var roomManager = new RoomManager();
var worldChat = new WorldChatManager();
var rewardsStore = new RewardsStore();
var customCatalog = new CustomCatalogStore();
var FIREBASE_OWNER_EMAIL = "kiroshiko70@gmail.com";
var firebaseWebApiKey = (() => {
  try {
    const raw = fs3.readFileSync(path3.resolve(process.cwd(), "firebase-applet-config.json"), "utf8");
    const parsed = JSON.parse(raw);
    return typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "";
  } catch {
    return "";
  }
})();
async function verifyFirebaseOwnerIdToken(idToken) {
  const cleanToken = String(idToken || "").trim();
  const apiKey = (process.env.FIREBASE_WEB_API_KEY || firebaseWebApiKey).trim();
  if (!cleanToken || !apiKey) return false;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: cleanToken })
      }
    );
    if (!resp.ok) return false;
    const json = await resp.json();
    const account = Array.isArray(json.users) ? json.users[0] : void 0;
    return Boolean(
      account && account.emailVerified === true && String(account.email || "").trim().toLowerCase() === FIREBASE_OWNER_EMAIL
    );
  } catch {
    return false;
  }
}
function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== "string") return void 0;
  const match = header.match(/^Bearer\s+([a-fA-F0-9]{32,128})$/);
  return match ? match[1] : void 0;
}
setInterval(() => roomManager.pruneEmptyRooms(), 5 * 6e4).unref();
async function fetchWithSafeRedirects(initialUrl, headers, timeoutMs = 15e3, maxRedirects = 4) {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(currentUrl, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: controller.signal
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) return { response, finalUrl: currentUrl };
        currentUrl = new URL(location, currentUrl).toString();
        await response.body?.cancel().catch(() => {
        });
        continue;
      }
      return { response, finalUrl: currentUrl };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Too many redirects from upstream host.");
}
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    activeHost: new URL(moviebox.getActiveHost()).hostname,
    mirrorCount: moviebox.getHostCount()
  });
});
app.get("/api/catalog/feed", async (req, res) => {
  try {
    const category = String(req.query.category || "trending").toLowerCase();
    const page = Math.max(1, Number(req.query.page) || 1);
    const allowed = [
      "trending",
      "movie",
      "tv",
      "livetv",
      "kdrama",
      "anime",
      "action",
      "horror",
      "comedy",
      "romance",
      "top",
      "aireels",
      "porn",
      "pornai",
      "all"
    ];
    const safeCat = allowed.includes(category) ? category : "trending";
    if (safeCat === "porn" || safeCat === "pornai") {
      const customItems = page === 1 ? customCatalog.list(safeCat) : [];
      res.json({
        ok: true,
        items: customItems,
        hasMore: false,
        page,
        category: safeCat,
        host: "custom"
      });
      return;
    }
    if (safeCat === "livetv") {
      const liveTvItems2 = page === 1 ? await liveTv.getPhChannels() : [];
      const customItems = page === 1 ? customCatalog.list("livetv") : [];
      const prefixItems = [...customItems, ...liveTvItems2];
      res.json({
        ok: true,
        items: prefixItems,
        hasMore: false,
        page,
        category: "livetv",
        host: "livetv"
      });
      return;
    }
    const [data, liveTvItems] = await Promise.all([
      moviebox.getFeed(safeCat, page),
      safeCat === "tv" && page === 1 ? liveTv.getPhChannels().catch(() => []) : Promise.resolve([])
    ]);
    if (page === 1) {
      const customItems = customCatalog.list(safeCat);
      if (customItems.length > 0 || liveTvItems.length > 0) {
        const prefixItems = [...customItems, ...liveTvItems];
        const seen = new Set(prefixItems.map((c) => c.id));
        const mergedItems = [
          ...prefixItems,
          ...data.items.filter((item) => !seen.has(item.id))
        ];
        res.json({ ok: true, ...data, items: mergedItems });
        return;
      }
    }
    res.json({ ok: true, ...data });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "Unable to load catalog right now.",
      items: []
    });
  }
});
app.get("/api/catalog/livetv", async (_req, res) => {
  try {
    const directory = await liveTv.getPhChannelDirectory();
    res.json({
      ok: true,
      items: directory.items,
      channels: directory.channels,
      source: "DizonPHTVplaylist+IPTV-Pilipinas+Cable/Anime"
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "Unable to load Live TV channels right now.",
      items: [],
      channels: []
    });
  }
});
app.get("/api/catalog/livetv/health", async (_req, res) => {
  try {
    const checked = await liveTv.probeAllChannelsHealth();
    res.json({
      ok: true,
      items: checked.items,
      channels: checked.channels,
      checkedAtMs: checked.checkedAtMs
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "Unable to check Live TV channel health right now.",
      items: [],
      channels: []
    });
  }
});
app.get("/api/catalog/custom", (req, res) => {
  const category = String(req.query.category || "").trim().toLowerCase();
  const items = category ? customCatalog.list(category) : customCatalog.list();
  res.json({ ok: true, items });
});
app.post("/api/catalog/custom/preview", async (req, res) => {
  try {
    const videoUrl = String(req.body?.videoUrl || "").trim();
    if (!videoUrl) {
      res.status(400).json({ ok: false, error: "Please paste a video link first." });
      return;
    }
    await assertSafeExternalUrl(videoUrl);
    const preview = await resolveCustomLinkMetadata(videoUrl, fetchWithSafeRedirects);
    res.json({ ok: true, ...preview });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not inspect this link."
    });
  }
});
app.post("/api/catalog/custom", async (req, res) => {
  try {
    const videoUrl = String(req.body?.videoUrl || "").trim();
    const category = String(req.body?.category || "").trim().toLowerCase();
    const rawTitle = String(req.body?.title || "").trim();
    const subtitleUrl = String(req.body?.subtitleUrl || "").trim();
    const addedByName = String(req.body?.addedByName || "").trim().slice(0, 40);
    let bannerUrl = String(req.body?.bannerUrl || "").trim();
    let title = rawTitle;
    if (!category || !isValidCustomCategory(category)) {
      res.status(400).json({
        ok: false,
        error: "Please select which catalog to save this link to first."
      });
      return;
    }
    if (!videoUrl) {
      res.status(400).json({ ok: false, error: "Please paste a valid http:// or https:// video link." });
      return;
    }
    await assertSafeExternalUrl(videoUrl);
    if (subtitleUrl) {
      await assertSafeExternalUrl(subtitleUrl);
    }
    if (bannerUrl) {
      await assertSafeExternalUrl(bannerUrl);
    }
    if (!bannerUrl || !title) {
      const preview = await resolveCustomLinkMetadata(videoUrl, fetchWithSafeRedirects);
      if (!bannerUrl && preview.bannerUrl) {
        bannerUrl = preview.bannerUrl;
      }
      if (!title && preview.title) {
        title = preview.title;
      }
    }
    const item = await customCatalog.add({
      videoUrl,
      category,
      title,
      subtitleUrl,
      bannerUrl,
      addedByName: addedByName || void 0
    });
    res.status(201).json({ ok: true, item });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not save this link to catalog."
    });
  }
});
app.delete("/api/catalog/custom/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  if (!CUSTOM_ITEM_ID_RE.test(id)) {
    res.status(400).json({ ok: false, error: "Invalid saved link ID." });
    return;
  }
  try {
    const removed = await customCatalog.remove(id);
    if (!removed) {
      res.status(404).json({ ok: false, error: "Saved link not found." });
      return;
    }
    res.json({ ok: true, removed: true });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not remove saved link."
    });
  }
});
app.get("/api/catalog/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().slice(0, 120);
    const rawTypeStr = String(req.query.type || "0").trim().toLowerCase();
    if (rawTypeStr === "livetv") {
      const liveMatches2 = q ? await liveTv.searchPhChannels(q).catch(() => []) : await liveTv.getPhChannels().catch(() => []);
      res.json({
        ok: true,
        items: liveMatches2,
        hasMore: false,
        totalCount: liveMatches2.length,
        host: "livetv"
      });
      return;
    }
    if (!q && rawTypeStr !== "hentai" && rawTypeStr !== "porn") {
      res.json({
        ok: true,
        items: [],
        hasMore: false,
        totalCount: 0,
        host: new URL(moviebox.getActiveHost()).hostname
      });
      return;
    }
    const page = Math.min(50, Math.max(1, Number(req.query.page) || 1));
    const adultFilter = rawTypeStr === "hentai" ? "hentai" : rawTypeStr === "porn" ? "porn" : "all";
    const rawType = Number(rawTypeStr || 0);
    const subjectType = adultFilter !== "all" ? 0 : rawType === 1 || rawType === 2 || rawType === 7 ? rawType : 0;
    const [data, liveMatches] = await Promise.all([
      moviebox.search(q, page, subjectType, adultFilter),
      adultFilter === "all" && page === 1 && (subjectType === 0 || subjectType === 2) ? liveTv.searchPhChannels(q).catch(() => []) : Promise.resolve([])
    ]);
    if (liveMatches.length > 0) {
      const seen = new Set(liveMatches.map((m) => m.id));
      const merged = [...liveMatches, ...data.items.filter((m) => !seen.has(m.id))];
      res.json({
        ok: true,
        ...data,
        items: merged,
        totalCount: (data.totalCount || data.items.length) + liveMatches.length
      });
      return;
    }
    res.json({ ok: true, ...data });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "Search is temporarily unavailable.",
      items: []
    });
  }
});
app.get("/api/catalog/search-rank", async (_req, res) => {
  try {
    const data = await moviebox.getSearchRank();
    res.json({ ok: true, ...data });
  } catch {
    res.json({ ok: true, items: [] });
  }
});
var DISCOVER_CACHE_TTL_MS = 5 * 6e4;
var discoverCache = null;
app.get("/api/catalog/discover", async (_req, res) => {
  const now = Date.now();
  if (discoverCache && discoverCache.expiresAt > now) {
    res.json(discoverCache.payload);
    return;
  }
  try {
    const [rankRes, trendRes, movieRes, tvRes, animeRes, kdramaRes, liveRes] = await Promise.allSettled([
      moviebox.getSearchRank(),
      moviebox.getFeed("trending", 1),
      moviebox.getFeed("movie", 1),
      moviebox.getFeed("tv", 1),
      moviebox.getFeed("anime", 1),
      moviebox.getFeed("kdrama", 1),
      liveTv.getPhChannels()
    ]);
    const rankItems = rankRes.status === "fulfilled" ? rankRes.value.items : [];
    const trendFeedItems = trendRes.status === "fulfilled" ? trendRes.value.items : [];
    const trending = (rankItems.length > 0 ? rankItems : trendFeedItems).slice(0, 18);
    const payload = {
      ok: true,
      trending,
      movies: movieRes.status === "fulfilled" ? movieRes.value.items.slice(0, 18) : [],
      series: tvRes.status === "fulfilled" ? tvRes.value.items.slice(0, 18) : [],
      anime: animeRes.status === "fulfilled" ? animeRes.value.items.slice(0, 18) : [],
      kdrama: kdramaRes.status === "fulfilled" ? kdramaRes.value.items.slice(0, 18) : [],
      livetv: liveRes.status === "fulfilled" ? liveRes.value.slice(0, 18) : []
    };
    discoverCache = {
      expiresAt: now + DISCOVER_CACHE_TTL_MS,
      payload
    };
    res.json(payload);
  } catch {
    res.json({
      ok: true,
      trending: [],
      movies: [],
      series: [],
      anime: [],
      kdrama: [],
      livetv: []
    });
  }
});
app.get("/api/catalog/detail/:id", async (req, res) => {
  try {
    const subjectId = String(req.params.id || "").trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(subjectId)) {
      res.status(400).json({ ok: false, error: "Invalid title ID." });
      return;
    }
    const detail = isLiveTvId(subjectId) ? await liveTv.getDetail(subjectId) : await moviebox.getDetail(subjectId);
    res.json({ ok: true, detail });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not load title details."
    });
  }
});
app.get("/api/catalog/stream/:id", async (req, res) => {
  try {
    const subjectId = String(req.params.id || "").trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(subjectId)) {
      res.status(400).json({ ok: false, error: "Invalid title ID." });
      return;
    }
    const season = Math.max(1, Number(req.query.se) || 1);
    const episode = Math.max(1, Number(req.query.ep) || 1);
    const bundle = isLiveTvId(subjectId) ? await liveTv.getStreamBundle(subjectId) : await moviebox.getStreamBundle(subjectId, season, episode);
    res.json({ ok: true, bundle });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not resolve video mirrors."
    });
  }
});
app.get("/api/subtitles/search", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 120);
  if (!q) {
    res.json({ ok: true, subtitles: [] });
    return;
  }
  const subtitles = await moviebox.searchSubtitles(q);
  res.json({ ok: true, subtitles });
});
app.post("/api/rooms", (req, res) => {
  const requested = typeof req.body?.code === "string" ? normalizeRoomCode(req.body.code) : "";
  const code = requested.length >= 4 ? requested : roomManager.createRoomCode();
  roomManager.getOrCreateRoom(code);
  res.json({ ok: true, code });
});
app.get("/api/rooms/:code", (req, res) => {
  const info = roomManager.getPublicRoomInfo(String(req.params.code || ""));
  res.json({ ok: true, ...info });
});
app.get("/api/world/state", (_req, res) => {
  const nowMs = Date.now();
  const snapshot = getWorldPresence(nowMs);
  res.json({
    ok: true,
    onlineUsers: snapshot.onlineUsers,
    liveRooms: snapshot.liveRooms,
    messages: worldChat.getMessages(),
    serverTimeMs: nowMs
  });
});
app.get("/api/rewards/config", (_req, res) => {
  res.json({
    ok: true,
    config: rewardsStore.getConfig(),
    gcashReceive: rewardsStore.getGcashReceive(),
    adminRegistered: rewardsStore.isAdminRegistered()
  });
});
app.post("/api/rewards/auth/register", async (req, res) => {
  try {
    const username = String(req.body?.username || "");
    const password = String(req.body?.password || "");
    if (isAdminUsername(username)) {
      if (rewardsStore.isAdminRegistered()) {
        res.status(400).json({ ok: false, error: "That username is unavailable." });
        return;
      }
      const setupSecret = (process.env.ADMIN_SETUP_SECRET || "").trim();
      const providedSecret = typeof req.body?.adminSecret === "string" ? req.body.adminSecret.trim() : "";
      const firebaseIdToken = typeof req.body?.firebaseIdToken === "string" ? req.body.firebaseIdToken.trim() : "";
      const secretOk = Boolean(setupSecret && providedSecret && providedSecret === setupSecret);
      const googleOwnerOk = firebaseIdToken ? await verifyFirebaseOwnerIdToken(firebaseIdToken) : false;
      if (!secretOk && !googleOwnerOk) {
        res.status(403).json({
          ok: false,
          error: "That username is reserved and cannot be registered publicly."
        });
        return;
      }
    }
    const result = await rewardsStore.registerUser(username, password);
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Registration failed."
    });
  }
});
app.post("/api/rewards/auth/login", async (req, res) => {
  try {
    const username = String(req.body?.username || "");
    const password = String(req.body?.password || "");
    const result = await rewardsStore.loginUser(username, password);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({
      ok: false,
      error: err instanceof Error ? err.message : "Invalid username or password."
    });
  }
});
app.post("/api/rewards/auth/logout", async (req, res) => {
  await rewardsStore.logoutSession(extractBearerToken(req));
  res.json({ ok: true });
});
app.get("/api/rewards/me", (req, res) => {
  const user = rewardsStore.getUserFromToken(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ ok: false, error: "Sign in required." });
    return;
  }
  res.json({
    ok: true,
    user: rewardsStore.getUserSummary(user.id),
    withdrawals: rewardsStore.getUserWithdrawals(user.id),
    earnLogs: rewardsStore.getUserEarnLogs(user.id),
    config: rewardsStore.getConfig(),
    gcashReceive: rewardsStore.getGcashReceive()
  });
});
app.post("/api/rewards/heartbeat", async (req, res) => {
  const user = rewardsStore.getUserFromToken(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ ok: false, error: "Sign in required." });
    return;
  }
  try {
    const result = await rewardsStore.recordWatchHeartbeat(user.id, {
      mediaId: String(req.body?.mediaId || ""),
      mediaTitle: String(req.body?.mediaTitle || ""),
      isPlaying: Boolean(req.body?.isPlaying),
      positionSec: Number(req.body?.positionSec)
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Heartbeat rejected."
    });
  }
});
app.post("/api/rewards/withdraw", async (req, res) => {
  const user = rewardsStore.getUserFromToken(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ ok: false, error: "Sign in required." });
    return;
  }
  try {
    const result = await rewardsStore.requestWithdrawal(user.id, {
      amountPhp: Number(req.body?.amountPhp),
      gcashNumber: String(req.body?.gcashNumber || ""),
      gcashName: String(req.body?.gcashName || "")
    });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Withdrawal request failed."
    });
  }
});
function requireKiroAdmin(req, res) {
  const token = extractBearerToken(req);
  const user = rewardsStore.getUserFromToken(token);
  if (!user) {
    res.status(401).json({ ok: false, error: "Sign in as kiro to access the Admin Panel." });
    return false;
  }
  if (!rewardsStore.isAdminToken(token)) {
    res.status(403).json({ ok: false, error: "Only kiro can access the Admin Panel." });
    return false;
  }
  return true;
}
app.get("/api/rewards/admin/overview", (req, res) => {
  if (!requireKiroAdmin(req, res)) return;
  res.json({
    ok: true,
    overview: rewardsStore.getAdminOverview(),
    withdrawals: rewardsStore.getAllWithdrawals(),
    incomeLogs: rewardsStore.getIncomeLogs(),
    gcashReceive: rewardsStore.getGcashReceive()
  });
});
app.post("/api/rewards/admin/gcash-receive", async (req, res) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const gcashReceive = await rewardsStore.updateGcashReceive({
      gcashNumber: req.body?.gcashNumber,
      gcashName: req.body?.gcashName,
      entranceFeePhp: req.body?.entranceFeePhp,
      supportNote: req.body?.supportNote,
      qrImageDataUrl: req.body?.qrImageDataUrl
    });
    res.json({ ok: true, gcashReceive });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not update GCash details."
    });
  }
});
app.post("/api/rewards/admin/income", async (req, res) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const entry = await rewardsStore.addIncomeLog({
      amountPhp: Number(req.body?.amountPhp),
      source: String(req.body?.source || ""),
      referenceCode: typeof req.body?.referenceCode === "string" ? req.body.referenceCode : void 0,
      note: typeof req.body?.note === "string" ? req.body.note : void 0
    });
    res.status(201).json({
      ok: true,
      entry,
      overview: rewardsStore.getAdminOverview(),
      incomeLogs: rewardsStore.getIncomeLogs()
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not log income entry."
    });
  }
});
app.delete("/api/rewards/admin/income/:id", async (req, res) => {
  if (!requireKiroAdmin(req, res)) return;
  const id = String(req.params.id || "").trim();
  const removed = await rewardsStore.deleteIncomeLog(id);
  if (!removed) {
    res.status(404).json({ ok: false, error: "Income entry not found." });
    return;
  }
  res.json({
    ok: true,
    overview: rewardsStore.getAdminOverview(),
    incomeLogs: rewardsStore.getIncomeLogs()
  });
});
app.post("/api/rewards/admin/config", async (req, res) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const config = await rewardsStore.updateConfig({
      earnCentavosPerMinute: req.body?.earnCentavosPerMinute,
      dailyEarnCapCentavos: req.body?.dailyEarnCapCentavos,
      minWithdrawPhp: req.body?.minWithdrawPhp,
      maxWithdrawPhp: req.body?.maxWithdrawPhp,
      withdrawalTiersPhp: req.body?.withdrawalTiersPhp,
      fundingNotice: req.body?.fundingNotice
    });
    res.json({ ok: true, config });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not update rewards config."
    });
  }
});
app.post("/api/rewards/admin/withdrawals/:id/pay-manual", async (req, res) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const id = String(req.params.id || "").trim();
    const referenceCode = typeof req.body?.referenceCode === "string" ? req.body.referenceCode : "";
    const adminNote = typeof req.body?.adminNote === "string" ? req.body.adminNote : "";
    const withdrawal = await rewardsStore.markWithdrawalManualPaid(id, referenceCode, adminNote);
    res.json({ ok: true, withdrawal });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not mark payout as paid."
    });
  }
});
app.post("/api/rewards/admin/withdrawals/:id/reject", async (req, res) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const id = String(req.params.id || "").trim();
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const withdrawal = await rewardsStore.rejectAndRefundWithdrawal(id, reason);
    res.json({ ok: true, withdrawal });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Could not reject withdrawal."
    });
  }
});
app.post("/api/rewards/admin/force-refresh", (req, res) => {
  if (!requireKiroAdmin(req, res)) return;
  const rawReloadId = typeof req.body?.reloadId === "string" ? req.body.reloadId.trim() : "";
  const reloadId = /^reload-[a-zA-Z0-9_-]{4,56}$/.test(rawReloadId) ? rawReloadId : `reload-${Date.now().toString(36)}-${crypto5.randomBytes(3).toString("hex")}`;
  const rawMessage = typeof req.body?.message === "string" ? req.body.message.replace(/\s+/g, " ").trim() : "";
  const message = rawMessage.slice(0, 280) || "May bagong update at fixes para mas smooth at better experience ang panonood. Magre-reload ang app saglit.";
  const rawDelay = Number(req.body?.delaySec);
  const delaySec = Number.isFinite(rawDelay) ? Math.max(0, Math.min(15, Math.round(rawDelay))) : 5;
  const senderMemberId = typeof req.body?.senderMemberId === "string" ? req.body.senderMemberId.trim().slice(0, 64) : void 0;
  const reload = {
    reloadId,
    message,
    delaySec,
    senderMemberId: senderMemberId || void 0,
    announcedBy: "kiro",
    issuedAtMs: Date.now()
  };
  const notifiedClients = broadcastAppReload(reload);
  res.json({ ok: true, reload, notifiedClients });
});
var POSTER_CACHE_MAX = 400;
var POSTER_CACHE_TTL_MS = 30 * 6e4;
var posterCache = /* @__PURE__ */ new Map();
function buildOptimizedPosterUrl(rawUrl, width) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() === "pbcdn.aoneroom.com" && !parsed.searchParams.has("x-oss-process") && /\.(jpe?g|png|webp)$/i.test(parsed.pathname)) {
      parsed.searchParams.set("x-oss-process", `image/resize,w_${width}/format,webp`);
      return parsed.toString();
    }
  } catch {
  }
  return rawUrl;
}
app.get("/api/poster-proxy", async (req, res) => {
  const rawUrl = String(req.query.u || "");
  const reqW = Number(req.query.w);
  const targetWidth = Number.isFinite(reqW) && reqW >= 500 ? 720 : 360;
  const cacheKey = `${rawUrl}::w${targetWidth}`;
  const now = Date.now();
  const cached = posterCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    posterCache.delete(cacheKey);
    posterCache.set(cacheKey, cached);
    res.setHeader("Content-Type", cached.contentType);
    res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    res.send(cached.buf);
    return;
  }
  try {
    const optimizedUrl = buildOptimizedPosterUrl(rawUrl, targetWidth);
    const reqHeaders = {
      "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36",
      Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"
    };
    let { response, finalUrl } = await fetchWithSafeRedirects(optimizedUrl, reqHeaders, 8e3);
    if (!response.ok && optimizedUrl !== rawUrl) {
      await response.body?.cancel().catch(() => {
      });
      ({ response, finalUrl } = await fetchWithSafeRedirects(rawUrl, reqHeaders, 8e3));
    }
    if (!response.ok || /imgur\.com\/removed\b/i.test(finalUrl)) {
      await response.body?.cancel().catch(() => {
      });
      res.status(404).end();
      return;
    }
    const buf = Buffer.from(await response.arrayBuffer());
    let contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!contentType.startsWith("image/")) {
      if (buf.length >= 12 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
        contentType = "image/jpeg";
      } else if (buf.length >= 8 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) {
        contentType = "image/png";
      } else if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
        contentType = "image/webp";
      } else if (buf.length >= 6 && buf.subarray(0, 4).toString("ascii") === "GIF8") {
        contentType = "image/gif";
      } else if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp" && (buf.subarray(8, 12).toString("ascii") === "avif" || buf.subarray(8, 12).toString("ascii") === "avis")) {
        contentType = "image/avif";
      } else {
        res.status(415).end();
        return;
      }
    }
    if (buf.length > 0 && buf.length <= 250 * 1024) {
      if (posterCache.size >= POSTER_CACHE_MAX) {
        const oldestKey = posterCache.keys().next().value;
        if (oldestKey) posterCache.delete(oldestKey);
      }
      posterCache.set(cacheKey, { buf, contentType, expiresAt: now + POSTER_CACHE_TTL_MS });
    }
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    res.send(buf);
  } catch {
    res.status(404).end();
  }
});
function decodeSubtitleBuffer(buf) {
  if (buf.length >= 2 && buf[0] === 255 && buf[1] === 254) {
    return new TextDecoder("utf-16le").decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 254 && buf[1] === 255) {
    return new TextDecoder("utf-16be").decode(buf.subarray(2));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1252").decode(buf);
  }
}
app.get("/api/sub-proxy", async (req, res) => {
  const rawUrl = String(req.query.u || "");
  try {
    const { response } = await fetchWithSafeRedirects(
      rawUrl,
      {
        "User-Agent": "ExoPlayerLib/2.18.7",
        Accept: "text/vtt,text/plain,*/*"
      },
      1e4
    );
    if (!response.ok) {
      res.status(response.status).send("Subtitle unavailable");
      return;
    }
    const rawBuf = Buffer.from(await response.arrayBuffer());
    if (rawBuf.length > 5 * 1024 * 1024) {
      res.status(413).send("Subtitle file too large");
      return;
    }
    const isGzip = rawBuf.length >= 2 && rawBuf[0] === 31 && rawBuf[1] === 139;
    const rawText = decodeSubtitleBuffer(isGzip ? zlib.gunzipSync(rawBuf) : rawBuf);
    const vtt = srtToVtt(rawText);
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(vtt);
  } catch {
    res.status(502).send("Failed to load subtitle track");
  }
});
var VIDEO_RESOLVE_CACHE_TTL_MS = 5 * 6e4;
var fbResolveCache = /* @__PURE__ */ new Map();
var phResolveCache = /* @__PURE__ */ new Map();
var biliResolveCache = /* @__PURE__ */ new Map();
var biliPlayurlCache = /* @__PURE__ */ new Map();
function biliCacheKey(ids) {
  return ids.aid ? `aid:${ids.aid}` : `ep:${ids.epId || ""}`;
}
async function getCachedBilibiliPlayurl(ids) {
  const key = biliCacheKey(ids);
  const now = Date.now();
  const cached = biliPlayurlCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }
  const data = await fetchBilibiliPlayurl(ids);
  const expireAtMs = Number(data.expire_at || 0) * 1e3;
  const maxTtl = expireAtMs > now + 15e3 ? Math.min(VIDEO_RESOLVE_CACHE_TTL_MS, expireAtMs - now - 1e4) : VIDEO_RESOLVE_CACHE_TTL_MS;
  if (biliPlayurlCache.size > 100) biliPlayurlCache.clear();
  biliPlayurlCache.set(key, { data, expiresAt: now + Math.max(15e3, maxTtl) });
  return data;
}
function parseBilibiliQueryIds(req) {
  const aid = typeof req.query.aid === "string" ? req.query.aid.trim() : "";
  const epId = typeof req.query.ep_id === "string" ? req.query.ep_id.trim() : "";
  if (aid && /^\d{4,24}$/.test(aid)) return { aid };
  if (epId && /^\d{2,24}$/.test(epId)) return { epId };
  return null;
}
app.get("/api/video/resolve", async (req, res) => {
  const rawUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
  const isFb = isFacebookVideoUrl(rawUrl);
  const isBili = !isFb && isBilibiliVideoUrl(rawUrl);
  const isPh = !isFb && !isBili && isPornhubVideoUrl(rawUrl);
  if (!isFb && !isBili && !isPh) {
    res.status(400).json({
      ok: false,
      error: "Unsupported link. Paste a direct .mp4/.m3u8 URL, a public Facebook link, a Bilibili (bili.im / bilibili.tv) link, or a Pornhub link."
    });
    return;
  }
  const now = Date.now();
  if (isFb) {
    const cached = fbResolveCache.get(rawUrl);
    if (cached && cached.expiresAt > now) {
      res.json({ ok: true, ...cached.data, cached: true });
      return;
    }
    try {
      const resolved = await resolveFacebookVideo(rawUrl);
      if (fbResolveCache.size > 100) {
        for (const [k, v] of fbResolveCache) {
          if (v.expiresAt <= now) fbResolveCache.delete(k);
        }
        if (fbResolveCache.size > 100) fbResolveCache.clear();
      }
      fbResolveCache.set(rawUrl, { data: resolved, expiresAt: now + VIDEO_RESOLVE_CACHE_TTL_MS });
      res.json({ ok: true, ...resolved, cached: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not resolve Facebook video.";
      res.status(502).json({ ok: false, error: msg });
    }
    return;
  }
  if (isPh) {
    const cached = phResolveCache.get(rawUrl);
    if (cached && cached.expiresAt > now) {
      res.json({ ok: true, ...cached.data, cached: true });
      return;
    }
    try {
      const resolved = await resolvePornhubVideo(rawUrl);
      if (phResolveCache.size > 100) {
        for (const [k, v] of phResolveCache) {
          if (v.expiresAt <= now) phResolveCache.delete(k);
        }
        if (phResolveCache.size > 100) phResolveCache.clear();
      }
      phResolveCache.set(rawUrl, { data: resolved, expiresAt: now + VIDEO_RESOLVE_CACHE_TTL_MS });
      res.json({ ok: true, ...resolved, cached: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not resolve Pornhub video.";
      res.status(502).json({ ok: false, error: msg });
    }
    return;
  }
  const cachedBili = biliResolveCache.get(rawUrl);
  if (cachedBili && cachedBili.expiresAt > now) {
    res.json({ ok: true, ...cachedBili.data, cached: true });
    return;
  }
  try {
    const { resolved, playurl } = await resolveBilibiliVideo(rawUrl);
    const expireAtMs = Number(playurl.expire_at || 0) * 1e3;
    const ttl = expireAtMs > now + 15e3 ? Math.min(VIDEO_RESOLVE_CACHE_TTL_MS, expireAtMs - now - 1e4) : VIDEO_RESOLVE_CACHE_TTL_MS;
    if (biliResolveCache.size > 100) biliResolveCache.clear();
    if (biliPlayurlCache.size > 100) biliPlayurlCache.clear();
    biliResolveCache.set(rawUrl, { data: resolved, expiresAt: now + Math.max(15e3, ttl) });
    biliPlayurlCache.set(biliCacheKey(resolved.ids), { data: playurl, expiresAt: now + Math.max(15e3, ttl) });
    res.json({ ok: true, ...resolved, cached: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not resolve Bilibili video.";
    res.status(502).json({ ok: false, error: msg });
  }
});
app.get("/api/bilibili/stream.mpd", async (req, res) => {
  const ids = parseBilibiliQueryIds(req);
  if (!ids) {
    res.status(400).send("Invalid Bilibili video or episode ID.");
    return;
  }
  const qnParam = Number(req.query.qn);
  const targetQn = Number.isFinite(qnParam) && qnParam > 0 ? Math.floor(qnParam) : void 0;
  try {
    const playurl = await getCachedBilibiliPlayurl(ids);
    const xml = buildBilibiliMpdXml(playurl, targetQn);
    res.setHeader("Content-Type", "application/dash+xml; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(xml);
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : "Could not generate Bilibili DASH manifest.");
  }
});
app.get("/api/bilibili/compat", async (req, res) => {
  const ids = parseBilibiliQueryIds(req);
  if (!ids) {
    res.status(400).json({ ok: false, error: "Invalid Bilibili video or episode ID." });
    return;
  }
  const qnParam = Number(req.query.qn);
  const targetQn = Number.isFinite(qnParam) && qnParam > 0 ? Math.floor(qnParam) : void 0;
  const rawStart = Number(req.query.ss) || 0;
  const startSec = Number.isFinite(rawStart) ? Math.max(0, Math.min(8 * 3600, Math.round(rawStart * 100) / 100)) : 0;
  const windowSec = Math.max(30, Math.min(360, Math.floor(Number(req.query.dur) || 300)));
  try {
    const playurl = await getCachedBilibiliPlayurl(ids);
    const selected = selectBilibiliVideoAndAudio(playurl, targetQn);
    const safeVideoUrl = await assertSafeExternalUrl(selected.videoUrl);
    const safeAudioUrl = selected.audioUrl ? await assertSafeExternalUrl(selected.audioUrl) : null;
    const { spawn } = await import("node:child_process");
    const biliHeaders = "Referer: https://www.bilibili.tv/\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36\r\n";
    const args = ["-loglevel", "error"];
    const addInputArgs = (urlStr) => {
      args.push(
        "-reconnect",
        "1",
        "-reconnect_streamed",
        "1",
        "-reconnect_on_network_error",
        "1",
        "-reconnect_delay_max",
        "2",
        "-rw_timeout",
        "15000000",
        "-headers",
        biliHeaders
      );
      if (startSec > 0) {
        args.push("-ss", startSec.toFixed(2));
      }
      args.push("-i", urlStr);
    };
    addInputArgs(safeVideoUrl.toString());
    if (safeAudioUrl) {
      addInputArgs(safeAudioUrl.toString());
    }
    args.push("-t", String(windowSec), "-map", "0:v:0");
    if (safeAudioUrl) {
      args.push("-map", "1:a:0?");
    } else {
      args.push("-map", "0:a:0?");
    }
    if (selected.isHevc) {
      args.push(
        "-vf",
        "scale='min(720,iw)':-2",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-tune",
        "zerolatency",
        "-profile:v",
        "main",
        "-crf",
        "26",
        "-pix_fmt",
        "yuv420p"
      );
    } else {
      args.push("-c:v", "copy");
    }
    args.push(
      "-c:a",
      safeAudioUrl ? "copy" : "aac",
      "-avoid_negative_ts",
      "make_zero",
      "-movflags",
      "empty_moov+default_base_moof",
      "-frag_duration",
      "1000000",
      "-f",
      "mp4",
      "pipe:1"
    );
    const ff = spawn("ffmpeg", args, { shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let closed = false;
    let firstChunkSent = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        ff.kill("SIGKILL");
      } catch {
      }
    };
    res.on("close", () => {
      if (!res.writableEnded) cleanup();
    });
    ff.stdout.on("data", (chunk) => {
      if (closed) return;
      if (!firstChunkSent) {
        firstChunkSent = true;
        res.status(200);
        res.setHeader("Content-Type", "video/mp4");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Accel-Buffering", "no");
      }
      if (!res.write(chunk)) {
        ff.stdout.pause();
        res.once("drain", () => {
          if (!closed) ff.stdout.resume();
        });
      }
    });
    ff.stdout.on("end", () => {
      if (!closed && !res.writableEnded) {
        if (!firstChunkSent) {
          res.status(502).json({ ok: false, error: "Bilibili stream produced no data." });
        } else {
          res.end();
        }
      }
    });
    ff.on("error", () => {
      cleanup();
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: "Bilibili muxer unavailable." });
      } else {
        res.end();
      }
    });
    ff.on("close", () => {
      if (!firstChunkSent && !res.headersSent) {
        res.status(502).json({ ok: false, error: "Unable to mux this Bilibili stream." });
      }
    });
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Could not load Bilibili stream."
      });
    }
  }
});
app.get("/api/media-proxy", async (req, res) => {
  const baseParam = typeof req.query.base === "string" ? req.query.base : "";
  const segParam = typeof req.query.seg === "string" ? req.query.seg : "";
  let rawUrl = String(req.query.u || "");
  const cookieHeader = typeof req.query.c === "string" ? req.query.c.slice(0, 2048) : "";
  const refererHeader = typeof req.query.r === "string" ? req.query.r.slice(0, 512) : "";
  try {
    if (baseParam && segParam) {
      rawUrl = resolveDashProxySegmentUrl(baseParam, segParam);
    }
    const target = await assertSafeExternalUrl(rawUrl);
    const hostLower = target.hostname.toLowerCase();
    const isMovieBoxCdn = hostLower.includes("hakunaymatata.com") || hostLower.includes("aoneroom.com");
    const isZteOtt = target.port === "6610" || rawUrl.includes("live_hls.zte.com");
    const isFbCdn = hostLower.endsWith(".fbcdn.net") || hostLower.endsWith(".facebook.com");
    const validReferer = (() => {
      if (!refererHeader || !/^https?:\/\//i.test(refererHeader) || /[\r\n]/.test(refererHeader)) {
        return null;
      }
      try {
        return new URL(refererHeader);
      } catch {
        return null;
      }
    })();
    const isInternalMobileApiReferer = Boolean(
      validReferer && /(^|\.)(aoneroom\.com|inmoviebox\.com)$/i.test(validReferer.hostname)
    );
    const forwardReferer = validReferer && (!isMovieBoxCdn || !isInternalMobileApiReferer) ? validReferer.toString() : "";
    const headers = {
      "User-Agent": (isMovieBoxCdn || isZteOtt) && !forwardReferer ? "ExoPlayerLib/2.18.7" : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "*/*"
    };
    if (cookieHeader && !/[\r\n]/.test(cookieHeader)) {
      headers.Cookie = cookieHeader;
    }
    if (forwardReferer) {
      headers.Referer = forwardReferer;
      if (isMovieBoxCdn && validReferer) {
        headers.Origin = validReferer.origin;
      }
    }
    const MAX_PROXY_CHUNK_BYTES = 8 * 1024 * 1024;
    const range = req.headers.range;
    if (typeof range === "string") {
      const m = range.match(/^bytes=(\d+)-(\d*)$/i);
      if (m) {
        const start2 = Number(m[1]);
        const end = m[2] ? Number(m[2]) : start2 + MAX_PROXY_CHUNK_BYTES - 1;
        const clampedEnd = Math.min(end, start2 + MAX_PROXY_CHUNK_BYTES - 1);
        headers.Range = `bytes=${start2}-${Math.max(start2, clampedEnd)}`;
      } else if (/^bytes=\d*-\d*$/i.test(range)) {
        headers.Range = range;
      }
    }
    const { response, finalUrl } = await fetchWithSafeRedirects(rawUrl, headers, 2e4);
    const rawContentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const cleanPath = (() => {
      try {
        return new URL(finalUrl).pathname.toLowerCase();
      } catch {
        return finalUrl.toLowerCase();
      }
    })();
    const isHls = cleanPath.endsWith(".m3u8") || rawContentType.includes("mpegurl");
    const isDash = cleanPath.endsWith(".mpd") || rawContentType.includes("dash+xml");
    const contentType = !rawContentType || rawContentType === "application/octet-stream" ? cleanPath.endsWith(".webm") ? "video/webm" : cleanPath.endsWith(".ts") ? "video/mp2t" : cleanPath.endsWith(".mp4") || cleanPath.endsWith(".m4v") || cleanPath.endsWith(".m4s") ? "video/mp4" : "application/octet-stream" : rawContentType;
    if (!response.ok && response.status !== 206) {
      res.status(response.status).end();
      return;
    }
    if (isHls) {
      const playlist = await response.text();
      const rewritten = rewriteHlsPlaylist(playlist, finalUrl, {
        cookie: cookieHeader || void 0,
        referer: forwardReferer || void 0
      });
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.send(rewritten);
      return;
    }
    if (isDash) {
      const manifestXml = await response.text();
      const rewritten = rewriteDashManifest(manifestXml, finalUrl, {
        cookie: cookieHeader || void 0,
        referer: forwardReferer || void 0
      });
      res.setHeader("Content-Type", "application/dash+xml; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.send(rewritten);
      return;
    }
    res.status(response.status);
    res.setHeader("Content-Type", contentType);
    const acceptRanges = response.headers.get("accept-ranges");
    const contentLength = response.headers.get("content-length");
    const contentRange = response.headers.get("content-range");
    if (acceptRanges) res.setHeader("Accept-Ranges", acceptRanges);
    if (contentLength) res.setHeader("Content-Length", contentLength);
    if (contentRange) res.setHeader("Content-Range", contentRange);
    const isCacheableSegment = cleanPath.endsWith(".ts") || cleanPath.endsWith(".m4s") || cleanPath.endsWith(".mp4") || cleanPath.endsWith(".m4v") || cleanPath.endsWith(".webm");
    res.setHeader("Cache-Control", isCacheableSegment ? "private, max-age=120" : "no-store");
    res.setHeader("X-Accel-Buffering", "no");
    if (!response.body) {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(response.body);
    res.on("close", () => {
      if (!res.writableEnded) {
        nodeStream.destroy();
      }
    });
    nodeStream.on("error", () => {
      if (!res.headersSent) res.status(502);
      res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Stream mirror failed."
      });
    } else {
      res.end();
    }
  }
});
app.get("/api/play-compat", async (req, res) => {
  const rawUrl = String(req.query.u || "");
  const cookieHeader = typeof req.query.c === "string" ? req.query.c.slice(0, 2048) : "";
  const refererHeader = typeof req.query.r === "string" ? req.query.r.slice(0, 512) : "";
  const isLive = req.query.live === "1";
  const rawStart = isLive ? 0 : Number(req.query.ss) || 0;
  const startSec = Number.isFinite(rawStart) ? Math.max(0, Math.min(8 * 3600, Math.round(rawStart * 100) / 100)) : 0;
  const windowSec = Math.max(30, Math.min(360, Math.floor(Number(req.query.dur) || 300)));
  const targetQuality = Number(req.query.q) || 0;
  const is720pProfile = targetQuality === 720;
  try {
    const safeUrl = await assertSafeExternalUrl(rawUrl);
    const { spawn } = await import("node:child_process");
    const validReferer = (() => {
      if (!refererHeader || !/^https?:\/\//i.test(refererHeader) || /[\r\n]/.test(refererHeader)) {
        return null;
      }
      try {
        return new URL(refererHeader);
      } catch {
        return null;
      }
    })();
    const args = [
      "-loglevel",
      "error",
      "-user_agent",
      validReferer ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" : "ExoPlayerLib/2.18.7",
      "-reconnect",
      "1",
      "-reconnect_streamed",
      "1",
      "-reconnect_on_network_error",
      "1",
      "-reconnect_delay_max",
      "2",
      "-rw_timeout",
      "15000000",
      "-probesize",
      "524288",
      "-analyzeduration",
      "1000000"
    ];
    let extraFfHeaders = "";
    if (cookieHeader && !/[\r\n]/.test(cookieHeader)) {
      extraFfHeaders += `Cookie: ${cookieHeader}\r
`;
    }
    if (validReferer) {
      extraFfHeaders += `Referer: ${validReferer.toString()}\r
Origin: ${validReferer.origin}\r
`;
    }
    if (extraFfHeaders) {
      args.push("-headers", extraFfHeaders);
    }
    if (startSec > 0) {
      args.push("-ss", startSec.toFixed(2));
    }
    const vfScale = is720pProfile ? "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))'" : "scale='min(720,iw)':-2";
    args.push(
      "-i",
      safeUrl.toString(),
      "-t",
      String(windowSec),
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-threads",
      "0",
      "-vf",
      vfScale,
      "-af",
      "aresample=async=1",
      "-vsync",
      "cfr",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-tune",
      "zerolatency",
      "-profile:v",
      "main",
      "-level",
      is720pProfile ? "3.2" : "3.1",
      "-crf",
      is720pProfile ? "25" : "28",
      "-maxrate",
      is720pProfile ? "1250k" : "650k",
      "-bufsize",
      is720pProfile ? "2500k" : "1300k",
      "-pix_fmt",
      "yuv420p",
      "-g",
      "48",
      "-keyint_min",
      "48",
      "-sc_threshold",
      "0",
      "-c:a",
      "aac",
      "-b:a",
      is720pProfile ? "96k" : "64k",
      "-ac",
      "2",
      "-avoid_negative_ts",
      "make_zero",
      "-movflags",
      "empty_moov+default_base_moof",
      "-frag_duration",
      "1000000",
      "-f",
      "mp4",
      "pipe:1"
    );
    const ff = spawn("ffmpeg", args, { shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let closed = false;
    let firstChunkSent = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        ff.kill("SIGKILL");
      } catch {
      }
    };
    res.on("close", () => {
      if (!res.writableEnded) {
        cleanup();
      }
    });
    ff.stdout.on("data", (chunk) => {
      if (closed) return;
      if (!firstChunkSent) {
        firstChunkSent = true;
        res.status(200);
        res.setHeader("Content-Type", "video/mp4");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Accel-Buffering", "no");
      }
      if (!res.write(chunk)) {
        ff.stdout.pause();
        res.once("drain", () => {
          if (!closed) ff.stdout.resume();
        });
      }
    });
    ff.stdout.on("end", () => {
      if (!closed && !res.writableEnded) {
        if (!firstChunkSent) {
          res.status(502).json({ ok: false, error: "Stream transcode produced no data." });
        } else {
          res.end();
        }
      }
    });
    ff.on("error", () => {
      cleanup();
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: "Transcoder unavailable." });
      } else {
        res.end();
      }
    });
    ff.on("close", () => {
      if (!firstChunkSent && !res.headersSent) {
        res.status(502).json({ ok: false, error: "Unable to transcode this mirror." });
      }
    });
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Invalid stream URL."
      });
    }
  }
});
var server = http.createServer(app);
var wss = new WebSocketServer({ server, path: "/ws", maxPayload: 256 * 1024 });
var DISCONNECT_GRACE_MS = 25e3;
var roomSockets = /* @__PURE__ */ new Map();
var worldSockets = /* @__PURE__ */ new Set();
var pendingDisconnectTimers = /* @__PURE__ */ new Map();
function getWorldPresence(_nowMs = Date.now()) {
  const activeWorld = Array.from(worldSockets).filter((client) => client.ws.readyState === WebSocket.OPEN && Boolean(client.memberId)).map((client) => ({
    memberId: client.memberId,
    name: client.name,
    avatar: client.avatar,
    roomCode: client.worldRoomCode,
    connectedAtMs: client.connectedAtMs
  }));
  return {
    onlineUsers: worldChat.buildOnlineUsers(activeWorld, roomManager),
    liveRooms: roomManager.getLiveRooms()
  };
}
function broadcastWorldPresence(nowMs = Date.now()) {
  if (worldSockets.size === 0) return;
  const { onlineUsers, liveRooms } = getWorldPresence(nowMs);
  const serialized = JSON.stringify({
    type: "world:presence",
    onlineUsers,
    liveRooms,
    serverTimeMs: nowMs
  });
  for (const peer of worldSockets) {
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(serialized);
    }
  }
}
function broadcastWorldChat(message) {
  const serialized = JSON.stringify({
    type: "world:chat:message",
    message
  });
  for (const peer of worldSockets) {
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(serialized);
    }
  }
}
function broadcastAppReload(reload) {
  const serialized = JSON.stringify({
    type: "app:reload",
    reload
  });
  const targets = /* @__PURE__ */ new Set();
  for (const peer of worldSockets) {
    if (peer.ws.readyState === WebSocket.OPEN) {
      targets.add(peer.ws);
    }
  }
  for (const peers of roomSockets.values()) {
    for (const peer of peers) {
      if (peer.ws.readyState === WebSocket.OPEN) {
        targets.add(peer.ws);
      }
    }
  }
  for (const ws of targets) {
    ws.send(serialized);
  }
  return targets.size;
}
function disconnectTimerKey(roomCode, memberId) {
  return `${roomCode}:${memberId}`;
}
function clearDisconnectTimer(roomCode, memberId) {
  const key = disconnectTimerKey(roomCode, memberId);
  const timer = pendingDisconnectTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingDisconnectTimers.delete(key);
  }
}
function finalizeMemberRemoval(roomCode, memberId, nowMs = Date.now()) {
  clearDisconnectTimer(roomCode, memberId);
  const peers = roomSockets.get(roomCode);
  const stillConnected = peers ? Array.from(peers).some((p) => p.memberId === memberId && p.ws.readyState === WebSocket.OPEN) : false;
  if (stillConnected) return;
  const { room, leftMember, promotedHost, leftSystemMsg } = roomManager.removeMember(
    roomCode,
    memberId,
    nowMs
  );
  if (room) {
    broadcast(roomCode, {
      type: "member:updated",
      members: Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt),
      hostId: room.hostId,
      event: leftMember ? {
        kind: "leave",
        memberId: leftMember.id,
        memberName: leftMember.name,
        hostId: room.hostId,
        hostName: promotedHost?.name
      } : void 0
    });
    if (leftSystemMsg) {
      broadcast(roomCode, { type: "chat:message", message: leftSystemMsg });
    }
    broadcastWorldPresence(nowMs);
  }
}
function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}
function broadcast(roomCode, payload, exclude) {
  const peers = roomSockets.get(roomCode);
  if (!peers) return;
  const serialized = JSON.stringify(payload);
  for (const peer of peers) {
    if (exclude && peer === exclude) continue;
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(serialized);
    }
  }
}
wss.on("connection", (ws) => {
  const meta = {
    ws,
    roomCode: "",
    memberId: "",
    name: "Guest",
    avatar: "",
    isWorldClient: false,
    connectedAtMs: Date.now(),
    isAlive: true,
    missedPongs: 0
  };
  ws.on("pong", () => {
    meta.isAlive = true;
    meta.missedPongs = 0;
  });
  ws.on("message", (raw) => {
    meta.isAlive = true;
    meta.missedPongs = 0;
    let event;
    try {
      event = JSON.parse(String(raw));
    } catch {
      sendJson(ws, { type: "error", message: "Invalid message payload." });
      return;
    }
    const nowMs = Date.now();
    if (event.type === "world:hello") {
      const memberId = String(event.memberId || "").slice(0, 64);
      const name = String(event.name || "Guest").trim().slice(0, 28) || "Guest";
      const avatar = sanitizeAvatar(event.avatar);
      const worldRoomCode = event.roomCode ? normalizeRoomCode(event.roomCode) : void 0;
      if (!memberId) {
        sendJson(ws, { type: "error", message: "Missing member ID." });
        return;
      }
      meta.memberId = memberId;
      meta.name = name;
      meta.avatar = avatar;
      meta.isWorldClient = true;
      meta.worldRoomCode = worldRoomCode || void 0;
      worldSockets.add(meta);
      const { onlineUsers, liveRooms } = getWorldPresence(nowMs);
      sendJson(ws, {
        type: "world:state",
        onlineUsers,
        liveRooms,
        messages: worldChat.getMessages(),
        serverTimeMs: nowMs
      });
      broadcastWorldPresence(nowMs);
      return;
    }
    if (event.type === "world:chat:send") {
      if (!meta.memberId) return;
      const text = String(event.text || "").trim().slice(0, 400);
      const id = String(event.id || "").slice(0, 80);
      if (!text || !id) return;
      const activeMember = roomManager.getAllActiveRoomMembers().find((entry) => entry.member.id === meta.memberId)?.member;
      const saved = worldChat.appendMessage({
        id,
        senderId: meta.memberId,
        senderName: activeMember?.name || meta.name || "Guest",
        senderColor: activeMember?.color || roomManager.getColorForMemberId(meta.memberId),
        senderAvatar: activeMember?.avatar || meta.avatar || void 0,
        text,
        timestamp: nowMs,
        kind: "chat"
      });
      if (saved) {
        broadcastWorldChat(saved);
      }
      return;
    }
    if (event.type === "join") {
      const code = normalizeRoomCode(event.roomCode || "");
      const memberId = String(event.memberId || "").slice(0, 64);
      const name = String(event.name || "Guest").trim().slice(0, 28) || "Guest";
      const avatar = sanitizeAvatar(event.avatar);
      if (!code || !memberId) {
        sendJson(ws, { type: "error", message: "Missing room code or member ID." });
        return;
      }
      clearDisconnectTimer(code, memberId);
      if (meta.roomCode && meta.roomCode !== code) {
        const oldSet = roomSockets.get(meta.roomCode);
        oldSet?.delete(meta);
        if (oldSet && oldSet.size === 0) {
          roomSockets.delete(meta.roomCode);
        }
        finalizeMemberRemoval(meta.roomCode, meta.memberId, nowMs);
      }
      const joinResult = roomManager.joinMember(
        code,
        memberId,
        name,
        nowMs,
        event.avatar !== void 0 ? avatar : void 0
      );
      if (joinResult.rejected === "full") {
        sendJson(ws, {
          type: "error",
          code: "ROOM_FULL",
          message: `This room is full (${joinResult.room.members.size}/${joinResult.room.maxMembers} viewers).`
        });
        try {
          ws.close(4003, "ROOM_FULL");
        } catch {
        }
        return;
      }
      const { room, member, joinedSystemMsg, renamedSystemMsg } = joinResult;
      meta.roomCode = code;
      meta.memberId = memberId;
      meta.name = name;
      meta.avatar = member.avatar || avatar;
      let peers = roomSockets.get(code);
      if (!peers) {
        peers = /* @__PURE__ */ new Set();
        roomSockets.set(code, peers);
      }
      for (const existing of Array.from(peers)) {
        if (existing !== meta && existing.memberId === memberId) {
          peers.delete(existing);
          try {
            existing.ws.terminate();
          } catch {
          }
        }
      }
      peers.add(meta);
      const snapshot = roomManager.getRoomSnapshot(code, nowMs);
      if (snapshot) {
        sendJson(ws, { type: "room:state", room: snapshot, serverTimeMs: nowMs });
      }
      const hostMember = room.members.get(room.hostId);
      broadcast(
        code,
        {
          type: "member:updated",
          members: Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt),
          hostId: room.hostId,
          event: joinedSystemMsg ? {
            kind: "join",
            memberId: member.id,
            memberName: member.name,
            hostId: room.hostId,
            hostName: hostMember?.name
          } : renamedSystemMsg ? {
            kind: "rename",
            memberId: member.id,
            memberName: member.name,
            hostId: room.hostId,
            hostName: hostMember?.name
          } : void 0
        },
        meta
      );
      if (joinedSystemMsg) {
        broadcast(code, { type: "chat:message", message: joinedSystemMsg });
      }
      if (renamedSystemMsg) {
        broadcast(code, { type: "chat:message", message: renamedSystemMsg });
      }
      broadcastWorldPresence(nowMs);
      return;
    }
    if (!meta.roomCode || !meta.memberId) {
      return;
    }
    switch (event.type) {
      case "sync:ping": {
        sendJson(ws, { type: "sync:pong", clientTimeMs: event.clientTimeMs, serverTimeMs: nowMs });
        return;
      }
      case "sync:request": {
        const snapshot = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        if (snapshot) {
          sendJson(ws, { type: "room:state", room: snapshot, serverTimeMs: nowMs });
        }
        return;
      }
      case "playback:update": {
        const prevRoomSnap = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        if (prevRoomSnap && prevRoomSnap.hostId && prevRoomSnap.hostId !== meta.memberId) {
          sendJson(ws, { type: "error", message: "Only the host can control playback." });
          sendJson(ws, {
            type: "playback:state",
            playback: prevRoomSnap.playback,
            serverTimeMs: nowMs,
            actorId: prevRoomSnap.hostId,
            actorName: "Host",
            reason: "sync"
          });
          return;
        }
        const prevPlaying = prevRoomSnap?.playback.isPlaying ?? null;
        const playback = roomManager.updatePlayback(
          meta.roomCode,
          {
            isPlaying: event.isPlaying,
            positionSec: event.positionSec,
            playbackRate: event.playbackRate
          },
          nowMs,
          meta.memberId
        );
        if (playback) {
          broadcast(meta.roomCode, {
            type: "playback:state",
            playback,
            serverTimeMs: nowMs,
            actorId: meta.memberId,
            actorName: meta.name,
            reason: event.isPlaying ? "play" : "pause"
          });
          if (prevPlaying !== playback.isPlaying) {
            broadcastWorldPresence(nowMs);
          }
        }
        return;
      }
      case "playback:heartbeat": {
        const prevRoomSnap = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        const prevPlaying = prevRoomSnap?.playback.isPlaying ?? null;
        const hb = roomManager.heartbeatPlayback(
          meta.roomCode,
          meta.memberId,
          {
            isPlaying: event.isPlaying,
            positionSec: event.positionSec,
            playbackRate: event.playbackRate
          },
          nowMs
        );
        if (hb && hb.shouldBroadcast) {
          broadcast(
            meta.roomCode,
            {
              type: "playback:state",
              playback: hb.playback,
              serverTimeMs: nowMs,
              actorId: meta.memberId,
              actorName: meta.name,
              reason: "sync"
            },
            meta
          );
          if (prevPlaying !== hb.playback.isPlaying) {
            broadcastWorldPresence(nowMs);
          }
        }
        return;
      }
      case "playback:seek": {
        const prevRoomSnap = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        if (prevRoomSnap && prevRoomSnap.hostId && prevRoomSnap.hostId !== meta.memberId) {
          sendJson(ws, { type: "error", message: "Only the host can seek or forward the video." });
          sendJson(ws, {
            type: "playback:state",
            playback: prevRoomSnap.playback,
            serverTimeMs: nowMs,
            actorId: prevRoomSnap.hostId,
            actorName: "Host",
            reason: "sync"
          });
          return;
        }
        const playback = roomManager.seekPlayback(meta.roomCode, event.positionSec, nowMs, meta.memberId);
        if (playback) {
          broadcast(meta.roomCode, {
            type: "playback:state",
            playback,
            serverTimeMs: nowMs,
            actorId: meta.memberId,
            actorName: meta.name,
            reason: "seek"
          });
        }
        return;
      }
      case "media:change": {
        const prevRoomSnap = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        if (prevRoomSnap && prevRoomSnap.hostId && prevRoomSnap.hostId !== meta.memberId) {
          sendJson(ws, { type: "error", message: "Only the host can change the movie or episode." });
          sendJson(ws, { type: "room:state", room: prevRoomSnap, serverTimeMs: nowMs });
          return;
        }
        const updated = roomManager.changeMedia(meta.roomCode, event.media, nowMs, meta.memberId);
        if (updated) {
          broadcast(meta.roomCode, {
            type: "media:updated",
            media: updated.media,
            playback: updated.playback,
            serverTimeMs: nowMs,
            actorName: meta.name
          });
          broadcastWorldPresence(nowMs);
        }
        return;
      }
      case "media:mirror": {
        const updated = roomManager.updateMirror(
          meta.roomCode,
          event.sourceIndex,
          event.useProxy,
          nowMs,
          meta.memberId
        );
        if (updated) {
          const snapshot = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
          if (snapshot) {
            broadcast(meta.roomCode, { type: "room:state", room: snapshot, serverTimeMs: nowMs });
          }
        }
        return;
      }
      case "subtitle:select": {
        if (roomManager.selectSubtitle(meta.roomCode, event.subtitleId, nowMs)) {
          broadcast(meta.roomCode, {
            type: "subtitle:updated",
            subtitleId: event.subtitleId,
            actorName: meta.name
          });
        }
        return;
      }
      case "chat:send": {
        const room = roomManager.getOrCreateRoom(meta.roomCode, nowMs);
        const text = String(event.text || "").trim().slice(0, 400);
        const id = String(event.id || "").slice(0, 80);
        if (!text || !id) return;
        const member = room.members.get(meta.memberId);
        const saved = roomManager.appendMessage(room, {
          id,
          senderId: meta.memberId,
          senderName: member?.name || meta.name,
          senderColor: member?.color || "#E5484D",
          senderAvatar: member?.avatar || meta.avatar || void 0,
          text,
          timestamp: nowMs,
          kind: "chat"
        });
        if (saved) {
          broadcast(meta.roomCode, { type: "chat:message", message: saved });
        }
        return;
      }
      case "reaction:send": {
        const emoji = String(event.emoji || "").slice(0, 8);
        if (!emoji) return;
        broadcast(meta.roomCode, {
          type: "reaction:burst",
          id: `${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          emoji,
          senderName: meta.name
        });
        return;
      }
      case "host:transfer": {
        const currentRoom = roomManager.getOrCreateRoom(meta.roomCode, nowMs);
        if (currentRoom.hostId !== meta.memberId) {
          sendJson(ws, { type: "error", message: "Only the current host can hand off host." });
          return;
        }
        const transferred = roomManager.transferHost(meta.roomCode, event.targetMemberId, nowMs);
        if (transferred) {
          broadcast(meta.roomCode, {
            type: "member:updated",
            members: Array.from(transferred.room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt),
            hostId: transferred.room.hostId,
            event: {
              kind: "host",
              memberId: transferred.hostMember.id,
              memberName: transferred.hostMember.name,
              hostId: transferred.room.hostId,
              hostName: transferred.hostMember.name
            }
          });
          if (transferred.hostSystemMsg) {
            broadcast(meta.roomCode, { type: "chat:message", message: transferred.hostSystemMsg });
          }
          broadcastWorldPresence(nowMs);
        }
        return;
      }
      case "room:settings": {
        const currentRoom = roomManager.getOrCreateRoom(meta.roomCode, nowMs);
        if (currentRoom.hostId !== meta.memberId) {
          sendJson(ws, {
            type: "error",
            message: "Only the current host can change room privacy or viewer limit."
          });
          return;
        }
        const updated = roomManager.updateSettings(
          meta.roomCode,
          meta.memberId,
          {
            isPublic: typeof event.isPublic === "boolean" ? event.isPublic : void 0,
            maxMembers: event.maxMembers !== void 0 ? event.maxMembers : void 0
          },
          nowMs
        );
        if (updated) {
          broadcast(meta.roomCode, {
            type: "room:settings:updated",
            settings: updated.settings,
            actorName: meta.name
          });
          if (updated.settingsSystemMsg) {
            broadcast(meta.roomCode, { type: "chat:message", message: updated.settingsSystemMsg });
          }
          broadcastWorldPresence(nowMs);
        }
        return;
      }
      case "leave": {
        const leftCode = meta.roomCode;
        const leftId = meta.memberId;
        const peers = roomSockets.get(leftCode);
        peers?.delete(meta);
        if (peers && peers.size === 0) {
          roomSockets.delete(leftCode);
        }
        meta.roomCode = "";
        finalizeMemberRemoval(leftCode, leftId, nowMs);
        return;
      }
      default:
        break;
    }
  });
  ws.on("close", () => {
    if (meta.isWorldClient) {
      worldSockets.delete(meta);
      broadcastWorldPresence();
    }
    if (!meta.roomCode || !meta.memberId) return;
    const closedCode = meta.roomCode;
    const closedMemberId = meta.memberId;
    const peers = roomSockets.get(closedCode);
    peers?.delete(meta);
    if (peers && peers.size === 0) {
      roomSockets.delete(closedCode);
    }
    const stillConnected = peers ? Array.from(peers).some((p) => p.memberId === closedMemberId && p.ws.readyState === WebSocket.OPEN) : false;
    if (!stillConnected) {
      clearDisconnectTimer(closedCode, closedMemberId);
      const timer = setTimeout(() => {
        pendingDisconnectTimers.delete(disconnectTimerKey(closedCode, closedMemberId));
        finalizeMemberRemoval(closedCode, closedMemberId);
      }, DISCONNECT_GRACE_MS);
      timer.unref?.();
      pendingDisconnectTimers.set(disconnectTimerKey(closedCode, closedMemberId), timer);
    }
  });
});
var heartbeat = setInterval(() => {
  const seen = /* @__PURE__ */ new Set();
  for (const peers of roomSockets.values()) {
    for (const peer of peers) seen.add(peer);
  }
  for (const peer of worldSockets) {
    seen.add(peer);
  }
  for (const peer of seen) {
    if (!peer.isAlive) {
      peer.missedPongs += 1;
      if (peer.missedPongs >= 3) {
        peer.ws.terminate();
        continue;
      }
    } else {
      peer.missedPongs = 0;
    }
    peer.isAlive = false;
    try {
      peer.ws.ping();
    } catch {
    }
  }
}, 15e3);
heartbeat.unref();
async function start() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path3.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/") || req.path === "/ws") {
        res.status(404).end();
        return;
      }
      const indexHtml = path3.join(distDir, "index.html");
      if (fs3.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build output missing.");
      }
    });
  }
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`SabayWatch server listening on http://localhost:${PORT}`);
  });
}
start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
