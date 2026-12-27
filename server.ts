import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';
import { MovieBoxService } from './server/moviebox';
import { isLiveTvId, LiveTvService } from './server/livetv';
import { RoomManager, WorldChatManager } from './server/rooms';
import { RewardsStore } from './server/rewards';
import { isAdminUsername } from './src/shared/rewards';
import {
  CUSTOM_ITEM_ID_RE,
  CustomCatalogStore,
  isValidCustomCategory,
  resolveCustomLinkMetadata,
} from './server/customCatalog';
import { resolveFacebookVideo, type ResolvedFacebookVideo } from './server/facebook';
import { resolvePornhubVideo, type ResolvedPornhubVideo } from './server/pornhub';
import {
  buildBilibiliMpdXml,
  fetchBilibiliPlayurl,
  resolveBilibiliVideo,
  selectBilibiliVideoAndAudio,
  type BilibiliIds,
  type BilibiliPlayurlPayload,
  type ResolvedBilibiliVideo,
} from './server/bilibili';
import {
  assertSafeExternalUrl,
  resolveDashProxySegmentUrl,
  rewriteDashManifest,
  rewriteHlsPlaylist,
} from './server/security';
import { srtToVtt } from './src/shared/subtitles';
import { normalizeRoomCode } from './src/shared/sync';
import { sanitizeAvatar } from './src/shared/avatars';
import { isBilibiliVideoUrl, isFacebookVideoUrl, isPornhubVideoUrl } from './src/shared/videoLinks';
import type { AppReloadAnnouncement, ChatMessage, ClientWsEvent, ServerWsEvent } from './src/shared/types';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '768kb' }));

const moviebox = new MovieBoxService();
const liveTv = new LiveTvService();
const roomManager = new RoomManager();
const worldChat = new WorldChatManager();
const rewardsStore = new RewardsStore();
const customCatalog = new CustomCatalogStore();

const FIREBASE_OWNER_EMAIL = 'kiroshiko70@gmail.com';
const firebaseWebApiKey = (() => {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    return typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
  } catch {
    return '';
  }
})();

async function verifyFirebaseOwnerIdToken(idToken: string): Promise<boolean> {
  const cleanToken = String(idToken || '').trim();
  const apiKey = (process.env.FIREBASE_WEB_API_KEY || firebaseWebApiKey).trim();
  if (!cleanToken || !apiKey) return false;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: cleanToken }),
      },
    );
    if (!resp.ok) return false;
    const json = (await resp.json()) as {
      users?: Array<{ email?: string; emailVerified?: boolean }>;
    };
    const account = Array.isArray(json.users) ? json.users[0] : undefined;
    return Boolean(
      account &&
        account.emailVerified === true &&
        String(account.email || '').trim().toLowerCase() === FIREBASE_OWNER_EMAIL,
    );
  } catch {
    return false;
  }
}

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return undefined;
  const match = header.match(/^Bearer\s+([a-fA-F0-9]{32,128})$/);
  return match ? match[1] : undefined;
}

// Clean up empty rooms periodically
setInterval(() => roomManager.pruneEmptyRooms(), 5 * 60_000).unref();

async function fetchWithSafeRedirects(
  initialUrl: string,
  headers: Record<string, string>,
  timeoutMs = 15_000,
  maxRedirects = 4,
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return { response, finalUrl: currentUrl };
        currentUrl = new URL(location, currentUrl).toString();
        await response.body?.cancel().catch(() => {});
        continue;
      }
      return { response, finalUrl: currentUrl };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Too many redirects from upstream host.');
}

// --- API Routes ---

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    activeHost: new URL(moviebox.getActiveHost()).hostname,
    mirrorCount: moviebox.getHostCount(),
  });
});

app.get('/api/catalog/feed', async (req: Request, res: Response) => {
  try {
    const category = String(req.query.category || 'trending').toLowerCase();
    const page = Math.max(1, Number(req.query.page) || 1);
    const allowed = [
      'trending',
      'movie',
      'tv',
      'livetv',
      'kdrama',
      'anime',
      'action',
      'horror',
      'comedy',
      'romance',
      'top',
      'aireels',
      'porn',
      'pornai',
      'all',
    ];
    const safeCat = allowed.includes(category) ? category : 'trending';
    if (safeCat === 'porn' || safeCat === 'pornai') {
      const customItems = page === 1 ? customCatalog.list(safeCat) : [];
      res.json({
        ok: true,
        items: customItems,
        hasMore: false,
        page,
        category: safeCat,
        host: 'custom',
      });
      return;
    }
    if (safeCat === 'livetv') {
      const liveTvItems = page === 1 ? await liveTv.getPhChannels() : [];
      const customItems = page === 1 ? customCatalog.list('livetv') : [];
      const prefixItems = [...customItems, ...liveTvItems];
      res.json({
        ok: true,
        items: prefixItems,
        hasMore: false,
        page,
        category: 'livetv',
        host: 'livetv',
      });
      return;
    }

    const [data, liveTvItems] = await Promise.all([
      moviebox.getFeed(safeCat, page),
      safeCat === 'tv' && page === 1
        ? liveTv.getPhChannels().catch(() => [])
        : Promise.resolve([]),
    ]);
    if (page === 1) {
      const customItems = customCatalog.list(safeCat);
      if (customItems.length > 0 || liveTvItems.length > 0) {
        const prefixItems = [...customItems, ...liveTvItems];
        const seen = new Set(prefixItems.map((c) => c.id));
        const mergedItems = [
          ...prefixItems,
          ...data.items.filter((item) => !seen.has(item.id)),
        ];
        res.json({ ok: true, ...data, items: mergedItems });
        return;
      }
    }
    res.json({ ok: true, ...data });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to load catalog right now.',
      items: [],
    });
  }
});

app.get('/api/catalog/livetv', async (_req: Request, res: Response) => {
  try {
    const directory = await liveTv.getPhChannelDirectory();
    res.json({
      ok: true,
      items: directory.items,
      channels: directory.channels,
      source: 'DizonPHTVplaylist+IPTV-Pilipinas+Cable/Anime',
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to load Live TV channels right now.',
      items: [],
      channels: [],
    });
  }
});

app.get('/api/catalog/livetv/health', async (_req: Request, res: Response) => {
  try {
    const checked = await liveTv.probeAllChannelsHealth();
    res.json({
      ok: true,
      items: checked.items,
      channels: checked.channels,
      checkedAtMs: checked.checkedAtMs,
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to check Live TV channel health right now.',
      items: [],
      channels: [],
    });
  }
});

app.get('/api/catalog/custom', (req: Request, res: Response) => {
  const category = String(req.query.category || '').trim().toLowerCase();
  const items = category ? customCatalog.list(category) : customCatalog.list();
  res.json({ ok: true, items });
});

app.post('/api/catalog/custom/preview', async (req: Request, res: Response) => {
  try {
    const videoUrl = String(req.body?.videoUrl || '').trim();
    if (!videoUrl) {
      res.status(400).json({ ok: false, error: 'Please paste a video link first.' });
      return;
    }
    await assertSafeExternalUrl(videoUrl);
    const preview = await resolveCustomLinkMetadata(videoUrl, fetchWithSafeRedirects);
    res.json({ ok: true, ...preview });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not inspect this link.',
    });
  }
});

app.post('/api/catalog/custom', async (req: Request, res: Response) => {
  try {
    const videoUrl = String(req.body?.videoUrl || '').trim();
    const category = String(req.body?.category || '').trim().toLowerCase();
    const rawTitle = String(req.body?.title || '').trim();
    const subtitleUrl = String(req.body?.subtitleUrl || '').trim();
    const addedByName = String(req.body?.addedByName || '').trim().slice(0, 40);
    let bannerUrl = String(req.body?.bannerUrl || '').trim();
    let title = rawTitle;

    if (!category || !isValidCustomCategory(category)) {
      res.status(400).json({
        ok: false,
        error: 'Please select which catalog to save this link to first.',
      });
      return;
    }

    if (!videoUrl) {
      res.status(400).json({ ok: false, error: 'Please paste a valid http:// or https:// video link.' });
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
      addedByName: addedByName || undefined,
    });
    res.status(201).json({ ok: true, item });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not save this link to catalog.',
    });
  }
});

app.delete('/api/catalog/custom/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  if (!CUSTOM_ITEM_ID_RE.test(id)) {
    res.status(400).json({ ok: false, error: 'Invalid saved link ID.' });
    return;
  }
  try {
    const removed = await customCatalog.remove(id);
    if (!removed) {
      res.status(404).json({ ok: false, error: 'Saved link not found.' });
      return;
    }
    res.json({ ok: true, removed: true });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not remove saved link.',
    });
  }
});

app.get('/api/catalog/search', async (req: Request, res: Response) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 120);
    const rawTypeStr = String(req.query.type || '0').trim().toLowerCase();
    if (rawTypeStr === 'livetv') {
      const liveMatches = q
        ? await liveTv.searchPhChannels(q).catch(() => [])
        : await liveTv.getPhChannels().catch(() => []);
      res.json({
        ok: true,
        items: liveMatches,
        hasMore: false,
        totalCount: liveMatches.length,
        host: 'livetv',
      });
      return;
    }

    if (!q && rawTypeStr !== 'hentai' && rawTypeStr !== 'porn') {
      res.json({
        ok: true,
        items: [],
        hasMore: false,
        totalCount: 0,
        host: new URL(moviebox.getActiveHost()).hostname,
      });
      return;
    }
    const page = Math.min(50, Math.max(1, Number(req.query.page) || 1));
    const adultFilter =
      rawTypeStr === 'hentai' ? 'hentai' : rawTypeStr === 'porn' ? 'porn' : 'all';
    const rawType = Number(rawTypeStr || 0);
    const subjectType =
      adultFilter !== 'all' ? 0 : rawType === 1 || rawType === 2 || rawType === 7 ? rawType : 0;
    const [data, liveMatches] = await Promise.all([
      moviebox.search(q, page, subjectType, adultFilter),
      adultFilter === 'all' && page === 1 && (subjectType === 0 || subjectType === 2)
        ? liveTv.searchPhChannels(q).catch(() => [])
        : Promise.resolve([]),
    ]);
    if (liveMatches.length > 0) {
      const seen = new Set(liveMatches.map((m) => m.id));
      const merged = [...liveMatches, ...data.items.filter((m) => !seen.has(m.id))];
      res.json({
        ok: true,
        ...data,
        items: merged,
        totalCount: (data.totalCount || data.items.length) + liveMatches.length,
      });
      return;
    }
    res.json({ ok: true, ...data });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Search is temporarily unavailable.',
      items: [],
    });
  }
});

app.get('/api/catalog/search-rank', async (_req: Request, res: Response) => {
  try {
    const data = await moviebox.getSearchRank();
    res.json({ ok: true, ...data });
  } catch {
    res.json({ ok: true, items: [] });
  }
});

const DISCOVER_CACHE_TTL_MS = 5 * 60_000;
let discoverCache: {
  expiresAt: number;
  payload: Record<string, unknown>;
} | null = null;

app.get('/api/catalog/discover', async (_req: Request, res: Response) => {
  const now = Date.now();
  if (discoverCache && discoverCache.expiresAt > now) {
    res.json(discoverCache.payload);
    return;
  }

  try {
    const [rankRes, trendRes, movieRes, tvRes, animeRes, kdramaRes, liveRes] = await Promise.allSettled([
      moviebox.getSearchRank(),
      moviebox.getFeed('trending', 1),
      moviebox.getFeed('movie', 1),
      moviebox.getFeed('tv', 1),
      moviebox.getFeed('anime', 1),
      moviebox.getFeed('kdrama', 1),
      liveTv.getPhChannels(),
    ]);

    const rankItems = rankRes.status === 'fulfilled' ? rankRes.value.items : [];
    const trendFeedItems = trendRes.status === 'fulfilled' ? trendRes.value.items : [];
    const trending = (rankItems.length > 0 ? rankItems : trendFeedItems).slice(0, 18);

    const payload = {
      ok: true,
      trending,
      movies: movieRes.status === 'fulfilled' ? movieRes.value.items.slice(0, 18) : [],
      series: tvRes.status === 'fulfilled' ? tvRes.value.items.slice(0, 18) : [],
      anime: animeRes.status === 'fulfilled' ? animeRes.value.items.slice(0, 18) : [],
      kdrama: kdramaRes.status === 'fulfilled' ? kdramaRes.value.items.slice(0, 18) : [],
      livetv: liveRes.status === 'fulfilled' ? liveRes.value.slice(0, 18) : [],
    };
    discoverCache = {
      expiresAt: now + DISCOVER_CACHE_TTL_MS,
      payload,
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
      livetv: [],
    });
  }
});

app.get('/api/catalog/detail/:id', async (req: Request, res: Response) => {
  try {
    const subjectId = String(req.params.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(subjectId)) {
      res.status(400).json({ ok: false, error: 'Invalid title ID.' });
      return;
    }
    const detail = isLiveTvId(subjectId)
      ? await liveTv.getDetail(subjectId)
      : await moviebox.getDetail(subjectId);
    res.json({ ok: true, detail });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not load title details.',
    });
  }
});

app.get('/api/catalog/stream/:id', async (req: Request, res: Response) => {
  try {
    const subjectId = String(req.params.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(subjectId)) {
      res.status(400).json({ ok: false, error: 'Invalid title ID.' });
      return;
    }
    const season = Math.max(1, Number(req.query.se) || 1);
    const episode = Math.max(1, Number(req.query.ep) || 1);
    const bundle = isLiveTvId(subjectId)
      ? await liveTv.getStreamBundle(subjectId)
      : await moviebox.getStreamBundle(subjectId, season, episode);
    res.json({ ok: true, bundle });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not resolve video mirrors.',
    });
  }
});

app.get('/api/subtitles/search', async (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim().slice(0, 120);
  if (!q) {
    res.json({ ok: true, subtitles: [] });
    return;
  }
  const subtitles = await moviebox.searchSubtitles(q);
  res.json({ ok: true, subtitles });
});

app.post('/api/rooms', (req: Request, res: Response) => {
  const requested = typeof req.body?.code === 'string' ? normalizeRoomCode(req.body.code) : '';
  const code = requested.length >= 4 ? requested : roomManager.createRoomCode();
  roomManager.getOrCreateRoom(code);
  res.json({ ok: true, code });
});

app.get('/api/rooms/:code', (req: Request, res: Response) => {
  const info = roomManager.getPublicRoomInfo(String(req.params.code || ''));
  res.json({ ok: true, ...info });
});

app.get('/api/world/state', (_req: Request, res: Response) => {
  const nowMs = Date.now();
  const snapshot = getWorldPresence(nowMs);
  res.json({
    ok: true,
    onlineUsers: snapshot.onlineUsers,
    liveRooms: snapshot.liveRooms,
    messages: worldChat.getMessages(),
    serverTimeMs: nowMs,
  });
});

// --- Watch-to-Earn & GCash Payout Queue Routes ---

app.get('/api/rewards/config', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    config: rewardsStore.getConfig(),
    gcashReceive: rewardsStore.getGcashReceive(),
    adminRegistered: rewardsStore.isAdminRegistered(),
  });
});

app.post('/api/rewards/auth/register', async (req: Request, res: Response) => {
  try {
    const username = String(req.body?.username || '');
    const password = String(req.body?.password || '');

    if (isAdminUsername(username)) {
      if (rewardsStore.isAdminRegistered()) {
        res.status(400).json({ ok: false, error: 'That username is unavailable.' });
        return;
      }
      const setupSecret = (process.env.ADMIN_SETUP_SECRET || '').trim();
      const providedSecret =
        typeof req.body?.adminSecret === 'string' ? req.body.adminSecret.trim() : '';
      const firebaseIdToken =
        typeof req.body?.firebaseIdToken === 'string' ? req.body.firebaseIdToken.trim() : '';
      const secretOk = Boolean(setupSecret && providedSecret && providedSecret === setupSecret);
      const googleOwnerOk = firebaseIdToken
        ? await verifyFirebaseOwnerIdToken(firebaseIdToken)
        : false;
      if (!secretOk && !googleOwnerOk) {
        res.status(403).json({
          ok: false,
          error: 'That username is reserved and cannot be registered publicly.',
        });
        return;
      }
    }

    const result = await rewardsStore.registerUser(username, password);
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Registration failed.',
    });
  }
});

app.post('/api/rewards/auth/login', async (req: Request, res: Response) => {
  try {
    const username = String(req.body?.username || '');
    const password = String(req.body?.password || '');
    const result = await rewardsStore.loginUser(username, password);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid username or password.',
    });
  }
});

app.post('/api/rewards/auth/logout', async (req: Request, res: Response) => {
  await rewardsStore.logoutSession(extractBearerToken(req));
  res.json({ ok: true });
});

app.get('/api/rewards/me', (req: Request, res: Response) => {
  const user = rewardsStore.getUserFromToken(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ ok: false, error: 'Sign in required.' });
    return;
  }
  res.json({
    ok: true,
    user: rewardsStore.getUserSummary(user.id),
    withdrawals: rewardsStore.getUserWithdrawals(user.id),
    earnLogs: rewardsStore.getUserEarnLogs(user.id),
    config: rewardsStore.getConfig(),
    gcashReceive: rewardsStore.getGcashReceive(),
  });
});

app.post('/api/rewards/heartbeat', async (req: Request, res: Response) => {
  const user = rewardsStore.getUserFromToken(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ ok: false, error: 'Sign in required.' });
    return;
  }
  try {
    const result = await rewardsStore.recordWatchHeartbeat(user.id, {
      mediaId: String(req.body?.mediaId || ''),
      mediaTitle: String(req.body?.mediaTitle || ''),
      isPlaying: Boolean(req.body?.isPlaying),
      positionSec: Number(req.body?.positionSec),
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Heartbeat rejected.',
    });
  }
});

app.post('/api/rewards/withdraw', async (req: Request, res: Response) => {
  const user = rewardsStore.getUserFromToken(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ ok: false, error: 'Sign in required.' });
    return;
  }
  try {
    const result = await rewardsStore.requestWithdrawal(user.id, {
      amountPhp: Number(req.body?.amountPhp),
      gcashNumber: String(req.body?.gcashNumber || ''),
      gcashName: String(req.body?.gcashName || ''),
    });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Withdrawal request failed.',
    });
  }
});

// Admin Routes — strictly locked to the unique registered "kiro" account

function requireKiroAdmin(req: Request, res: Response): boolean {
  const token = extractBearerToken(req);
  const user = rewardsStore.getUserFromToken(token);
  if (!user) {
    res.status(401).json({ ok: false, error: 'Sign in as kiro to access the Admin Panel.' });
    return false;
  }
  if (!rewardsStore.isAdminToken(token)) {
    res.status(403).json({ ok: false, error: 'Only kiro can access the Admin Panel.' });
    return false;
  }
  return true;
}

app.get('/api/rewards/admin/overview', (req: Request, res: Response) => {
  if (!requireKiroAdmin(req, res)) return;
  res.json({
    ok: true,
    overview: rewardsStore.getAdminOverview(),
    withdrawals: rewardsStore.getAllWithdrawals(),
    incomeLogs: rewardsStore.getIncomeLogs(),
    gcashReceive: rewardsStore.getGcashReceive(),
  });
});

app.post('/api/rewards/admin/gcash-receive', async (req: Request, res: Response) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const gcashReceive = await rewardsStore.updateGcashReceive({
      gcashNumber: req.body?.gcashNumber,
      gcashName: req.body?.gcashName,
      entranceFeePhp: req.body?.entranceFeePhp,
      supportNote: req.body?.supportNote,
      qrImageDataUrl: req.body?.qrImageDataUrl,
    });
    res.json({ ok: true, gcashReceive });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not update GCash details.',
    });
  }
});

app.post('/api/rewards/admin/income', async (req: Request, res: Response) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const entry = await rewardsStore.addIncomeLog({
      amountPhp: Number(req.body?.amountPhp),
      source: String(req.body?.source || ''),
      referenceCode:
        typeof req.body?.referenceCode === 'string' ? req.body.referenceCode : undefined,
      note: typeof req.body?.note === 'string' ? req.body.note : undefined,
    });
    res.status(201).json({
      ok: true,
      entry,
      overview: rewardsStore.getAdminOverview(),
      incomeLogs: rewardsStore.getIncomeLogs(),
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not log income entry.',
    });
  }
});

app.delete('/api/rewards/admin/income/:id', async (req: Request, res: Response) => {
  if (!requireKiroAdmin(req, res)) return;
  const id = String(req.params.id || '').trim();
  const removed = await rewardsStore.deleteIncomeLog(id);
  if (!removed) {
    res.status(404).json({ ok: false, error: 'Income entry not found.' });
    return;
  }
  res.json({
    ok: true,
    overview: rewardsStore.getAdminOverview(),
    incomeLogs: rewardsStore.getIncomeLogs(),
  });
});

app.post('/api/rewards/admin/config', async (req: Request, res: Response) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const config = await rewardsStore.updateConfig({
      earnCentavosPerMinute: req.body?.earnCentavosPerMinute,
      dailyEarnCapCentavos: req.body?.dailyEarnCapCentavos,
      minWithdrawPhp: req.body?.minWithdrawPhp,
      maxWithdrawPhp: req.body?.maxWithdrawPhp,
      withdrawalTiersPhp: req.body?.withdrawalTiersPhp,
      fundingNotice: req.body?.fundingNotice,
    });
    res.json({ ok: true, config });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not update rewards config.',
    });
  }
});

app.post('/api/rewards/admin/withdrawals/:id/pay-manual', async (req: Request, res: Response) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const id = String(req.params.id || '').trim();
    const referenceCode = typeof req.body?.referenceCode === 'string' ? req.body.referenceCode : '';
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : '';
    const withdrawal = await rewardsStore.markWithdrawalManualPaid(id, referenceCode, adminNote);
    res.json({ ok: true, withdrawal });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not mark payout as paid.',
    });
  }
});

app.post('/api/rewards/admin/withdrawals/:id/reject', async (req: Request, res: Response) => {
  if (!requireKiroAdmin(req, res)) return;
  try {
    const id = String(req.params.id || '').trim();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const withdrawal = await rewardsStore.rejectAndRefundWithdrawal(id, reason);
    res.json({ ok: true, withdrawal });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not reject withdrawal.',
    });
  }
});

app.post('/api/rewards/admin/force-refresh', (req: Request, res: Response) => {
  if (!requireKiroAdmin(req, res)) return;
  const rawReloadId = typeof req.body?.reloadId === 'string' ? req.body.reloadId.trim() : '';
  const reloadId = /^reload-[a-zA-Z0-9_-]{4,56}$/.test(rawReloadId)
    ? rawReloadId
    : `reload-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const rawMessage = typeof req.body?.message === 'string' ? req.body.message.replace(/\s+/g, ' ').trim() : '';
  const message =
    rawMessage.slice(0, 280) ||
    'May bagong update at fixes para mas smooth at better experience ang panonood. Magre-reload ang app saglit.';
  const rawDelay = Number(req.body?.delaySec);
  const delaySec = Number.isFinite(rawDelay) ? Math.max(0, Math.min(15, Math.round(rawDelay))) : 5;
  const senderMemberId =
    typeof req.body?.senderMemberId === 'string'
      ? req.body.senderMemberId.trim().slice(0, 64)
      : undefined;

  const reload: AppReloadAnnouncement = {
    reloadId,
    message,
    delaySec,
    senderMemberId: senderMemberId || undefined,
    announcedBy: 'kiro',
    issuedAtMs: Date.now(),
  };

  const notifiedClients = broadcastAppReload(reload);
  res.json({ ok: true, reload, notifiedClients });
});

const POSTER_CACHE_MAX = 400;
const POSTER_CACHE_TTL_MS = 30 * 60_000;
const posterCache = new Map<string, { buf: Buffer; contentType: string; expiresAt: number }>();

function buildOptimizedPosterUrl(rawUrl: string, width: number): string {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.hostname.toLowerCase() === 'pbcdn.aoneroom.com' &&
      !parsed.searchParams.has('x-oss-process') &&
      /\.(jpe?g|png|webp)$/i.test(parsed.pathname)
    ) {
      parsed.searchParams.set('x-oss-process', `image/resize,w_${width}/format,webp`);
      return parsed.toString();
    }
  } catch {
    // ignore malformed URLs; fetchWithSafeRedirects handles validation
  }
  return rawUrl;
}

// Safe image proxy so mobile browsers never get broken hotlink-blocked posters or multi-MB textures
app.get('/api/poster-proxy', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.u || '');
  const reqW = Number(req.query.w);
  const targetWidth = Number.isFinite(reqW) && reqW >= 500 ? 720 : 360;
  const cacheKey = `${rawUrl}::w${targetWidth}`;
  const now = Date.now();
  const cached = posterCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    posterCache.delete(cacheKey);
    posterCache.set(cacheKey, cached);
    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.send(cached.buf);
    return;
  }

  try {
    const optimizedUrl = buildOptimizedPosterUrl(rawUrl, targetWidth);
    const reqHeaders = {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    };
    let { response, finalUrl } = await fetchWithSafeRedirects(optimizedUrl, reqHeaders, 8_000);
    if (!response.ok && optimizedUrl !== rawUrl) {
      await response.body?.cancel().catch(() => {});
      ({ response, finalUrl } = await fetchWithSafeRedirects(rawUrl, reqHeaders, 8_000));
    }

    if (!response.ok || /imgur\.com\/removed\b/i.test(finalUrl)) {
      await response.body?.cancel().catch(() => {});
      res.status(404).end();
      return;
    }

    const buf = Buffer.from(await response.arrayBuffer());
    let contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
      if (buf.length >= 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        contentType = 'image/jpeg';
      } else if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        contentType = 'image/png';
      } else if (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      ) {
        contentType = 'image/webp';
      } else if (buf.length >= 6 && buf.subarray(0, 4).toString('ascii') === 'GIF8') {
        contentType = 'image/gif';
      } else if (
        buf.length >= 12 &&
        buf.subarray(4, 8).toString('ascii') === 'ftyp' &&
        (buf.subarray(8, 12).toString('ascii') === 'avif' ||
          buf.subarray(8, 12).toString('ascii') === 'avis')
      ) {
        contentType = 'image/avif';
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

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.send(buf);
  } catch {
    res.status(404).end();
  }
});

function decodeSubtitleBuffer(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

// Safe subtitle proxy converting SRT/VTT into valid UTF-8 WebVTT with CORS enabled
app.get('/api/sub-proxy', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.u || '');
  try {
    const { response } = await fetchWithSafeRedirects(
      rawUrl,
      {
        'User-Agent': 'ExoPlayerLib/2.18.7',
        Accept: 'text/vtt,text/plain,*/*',
      },
      10_000,
    );

    if (!response.ok) {
      res.status(response.status).send('Subtitle unavailable');
      return;
    }

    const rawBuf = Buffer.from(await response.arrayBuffer());
    if (rawBuf.length > 5 * 1024 * 1024) {
      res.status(413).send('Subtitle file too large');
      return;
    }
    const isGzip = rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b;
    const rawText = decodeSubtitleBuffer(isGzip ? zlib.gunzipSync(rawBuf) : rawBuf);
    const vtt = srtToVtt(rawText);
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(vtt);
  } catch {
    res.status(502).send('Failed to load subtitle track');
  }
});

const VIDEO_RESOLVE_CACHE_TTL_MS = 5 * 60_000;
const fbResolveCache = new Map<string, { data: ResolvedFacebookVideo; expiresAt: number }>();
const phResolveCache = new Map<string, { data: ResolvedPornhubVideo; expiresAt: number }>();
const biliResolveCache = new Map<string, { data: ResolvedBilibiliVideo; expiresAt: number }>();
const biliPlayurlCache = new Map<string, { data: BilibiliPlayurlPayload; expiresAt: number }>();

function biliCacheKey(ids: BilibiliIds): string {
  return ids.aid ? `aid:${ids.aid}` : `ep:${ids.epId || ''}`;
}

async function getCachedBilibiliPlayurl(ids: BilibiliIds): Promise<BilibiliPlayurlPayload> {
  const key = biliCacheKey(ids);
  const now = Date.now();
  const cached = biliPlayurlCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }
  const data = await fetchBilibiliPlayurl(ids);
  const expireAtMs = Number(data.expire_at || 0) * 1000;
  const maxTtl = expireAtMs > now + 15_000 ? Math.min(VIDEO_RESOLVE_CACHE_TTL_MS, expireAtMs - now - 10_000) : VIDEO_RESOLVE_CACHE_TTL_MS;
  if (biliPlayurlCache.size > 100) biliPlayurlCache.clear();
  biliPlayurlCache.set(key, { data, expiresAt: now + Math.max(15_000, maxTtl) });
  return data;
}

function parseBilibiliQueryIds(req: Request): BilibiliIds | null {
  const aid = typeof req.query.aid === 'string' ? req.query.aid.trim() : '';
  const epId = typeof req.query.ep_id === 'string' ? req.query.ep_id.trim() : '';
  if (aid && /^\d{4,24}$/.test(aid)) return { aid };
  if (epId && /^\d{2,24}$/.test(epId)) return { epId };
  return null;
}

app.get('/api/video/resolve', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const isFb = isFacebookVideoUrl(rawUrl);
  const isBili = !isFb && isBilibiliVideoUrl(rawUrl);
  const isPh = !isFb && !isBili && isPornhubVideoUrl(rawUrl);

  if (!isFb && !isBili && !isPh) {
    res.status(400).json({
      ok: false,
      error:
        'Unsupported link. Paste a direct .mp4/.m3u8 URL, a public Facebook link, a Bilibili (bili.im / bilibili.tv) link, or a Pornhub link.',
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
      const msg = err instanceof Error ? err.message : 'Could not resolve Facebook video.';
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
      const msg = err instanceof Error ? err.message : 'Could not resolve Pornhub video.';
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
    const expireAtMs = Number(playurl.expire_at || 0) * 1000;
    const ttl =
      expireAtMs > now + 15_000
        ? Math.min(VIDEO_RESOLVE_CACHE_TTL_MS, expireAtMs - now - 10_000)
        : VIDEO_RESOLVE_CACHE_TTL_MS;
    if (biliResolveCache.size > 100) biliResolveCache.clear();
    if (biliPlayurlCache.size > 100) biliPlayurlCache.clear();
    biliResolveCache.set(rawUrl, { data: resolved, expiresAt: now + Math.max(15_000, ttl) });
    biliPlayurlCache.set(biliCacheKey(resolved.ids), { data: playurl, expiresAt: now + Math.max(15_000, ttl) });
    res.json({ ok: true, ...resolved, cached: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not resolve Bilibili video.';
    res.status(502).json({ ok: false, error: msg });
  }
});

app.get('/api/bilibili/stream.mpd', async (req: Request, res: Response) => {
  const ids = parseBilibiliQueryIds(req);
  if (!ids) {
    res.status(400).send('Invalid Bilibili video or episode ID.');
    return;
  }
  const qnParam = Number(req.query.qn);
  const targetQn = Number.isFinite(qnParam) && qnParam > 0 ? Math.floor(qnParam) : undefined;

  try {
    const playurl = await getCachedBilibiliPlayurl(ids);
    const xml = buildBilibiliMpdXml(playurl, targetQn);
    res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(xml);
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : 'Could not generate Bilibili DASH manifest.');
  }
});

app.get('/api/bilibili/compat', async (req: Request, res: Response) => {
  const ids = parseBilibiliQueryIds(req);
  if (!ids) {
    res.status(400).json({ ok: false, error: 'Invalid Bilibili video or episode ID.' });
    return;
  }
  const qnParam = Number(req.query.qn);
  const targetQn = Number.isFinite(qnParam) && qnParam > 0 ? Math.floor(qnParam) : undefined;
  const rawStart = Number(req.query.ss) || 0;
  const startSec = Number.isFinite(rawStart)
    ? Math.max(0, Math.min(8 * 3600, Math.round(rawStart * 100) / 100))
    : 0;
  const windowSec = Math.max(30, Math.min(360, Math.floor(Number(req.query.dur) || 300)));

  try {
    const playurl = await getCachedBilibiliPlayurl(ids);
    const selected = selectBilibiliVideoAndAudio(playurl, targetQn);
    const safeVideoUrl = await assertSafeExternalUrl(selected.videoUrl);
    const safeAudioUrl = selected.audioUrl ? await assertSafeExternalUrl(selected.audioUrl) : null;

    const { spawn } = await import('node:child_process');
    const biliHeaders =
      'Referer: https://www.bilibili.tv/\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36\r\n';

    const args: string[] = ['-loglevel', 'error'];
    const addInputArgs = (urlStr: string) => {
      args.push(
        '-reconnect', '1',
        '-reconnect_streamed', '1',
        '-reconnect_on_network_error', '1',
        '-reconnect_delay_max', '2',
        '-rw_timeout', '15000000',
        '-headers', biliHeaders,
      );
      if (startSec > 0) {
        args.push('-ss', startSec.toFixed(2));
      }
      args.push('-i', urlStr);
    };

    addInputArgs(safeVideoUrl.toString());
    if (safeAudioUrl) {
      addInputArgs(safeAudioUrl.toString());
    }

    args.push('-t', String(windowSec), '-map', '0:v:0');
    if (safeAudioUrl) {
      args.push('-map', '1:a:0?');
    } else {
      args.push('-map', '0:a:0?');
    }

    if (selected.isHevc) {
      args.push(
        '-vf', "scale='min(720,iw)':-2",
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-profile:v', 'main',
        '-crf', '26',
        '-pix_fmt', 'yuv420p',
      );
    } else {
      args.push('-c:v', 'copy');
    }

    args.push(
      '-c:a', safeAudioUrl ? 'copy' : 'aac',
      '-avoid_negative_ts', 'make_zero',
      '-movflags', 'empty_moov+default_base_moof',
      '-frag_duration', '1000000',
      '-f', 'mp4',
      'pipe:1',
    );

    const ff = spawn('ffmpeg', args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let closed = false;
    let firstChunkSent = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        ff.kill('SIGKILL');
      } catch {
        // already exited
      }
    };

    res.on('close', () => {
      if (!res.writableEnded) cleanup();
    });

    ff.stdout.on('data', (chunk: Buffer) => {
      if (closed) return;
      if (!firstChunkSent) {
        firstChunkSent = true;
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Accel-Buffering', 'no');
      }
      if (!res.write(chunk)) {
        ff.stdout.pause();
        res.once('drain', () => {
          if (!closed) ff.stdout.resume();
        });
      }
    });

    ff.stdout.on('end', () => {
      if (!closed && !res.writableEnded) {
        if (!firstChunkSent) {
          res.status(502).json({ ok: false, error: 'Bilibili stream produced no data.' });
        } else {
          res.end();
        }
      }
    });

    ff.on('error', () => {
      cleanup();
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: 'Bilibili muxer unavailable.' });
      } else {
        res.end();
      }
    });

    ff.on('close', () => {
      if (!firstChunkSent && !res.headersSent) {
        res.status(502).json({ ok: false, error: 'Unable to mux this Bilibili stream.' });
      }
    });
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not load Bilibili stream.',
      });
    }
  }
});

// Safe media proxy supporting Range requests, signCookie headers, HLS playlists, and DASH MPD rewriting
app.get('/api/media-proxy', async (req: Request, res: Response) => {
  const baseParam = typeof req.query.base === 'string' ? req.query.base : '';
  const segParam = typeof req.query.seg === 'string' ? req.query.seg : '';
  let rawUrl = String(req.query.u || '');
  const cookieHeader = typeof req.query.c === 'string' ? req.query.c.slice(0, 2048) : '';
  const refererHeader = typeof req.query.r === 'string' ? req.query.r.slice(0, 512) : '';

  try {
    if (baseParam && segParam) {
      rawUrl = resolveDashProxySegmentUrl(baseParam, segParam);
    }
    const target = await assertSafeExternalUrl(rawUrl);
    const hostLower = target.hostname.toLowerCase();
    const isMovieBoxCdn =
      hostLower.includes('hakunaymatata.com') || hostLower.includes('aoneroom.com');
    const isZteOtt =
      target.port === '6610' || rawUrl.includes('live_hls.zte.com');
    const isFbCdn = hostLower.endsWith('.fbcdn.net') || hostLower.endsWith('.facebook.com');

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
      validReferer &&
        /(^|\.)(aoneroom\.com|inmoviebox\.com)$/i.test(validReferer.hostname),
    );
    const forwardReferer =
      validReferer && (!isMovieBoxCdn || !isInternalMobileApiReferer)
        ? validReferer.toString()
        : '';

    const headers: Record<string, string> = {
      'User-Agent':
        (isMovieBoxCdn || isZteOtt) && !forwardReferer
          ? 'ExoPlayerLib/2.18.7'
          : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: '*/*',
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
    if (typeof range === 'string') {
      const m = range.match(/^bytes=(\d+)-(\d*)$/i);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Number(m[2]) : start + MAX_PROXY_CHUNK_BYTES - 1;
        const clampedEnd = Math.min(end, start + MAX_PROXY_CHUNK_BYTES - 1);
        headers.Range = `bytes=${start}-${Math.max(start, clampedEnd)}`;
      } else if (/^bytes=\d*-\d*$/i.test(range)) {
        headers.Range = range;
      }
    }

    const { response, finalUrl } = await fetchWithSafeRedirects(rawUrl, headers, 20_000);
    const rawContentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const cleanPath = (() => {
      try {
        return new URL(finalUrl).pathname.toLowerCase();
      } catch {
        return finalUrl.toLowerCase();
      }
    })();
    const isHls =
      cleanPath.endsWith('.m3u8') ||
      rawContentType.includes('mpegurl');
    const isDash =
      cleanPath.endsWith('.mpd') ||
      rawContentType.includes('dash+xml');
    const contentType =
      !rawContentType || rawContentType === 'application/octet-stream'
        ? cleanPath.endsWith('.webm')
          ? 'video/webm'
          : cleanPath.endsWith('.ts')
            ? 'video/mp2t'
            : cleanPath.endsWith('.mp4') || cleanPath.endsWith('.m4v') || cleanPath.endsWith('.m4s')
              ? 'video/mp4'
              : 'application/octet-stream'
        : rawContentType;

    if (!response.ok && response.status !== 206) {
      res.status(response.status).end();
      return;
    }

    if (isHls) {
      const playlist = await response.text();
      const rewritten = rewriteHlsPlaylist(playlist, finalUrl, {
        cookie: cookieHeader || undefined,
        referer: forwardReferer || undefined,
      });
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(rewritten);
      return;
    }

    if (isDash) {
      const manifestXml = await response.text();
      const rewritten = rewriteDashManifest(manifestXml, finalUrl, {
        cookie: cookieHeader || undefined,
        referer: forwardReferer || undefined,
      });
      res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(rewritten);
      return;
    }

    res.status(response.status);
    res.setHeader('Content-Type', contentType);
    const acceptRanges = response.headers.get('accept-ranges');
    const contentLength = response.headers.get('content-length');
    const contentRange = response.headers.get('content-range');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const isCacheableSegment =
      cleanPath.endsWith('.ts') ||
      cleanPath.endsWith('.m4s') ||
      cleanPath.endsWith('.mp4') ||
      cleanPath.endsWith('.m4v') ||
      cleanPath.endsWith('.webm');
    res.setHeader('Cache-Control', isCacheableSegment ? 'private, max-age=120' : 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');

    if (!response.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(response.body as any);
    res.on('close', () => {
      if (!res.writableEnded) {
        nodeStream.destroy();
      }
    });
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502);
      res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Stream mirror failed.',
      });
    } else {
      res.end();
    }
  }
});

// Compatibility transcoder for HEVC/H.265 and DASH (.mpd) streams using FFmpeg -> mobile-friendly H.264 MP4
app.get('/api/play-compat', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.u || '');
  const cookieHeader = typeof req.query.c === 'string' ? req.query.c.slice(0, 2048) : '';
  const refererHeader = typeof req.query.r === 'string' ? req.query.r.slice(0, 512) : '';
  const isLive = req.query.live === '1';
  const rawStart = isLive ? 0 : Number(req.query.ss) || 0;
  const startSec = Number.isFinite(rawStart)
    ? Math.max(0, Math.min(8 * 3600, Math.round(rawStart * 100) / 100))
    : 0;
  const windowSec = Math.max(30, Math.min(360, Math.floor(Number(req.query.dur) || 300)));
  const targetQuality = Number(req.query.q) || 0;
  const is720pProfile = targetQuality === 720;

  try {
    const safeUrl = await assertSafeExternalUrl(rawUrl);
    const { spawn } = await import('node:child_process');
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

    const args: string[] = [
      '-loglevel', 'error',
      '-user_agent',
      validReferer
        ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        : 'ExoPlayerLib/2.18.7',
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_on_network_error', '1',
      '-reconnect_delay_max', '2',
      '-rw_timeout', '15000000',
      '-probesize', '524288',
      '-analyzeduration', '1000000',
    ];
    let extraFfHeaders = '';
    if (cookieHeader && !/[\r\n]/.test(cookieHeader)) {
      extraFfHeaders += `Cookie: ${cookieHeader}\r\n`;
    }
    if (validReferer) {
      extraFfHeaders += `Referer: ${validReferer.toString()}\r\nOrigin: ${validReferer.origin}\r\n`;
    }
    if (extraFfHeaders) {
      args.push('-headers', extraFfHeaders);
    }
    if (startSec > 0) {
      args.push('-ss', startSec.toFixed(2));
    }
    const vfScale = is720pProfile
      ? "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))'"
      : "scale='min(720,iw)':-2";
    args.push(
      '-i', safeUrl.toString(),
      '-t', String(windowSec),
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-threads', '0',
      '-vf', vfScale,
      '-af', 'aresample=async=1',
      '-vsync', 'cfr',
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-tune', 'zerolatency',
      '-profile:v', 'main',
      '-level', is720pProfile ? '3.2' : '3.1',
      '-crf', is720pProfile ? '25' : '28',
      '-maxrate', is720pProfile ? '1250k' : '650k',
      '-bufsize', is720pProfile ? '2500k' : '1300k',
      '-pix_fmt', 'yuv420p',
      '-g', '48',
      '-keyint_min', '48',
      '-sc_threshold', '0',
      '-c:a', 'aac',
      '-b:a', is720pProfile ? '96k' : '64k',
      '-ac', '2',
      '-avoid_negative_ts', 'make_zero',
      '-movflags', 'empty_moov+default_base_moof',
      '-frag_duration', '1000000',
      '-f', 'mp4',
      'pipe:1',
    );

    const ff = spawn('ffmpeg', args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let closed = false;
    let firstChunkSent = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        ff.kill('SIGKILL');
      } catch {
        // already exited
      }
    };

    res.on('close', () => {
      if (!res.writableEnded) {
        cleanup();
      }
    });

    ff.stdout.on('data', (chunk: Buffer) => {
      if (closed) return;
      if (!firstChunkSent) {
        firstChunkSent = true;
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Accel-Buffering', 'no');
      }
      if (!res.write(chunk)) {
        ff.stdout.pause();
        res.once('drain', () => {
          if (!closed) ff.stdout.resume();
        });
      }
    });

    ff.stdout.on('end', () => {
      if (!closed && !res.writableEnded) {
        if (!firstChunkSent) {
          res.status(502).json({ ok: false, error: 'Stream transcode produced no data.' });
        } else {
          res.end();
        }
      }
    });

    ff.on('error', () => {
      cleanup();
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: 'Transcoder unavailable.' });
      } else {
        res.end();
      }
    });

    ff.on('close', () => {
      if (!firstChunkSent && !res.headersSent) {
        res.status(502).json({ ok: false, error: 'Unable to transcode this mirror.' });
      }
    });
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid stream URL.',
      });
    }
  }
});

// --- HTTP + WebSocket Server ---

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });

interface ClientMeta {
  ws: WebSocket;
  roomCode: string;
  memberId: string;
  name: string;
  avatar: string;
  isWorldClient: boolean;
  worldRoomCode?: string;
  connectedAtMs: number;
  isAlive: boolean;
  missedPongs: number;
}

const DISCONNECT_GRACE_MS = 25_000;
const roomSockets = new Map<string, Set<ClientMeta>>();
const worldSockets = new Set<ClientMeta>();
const pendingDisconnectTimers = new Map<string, NodeJS.Timeout>();

function getWorldPresence(_nowMs = Date.now()) {
  const activeWorld = Array.from(worldSockets)
    .filter((client) => client.ws.readyState === WebSocket.OPEN && Boolean(client.memberId))
    .map((client) => ({
      memberId: client.memberId,
      name: client.name,
      avatar: client.avatar,
      roomCode: client.worldRoomCode,
      connectedAtMs: client.connectedAtMs,
    }));
  return {
    onlineUsers: worldChat.buildOnlineUsers(activeWorld, roomManager),
    liveRooms: roomManager.getLiveRooms(),
  };
}

function broadcastWorldPresence(nowMs = Date.now()): void {
  if (worldSockets.size === 0) return;
  const { onlineUsers, liveRooms } = getWorldPresence(nowMs);
  const serialized = JSON.stringify({
    type: 'world:presence',
    onlineUsers,
    liveRooms,
    serverTimeMs: nowMs,
  } satisfies ServerWsEvent);
  for (const peer of worldSockets) {
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(serialized);
    }
  }
}

function broadcastWorldChat(message: ChatMessage): void {
  const serialized = JSON.stringify({
    type: 'world:chat:message',
    message,
  } satisfies ServerWsEvent);
  for (const peer of worldSockets) {
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(serialized);
    }
  }
}

function broadcastAppReload(reload: AppReloadAnnouncement): number {
  const serialized = JSON.stringify({
    type: 'app:reload',
    reload,
  } satisfies ServerWsEvent);
  const targets = new Set<WebSocket>();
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

function disconnectTimerKey(roomCode: string, memberId: string): string {
  return `${roomCode}:${memberId}`;
}

function clearDisconnectTimer(roomCode: string, memberId: string): void {
  const key = disconnectTimerKey(roomCode, memberId);
  const timer = pendingDisconnectTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingDisconnectTimers.delete(key);
  }
}

function finalizeMemberRemoval(roomCode: string, memberId: string, nowMs = Date.now()): void {
  clearDisconnectTimer(roomCode, memberId);
  const peers = roomSockets.get(roomCode);
  const stillConnected = peers
    ? Array.from(peers).some((p) => p.memberId === memberId && p.ws.readyState === WebSocket.OPEN)
    : false;
  if (stillConnected) return;

  const { room, leftMember, promotedHost, leftSystemMsg } = roomManager.removeMember(
    roomCode,
    memberId,
    nowMs,
  );
  if (room) {
    broadcast(roomCode, {
      type: 'member:updated',
      members: Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt),
      hostId: room.hostId,
      event: leftMember
        ? {
            kind: 'leave',
            memberId: leftMember.id,
            memberName: leftMember.name,
            hostId: room.hostId,
            hostName: promotedHost?.name,
          }
        : undefined,
    });
    if (leftSystemMsg) {
      broadcast(roomCode, { type: 'chat:message', message: leftSystemMsg });
    }
    broadcastWorldPresence(nowMs);
  }
}

function sendJson(ws: WebSocket, payload: ServerWsEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(roomCode: string, payload: ServerWsEvent, exclude?: ClientMeta): void {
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

wss.on('connection', (ws) => {
  const meta: ClientMeta = {
    ws,
    roomCode: '',
    memberId: '',
    name: 'Guest',
    avatar: '',
    isWorldClient: false,
    connectedAtMs: Date.now(),
    isAlive: true,
    missedPongs: 0,
  };

  ws.on('pong', () => {
    meta.isAlive = true;
    meta.missedPongs = 0;
  });

  ws.on('message', (raw) => {
    meta.isAlive = true;
    meta.missedPongs = 0;

    let event: ClientWsEvent;
    try {
      event = JSON.parse(String(raw)) as ClientWsEvent;
    } catch {
      sendJson(ws, { type: 'error', message: 'Invalid message payload.' });
      return;
    }

    const nowMs = Date.now();

    if (event.type === 'world:hello') {
      const memberId = String(event.memberId || '').slice(0, 64);
      const name = String(event.name || 'Guest').trim().slice(0, 28) || 'Guest';
      const avatar = sanitizeAvatar(event.avatar);
      const worldRoomCode = event.roomCode ? normalizeRoomCode(event.roomCode) : undefined;
      if (!memberId) {
        sendJson(ws, { type: 'error', message: 'Missing member ID.' });
        return;
      }

      meta.memberId = memberId;
      meta.name = name;
      meta.avatar = avatar;
      meta.isWorldClient = true;
      meta.worldRoomCode = worldRoomCode || undefined;
      worldSockets.add(meta);

      const { onlineUsers, liveRooms } = getWorldPresence(nowMs);
      sendJson(ws, {
        type: 'world:state',
        onlineUsers,
        liveRooms,
        messages: worldChat.getMessages(),
        serverTimeMs: nowMs,
      });
      broadcastWorldPresence(nowMs);
      return;
    }

    if (event.type === 'world:chat:send') {
      if (!meta.memberId) return;
      const text = String(event.text || '').trim().slice(0, 400);
      const id = String(event.id || '').slice(0, 80);
      if (!text || !id) return;
      const activeMember = roomManager
        .getAllActiveRoomMembers()
        .find((entry) => entry.member.id === meta.memberId)?.member;
      const saved = worldChat.appendMessage({
        id,
        senderId: meta.memberId,
        senderName: activeMember?.name || meta.name || 'Guest',
        senderColor: activeMember?.color || roomManager.getColorForMemberId(meta.memberId),
        senderAvatar: activeMember?.avatar || meta.avatar || undefined,
        text,
        timestamp: nowMs,
        kind: 'chat',
      });
      if (saved) {
        broadcastWorldChat(saved);
      }
      return;
    }

    if (event.type === 'join') {
      const code = normalizeRoomCode(event.roomCode || '');
      const memberId = String(event.memberId || '').slice(0, 64);
      const name = String(event.name || 'Guest').trim().slice(0, 28) || 'Guest';
      const avatar = sanitizeAvatar(event.avatar);

      if (!code || !memberId) {
        sendJson(ws, { type: 'error', message: 'Missing room code or member ID.' });
        return;
      }

      clearDisconnectTimer(code, memberId);

      // Leave previous room if switching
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
        event.avatar !== undefined ? avatar : undefined,
      );
      if (joinResult.rejected === 'full') {
        sendJson(ws, {
          type: 'error',
          code: 'ROOM_FULL',
          message: `This room is full (${joinResult.room.members.size}/${joinResult.room.maxMembers} viewers).`,
        });
        try {
          ws.close(4003, 'ROOM_FULL');
        } catch {
          // ignore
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
        peers = new Set();
        roomSockets.set(code, peers);
      }
      // Terminate superseded sockets for the same member in this room cleanly
      for (const existing of Array.from(peers)) {
        if (existing !== meta && existing.memberId === memberId) {
          peers.delete(existing);
          try {
            existing.ws.terminate();
          } catch {
            // ignore
          }
        }
      }
      peers.add(meta);
      const snapshot = roomManager.getRoomSnapshot(code, nowMs);
      if (snapshot) {
        sendJson(ws, { type: 'room:state', room: snapshot, serverTimeMs: nowMs });
      }
      const hostMember = room.members.get(room.hostId);
      broadcast(
        code,
        {
          type: 'member:updated',
          members: Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt),
          hostId: room.hostId,
          event: joinedSystemMsg
            ? {
                kind: 'join',
                memberId: member.id,
                memberName: member.name,
                hostId: room.hostId,
                hostName: hostMember?.name,
              }
            : renamedSystemMsg
              ? {
                  kind: 'rename',
                  memberId: member.id,
                  memberName: member.name,
                  hostId: room.hostId,
                  hostName: hostMember?.name,
                }
              : undefined,
        },
        meta,
      );
      if (joinedSystemMsg) {
        broadcast(code, { type: 'chat:message', message: joinedSystemMsg });
      }
      if (renamedSystemMsg) {
        broadcast(code, { type: 'chat:message', message: renamedSystemMsg });
      }
      broadcastWorldPresence(nowMs);
      return;
    }

    if (!meta.roomCode || !meta.memberId) {
      return;
    }

    switch (event.type) {
      case 'sync:ping': {
        sendJson(ws, { type: 'sync:pong', clientTimeMs: event.clientTimeMs, serverTimeMs: nowMs });
        return;
      }
      case 'sync:request': {
        const snapshot = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        if (snapshot) {
          sendJson(ws, { type: 'room:state', room: snapshot, serverTimeMs: nowMs });
        }
        return;
      }
      case 'playback:update': {
        const prevRoomSnap = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        if (prevRoomSnap && prevRoomSnap.hostId && prevRoomSnap.hostId !== meta.memberId) {
          sendJson(ws, { type: 'error', message: 'Only the host can control playback.' });
          sendJson(ws, {
            type: 'playback:state',
            playback: prevRoomSnap.playback,
            serverTimeMs: nowMs,
            actorId: prevRoomSnap.hostId,
            actorName: 'Host',
            reason: 'sync',
          });
          return;
        }
        const prevPlaying = prevRoomSnap?.playback.isPlaying ?? null;
        const playback = roomManager.updatePlayback(
          meta.roomCode,
          {
            isPlaying: event.isPlaying,
            positionSec: event.positionSec,
            playbackRate: event.playbackRate,
          },
          nowMs,
          meta.memberId,
        );
        if (playback) {
          broadcast(meta.roomCode, {
            type: 'playback:state',
            playback,
            serverTimeMs: nowMs,
            actorId: meta.memberId,
            actorName: meta.name,
            reason: event.isPlaying ? 'play' : 'pause',
          });
          if (prevPlaying !== playback.isPlaying) {
            broadcastWorldPresence(nowMs);
          }
        }
        return;
      }
      case 'playback:heartbeat': {
        const prevRoomSnap = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        const prevPlaying = prevRoomSnap?.playback.isPlaying ?? null;
        const hb = roomManager.heartbeatPlayback(
          meta.roomCode,
          meta.memberId,
          {
            isPlaying: event.isPlaying,
            positionSec: event.positionSec,
            playbackRate: event.playbackRate,
          },
          nowMs,
        );
        if (hb && hb.shouldBroadcast) {
          broadcast(
            meta.roomCode,
            {
              type: 'playback:state',
              playback: hb.playback,
              serverTimeMs: nowMs,
              actorId: meta.memberId,
              actorName: meta.name,
              reason: 'sync',
            },
            meta,
          );
          if (prevPlaying !== hb.playback.isPlaying) {
            broadcastWorldPresence(nowMs);
          }
        }
        return;
      }
      case 'playback:seek': {
        const prevRoomSnap = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        if (prevRoomSnap && prevRoomSnap.hostId && prevRoomSnap.hostId !== meta.memberId) {
          sendJson(ws, { type: 'error', message: 'Only the host can seek or forward the video.' });
          sendJson(ws, {
            type: 'playback:state',
            playback: prevRoomSnap.playback,
            serverTimeMs: nowMs,
            actorId: prevRoomSnap.hostId,
            actorName: 'Host',
            reason: 'sync',
          });
          return;
        }
        const playback = roomManager.seekPlayback(meta.roomCode, event.positionSec, nowMs, meta.memberId);
        if (playback) {
          broadcast(meta.roomCode, {
            type: 'playback:state',
            playback,
            serverTimeMs: nowMs,
            actorId: meta.memberId,
            actorName: meta.name,
            reason: 'seek',
          });
        }
        return;
      }
      case 'media:change': {
        const prevRoomSnap = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
        if (prevRoomSnap && prevRoomSnap.hostId && prevRoomSnap.hostId !== meta.memberId) {
          sendJson(ws, { type: 'error', message: 'Only the host can change the movie or episode.' });
          sendJson(ws, { type: 'room:state', room: prevRoomSnap, serverTimeMs: nowMs });
          return;
        }
        const updated = roomManager.changeMedia(meta.roomCode, event.media, nowMs, meta.memberId);
        if (updated) {
          broadcast(meta.roomCode, {
            type: 'media:updated',
            media: updated.media,
            playback: updated.playback,
            serverTimeMs: nowMs,
            actorName: meta.name,
          });
          broadcastWorldPresence(nowMs);
        }
        return;
      }
      case 'media:mirror': {
        const updated = roomManager.updateMirror(
          meta.roomCode,
          event.sourceIndex,
          event.useProxy,
          nowMs,
          meta.memberId,
        );
        if (updated) {
          const snapshot = roomManager.getRoomSnapshot(meta.roomCode, nowMs);
          if (snapshot) {
            broadcast(meta.roomCode, { type: 'room:state', room: snapshot, serverTimeMs: nowMs });
          }
        }
        return;
      }
      case 'subtitle:select': {
        if (roomManager.selectSubtitle(meta.roomCode, event.subtitleId, nowMs)) {
          broadcast(meta.roomCode, {
            type: 'subtitle:updated',
            subtitleId: event.subtitleId,
            actorName: meta.name,
          });
        }
        return;
      }
      case 'chat:send': {
        const room = roomManager.getOrCreateRoom(meta.roomCode, nowMs);
        const text = String(event.text || '').trim().slice(0, 400);
        const id = String(event.id || '').slice(0, 80);
        if (!text || !id) return;
        const member = room.members.get(meta.memberId);
        const saved = roomManager.appendMessage(room, {
          id,
          senderId: meta.memberId,
          senderName: member?.name || meta.name,
          senderColor: member?.color || '#E5484D',
          senderAvatar: member?.avatar || meta.avatar || undefined,
          text,
          timestamp: nowMs,
          kind: 'chat',
        });
        if (saved) {
          broadcast(meta.roomCode, { type: 'chat:message', message: saved });
        }
        return;
      }
      case 'reaction:send': {
        const emoji = String(event.emoji || '').slice(0, 8);
        if (!emoji) return;
        broadcast(meta.roomCode, {
          type: 'reaction:burst',
          id: `${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          emoji,
          senderName: meta.name,
        });
        return;
      }
      case 'host:transfer': {
        const currentRoom = roomManager.getOrCreateRoom(meta.roomCode, nowMs);
        if (currentRoom.hostId !== meta.memberId) {
          sendJson(ws, { type: 'error', message: 'Only the current host can hand off host.' });
          return;
        }
        const transferred = roomManager.transferHost(meta.roomCode, event.targetMemberId, nowMs);
        if (transferred) {
          broadcast(meta.roomCode, {
            type: 'member:updated',
            members: Array.from(transferred.room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt),
            hostId: transferred.room.hostId,
            event: {
              kind: 'host',
              memberId: transferred.hostMember.id,
              memberName: transferred.hostMember.name,
              hostId: transferred.room.hostId,
              hostName: transferred.hostMember.name,
            },
          });
          if (transferred.hostSystemMsg) {
            broadcast(meta.roomCode, { type: 'chat:message', message: transferred.hostSystemMsg });
          }
          broadcastWorldPresence(nowMs);
        }
        return;
      }
      case 'room:settings': {
        const currentRoom = roomManager.getOrCreateRoom(meta.roomCode, nowMs);
        if (currentRoom.hostId !== meta.memberId) {
          sendJson(ws, {
            type: 'error',
            message: 'Only the current host can change room privacy or viewer limit.',
          });
          return;
        }
        const updated = roomManager.updateSettings(
          meta.roomCode,
          meta.memberId,
          {
            isPublic: typeof event.isPublic === 'boolean' ? event.isPublic : undefined,
            maxMembers: event.maxMembers !== undefined ? event.maxMembers : undefined,
          },
          nowMs,
        );
        if (updated) {
          broadcast(meta.roomCode, {
            type: 'room:settings:updated',
            settings: updated.settings,
            actorName: meta.name,
          });
          if (updated.settingsSystemMsg) {
            broadcast(meta.roomCode, { type: 'chat:message', message: updated.settingsSystemMsg });
          }
          broadcastWorldPresence(nowMs);
        }
        return;
      }
      case 'leave': {
        const leftCode = meta.roomCode;
        const leftId = meta.memberId;
        const peers = roomSockets.get(leftCode);
        peers?.delete(meta);
        if (peers && peers.size === 0) {
          roomSockets.delete(leftCode);
        }
        meta.roomCode = '';
        finalizeMemberRemoval(leftCode, leftId, nowMs);
        return;
      }
      default:
        break;
    }
  });

  ws.on('close', () => {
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

    const stillConnected = peers
      ? Array.from(peers).some((p) => p.memberId === closedMemberId && p.ws.readyState === WebSocket.OPEN)
      : false;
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

// Tolerant 15s keepalive: only terminate after 3 consecutive missed pongs (~45s of total silence)
const heartbeat = setInterval(() => {
  const seen = new Set<ClientMeta>();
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
      // ignore ping errors on closing sockets
    }
  }
}, 15_000);
heartbeat.unref();

// --- Vite dev middleware / Static production assets ---

async function start(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') {
        res.status(404).end();
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output missing.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SabayWatch server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
