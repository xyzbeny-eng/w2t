import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Clapperboard,
  Coins,
  Copy,
  Crown,
  Film,
  Flame,
  Globe,
  Home,
  LayoutGrid,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  Play,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Tv,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AppReloadAnnouncement,
  LiveTvChannelSummary,
  MediaDetail,
  MediaItem,
  RoomMediaState,
  StreamSource,
  SubtitleTrack,
} from './shared/types';
import { parseSubtitles, type SubtitleCue } from './shared/subtitles';
import { splitSearchResultsByKind } from './shared/searchFilter';
import { generateRoomCode, normalizeRoomCode } from './shared/sync';
import { isBilibiliVideoUrl, isPornhubVideoUrl, isResolvableVideoPageUrl } from './shared/videoLinks';
import {
  getDefaultGuestName,
  getOrCreateMemberId,
  getRecentTitles,
  getSavedAvatar,
  getSavedName,
  getSavedSubBgOpacity,
  getSavedSubFontPx,
  getSavedSubSize,
  isProfileSet,
  pushRecentTitle,
  removeRecentTitle,
  saveName,
  saveProfile,
  saveSubBgOpacity,
  saveSubFontPx,
  type RecentTitle,
  type SubtitleSize,
} from './lib/storage';
import { useWatchRoom } from './hooks/useWatchRoom';
import { useWorldChat } from './hooks/useWorldChat';
import { useRewards } from './hooks/useRewards';
import { formatPhpFromCentavos } from './shared/rewards';
import { HeroCarousel, type HeroNavId } from './components/HeroCarousel';
import { PosterCard } from './components/PosterCard';
import { SyncedPlayer } from './components/SyncedPlayer';
import { RoomPanel, type RoomTab } from './components/RoomPanel';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  isAdminUser,
  signInWithGoogle,
  signInWithGoogleCredential,
  signOutFirebase,
} from './lib/firebase';
import {
  deleteCustomLinkFromFirestore,
  saveCustomLinkToFirestore,
  subscribePublicCustomLinks,
} from './lib/customLinksDb';
import {
  generateReloadId,
  publishAppReloadToFirestore,
  subscribeAppReload,
} from './lib/appControlDb';
import { AppAuthHandoff } from './components/AppAuthHandoff';
import { CustomLinkSheet, type SaveCustomCatalogPayload } from './components/CustomLinkSheet';
import { WorldChatView } from './components/WorldChatView';
import { RewardsView } from './components/RewardsView';
import { ProfileModal } from './components/ProfileModal';
import { UserAvatar } from './components/UserAvatar';

type ViewMode = 'home' | 'world' | 'rewards' | 'search' | 'room';
type FeedCategory =
  | 'trending'
  | 'movie'
  | 'tv'
  | 'livetv'
  | 'kdrama'
  | 'anime'
  | 'aireels'
  | 'porn'
  | 'pornai'
  | 'action'
  | 'horror'
  | 'comedy'
  | 'romance'
  | 'top';

const CATEGORY_TABS: Array<{ id: FeedCategory; label: string }> = [
  { id: 'trending', label: 'Trending' },
  { id: 'livetv', label: 'Live TV' },
  { id: 'aireels', label: 'AI Reels' },
  { id: 'porn', label: 'Porn' },
  { id: 'pornai', label: 'PornAi' },
  { id: 'movie', label: 'Movies' },
  { id: 'tv', label: 'TV & Series' },
  { id: 'kdrama', label: 'K-Drama' },
  { id: 'anime', label: 'Anime' },
  { id: 'action', label: 'Action' },
  { id: 'horror', label: 'Horror' },
  { id: 'comedy', label: 'Comedy' },
  { id: 'romance', label: 'Romance' },
  { id: 'top', label: 'Top 250' },
];

const TOP_PICKS_TABS: Array<{ id: HeroNavId; label: string }> = [
  { id: 'trending', label: 'Global' },
  { id: 'livetv', label: 'Live TV' },
  { id: 'movie', label: 'Movie' },
  { id: 'tv', label: 'TV & Series' },
  { id: 'kdrama', label: 'K-Drama' },
  { id: 'anime', label: 'Anime' },
  { id: 'aireels', label: 'AI Reels' },
];

const QUICK_SEARCHES = [
  'HBO',
  'Cinemax',
  'Animax',
  'Kapamilya',
  'GMA 7',
  'Cartoon Network',
  'Avengers',
  'One Piece',
  'Demon Slayer',
  'Squid Game',
  'Queen of Tears',
  'AI Reels',
];

function getInitialRoomCode(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = normalizeRoomCode(params.get('room') || '');
    if (fromQuery.length >= 4) return fromQuery;
  } catch {
    // ignore
  }
  return null;
}

function makeCustomSource(videoUrl: string, title: string): StreamSource {
  const isHls = videoUrl.toLowerCase().includes('.m3u8');
  let hostLabel = 'Direct Link';
  try {
    hostLabel = new URL(videoUrl).hostname;
  } catch {
    // ignore
  }
  return {
    id: `custom-${title}`,
    label: isHls ? 'Direct HLS Stream' : 'Direct MP4 Stream',
    url: videoUrl,
    proxiedUrl: `/api/media-proxy?u=${encodeURIComponent(videoUrl)}`,
    quality: isHls ? 'Adaptive' : 'HD',
    codec: isHls ? 'HLS' : 'MP4',
    isHls,
    hasCookie: false,
    hostLabel,
  };
}

export default function App() {
  const initialRoom = useMemo(() => getInitialRoomCode(), []);
  const [memberId] = useState<string>(() => getOrCreateMemberId());
  const [memberName, setMemberName] = useState<string>(
    () => getSavedName() || getDefaultGuestName(memberId),
  );
  const [memberAvatar, setMemberAvatar] = useState<string>(() => getSavedAvatar());
  const [profileSetupRequired, setProfileSetupRequired] = useState<boolean>(() => !isProfileSet());
  const [profileModalOpen, setProfileModalOpen] = useState<boolean>(() => !isProfileSet());
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  const [view, setView] = useState<ViewMode>(initialRoom ? 'room' : 'home');
  const [roomCode, setRoomCode] = useState<string | null>(initialRoom);
  const [joinInput, setJoinInput] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<'room' | 'link'>('room');
  const [inPip, setInPip] = useState(false);

  // Catalog state
  const [category, setCategory] = useState<FeedCategory>('trending');
  const [feedItems, setFeedItems] = useState<MediaItem[]>([]);
  const [feedPage, setFeedPage] = useState(1);
  const [feedHasMore, setFeedHasMore] = useState(false);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedLoadingMore, setFeedLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [recentTitles, setRecentTitles] = useState<RecentTitle[]>(() => getRecentTitles());
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudCustomLinks, setCloudCustomLinks] = useState<MediaItem[]>([]);
  const [localCustomLinks, setLocalCustomLinks] = useState<MediaItem[]>([]);
  const [liveChannels, setLiveChannels] = useState<MediaItem[]>([]);
  const [liveChannelMeta, setLiveChannelMeta] = useState<LiveTvChannelSummary[]>([]);
  const [checkingChannels, setCheckingChannels] = useState(false);
  const [joinRejectedNotice, setJoinRejectedNotice] = useState('');
  const [pendingAppReload, setPendingAppReload] = useState<AppReloadAnnouncement | null>(null);
  const [reloadCountdownSec, setReloadCountdownSec] = useState(0);
  const triggeredReloadIdsRef = useRef<Set<string>>(new Set());
  const handledReloadIdsRef = useRef<Set<string>>(new Set());

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchType, setSearchType] = useState<0 | 1 | 2 | 7 | 'livetv'>(0);
  const [searchItems, setSearchItems] = useState<MediaItem[]>([]);
  const [searchPage, setSearchPage] = useState(1);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchTotalCount, setSearchTotalCount] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [searchLoadingAll, setSearchLoadingAll] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [hotSearchItems, setHotSearchItems] = useState<MediaItem[]>([]);
  const [discoverCatalog, setDiscoverCatalog] = useState<{
    movies: MediaItem[];
    series: MediaItem[];
    anime: MediaItem[];
    kdrama: MediaItem[];
    livetv: MediaItem[];
  }>({ movies: [], series: [], anime: [], kdrama: [], livetv: [] });
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const searchSeqRef = useRef<number>(0);
  const searchAllAbortRef = useRef<AbortController | null>(null);
  const splitSearch = useMemo(
    () => splitSearchResultsByKind(searchItems, searchQuery),
    [searchItems, searchQuery],
  );

  // Active room media / streams / subtitles
  const [activeDetail, setActiveDetail] = useState<MediaDetail | null>(null);
  const [sources, setSources] = useState<StreamSource[]>([]);
  const [activeSourceIndex, setActiveSourceIndex] = useState(0);
  const [useProxy, setUseProxy] = useState(false);
  const [streamLoading, setStreamLoading] = useState(false);
  const [streamWarning, setStreamWarning] = useState('');
  const [roomTab, setRoomTab] = useState<RoomTab>('chat');

  const [subtitles, setSubtitles] = useState<SubtitleTrack[]>([]);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string | null>(null);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleOffsetSec, setSubtitleOffsetSec] = useState(0);
  const [subtitleSize] = useState<SubtitleSize>(() => getSavedSubSize());
  const [subtitleFontPx, setSubtitleFontPx] = useState<number>(() => getSavedSubFontPx());
  const [subtitleBgOpacity, setSubtitleBgOpacity] = useState<number>(() => getSavedSubBgOpacity());
  const [subtitleStatus, setSubtitleStatus] = useState('');

  const localSubtitleCuesMapRef = useRef<Map<string, SubtitleCue[]>>(new Map());
  const lastResolvedKeyRef = useRef<string>('');
  const lastRoomMirrorRef = useRef<{ key: string; sourceIndex: number; useProxy: boolean } | null>(null);
  const resolveSeqRef = useRef<number>(0);
  const subLoadSeqRef = useRef<number>(0);
  const preferredSubLangRef = useRef<string>('');
  const catalogSectionRef = useRef<HTMLElement | null>(null);
  const feedRequestSeqRef = useRef<number>(0);
  const activeCategoryLabel =
    CATEGORY_TABS.find((t) => t.id === category)?.label || 'Browse Catalog';
  const heroCategory: HeroNavId =
    category === 'livetv' ||
    category === 'movie' ||
    category === 'tv' ||
    category === 'anime' ||
    category === 'kdrama' ||
    category === 'aireels'
      ? category
      : 'trending';
  const scrollToCatalog = useCallback(() => {
    catalogSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const syncUrlRoom = useCallback((code: string | null) => {
    try {
      const url = new URL(window.location.href);
      if (code) {
        url.searchParams.set('room', code);
      } else {
        url.searchParams.delete('room');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore
    }
  }, []);

  const loadSubtitleTrack = useCallback(async (track: SubtitleTrack | null) => {
    const reqSeq = ++subLoadSeqRef.current;
    if (!track) {
      setSubtitleCues([]);
      setSubtitleStatus('Off');
      return;
    }

    const cacheKey = track.proxiedUrl || track.url || track.id;
    const inMemory = localSubtitleCuesMapRef.current.get(cacheKey);
    if (inMemory) {
      setSubtitleCues(inMemory);
      setSubtitleStatus(`${track.label} (${inMemory.length} lines)`);
      return;
    }

    setSubtitleCues([]);
    setSubtitleStatus(`Loading ${track.label}…`);
    try {
      const targetUrl = track.proxiedUrl || track.url;
      const res = await fetch(targetUrl);
      if (reqSeq !== subLoadSeqRef.current) return;
      if (!res.ok) throw new Error('Subtitle unavailable');
      const text = await res.text();
      if (reqSeq !== subLoadSeqRef.current) return;
      const parsed = parseSubtitles(text);
      localSubtitleCuesMapRef.current.set(cacheKey, parsed);
      setSubtitleCues(parsed);
      setSubtitleStatus(
        parsed.length > 0 ? `${track.label} (${parsed.length} lines)` : 'No timed lines found',
      );
    } catch {
      if (reqSeq !== subLoadSeqRef.current) return;
      setSubtitleCues([]);
      setSubtitleStatus('Could not load subtitle track');
    }
  }, []);

  const resolveMediaBundle = useCallback(
    async (roomMedia: RoomMediaState) => {
      const key = `${roomMedia.id}:${roomMedia.season}:${roomMedia.episode}:${roomMedia.customUrl || ''}`;
      if (lastResolvedKeyRef.current === key) {
        const nextIdx = roomMedia.sourceIndex || 0;
        const nextProxy = Boolean(roomMedia.useProxy);
        const prevMirror = lastRoomMirrorRef.current;
        if (
          !prevMirror ||
          prevMirror.key !== key ||
          prevMirror.sourceIndex !== nextIdx ||
          prevMirror.useProxy !== nextProxy
        ) {
          lastRoomMirrorRef.current = { key, sourceIndex: nextIdx, useProxy: nextProxy };
          setActiveSourceIndex(nextIdx);
          setUseProxy(nextProxy);
        }
        return;
      }
      lastResolvedKeyRef.current = key;
      lastRoomMirrorRef.current = {
        key,
        sourceIndex: roomMedia.sourceIndex || 0,
        useProxy: typeof roomMedia.useProxy === 'boolean' ? roomMedia.useProxy : true,
      };
      const resolveSeq = ++resolveSeqRef.current;
      setStreamWarning('');
      setSubtitles([]);
      setSelectedSubtitleId(null);
      setSubtitleCues([]);

      // Custom direct URL stream (supports .mp4/.m3u8 and public Facebook video/reel/share links)
      if (roomMedia.customUrl) {
        setActiveDetail(null);
        setSubtitleOffsetSec(0);

        if (roomMedia.customSubtitleUrl) {
          const track: SubtitleTrack = {
            id: `custom-sub-${encodeURIComponent(roomMedia.customSubtitleUrl).slice(0, 24)}`,
            label: roomMedia.customSubtitleLabel || 'Custom Subtitle',
            lang: 'en',
            url: roomMedia.customSubtitleUrl,
            proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(roomMedia.customSubtitleUrl)}`,
            format: roomMedia.customSubtitleUrl.toLowerCase().includes('.vtt') ? 'vtt' : 'srt',
          };
          setSubtitles([track]);
          setSelectedSubtitleId(track.id);
          setSubtitlesEnabled(true);
          void loadSubtitleTrack(track);
        } else {
          setSubtitles([]);
          setSelectedSubtitleId(null);
          setSubtitleCues([]);
          setSubtitleStatus('No subtitle attached');
        }

        if (isResolvableVideoPageUrl(roomMedia.customUrl)) {
          const isBili = isBilibiliVideoUrl(roomMedia.customUrl);
          const isPh = isPornhubVideoUrl(roomMedia.customUrl);
          setStreamLoading(true);
          setSources([]);
          setActiveSourceIndex(0);
          setUseProxy(isPh ? true : Boolean(roomMedia.useProxy));
          try {
            const res = await fetch(
              `/api/video/resolve?url=${encodeURIComponent(roomMedia.customUrl)}`,
            );
            const json = await res.json();
            if (resolveSeq !== resolveSeqRef.current) return;
            if (!res.ok || !json?.ok || !Array.isArray(json.sources) || json.sources.length === 0) {
              setSources([]);
              setStreamWarning(
                json?.error ||
                  (isBili
                    ? 'Could not load this Bilibili video. Check if the video is public or available.'
                    : isPh
                      ? 'Could not load this direct video link.'
                      : 'Could not load this Facebook video. Make sure the post is set to Public.'),
              );
              return;
            }
            const resolvedSources = json.sources as StreamSource[];
            setSources(resolvedSources);
            const safeIdx = Math.min(roomMedia.sourceIndex || 0, resolvedSources.length - 1);
            setActiveSourceIndex(safeIdx);
            setUseProxy(isPh ? true : Boolean(roomMedia.useProxy));
            setStreamWarning('');

            if (
              !roomMedia.customSubtitleUrl &&
              Array.isArray(json.subtitles) &&
              json.subtitles.length > 0
            ) {
              const bSubs = json.subtitles as SubtitleTrack[];
              setSubtitles(bSubs);
              const preferred =
                bSubs.find((s) => s.lang.toLowerCase().startsWith('en')) || bSubs[0];
              setSelectedSubtitleId(preferred.id);
              void loadSubtitleTrack(preferred);
            }
          } catch {
            if (resolveSeq !== resolveSeqRef.current) return;
            setSources([]);
            setStreamWarning(
              isBili
                ? 'Network error while resolving Bilibili video link.'
                : isPh
                  ? 'Network error while resolving direct video link.'
                  : 'Network error while resolving Facebook video link.',
            );
          } finally {
            if (resolveSeq === resolveSeqRef.current) setStreamLoading(false);
          }
          return;
        }

        setStreamLoading(false);
        setSources([makeCustomSource(roomMedia.customUrl, roomMedia.title)]);
        setActiveSourceIndex(0);
        setUseProxy(Boolean(roomMedia.useProxy));
        return;
      }

      // MovieBox catalog title
      setStreamLoading(true);
      setSubtitleOffsetSec(0);
      try {
        const [detailRes, streamRes] = await Promise.all([
          fetch(`/api/catalog/detail/${encodeURIComponent(roomMedia.id)}`),
          fetch(
            `/api/catalog/stream/${encodeURIComponent(roomMedia.id)}?se=${roomMedia.season}&ep=${roomMedia.episode}`,
          ),
        ]);
        if (resolveSeq !== resolveSeqRef.current) return;

        let fetchedDetailTitle = '';
        if (detailRes.ok) {
          const detailJson = await detailRes.json();
          if (resolveSeq !== resolveSeqRef.current) return;
          if (detailJson?.detail) {
            setActiveDetail(detailJson.detail as MediaDetail);
            if (detailJson.detail.title) {
              fetchedDetailTitle = String(detailJson.detail.title);
            }
          }
        }

        if (!streamRes.ok) {
          throw new Error('Could not reach stream mirrors right now.');
        }

        const streamJson = await streamRes.json();
        if (resolveSeq !== resolveSeqRef.current) return;
        const bundle = streamJson.bundle as {
          sources: StreamSource[];
          subtitles: SubtitleTrack[];
          warning?: string;
        };
        const list = bundle?.sources || [];
        setSources(list);
        const safeIdx = Math.min(roomMedia.sourceIndex || 0, Math.max(0, list.length - 1));
        const resolvedProxy = typeof roomMedia.useProxy === 'boolean' ? roomMedia.useProxy : true;
        lastRoomMirrorRef.current = { key, sourceIndex: safeIdx, useProxy: resolvedProxy };
        setActiveSourceIndex(safeIdx);
        setUseProxy(resolvedProxy);
        setStreamWarning(
          bundle?.warning || (list.length === 0 ? 'No playable mirror found for this episode.' : ''),
        );

        const rawSubs = Array.isArray(bundle?.subtitles) ? bundle.subtitles : [];
        const hasBuiltInSubs = rawSubs.length > 0;
        const subs = [...rawSubs];
        let queryTitle = fetchedDetailTitle || roomMedia.title || roomMedia.id;

        if (!hasBuiltInSubs && queryTitle) {
          try {
            const subSearchRes = await fetch(`/api/subtitles/search?q=${encodeURIComponent(queryTitle)}`);
            if (resolveSeq !== resolveSeqRef.current) return;
            const subSearchJson = await subSearchRes.json();
            const found = Array.isArray(subSearchJson?.subtitles) ? subSearchJson.subtitles : [];
            if (found.length > 0) {
              subs.push(...found);
            }
          } catch {
            // ignore search failure
          }
        }

        if (resolveSeq !== resolveSeqRef.current) return;
        setSubtitles(subs);
        if (subs.length === 0) {
          setSelectedSubtitleId(null);
          setSubtitleCues([]);
          setSubtitlesEnabled(false);
          setSubtitleStatus('No built-in subtitle — upload or search below');
        } else {
          const explicitTrack = roomMedia.selectedSubtitleId
            ? subs.find((s) => s.id === roomMedia.selectedSubtitleId) || null
            : null;
          const prefLang = preferredSubLangRef.current;
          const prefTrack =
            hasBuiltInSubs && prefLang
              ? subs.find((s) => s.lang.toLowerCase() === prefLang) || null
              : null;
          // Only auto-select a track when built-in captions exist for this exact video/episode or explicitly selected in room;
          // external search fallback results remain listed in CC / Subtitles so wrong-episode or wrong-cut subtitles never auto-attach.
          const autoTrack = explicitTrack || prefTrack || (hasBuiltInSubs ? subs[0] || null : null);

          if (autoTrack) {
            setSelectedSubtitleId(autoTrack.id);
            setSubtitlesEnabled(true);
            setSubtitleOffsetSec(typeof autoTrack.delaySec === 'number' ? autoTrack.delaySec : 0);
            void loadSubtitleTrack(autoTrack);
          } else {
            setSelectedSubtitleId(null);
            setSubtitleCues([]);
            setSubtitlesEnabled(false);
            setSubtitleStatus(`${subs.length} external tracks ready in CC / Subtitles`);
          }
        }
      } catch (err) {
        if (resolveSeq !== resolveSeqRef.current) return;
        setSources([]);
        setStreamWarning(
          err instanceof Error ? err.message : 'Unable to load mirrors for this title.',
        );
      } finally {
        if (resolveSeq === resolveSeqRef.current) {
          setStreamLoading(false);
        }
      }
    },
    [loadSubtitleTrack],
  );

  const handleRemoteMedia = useCallback(
    (remoteMedia: RoomMediaState) => {
      void resolveMediaBundle(remoteMedia);
    },
    [resolveMediaBundle],
  );

  const handleRemoteSubtitle = useCallback(
    (subtitleId: string | null) => {
      setSelectedSubtitleId(subtitleId);
      if (!subtitleId) {
        setSubtitlesEnabled(false);
        return;
      }
      const match = subtitles.find((s) => s.id === subtitleId) || null;
      if (match) {
        setSubtitlesEnabled(true);
        void loadSubtitleTrack(match);
      }
    },
    [subtitles, loadSubtitleTrack],
  );

  const handleJoinRejected = useCallback(
    (message: string) => {
      setJoinRejectedNotice(message || 'This room is full.');
      setRoomCode(null);
      syncUrlRoom(null);
      setView('home');
    },
    [syncUrlRoom],
  );

  const executeAppReload = useCallback((reloadId: string) => {
    try {
      localStorage.setItem('sabaywatch_last_reload_id', reloadId);
    } catch {
      // ignore storage failure
    }
    window.location.reload();
  }, []);

  const handleIncomingAppReload = useCallback((announcement: AppReloadAnnouncement) => {
    if (!announcement?.reloadId) return;
    if (triggeredReloadIdsRef.current.has(announcement.reloadId)) return;
    if (handledReloadIdsRef.current.has(announcement.reloadId)) return;
    try {
      if (localStorage.getItem('sabaywatch_last_reload_id') === announcement.reloadId) {
        return;
      }
    } catch {
      // ignore storage failure
    }
    handledReloadIdsRef.current.add(announcement.reloadId);
    setPendingAppReload(announcement);
    setReloadCountdownSec(Math.max(0, announcement.delaySec));
  }, []);

  useEffect(() => {
    if (!pendingAppReload) return;
    if (pendingAppReload.delaySec <= 0) {
      const quickTimer = window.setTimeout(() => {
        executeAppReload(pendingAppReload.reloadId);
      }, 350);
      return () => window.clearTimeout(quickTimer);
    }
    const timer = window.setInterval(() => {
      setReloadCountdownSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          executeAppReload(pendingAppReload.reloadId);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pendingAppReload, executeAppReload]);

  const room = useWatchRoom({
    roomCode,
    memberId,
    memberName,
    memberAvatar,
    onRemoteMedia: handleRemoteMedia,
    onRemoteSubtitle: handleRemoteSubtitle,
    onJoinRejected: handleJoinRejected,
    onAppReload: handleIncomingAppReload,
  });

  const world = useWorldChat({
    memberId,
    memberName,
    memberAvatar,
    activeRoomCode: roomCode,
    onAppReload: handleIncomingAppReload,
  });

  const rewards = useRewards();
  const activeMediaId = room.media?.id || '';
  const activeMediaTitle = room.media?.title || '';
  const handleWatchHeartbeat = useCallback(
    (isPlaying: boolean, positionSec: number) => {
      if (!activeMediaId) return;
      void rewards.reportWatchHeartbeat({
        mediaId: activeMediaId,
        mediaTitle: activeMediaTitle,
        isPlaying,
        positionSec,
      });
    },
    [activeMediaId, activeMediaTitle, rewards.reportWatchHeartbeat],
  );

  // Load MovieBox feed by category with pagination & stale-request guard
  const fetchFeed = useCallback(async (cat: FeedCategory, page = 1, append = false) => {
    const reqId = ++feedRequestSeqRef.current;
    if (append) {
      setFeedLoadingMore(true);
    } else {
      setFeedLoading(true);
      setFeedError('');
      setFeedPage(1);
      setFeedItems([]);
    }
    try {
      const res = await fetch(`/api/catalog/feed?category=${cat}&page=${page}`);
      const json = await res.json();
      if (reqId !== feedRequestSeqRef.current) return;
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Could not load catalog right now.');
      }
      const nextItems = Array.isArray(json.items) ? (json.items as MediaItem[]) : [];
      setFeedPage(page);
      setFeedHasMore(Boolean(json.hasMore));
      if (append) {
        startTransition(() => {
          setFeedItems((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const merged = [...prev];
            for (const item of nextItems) {
              if (!seen.has(item.id)) {
                seen.add(item.id);
                merged.push(item);
              }
            }
            return merged;
          });
        });
      } else {
        startTransition(() => {
          setFeedItems(nextItems);
        });
      }
    } catch (err) {
      if (reqId !== feedRequestSeqRef.current) return;
      if (!append) {
        setFeedError(err instanceof Error ? err.message : 'Catalog temporarily unavailable.');
        setFeedItems([]);
      }
    } finally {
      if (reqId === feedRequestSeqRef.current) {
        if (append) {
          setFeedLoadingMore(false);
        } else {
          setFeedLoading(false);
        }
      }
    }
  }, []);

  useEffect(() => {
    void fetchFeed(category, 1, false);
  }, [category, fetchFeed]);

  // Track Firebase Google Auth session for saving/syncing shared catalog links
  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
    });
  }, []);

  // Browser-based Google sign-in handoff state (?app_auth=1 launched from the SabayWatch APK)
  const [appAuthMode, setAppAuthMode] = useState<{ active: boolean; nonce: string }>(() => {
    if (typeof window === 'undefined') return { active: false, nonce: '' };
    const params = new URLSearchParams(window.location.search);
    return {
      active: params.get('app_auth') === '1',
      nonce: params.get('app_nonce') || '',
    };
  });

  // Receive Google OAuth credential returned from Chrome via sabaywatch://auth deep link
  useEffect(() => {
    type AppAuthPayload = { idToken?: string; accessToken?: string };
    type BridgeWindow = Window & {
      __sabayWatchCompleteAppAuth?: (payload: AppAuthPayload) => Promise<void>;
      __sabayWatchPendingAuth?: AppAuthPayload;
      __sabayWatchHasProfileModal?: boolean;
      __sabayWatchApplyNativeName?: (name: string) => void;
    };
    const win = window as BridgeWindow;
    win.__sabayWatchHasProfileModal = true;
    win.__sabayWatchApplyNativeName = (rawName: string) => {
      const clean = (rawName || '').trim().slice(0, 28);
      if (!clean) return;
      saveName(clean);
      setMemberName(clean);
    };
    const complete = async (payload: AppAuthPayload) => {
      try {
        const user = await signInWithGoogleCredential(payload?.idToken, payload?.accessToken);
        setFirebaseUser(user);
      } catch (err) {
        console.warn(
          'Could not complete app Google sign-in:',
          err instanceof Error ? err.message : String(err),
        );
      }
    };
    win.__sabayWatchCompleteAppAuth = complete;
    if (win.__sabayWatchPendingAuth) {
      const pending = win.__sabayWatchPendingAuth;
      delete win.__sabayWatchPendingAuth;
      void complete(pending);
    }
    return () => {
      delete win.__sabayWatchCompleteAppAuth;
      delete win.__sabayWatchHasProfileModal;
      delete win.__sabayWatchApplyNativeName;
    };
  }, []);

  // Track Android Picture-in-Picture mode so app chrome hides and the video fills the PiP window
  useEffect(() => {
    const onPipChange = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail;
      setInPip(Boolean(detail));
    };
    window.addEventListener('sabaywatch-pip-change', onPipChange);
    return () => {
      window.removeEventListener('sabaywatch-pip-change', onPipChange);
    };
  }, []);

  // Subscribe to shared public customLinks in Firestore (synced live across ais-dev & ais-pre)
  useEffect(() => {
    return subscribePublicCustomLinks(
      (items) => {
        startTransition(() => {
          setCloudCustomLinks(items);
        });
      },
      (err) => {
        console.warn('Could not load shared catalog links:', err.message);
      },
    );
  }, []);

  // Subscribe to admin update announcements & force-reload signals across ais-dev & ais-pre
  useEffect(() => {
    return subscribeAppReload(
      (announcement) => {
        handleIncomingAppReload(announcement);
      },
      (err) => {
        console.warn('Could not subscribe to app reload control:', err.message);
      },
    );
  }, [handleIncomingAppReload]);

  // Detect any local-only saved links (from data/custom-catalog.json on this server instance)
  useEffect(() => {
    let active = true;
    fetch('/api/catalog/custom')
      .then((r) => r.json())
      .then((json) => {
        if (!active || !json?.ok || !Array.isArray(json.items)) return;
        setLocalCustomLinks(json.items as MediaItem[]);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, []);

  // Load Philippine Live TV directory for quick in-room channel switching
  useEffect(() => {
    let active = true;
    fetch('/api/catalog/livetv')
      .then((r) => r.json())
      .then((json) => {
        if (!active || !json?.ok) return;
        if (Array.isArray(json.items)) setLiveChannels(json.items as MediaItem[]);
        if (Array.isArray(json.channels)) setLiveChannelMeta(json.channels as LiveTvChannelSummary[]);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, []);

  const handleCheckChannelsHealth = useCallback(async () => {
    if (checkingChannels) return;
    setCheckingChannels(true);
    try {
      const res = await fetch('/api/catalog/livetv/health');
      const json = await res.json();
      if (res.ok && json?.ok) {
        if (Array.isArray(json.items)) setLiveChannels(json.items as MediaItem[]);
        if (Array.isArray(json.channels)) setLiveChannelMeta(json.channels as LiveTvChannelSummary[]);
        if (category === 'livetv' && Array.isArray(json.items)) {
          setFeedItems(json.items as MediaItem[]);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      setCheckingChannels(false);
    }
  }, [checkingChannels, category]);

  // Load rich multi-category discovery catalog when entering Search view
  useEffect(() => {
    if (view !== 'search') return;
    if (
      hotSearchItems.length > 0 &&
      discoverCatalog.movies.length > 0 &&
      discoverCatalog.series.length > 0
    ) {
      return;
    }
    let active = true;
    setDiscoverLoading(true);
    fetch('/api/catalog/discover')
      .then((r) => r.json())
      .then((json) => {
        if (!active || !json?.ok) return;
        if (Array.isArray(json.trending) && json.trending.length > 0) {
          setHotSearchItems(json.trending as MediaItem[]);
        }
        setDiscoverCatalog({
          movies: Array.isArray(json.movies) ? (json.movies as MediaItem[]) : [],
          series: Array.isArray(json.series) ? (json.series as MediaItem[]) : [],
          anime: Array.isArray(json.anime) ? (json.anime as MediaItem[]) : [],
          kdrama: Array.isArray(json.kdrama) ? (json.kdrama as MediaItem[]) : [],
          livetv: Array.isArray(json.livetv) ? (json.livetv as MediaItem[]) : [],
        });
      })
      .catch(() => {
        // fallback to lightweight search-rank if discover fails
        fetch('/api/catalog/search-rank')
          .then((r) => r.json())
          .then((json) => {
            if (active && json?.ok && Array.isArray(json.items)) {
              setHotSearchItems(json.items);
            }
          })
          .catch(() => {});
      })
      .finally(() => {
        if (active) setDiscoverLoading(false);
      });
    return () => {
      active = false;
    };
  }, [view, hotSearchItems.length, discoverCatalog.movies.length, discoverCatalog.series.length]);

  // Debounced live search
  useEffect(() => {
    if (view !== 'search') {
      searchAllAbortRef.current?.abort();
      searchAllAbortRef.current = null;
      setSearchLoadingAll(false);
      return;
    }

    searchSeqRef.current += 1;
    const seq = searchSeqRef.current;
    searchAllAbortRef.current?.abort();
    searchAllAbortRef.current = null;
    setSearchLoadingAll(false);

    const q = searchQuery.trim();
    if (!q) {
      setSearchItems([]);
      setSearchPage(1);
      setSearchHasMore(false);
      setSearchTotalCount(0);
      setSearchError('');
      setSearchLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchLoading(true);
      setSearchError('');
      setSearchPage(1);
      try {
        const res = await fetch(
          `/api/catalog/search?q=${encodeURIComponent(q)}&type=${searchType}&page=1`,
          { signal: controller.signal },
        );
        const json = await res.json();
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Search failed.');
        }
        if (seq !== searchSeqRef.current) return;
        const items = Array.isArray(json.items) ? (json.items as MediaItem[]) : [];
        setSearchItems(items);
        setSearchHasMore(Boolean(json.hasMore));
        setSearchTotalCount(Number(json.totalCount) || items.length);
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && seq === searchSeqRef.current) {
          setSearchError(err instanceof Error ? err.message : 'Search temporarily unavailable.');
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setSearchLoading(false);
        }
      }
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, searchType, view]);

  const handleLoadMoreSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!q || searchLoadingMore || searchLoadingAll || !searchHasMore) return;
    const seq = searchSeqRef.current;
    const nextPage = searchPage + 1;
    setSearchLoadingMore(true);
    try {
      const res = await fetch(
        `/api/catalog/search?q=${encodeURIComponent(q)}&type=${searchType}&page=${nextPage}`,
      );
      const json = await res.json();
      if (!res.ok || !json.ok || seq !== searchSeqRef.current) return;
      const nextItems = Array.isArray(json.items) ? (json.items as MediaItem[]) : [];
      setSearchPage(nextPage);
      setSearchHasMore(Boolean(json.hasMore) && nextItems.length > 0);
      if (json.totalCount) {
        setSearchTotalCount((prev) => Math.max(prev, Number(json.totalCount)));
      }
      startTransition(() => {
        setSearchItems((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const merged = [...prev];
          for (const item of nextItems) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          return merged;
        });
      });
    } finally {
      if (seq === searchSeqRef.current) {
        setSearchLoadingMore(false);
      }
    }
  }, [searchQuery, searchType, searchPage, searchHasMore, searchLoadingMore, searchLoadingAll]);

  const handleStopLoadAll = useCallback(() => {
    searchAllAbortRef.current?.abort();
    searchAllAbortRef.current = null;
    setSearchLoadingAll(false);
  }, []);

  const handleLoadAllSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!q || searchLoadingMore || searchLoadingAll || !searchHasMore) return;
    const seq = searchSeqRef.current;
    const controller = new AbortController();
    searchAllAbortRef.current?.abort();
    searchAllAbortRef.current = controller;
    setSearchLoadingAll(true);

    let currentPage = searchPage;
    let keepGoing = true;
    const seenIds = new Set(searchItems.map((item) => item.id));

    try {
      while (keepGoing && currentPage < 20 && seenIds.size < 1200) {
        if (controller.signal.aborted || seq !== searchSeqRef.current) break;
        const nextPage = currentPage + 1;
        const res = await fetch(
          `/api/catalog/search?q=${encodeURIComponent(q)}&type=${searchType}&page=${nextPage}`,
          { signal: controller.signal },
        );
        const json = await res.json();
        if (!res.ok || !json.ok || seq !== searchSeqRef.current) break;

        const nextItems = Array.isArray(json.items) ? (json.items as MediaItem[]) : [];
        const uniqueAdditions: MediaItem[] = [];
        for (const item of nextItems) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            uniqueAdditions.push(item);
          }
        }

        currentPage = nextPage;
        setSearchPage(nextPage);
        if (json.totalCount) {
          setSearchTotalCount((prev) => Math.max(prev, Number(json.totalCount)));
        }

        if (uniqueAdditions.length > 0) {
          startTransition(() => {
            setSearchItems((prev) => {
              const seen = new Set(prev.map((p) => p.id));
              const merged = [...prev];
              for (const item of uniqueAdditions) {
                if (!seen.has(item.id)) {
                  seen.add(item.id);
                  merged.push(item);
                }
              }
              return merged;
            });
          });
        }

        const serverHasMore = Boolean(json.hasMore) && nextItems.length > 0 && uniqueAdditions.length > 0;
        setSearchHasMore(serverHasMore);
        keepGoing = serverHasMore;
        if (keepGoing) {
          await new Promise((r) => window.setTimeout(r, 16));
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        // stop quietly on transient error; loaded items remain visible
      }
    } finally {
      if (searchAllAbortRef.current === controller) {
        searchAllAbortRef.current = null;
      }
      if (seq === searchSeqRef.current) {
        setSearchLoadingAll(false);
      }
    }
  }, [searchQuery, searchType, searchPage, searchHasMore, searchLoadingMore, searchLoadingAll, searchItems]);

  const ensureRoom = useCallback(
    async (explicitCode?: string): Promise<string> => {
      if (explicitCode) {
        const cleaned = normalizeRoomCode(explicitCode);
        setRoomCode(cleaned);
        syncUrlRoom(cleaned);
        return cleaned;
      }
      if (roomCode) return roomCode;

      try {
        const res = await fetch('/api/rooms', { method: 'POST' });
        const json = await res.json();
        if (json?.code) {
          setRoomCode(json.code);
          syncUrlRoom(json.code);
          return json.code;
        }
      } catch {
        // local code fallback
      }
      const fallback = generateRoomCode(6);
      setRoomCode(fallback);
      syncUrlRoom(fallback);
      return fallback;
    },
    [roomCode, syncUrlRoom],
  );

  const handleSelectMovie = useCallback(
    async (item: MediaItem, season = 1, episode = 1) => {
      if (roomCode && room.status === 'connected' && room.hostId && !room.isHost) {
        setJoinRejectedNotice(
          'Only the host can change the movie. Leave the room first to watch something else.',
        );
        return;
      }
      await ensureRoom();
      const isCustom = Boolean(item.customUrl);
      const nextMedia: RoomMediaState = {
        id: item.id,
        title: item.title,
        poster: item.poster || item.banner || '',
        subjectType: item.subjectType,
        season,
        episode,
        customUrl: item.customUrl,
        customSubtitleUrl: item.customSubtitleUrl,
        customSubtitleLabel: item.customSubtitleUrl ? 'Custom Subtitle' : undefined,
        sourceIndex: 0,
        useProxy: !isCustom || (item.customUrl ? isPornhubVideoUrl(item.customUrl) : false),
        selectedSubtitleId: null,
      };
      setView('room');
      setRoomTab('chat');
      lastResolvedKeyRef.current = '';
      room.sendMediaChange(nextMedia);
      void resolveMediaBundle(nextMedia);

      setRecentTitles(
        pushRecentTitle({
          id: item.id,
          title: item.title,
          poster: item.poster || item.banner || '',
          year: item.year,
          subjectType: item.subjectType,
          season,
          episode,
          isCustom: item.isCustom,
          customUrl: item.customUrl,
          customSubtitleUrl: item.customSubtitleUrl,
        }),
      );
    },
    [ensureRoom, room, roomCode, resolveMediaBundle],
  );

  const handleLoadCustomVideo = useCallback(
    async (
      videoUrl: string,
      title: string,
      subtitleUrl: string,
      displayName?: string,
      poster?: string,
    ) => {
      if (displayName) {
        setMemberName(displayName);
        saveName(displayName);
      }
      if (roomCode && room.status === 'connected' && room.hostId && !room.isHost) {
        setJoinRejectedNotice(
          'Only the host can change the video link. Leave the room first to play your own link.',
        );
        return;
      }
      await ensureRoom();
      const nextMedia: RoomMediaState = {
        id: `custom-${Date.now()}`,
        title,
        poster: poster || '',
        subjectType: 1,
        season: 1,
        episode: 1,
        customUrl: videoUrl,
        customSubtitleUrl: subtitleUrl || undefined,
        customSubtitleLabel: subtitleUrl ? 'Custom Subtitle' : undefined,
        sourceIndex: 0,
        useProxy: isPornhubVideoUrl(videoUrl),
        selectedSubtitleId: null,
      };
      setView('room');
      setRoomTab('chat');
      lastResolvedKeyRef.current = '';
      room.sendMediaChange(nextMedia);
      void resolveMediaBundle(nextMedia);
    },
    [ensureRoom, room, roomCode, resolveMediaBundle],
  );

  const handleSignInCloud = useCallback(async (): Promise<{
    ok: boolean;
    pendingAppAuth?: boolean;
    error?: string;
  }> => {
    const nativeBridge = (window as Window & {
      SabayWatchNative?: { startGoogleSignIn?: () => void };
    }).SabayWatchNative;
    if (typeof nativeBridge?.startGoogleSignIn === 'function') {
      nativeBridge.startGoogleSignIn();
      return { ok: true, pendingAppAuth: true };
    }
    try {
      const user = await signInWithGoogle();
      setFirebaseUser(user);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.',
      };
    }
  }, []);

  const handleSignOutCloud = useCallback(async () => {
    try {
      await signOutFirebase();
      setFirebaseUser(null);
    } catch {
      // ignore
    }
  }, []);

  const unsyncedLocalLinks = useMemo(() => {
    if (localCustomLinks.length === 0) return [];
    const cloudIds = new Set(cloudCustomLinks.map((c) => c.id));
    const cloudUrls = new Set(cloudCustomLinks.map((c) => `${c.catalogCategory}|${c.customUrl}`));
    return localCustomLinks.filter(
      (loc) =>
        loc.customUrl &&
        !cloudIds.has(loc.id) &&
        !cloudUrls.has(`${loc.catalogCategory}|${loc.customUrl}`),
    );
  }, [localCustomLinks, cloudCustomLinks]);

  const handleSyncLocalToCloud = useCallback(async (): Promise<{
    ok: boolean;
    syncedCount: number;
    error?: string;
  }> => {
    const activeUser = firebaseUser || auth.currentUser;
    if (!activeUser || !activeUser.emailVerified) {
      return { ok: false, syncedCount: 0, error: 'Please sign in with Google first.' };
    }
    let count = 0;
    try {
      for (const loc of unsyncedLocalLinks) {
        if (!loc.customUrl || !loc.catalogCategory) continue;
        await saveCustomLinkToFirestore(
          {
            id: loc.id,
            title: loc.title,
            customUrl: loc.customUrl,
            bannerUrl: loc.banner || loc.poster || '',
            subtitleUrl: loc.customSubtitleUrl || '',
            category: loc.catalogCategory,
            year: loc.year,
            runtime: loc.runtime,
            addedByName: loc.addedByName || activeUser.displayName || memberName || undefined,
          },
          activeUser,
        );
        count++;
      }
      return { ok: true, syncedCount: count };
    } catch (err) {
      return {
        ok: false,
        syncedCount: count,
        error: err instanceof Error ? err.message : 'Failed to sync saved links to Firestore.',
      };
    }
  }, [firebaseUser, unsyncedLocalLinks]);

  const handleSaveCustomToCatalog = useCallback(
    async (
      payload: SaveCustomCatalogPayload,
    ): Promise<{ ok: boolean; error?: string; item?: MediaItem }> => {
      if (payload.displayName) {
        setMemberName(payload.displayName);
        saveName(payload.displayName);
      }
      const activeUser = firebaseUser || auth.currentUser;
      // If not signed in (e.g., Android WebView where Google OAuth is blocked), save directly to this server's catalog
      if (!activeUser || !activeUser.emailVerified) {
        try {
          const res = await fetch('/api/catalog/custom', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              videoUrl: payload.videoUrl,
              title: payload.title.trim(),
              subtitleUrl: payload.subtitleUrl,
              bannerUrl: payload.bannerUrl.trim(),
              category: payload.category,
              addedByName: payload.displayName || memberName || undefined,
            }),
          });
          const json = await res.json();
          if (!res.ok || !json?.ok || !json.item) {
            return {
              ok: false,
              error: json?.error || 'Could not save link to catalog.',
            };
          }
          const savedItem = json.item as MediaItem;
          setLocalCustomLinks((prev) => [
            savedItem,
            ...prev.filter((x) => x.id !== savedItem.id),
          ]);
          const targetCat = (savedItem.catalogCategory || payload.category) as FeedCategory;
          if (category !== targetCat) {
            setCategory(targetCat);
          }
          if (payload.watchNow) {
            await handleSelectMovie(savedItem, 1, 1);
          } else {
            setView('home');
          }
          return { ok: true, item: savedItem };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Could not save link to catalog.',
          };
        }
      }
      try {
        let resolvedTitle = payload.title.trim();
        let resolvedBanner = payload.bannerUrl.trim();
        if (!resolvedBanner || !resolvedTitle) {
          try {
            const previewRes = await fetch('/api/catalog/custom/preview', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ videoUrl: payload.videoUrl }),
            });
            const previewJson = await previewRes.json();
            if (previewRes.ok && previewJson?.ok) {
              if (!resolvedBanner && previewJson.bannerUrl) {
                resolvedBanner = String(previewJson.bannerUrl);
              }
              if (!resolvedTitle && previewJson.title) {
                resolvedTitle = String(previewJson.title);
              }
            }
          } catch {
            // non-fatal; proceed with user-provided values
          }
        }

        const savedItem = await saveCustomLinkToFirestore(
          {
            customUrl: payload.videoUrl,
            title: resolvedTitle,
            subtitleUrl: payload.subtitleUrl,
            bannerUrl: resolvedBanner,
            category: payload.category,
            addedByName: payload.displayName || activeUser.displayName || undefined,
          },
          activeUser,
        );

        const targetCat = (savedItem.catalogCategory || payload.category) as FeedCategory;
        if (category !== targetCat) {
          setCategory(targetCat);
        }
        if (payload.watchNow) {
          await handleSelectMovie(savedItem, 1, 1);
        } else {
          setView('home');
        }
        return { ok: true, item: savedItem };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Could not save link to shared catalog.',
        };
      }
    },
    [category, firebaseUser, handleSelectMovie, memberName],
  );

  const handleDeleteCustomItem = useCallback(
    async (item: MediaItem) => {
      if (!item.isCustom) return;
      try {
        if (item.createdByUid) {
          await deleteCustomLinkFromFirestore(item.id);
        } else {
          const res = await fetch(`/api/catalog/custom/${encodeURIComponent(item.id)}`, {
            method: 'DELETE',
          });
          if (!res.ok) return;
          setLocalCustomLinks((prev) => prev.filter((x) => x.id !== item.id));
          setFeedItems((prev) => prev.filter((x) => x.id !== item.id));
        }
        setRecentTitles(removeRecentTitle(item.id));
      } catch {
        // ignore transient errors
      }
    },
    [],
  );

  const canDeleteCustomItem = useCallback(
    (item: MediaItem): boolean => {
      if (!item.isCustom) return false;
      if (!item.createdByUid) return true;
      if (!firebaseUser || !firebaseUser.emailVerified) return false;
      return isAdminUser(firebaseUser) || item.createdByUid === firebaseUser.uid;
    },
    [firebaseUser],
  );

  const handleJoinRoom = useCallback(
    (code: string, displayName: string) => {
      const clean = normalizeRoomCode(code);
      if (clean.length < 4) return;
      setMemberName(displayName);
      saveName(displayName);
      if (clean !== roomCode) {
        resolveSeqRef.current += 1;
        setSources([]);
        setSubtitles([]);
        setSelectedSubtitleId(null);
        setSubtitleCues([]);
        setActiveDetail(null);
        setStreamWarning('');
        setStreamLoading(false);
        lastResolvedKeyRef.current = '';
        lastRoomMirrorRef.current = null;
      }
      setRoomCode(clean);
      syncUrlRoom(clean);
      setView('room');
    },
    [roomCode, syncUrlRoom],
  );

  const handleCreateRoom = useCallback(
    async (displayName: string) => {
      setMemberName(displayName);
      saveName(displayName);
      const code = await ensureRoom(generateRoomCode(6));
      setView('room');
      if (!room.media) {
        // Default immediately to Home or show clean room picker state
        setRoomCode(code);
      }
    },
    [ensureRoom, room.media],
  );

  const handleLeaveRoom = useCallback(() => {
    room.leaveRoom();
    setRoomCode(null);
    syncUrlRoom(null);
    setSources([]);
    setSubtitles([]);
    setSubtitleCues([]);
    setActiveDetail(null);
    setStreamWarning('');
    lastResolvedKeyRef.current = '';
    lastRoomMirrorRef.current = null;
    setView('home');
  }, [room, syncUrlRoom]);

  const handleCopyInvite = useCallback(async () => {
    if (!roomCode) return;
    const defaultSharedOrigin =
      'https://ais-pre-itjewbgzfz45yfl6iikac5-36545130223.asia-east1.run.app';
    const host = window.location.hostname;
    const shareOrigin = host.startsWith('ais-dev-')
      ? `${window.location.protocol}//${host.replace(/^ais-dev-/, 'ais-pre-')}`
      : host.startsWith('ais-pre-')
        ? window.location.origin
        : defaultSharedOrigin;
    const inviteUrl = `${shareOrigin}/?room=${roomCode}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = inviteUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 2000);
  }, [roomCode]);

  const handleSelectEpisode = useCallback(
    (season: number, episode: number) => {
      if (!room.media) return;
      if (roomCode && room.hostId && !room.isHost) return;
      const nextMedia: RoomMediaState = {
        ...room.media,
        season,
        episode,
        sourceIndex: 0,
        selectedSubtitleId: null,
      };
      lastResolvedKeyRef.current = '';
      room.sendMediaChange(nextMedia);
      void resolveMediaBundle(nextMedia);
    },
    [room, roomCode, resolveMediaBundle],
  );

  const handleSelectSubtitle = useCallback(
    (track: SubtitleTrack | null) => {
      if (!track) {
        setSelectedSubtitleId(null);
        setSubtitlesEnabled(false);
        setSubtitleStatus('Off');
        room.sendSubtitleSelect(null);
        return;
      }
      preferredSubLangRef.current = (track.lang || '').toLowerCase();
      setSubtitles((prev) => (prev.some((t) => t.id === track.id) ? prev : [track, ...prev]));
      setSelectedSubtitleId(track.id);
      setSubtitlesEnabled(true);
      setSubtitleOffsetSec(typeof track.delaySec === 'number' ? track.delaySec : 0);
      void loadSubtitleTrack(track);
      room.sendSubtitleSelect(track.id);
    },
    [loadSubtitleTrack, room],
  );

  const handleUploadSubtitleFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const cues = parseSubtitles(text);
        if (cues.length === 0) {
          setSubtitleStatus('No readable subtitle lines in that file');
          return;
        }
        const id = `local-${Date.now()}`;
        const label = file.name.replace(/\.(srt|vtt)$/i, '').slice(0, 32);
        const track: SubtitleTrack = {
          id,
          label,
          lang: 'local',
          url: '',
          proxiedUrl: '',
          format: file.name.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt',
        };
        localSubtitleCuesMapRef.current.set(id, cues);
        setSubtitles((prev) => [track, ...prev]);
        setSelectedSubtitleId(id);
        setSubtitlesEnabled(true);
        setSubtitleCues(cues);
        setSubtitleStatus(`${label} (${cues.length} lines loaded locally)`);
      } catch {
        setSubtitleStatus('Failed to read subtitle file');
      }
    },
    [],
  );

  const handleAddCustomSubtitleUrl = useCallback(
    (url: string, label: string) => {
      const track: SubtitleTrack = {
        id: `urlsub-${Date.now()}`,
        label,
        lang: 'custom',
        url,
        proxiedUrl: `/api/sub-proxy?u=${encodeURIComponent(url)}`,
        format: url.toLowerCase().includes('.vtt') ? 'vtt' : 'srt',
      };
      handleSelectSubtitle(track);
    },
    [handleSelectSubtitle],
  );

  const handleSearchOnlineSubtitles = useCallback(async (query: string): Promise<SubtitleTrack[]> => {
    try {
      const res = await fetch(`/api/subtitles/search?q=${encodeURIComponent(query)}`);
      const json = await res.json();
      return Array.isArray(json?.subtitles) ? json.subtitles : [];
    } catch {
      return [];
    }
  }, []);

  const handleMirrorChange = useCallback(
    (nextIndex: number, nextUseProxy: boolean, isAutoFailover = false) => {
      setActiveSourceIndex(nextIndex);
      setUseProxy(nextUseProxy);
      if (room.isHost && !isAutoFailover) {
        room.sendMirrorSwitch(nextIndex, nextUseProxy);
      }
    },
    [room],
  );

  const handleRetryStream = useCallback(() => {
    if (!room.media) return;
    lastResolvedKeyRef.current = '';
    void resolveMediaBundle(room.media);
  }, [room.media, resolveMediaBundle]);

  const openDialog = (mode: 'room' | 'link') => {
    setSheetMode(mode);
    setSheetOpen(true);
  };

  const handleSelectCard = useCallback(
    (selected: MediaItem) => {
      void handleSelectMovie(selected);
    },
    [handleSelectMovie],
  );

  const visibleFeedItems = useMemo(() => {
    const cloudForCategory = cloudCustomLinks.filter(
      (item) => item.catalogCategory === category,
    );
    const localForCategory = localCustomLinks.filter(
      (item) => item.catalogCategory === category,
    );
    if (cloudForCategory.length === 0 && localForCategory.length === 0) return feedItems;
    const seenIds = new Set<string>();
    const seenUrls = new Set<string>();
    const customItems: MediaItem[] = [];
    for (const item of [...cloudForCategory, ...localForCategory]) {
      const urlKey = item.customUrl ? `${item.catalogCategory}|${item.customUrl}` : '';
      if (seenIds.has(item.id) || (urlKey && seenUrls.has(urlKey))) continue;
      seenIds.add(item.id);
      if (urlKey) seenUrls.add(urlKey);
      customItems.push(item);
    }
    const rest = feedItems.filter(
      (item) =>
        !seenIds.has(item.id) &&
        !(item.customUrl && seenUrls.has(`${item.catalogCategory}|${item.customUrl}`)),
    );
    return [...customItems, ...rest];
  }, [cloudCustomLinks, localCustomLinks, category, feedItems]);

  const savedDirectLinks = useMemo(() => {
    const seen = new Set<string>();
    const out: MediaItem[] = [];
    for (const item of [...cloudCustomLinks, ...localCustomLinks]) {
      if (!item.customUrl) continue;
      const key = `${item.id}|${item.customUrl}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }, [cloudCustomLinks, localCustomLinks]);

  const rankedItems = useMemo(() => visibleFeedItems.slice(0, 12), [visibleFeedItems]);
  const newReleaseItems = useMemo(
    () =>
      visibleFeedItems.length > 12
        ? visibleFeedItems.slice(12, 24)
        : visibleFeedItems.slice(0, 12),
    [visibleFeedItems],
  );

  if (appAuthMode.active) {
    return (
      <AppAuthHandoff
        nonce={appAuthMode.nonce}
        onContinueInBrowser={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('app_auth');
          url.searchParams.delete('app_nonce');
          window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          setAppAuthMode({ active: false, nonce: '' });
        }}
      />
    );
  }

  const showPipLayout = inPip && Boolean(room.media);

  return (
    <div
      className={
        showPipLayout
          ? 'h-dvh w-screen overflow-hidden bg-black text-[#F5F5F7]'
          : 'relative min-h-screen overflow-x-clip bg-[#07070D] text-[#F5F5F7] pb-28 lg:pb-12'
      }
    >
      {!showPipLayout && <div aria-hidden="true" className="app-backdrop" />}
      {/* Top Bar (desktop always visible; mobile hidden on Home since HeroCarousel carries overlaid nav & search) */}
      <header
        className={`sticky top-0 z-30 border-b border-[#8B5CF6]/25 bg-[#090913] pt-safe ${
          showPipLayout ? 'hidden' : view === 'home' ? 'hidden lg:block' : 'block'
        }`}
      >
        <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:h-[60px] lg:gap-8">
          <button
            type="button"
            onClick={() => setView('home')}
            className="font-display text-lg font-bold tracking-tight bg-gradient-to-r from-white via-[#E9D5FF] to-[#67E8F9] bg-clip-text text-transparent whitespace-nowrap shrink-0"
          >
            SabayWatch
          </button>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-[#A1A1B5]">
            <button
              type="button"
              onClick={() => {
                setCategory('trending');
                setView('home');
              }}
              className={`relative py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'home' && category === 'trending' ? 'text-white' : ''
              }`}
            >
              Home
              {view === 'home' && category === 'trending' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#A855F7] shadow-[0_0_10px_rgba(168,85,247,0.8)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setView('world')}
              className={`relative flex items-center gap-1.5 py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'world' ? 'text-white' : ''
              }`}
            >
              World Chat
              {world.liveRooms.length > 0 && (
                <span className="text-[11px] font-bold text-[#67E8F9] tabular-nums">
                  {world.liveRooms.length} live
                </span>
              )}
              {view === 'world' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#A855F7] shadow-[0_0_10px_rgba(34,211,238,0.8)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setCategory('movie');
                setView('home');
              }}
              className={`relative py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'home' && category === 'movie' ? 'text-white' : ''
              }`}
            >
              Movies
              {view === 'home' && category === 'movie' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#A855F7] shadow-[0_0_10px_rgba(168,85,247,0.8)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setCategory('tv');
                setView('home');
              }}
              className={`relative py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'home' && category === 'tv' ? 'text-white' : ''
              }`}
            >
              TV & Series
              {view === 'home' && category === 'tv' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#A855F7] shadow-[0_0_10px_rgba(168,85,247,0.8)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setCategory('livetv');
                setView('home');
              }}
              className={`relative flex items-center gap-1.5 py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'home' && category === 'livetv' ? 'text-white' : ''
              }`}
            >
              Live TV
              {view === 'home' && category === 'livetv' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#10B981] shadow-[0_0_10px_rgba(34,211,238,0.8)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setCategory('anime');
                setView('home');
              }}
              className={`relative py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'home' && category === 'anime' ? 'text-white' : ''
              }`}
            >
              Anime
              {view === 'home' && category === 'anime' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#A855F7] shadow-[0_0_10px_rgba(168,85,247,0.8)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setCategory('aireels');
                setView('home');
              }}
              className={`relative py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'home' && category === 'aireels' ? 'text-white' : ''
              }`}
            >
              AI Reels
              {view === 'home' && category === 'aireels' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#A855F7] shadow-[0_0_10px_rgba(168,85,247,0.8)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setView('search')}
              className={`relative py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'search' ? 'text-white' : ''
              }`}
            >
              Search
              {view === 'search' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#A855F7] shadow-[0_0_10px_rgba(34,211,238,0.8)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setView('rewards')}
              className={`relative flex items-center gap-1.5 py-1 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                view === 'rewards' ? 'text-white' : ''
              }`}
            >
              <Coins className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
              Rewards
              {rewards.user && (
                <span className="rounded-md bg-[#06B6D4]/20 px-1.5 py-0.5 text-[11px] font-bold text-[#67E8F9] tabular-nums">
                  {formatPhpFromCentavos(rewards.user.balanceCentavos)}
                </span>
              )}
              {view === 'rewards' && (
                <span className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#10B981] shadow-[0_0_10px_rgba(34,211,238,0.8)]" />
              )}
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              aria-label="Edit nickname and avatar"
              data-testid="header-profile-btn"
              className="flex h-[38px] items-center gap-2 rounded-full border border-white/12 bg-[#141422] pl-1 pr-2.5 text-xs font-medium text-[#E4E4E7] transition-colors hover:border-[#22D3EE]/55 hover:bg-[#1B1B2E] whitespace-nowrap shrink-0"
            >
              <UserAvatar name={memberName} avatar={memberAvatar} size="sm" />
              <span className="hidden max-w-[96px] truncate xl:inline">{memberName}</span>
            </button>
            {roomCode ? (
              <button
                type="button"
                onClick={() => setView('room')}
                className="flex min-h-[38px] items-center gap-1.5 rounded-full bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] px-3.5 text-xs font-semibold text-white shadow-[0_0_16px_rgba(139,92,246,0.48)] hover:from-[#A855F7] hover:to-[#22D3EE] whitespace-nowrap shrink-0"
              >
                <Users className="h-3.5 w-3.5" />
                <span className="font-mono font-bold">{roomCode}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openDialog('room')}
                className="min-h-[38px] rounded-full bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] px-4 text-xs font-semibold text-white shadow-[0_0_16px_rgba(139,92,246,0.48)] hover:from-[#A855F7] hover:to-[#22D3EE] whitespace-nowrap shrink-0"
              >
                Start Room
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={
          showPipLayout
            ? 'm-0 max-w-none p-0'
            : 'relative z-10 mx-auto max-w-7xl px-4 pt-4 sm:px-6 lg:pt-5'
        }
      >
        <div className={showPipLayout ? 'hidden' : undefined}>
        {view === 'home' && (
          <div className="space-y-6 sm:space-y-8">
            {/* Full-bleed Featured Hero Carousel with overlaid tabs & search bar */}
            <HeroCarousel
              items={visibleFeedItems}
              activeCategory={heroCategory}
              roomCode={roomCode}
              memberName={memberName}
              memberAvatar={memberAvatar}
              onSelectCategory={(id) => setCategory(id)}
              onSelectMovie={handleSelectCard}
              onOpenSearch={() => setView('search')}
              onOpenRoomDialog={() => openDialog('room')}
              onOpenLinkDialog={() => openDialog('link')}
              onOpenActiveRoom={() => setView('room')}
              onOpenProfile={() => setProfileModalOpen(true)}
            />

            {/* Quick Category Strip */}
            <section
              aria-label="Quick browse categories"
              className="flex gap-2 overflow-x-auto no-scrollbar sm:grid sm:grid-cols-6 sm:gap-3"
            >
              {[
                {
                  id: 'trending' as FeedCategory,
                  label: 'All',
                  icon: LayoutGrid,
                  style: 'from-[#2563EB]/30 via-[#3B82F6]/15 to-[#18181F] text-[#93C5FD]',
                },
                {
                  id: 'livetv' as FeedCategory,
                  label: 'Live TV',
                  icon: Radio,
                  style: 'from-[#10B981]/30 via-[#06B6D4]/15 to-[#18181F] text-[#6EE7B7]',
                },
                {
                  id: 'aireels' as FeedCategory,
                  label: 'AI Reels',
                  icon: Sparkles,
                  style: 'from-[#8B5CF6]/35 via-[#A855F7]/15 to-[#18181F] text-[#D8B4FE]',
                },
                {
                  id: 'movie' as FeedCategory,
                  label: 'Movies',
                  icon: Clapperboard,
                  style: 'from-[#06B6D4]/25 via-[#38BDF8]/12 to-[#18181F] text-[#67E8F9]',
                },
                {
                  id: 'tv' as FeedCategory,
                  label: 'TV & Series',
                  icon: Tv,
                  style: 'from-[#F97316]/25 via-[#FB923C]/12 to-[#18181F] text-[#FDBA74]',
                },
                {
                  id: 'anime' as FeedCategory,
                  label: 'Anime',
                  icon: Flame,
                  style: 'from-[#EC4899]/25 via-[#8B5CF6]/15 to-[#18181F] text-[#F9A8D4]',
                },
              ].map((tile) => {
                const Icon = tile.icon;
                const active = category === tile.id;
                return (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={() => setCategory(tile.id)}
                    className={`flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border bg-gradient-to-r px-3.5 py-2 text-xs font-semibold transition-all active:scale-[0.97] whitespace-nowrap sm:min-h-[50px] sm:gap-2 sm:px-2 sm:text-[13px] ${
                      tile.style
                    } ${active ? 'border-[#8B5CF6]/70 ring-1 ring-[#8B5CF6]/40' : 'border-white/8 hover:border-white/20'}`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                    <span className="text-[#F5F5F7] truncate">{tile.label}</span>
                  </button>
                );
              })}
            </section>

            {/* Quick Join Room Bar (compact single-row, keeps instant guest code join one tap away) */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = normalizeRoomCode(joinInput);
                if (cleaned.length >= 4) {
                  handleJoinRoom(cleaned, memberName || 'Guest');
                } else {
                  openDialog('room');
                }
              }}
              className="flex items-center justify-between gap-3 rounded-2xl border border-[#8B5CF6]/30 bg-[#10101A]/92 p-2.5 shadow-[0_0_24px_rgba(139,92,246,0.1)] sm:px-4 sm:py-3"
            >
              <div className="hidden min-w-0 lg:block">
                <p className="text-sm font-semibold text-[#F5F5F7]">
                  Watch together in seconds
                </p>
                <p className="text-xs text-[#A1A1B5]">
                  Instant guest rooms with synced playback and fullscreen chat — no sign-in needed.
                </p>
              </div>
              <div className="flex w-full items-center gap-2 lg:w-auto">
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(normalizeRoomCode(e.target.value))}
                  placeholder="Enter room code"
                  aria-label="Enter room code to join"
                  maxLength={8}
                  className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[#8B5CF6]/35 bg-[#090912] px-3 font-mono text-xs font-semibold tracking-wider text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#22D3EE] focus:shadow-[0_0_12px_rgba(34,211,238,0.22)] focus:outline-none sm:max-w-[200px] sm:text-sm lg:w-44 lg:flex-none"
                />
                <button
                  type="submit"
                  className="min-h-[40px] shrink-0 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] px-4 text-xs font-semibold text-white shadow-[0_0_16px_rgba(139,92,246,0.42)] hover:from-[#A855F7] hover:to-[#22D3EE] whitespace-nowrap sm:text-sm"
                >
                  {joinInput.trim().length >= 4 ? 'Join' : 'Create Room'}
                </button>
                <button
                  type="button"
                  onClick={() => openDialog('link')}
                  className="hidden min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-[#8B5CF6]/35 bg-[#151525] px-3.5 text-xs font-semibold text-[#E9D5FF] hover:border-[#22D3EE]/50 hover:bg-[#1C1C30] whitespace-nowrap sm:flex"
                >
                  <Link2 className="h-3.5 w-3.5 text-[#22D3EE]" />
                  Paste Link
                </button>
              </div>
            </form>

            {/* Top Picks Ranked Horizontal Shelf */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[19px] font-bold tracking-tight text-white sm:text-xl">
                  {category === 'trending' ? 'Top Picks' : `Top Picks · ${activeCategoryLabel}`}
                </h2>
                <button
                  type="button"
                  onClick={scrollToCatalog}
                  aria-label="See all titles"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#A1A1AA] hover:bg-[#1E1E27] hover:text-white"
                >
                  <ChevronRight className="h-4.5 w-4.5" />
                </button>
              </div>

              <div className="flex items-center gap-5 overflow-x-auto no-scrollbar pb-0.5">
                {TOP_PICKS_TABS.map((tab) => {
                  const active = heroCategory === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCategory(tab.id)}
                      className={`shrink-0 text-[15px] font-semibold transition-colors whitespace-nowrap ${
                        active ? 'text-[#A78BFA]' : 'text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {feedLoading ? (
                <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="space-y-2 animate-pulse">
                      <div className="aspect-[2/3] w-full rounded-xl bg-[#1A1A22]" />
                      <div className="h-3 w-3/4 rounded bg-[#1A1A22]" />
                      <div className="h-2.5 w-1/2 rounded bg-[#16161D]" />
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  data-testid="top-picks-row"
                  className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6"
                >
                  {rankedItems.map((item, idx) => (
                    <PosterCard
                      key={item.id}
                      item={item}
                      rank={idx + 1}
                      className="poster-grid-card"
                      onSelect={handleSelectCard}
                      onDelete={canDeleteCustomItem(item) ? handleDeleteCustomItem : undefined}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* New Releases 3-Column Grid */}
            {!feedLoading && !feedError && newReleaseItems.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-[19px] font-bold tracking-tight text-white sm:text-xl">
                    New Releases
                  </h2>
                  <button
                    type="button"
                    onClick={scrollToCatalog}
                    aria-label="Browse more new releases"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-[#A1A1AA] hover:bg-[#1E1E27] hover:text-white"
                  >
                    <ChevronRight className="h-4.5 w-4.5" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                  {newReleaseItems.map((item) => (
                    <PosterCard
                      key={`new-${item.id}`}
                      item={item}
                      className="poster-grid-card"
                      onSelect={handleSelectCard}
                      onDelete={canDeleteCustomItem(item) ? handleDeleteCustomItem : undefined}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Recently Watched */}
            {recentTitles.length > 0 && (
              <section className="space-y-3">
                <h2 className="font-display text-lg font-bold text-[#F5F5F7]">
                  Continue Watching
                </h2>
                <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                  {recentTitles.slice(0, 6).map((item) => (
                    <PosterCard
                      key={item.id}
                      item={{
                        id: item.id,
                        title: item.title,
                        poster: item.poster,
                        year: item.year,
                        score: '',
                        subjectType: item.subjectType,
                        isCustom: item.isCustom,
                        customUrl: item.customUrl,
                        customSubtitleUrl: item.customSubtitleUrl,
                      }}
                      className="poster-grid-card"
                      onSelect={(selected) =>
                        void handleSelectMovie(selected, item.season || 1, item.episode || 1)
                      }
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Live MovieBox Catalog */}
            <section ref={catalogSectionRef} className="space-y-4 scroll-mt-16">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="font-display text-lg font-bold text-[#F5F5F7]">
                  {category === 'trending' ? 'Browse Catalog' : activeCategoryLabel}
                </h2>
                <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-[#16161D] p-1 no-scrollbar">
                  {CATEGORY_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCategory(tab.id)}
                      className={`min-h-[38px] shrink-0 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        category === tab.id
                          ? 'bg-[#8B5CF6] text-white'
                          : 'text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {feedLoading && (
                <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div key={i} className="space-y-2 animate-pulse">
                      <div className="aspect-[2/3] w-full rounded-xl bg-[#1A1A22]" />
                      <div className="h-3 w-3/4 rounded bg-[#1A1A22]" />
                      <div className="h-2.5 w-1/2 rounded bg-[#16161D]" />
                    </div>
                  ))}
                </div>
              )}

              {!feedLoading && feedError && (
                <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#252530] bg-[#16161D] px-6 py-10 text-center">
                  <p className="text-sm font-medium text-[#E4E4E7]">{feedError}</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void fetchFeed(category)}
                      className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 text-xs font-semibold text-white hover:bg-[#9F6BFF]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Try again
                    </button>
                    <button
                      type="button"
                      onClick={() => openDialog('link')}
                      className="min-h-[42px] rounded-xl bg-[#24242F] px-4 text-xs font-semibold text-white hover:bg-[#2F2F3D]"
                    >
                      Paste link
                    </button>
                  </div>
                </div>
              )}

              {!feedLoading && !feedError && (
                <>
                  {visibleFeedItems.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#252530] bg-[#16161D] px-6 py-10 text-center">
                      <p className="text-sm font-medium text-[#E4E4E7]">
                        No saved links in {activeCategoryLabel} yet.
                      </p>
                      <button
                        type="button"
                        onClick={() => openDialog('link')}
                        className="min-h-[42px] rounded-xl bg-[#8B5CF6] px-4 text-xs font-semibold text-white hover:bg-[#9F6BFF]"
                      >
                        Paste &amp; Save Link
                      </button>
                    </div>
                  ) : (
                    <div
                      data-testid="catalog-grid"
                      className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                    >
                      {visibleFeedItems.map((item) => (
                        <PosterCard
                          key={item.id}
                          item={item}
                          className="poster-grid-card"
                          onSelect={handleSelectCard}
                          onDelete={canDeleteCustomItem(item) ? handleDeleteCustomItem : undefined}
                        />
                      ))}
                    </div>
                  )}

                  {feedHasMore && (
                    <div className="flex justify-center pt-2">
                      <button
                        type="button"
                        disabled={feedLoadingMore}
                        onClick={() => void fetchFeed(category, feedPage + 1, true)}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[#2A2A34] bg-[#16161A] px-6 text-xs font-semibold text-[#F5F5F7] transition-colors hover:bg-[#22222B] disabled:opacity-60"
                      >
                        {feedLoadingMore ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Loading more…
                          </>
                        ) : (
                          'Load more titles'
                        )}
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}

        {view === 'search' && (
          <div className="space-y-6">
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-[#8E8E98]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search movies, Live TV channels, series, anime…"
                  aria-label="Search movies and series"
                  autoFocus
                  className="min-h-[48px] w-full rounded-2xl border border-[#8B5CF6]/30 bg-[#12121D] pl-11 pr-4 text-sm text-[#F5F5F7] placeholder:text-[#71717A] shadow-[0_6px_24px_rgba(0,0,0,0.3)] focus:border-[#22D3EE] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1 overflow-x-auto rounded-xl border border-white/8 bg-[#12121C] p-1 no-scrollbar">
                  {([
                    { id: 0, label: 'All' },
                    { id: 'livetv', label: 'Live TV' },
                    { id: 1, label: 'Movies' },
                    { id: 2, label: 'Series' },
                    { id: 7, label: 'AI Reels' },
                  ] as const).map((tab) => (
                    <button
                      key={String(tab.id)}
                      type="button"
                      onClick={() => setSearchType(tab.id)}
                      className={`min-h-[36px] shrink-0 rounded-lg px-3.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                        searchType === tab.id
                          ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-sm'
                          : 'text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                {searchLoading ? (
                  <span className="flex items-center gap-1.5 text-xs text-[#8E8E98]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Searching…
                  </span>
                ) : searchItems.length > 0 ? (
                  <span
                    data-testid="search-result-counter"
                    className="rounded-lg border border-[#00E5FF]/25 bg-[#00E5FF]/8 px-2.5 py-1 text-xs font-medium text-[#A5F3FC] tabular-nums"
                  >
                    {(() => {
                      const effectiveTotal = Math.max(searchTotalCount, searchItems.length);
                      const totalLabel =
                        effectiveTotal >= 1000 ? '1,000+' : effectiveTotal.toLocaleString();
                      const countLabel = searchItems.length.toLocaleString();
                      return searchHasMore || effectiveTotal > searchItems.length
                        ? `1–${countLabel} of ${totalLabel}`
                        : `${countLabel} of ${totalLabel}`;
                    })()}
                  </span>
                ) : null}
              </div>
            </div>

            {!searchQuery.trim() && (
              <div className="space-y-7 pt-1">
                {/* Quick Catalog Shortcuts */}
                <section aria-label="Browse by catalog" className="grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-3">
                  {[
                    {
                      label: 'Live TV',
                      sub: `${liveChannels.length || discoverCatalog.livetv.length || 86} channels`,
                      icon: Radio,
                      accent: 'from-[#10B981]/28 via-[#06B6D4]/12 to-[#12121D] text-[#6EE7B7]',
                      onClick: () => setSearchType('livetv'),
                    },
                    {
                      label: 'Movies',
                      sub: 'Blockbusters',
                      icon: Clapperboard,
                      accent: 'from-[#06B6D4]/28 via-[#38BDF8]/12 to-[#12121D] text-[#67E8F9]',
                      onClick: () => setSearchType(1),
                    },
                    {
                      label: 'Series',
                      sub: 'Full seasons',
                      icon: Tv,
                      accent: 'from-[#F97316]/28 via-[#FB923C]/12 to-[#12121D] text-[#FDBA74]',
                      onClick: () => setSearchType(2),
                    },
                    {
                      label: 'K-Drama',
                      sub: 'Korean hits',
                      icon: Sparkles,
                      accent: 'from-[#EC4899]/28 via-[#8B5CF6]/12 to-[#12121D] text-[#F9A8D4]',
                      onClick: () => {
                        setCategory('kdrama');
                        setView('home');
                      },
                    },
                    {
                      label: 'Anime',
                      sub: 'Sub & Dub',
                      icon: Flame,
                      accent: 'from-[#8B5CF6]/30 via-[#A855F7]/12 to-[#12121D] text-[#D8B4FE]',
                      onClick: () => {
                        setCategory('anime');
                        setView('home');
                      },
                    },
                    {
                      label: 'AI Reels',
                      sub: 'Vertical shorts',
                      icon: Play,
                      accent: 'from-[#3B82F6]/28 via-[#6366F1]/12 to-[#12121D] text-[#93C5FD]',
                      onClick: () => {
                        setCategory('aireels');
                        setView('home');
                      },
                    },
                  ].map((shortcut) => {
                    const Icon = shortcut.icon;
                    return (
                      <button
                        key={shortcut.label}
                        type="button"
                        onClick={shortcut.onClick}
                        className={`flex flex-col items-start justify-between gap-1.5 rounded-xl border border-white/10 bg-gradient-to-br p-3 text-left transition-colors hover:border-[#8B5CF6]/55 active:scale-[0.98] ${shortcut.accent}`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-white">{shortcut.label}</p>
                          <p className="truncate text-[10px] text-white/65">{shortcut.sub}</p>
                        </div>
                      </button>
                    );
                  })}
                </section>

                {/* Popular Searches */}
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold tracking-wide text-[#8E8E98] uppercase">
                    Popular Searches
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {QUICK_SEARCHES.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => setSearchQuery(term)}
                        className="min-h-[38px] rounded-xl border border-[#262634] bg-[#14141F] px-3.5 text-xs font-medium text-[#E4E4E7] transition-colors hover:border-[#8B5CF6]/50 hover:bg-[#1C1C2C]"
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Filtered empty-query views OR full multi-shelf Catalog Discovery */}
                {searchType === 'livetv' ? (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-lg font-bold text-white">
                          All Live TV & Cable Channels
                        </h2>
                        <p className="text-xs text-[#8E8E98]">
                          PH Free TV, HBO, Cinemax, Animax & Sports ({(liveChannels.length || discoverCatalog.livetv.length)} channels)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSearchType(0)}
                        className="text-xs font-semibold text-[#67E8F9] hover:text-white"
                      >
                        Show all categories
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {(liveChannels.length > 0 ? liveChannels : discoverCatalog.livetv).map((item) => (
                        <PosterCard
                          key={`search-live-${item.id}`}
                          item={item}
                          className="poster-grid-card"
                          onSelect={handleSelectCard}
                        />
                      ))}
                    </div>
                  </section>
                ) : searchType === 1 ? (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-lg font-bold text-white">Popular Movies</h2>
                      <button
                        type="button"
                        onClick={() => {
                          setCategory('movie');
                          setView('home');
                        }}
                        className="text-xs font-semibold text-[#67E8F9] hover:text-white"
                      >
                        Open full Movies
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {discoverCatalog.movies.map((item) => (
                        <PosterCard
                          key={`search-mov-${item.id}`}
                          item={item}
                          className="poster-grid-card"
                          onSelect={handleSelectCard}
                        />
                      ))}
                    </div>
                  </section>
                ) : searchType === 2 ? (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-lg font-bold text-white">TV & Series</h2>
                      <button
                        type="button"
                        onClick={() => {
                          setCategory('tv');
                          setView('home');
                        }}
                        className="text-xs font-semibold text-[#67E8F9] hover:text-white"
                      >
                        Open full Series
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {discoverCatalog.series.map((item) => (
                        <PosterCard
                          key={`search-tv-${item.id}`}
                          item={item}
                          className="poster-grid-card"
                          onSelect={handleSelectCard}
                        />
                      ))}
                    </div>
                  </section>
                ) : searchType === 7 ? (
                  <section className="space-y-3 rounded-2xl border border-[#8B5CF6]/25 bg-[#12121D] p-5 text-center">
                    <p className="text-sm font-semibold text-white">Search AI Reels & Vertical Shorts</p>
                    <p className="text-xs text-[#A1A1B5]">
                      Type a title above or jump straight into the full AI Reels catalog.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setCategory('aireels');
                        setView('home');
                      }}
                      className="min-h-[40px] rounded-xl bg-[#8B5CF6] px-4 text-xs font-semibold text-white hover:bg-[#9F6BFF]"
                    >
                      Browse AI Reels Catalog
                    </button>
                  </section>
                ) : (
                  <>
                    {discoverLoading && hotSearchItems.length === 0 && (
                      <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                        {Array.from({ length: 12 }).map((_, i) => (
                          <div key={i} className="space-y-2 animate-pulse">
                            <div className="aspect-[2/3] w-full rounded-xl bg-[#1A1A22]" />
                            <div className="h-3 w-3/4 rounded bg-[#1A1A22]" />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Live TV & Cable Channels Showcase */}
                    {(liveChannels.length > 0 || discoverCatalog.livetv.length > 0) && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="font-display text-base font-bold text-white sm:text-lg">
                            Live TV · PH & Cable
                          </h2>
                          <button
                            type="button"
                            onClick={() => setSearchType('livetv')}
                            className="flex items-center gap-1 text-xs font-semibold text-[#67E8F9] hover:text-white"
                          >
                            See all {(liveChannels.length || discoverCatalog.livetv.length)}
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                          {(liveChannels.length > 0 ? liveChannels : discoverCatalog.livetv)
                            .slice(0, 12)
                            .map((item) => (
                              <PosterCard
                                key={`disc-live-${item.id}`}
                                item={item}
                                className="poster-grid-card"
                                onSelect={handleSelectCard}
                              />
                            ))}
                        </div>
                      </section>
                    )}

                    {/* Trending in Search */}
                    {hotSearchItems.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="font-display text-base font-bold text-white sm:text-lg">
                            Trending Now
                          </h2>
                          <button
                            type="button"
                            onClick={() => {
                              setCategory('trending');
                              setView('home');
                            }}
                            className="flex items-center gap-1 text-xs font-semibold text-[#A78BFA] hover:text-white"
                          >
                            Browse all
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                          {hotSearchItems.slice(0, 12).map((item) => (
                            <PosterCard
                              key={`disc-hot-${item.id}`}
                              item={item}
                              className="poster-grid-card"
                              onSelect={handleSelectCard}
                            />
                          ))}
                        </div>
                      </section>
                    )}

                    {/* Popular Movies */}
                    {discoverCatalog.movies.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="font-display text-base font-bold text-white sm:text-lg">
                            Popular Movies
                          </h2>
                          <button
                            type="button"
                            onClick={() => setSearchType(1)}
                            className="flex items-center gap-1 text-xs font-semibold text-[#67E8F9] hover:text-white"
                          >
                            See more
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                          {discoverCatalog.movies.slice(0, 12).map((item) => (
                            <PosterCard
                              key={`disc-mov-${item.id}`}
                              item={item}
                              className="poster-grid-card"
                              onSelect={handleSelectCard}
                            />
                          ))}
                        </div>
                      </section>
                    )}

                    {/* Hit Series & K-Drama */}
                    {(discoverCatalog.series.length > 0 || discoverCatalog.kdrama.length > 0) && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="font-display text-base font-bold text-white sm:text-lg">
                            Series & K-Drama
                          </h2>
                          <button
                            type="button"
                            onClick={() => setSearchType(2)}
                            className="flex items-center gap-1 text-xs font-semibold text-[#FDBA74] hover:text-white"
                          >
                            See more
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                          {[...discoverCatalog.series.slice(0, 6), ...discoverCatalog.kdrama.slice(0, 6)]
                            .filter((item, idx, arr) => arr.findIndex((x) => x.id === item.id) === idx)
                            .slice(0, 12)
                            .map((item) => (
                              <PosterCard
                                key={`disc-ser-${item.id}`}
                                item={item}
                                className="poster-grid-card"
                                onSelect={handleSelectCard}
                              />
                            ))}
                        </div>
                      </section>
                    )}

                    {/* Anime Collection */}
                    {discoverCatalog.anime.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="font-display text-base font-bold text-white sm:text-lg">
                            Anime
                          </h2>
                          <button
                            type="button"
                            onClick={() => {
                              setCategory('anime');
                              setView('home');
                            }}
                            className="flex items-center gap-1 text-xs font-semibold text-[#D8B4FE] hover:text-white"
                          >
                            Open Anime
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-6">
                          {discoverCatalog.anime.slice(0, 12).map((item) => (
                            <PosterCard
                              key={`disc-ani-${item.id}`}
                              item={item}
                              className="poster-grid-card"
                              onSelect={handleSelectCard}
                            />
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            )}

            {searchError && (
              <p className="rounded-xl bg-[#1C1618] px-4 py-3 text-xs text-[#F29A9D]">
                {searchError}
              </p>
            )}

            {searchQuery.trim() && !searchLoading && searchItems.length === 0 && !searchError && (
              <div className="rounded-2xl border border-[#24242D] bg-[#16161A] px-6 py-12 text-center">
                <p className="text-sm font-medium text-[#E4E4E7]">
                  No results found for &ldquo;{searchQuery.trim()}&rdquo;
                </p>
                <p className="mt-1 text-xs text-[#8E8E98]">
                  Try another title, Live TV channel (HBO, GMA, Kapamilya), or paste a direct stream URL.
                </p>
              </div>
            )}

            {searchItems.length > 0 && (
              <>
                {(searchType === 0 || searchType === 1 || searchType === 2) &&
                splitSearch.shouldSeparate ? (
                  <div data-testid="search-results-separated" className="space-y-8">
                    {splitSearch.general.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="font-display text-base font-bold text-white sm:text-lg">
                            Movies & Series
                            <span className="ml-2 text-xs font-medium text-[#8E8E98] tabular-nums">
                              ({splitSearch.general.length})
                            </span>
                          </h2>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                          {splitSearch.general.map((item) => (
                            <PosterCard
                              key={item.id}
                              item={item}
                              className="poster-grid-card"
                              onSelect={handleSelectCard}
                            />
                          ))}
                        </div>
                      </section>
                    )}

                    {splitSearch.hentai.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="font-display text-base font-bold text-[#F9A8D4] sm:text-lg">
                            Hentai
                            <span className="ml-2 text-xs font-medium text-[#8E8E98] tabular-nums">
                              ({splitSearch.hentai.length})
                            </span>
                          </h2>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                          {splitSearch.hentai.map((item) => (
                            <PosterCard
                              key={item.id}
                              item={item}
                              className="poster-grid-card"
                              onSelect={handleSelectCard}
                            />
                          ))}
                        </div>
                      </section>
                    )}

                    {splitSearch.porn.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="font-display text-base font-bold text-[#FDA4AF] sm:text-lg">
                            Porn
                            <span className="ml-2 text-xs font-medium text-[#8E8E98] tabular-nums">
                              ({splitSearch.porn.length})
                            </span>
                          </h2>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                          {splitSearch.porn.map((item) => (
                            <PosterCard
                              key={item.id}
                              item={item}
                              className="poster-grid-card"
                              onSelect={handleSelectCard}
                            />
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                ) : (
                  <div
                    data-testid="search-results-grid"
                    className="grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                  >
                    {searchItems.map((item) => (
                      <PosterCard
                        key={item.id}
                        item={item}
                        className="poster-grid-card"
                        onSelect={handleSelectCard}
                      />
                    ))}
                  </div>
                )}

                {searchHasMore && (
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                    <button
                      type="button"
                      disabled={searchLoadingMore || searchLoadingAll}
                      onClick={() => void handleLoadMoreSearch()}
                      className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[#2A2A34] bg-[#16161A] px-5 text-xs font-semibold text-[#F5F5F7] transition-colors hover:bg-[#22222B] disabled:opacity-60"
                    >
                      {searchLoadingMore ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Loading +100…
                        </>
                      ) : (
                        'Load +100 more'
                      )}
                    </button>

                    {searchLoadingAll ? (
                      <button
                        type="button"
                        onClick={handleStopLoadAll}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[#FF2E93]/45 bg-[#FF2E93]/15 px-5 text-xs font-semibold text-[#FDA4AF] transition-colors hover:bg-[#FF2E93]/25"
                      >
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Stop ({searchItems.length.toLocaleString()} loaded)
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={searchLoadingMore}
                        onClick={() => void handleLoadAllSearch()}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[#00E5FF]/40 bg-[#00E5FF]/10 px-5 text-xs font-semibold text-[#67E8F9] shadow-[0_0_16px_rgba(0,229,255,0.14)] transition-colors hover:bg-[#00E5FF]/20 disabled:opacity-60"
                      >
                        {searchTotalCount >= 1000
                          ? 'Load all (1,000+)'
                          : `Load all (~${Math.max(searchTotalCount, searchItems.length).toLocaleString()})`}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {view === 'world' && (
          <WorldChatView
            status={world.status}
            memberId={memberId}
            memberName={memberName}
            memberAvatar={memberAvatar}
            activeRoomCode={roomCode}
            onlineUsers={world.onlineUsers}
            liveRooms={world.liveRooms}
            messages={world.messages}
            onSendMessage={world.sendWorldMessage}
            onJoinLiveRoom={(targetCode) => handleJoinRoom(targetCode, memberName || 'Guest')}
            onCreateRoom={() => void handleCreateRoom(memberName || 'Guest')}
            onSaveName={(cleanName) => {
              setMemberName(cleanName);
              saveName(cleanName);
              setProfileSetupRequired(false);
            }}
            onOpenProfile={() => setProfileModalOpen(true)}
          />
        )}

        {view === 'rewards' && (
          <RewardsView
            config={rewards.config}
            gcashReceive={rewards.gcashReceive}
            adminRegistered={rewards.adminRegistered}
            user={rewards.user}
            withdrawals={rewards.withdrawals}
            earnLogs={rewards.earnLogs}
            adminOverview={rewards.adminOverview}
            adminWithdrawals={rewards.adminWithdrawals}
            adminIncomeLogs={rewards.adminIncomeLogs}
            loading={rewards.loading}
            onRegister={async (uname, pwd) => {
              let idToken: string | undefined;
              if (firebaseUser) {
                try {
                  idToken = await firebaseUser.getIdToken();
                } catch {
                  idToken = undefined;
                }
              }
              return rewards.register(uname, pwd, idToken);
            }}
            onLogin={rewards.login}
            onLogout={rewards.logout}
            onRefresh={rewards.refreshMe}
            onWithdraw={rewards.requestWithdrawal}
            onGoWatch={() => setView('home')}
            onRefreshAdmin={rewards.refreshAdminOverview}
            onUpdateGcashReceive={rewards.updateGcashReceive}
            onAddIncomeLog={rewards.addIncomeLog}
            onDeleteIncomeLog={rewards.deleteIncomeLog}
            onUpdateConfig={rewards.updateAdminConfig}
            onMarkManualPaid={rewards.markManualPaid}
            onRejectWithdrawal={rewards.rejectWithdrawal}
            isGoogleAdmin={isAdminUser(firebaseUser)}
            googleEmail={firebaseUser?.email || null}
            onConnectGoogleAdmin={async () => {
              try {
                await signInWithGoogle();
              } catch {
                // popup cancelled or blocked
              }
            }}
            onBroadcastForceRefresh={async ({ message, delaySec }) => {
              const reloadId = generateReloadId();
              triggeredReloadIdsRef.current.add(reloadId);
              const wsRes = await rewards.broadcastForceRefresh({
                reloadId,
                message,
                delaySec,
                senderMemberId: memberId,
              });
              let syncedFirestore = false;
              if (firebaseUser && isAdminUser(firebaseUser)) {
                try {
                  await publishAppReloadToFirestore(
                    {
                      reloadId,
                      message,
                      delaySec,
                      senderMemberId: memberId,
                      announcedBy: 'kiro',
                    },
                    firebaseUser,
                  );
                  syncedFirestore = true;
                } catch {
                  syncedFirestore = false;
                }
              }
              return {
                ok: wsRes.ok || syncedFirestore,
                notifiedWs: wsRes.notifiedClients ?? 0,
                syncedFirestore,
                error: !wsRes.ok && !syncedFirestore ? wsRes.error : undefined,
              };
            }}
          />
        )}
        </div>

        {(view === 'room' || Boolean(roomCode && room.media)) && (
          <div
            aria-hidden={!showPipLayout && view !== 'room'}
            className={
              showPipLayout
                ? 'fixed inset-0 z-[9999] h-dvh w-screen overflow-hidden bg-black'
                : view === 'room'
                  ? 'space-y-4'
                  : 'pointer-events-none fixed -left-[9999px] top-0 h-[180px] w-[320px] overflow-hidden opacity-0'
            }
          >
            {/* Room header bar */}
            <div className={showPipLayout ? 'hidden' : 'flex flex-wrap items-center justify-between gap-2.5'}>
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex items-center gap-1.5 text-xs font-medium text-[#E4E4E7]">
                  {room.status === 'connected' ? (
                    <Wifi className="h-3.5 w-3.5 text-[#10B981]" />
                  ) : (
                    <WifiOff className="h-3.5 w-3.5 text-[#F59E0B]" />
                  )}
                  {room.status === 'connected'
                    ? 'Synced'
                    : room.status === 'reconnecting'
                      ? 'Reconnecting…'
                      : 'Connecting…'}
                </span>
                <span className="text-[#3A3A46]" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs text-[#A1A1AA] tabular-nums">
                  {room.members.length || 1} watching
                </span>
                {roomCode && (
                  <>
                    <span className="hidden text-[#4C1D95] sm:inline" aria-hidden="true">
                      ·
                    </span>
                    <span className="hidden rounded-md border border-[#A855F7]/55 bg-[#2E1065]/75 px-2 py-0.5 font-mono text-xs font-bold text-[#F3E8FF] shadow-[0_0_12px_rgba(168,85,247,0.35)] sm:inline">
                      {roomCode}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        room.settings.isPublic
                          ? 'border-[#22D3EE]/35 bg-[#082F49]/50 text-[#67E8F9]'
                          : 'border-[#EC4899]/45 bg-[#2A1424] text-[#F9A8D4]'
                      }`}
                    >
                      {room.settings.isPublic ? (
                        <Globe className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3 w-3" aria-hidden="true" />
                      )}
                      {room.settings.isPublic ? 'Public' : 'Private'}
                      {room.settings.maxMembers > 0
                        ? ` · ${room.members.length}/${room.settings.maxMembers}`
                        : ''}
                    </span>
                  </>
                )}
                {rewards.user && (
                  <button
                    type="button"
                    onClick={() => setView('rewards')}
                    className="inline-flex items-center gap-1 rounded-md border border-[#22D3EE]/45 bg-[#06B6D4]/15 px-2 py-0.5 text-[11px] font-bold text-[#67E8F9] tabular-nums hover:bg-[#06B6D4]/25"
                  >
                    <Coins className="h-3 w-3" />
                    {formatPhpFromCentavos(rewards.user.balanceCentavos)}
                    {rewards.lastEarnFlash && Date.now() - rewards.lastEarnFlash.ts < 8000 && (
                      <span className="text-[#6EE7B7]">
                        +{formatPhpFromCentavos(rewards.lastEarnFlash.centavos)}
                      </span>
                    )}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#22D3EE]/45 bg-[#082F49]/60 px-3 text-xs font-semibold text-[#67E8F9] shadow-[0_0_14px_rgba(34,211,238,0.2)] hover:border-[#22D3EE] hover:bg-[#082F49]/90 whitespace-nowrap"
                >
                  {copiedInvite ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#10B981]" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Invite
                    </>
                  )}
                </button>
                {room.isHost && (
                  <button
                    type="button"
                    onClick={() => setView('search')}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#8B5CF6]/40 bg-[#1B1630] px-3 text-xs font-semibold text-[#E9D5FF] hover:border-[#A855F7] hover:bg-[#271F45] whitespace-nowrap"
                  >
                    <Film className="h-3.5 w-3.5 text-[#C084FC]" />
                    Switch
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLeaveRoom}
                  aria-label="Leave watch room"
                  className="flex min-h-[38px] w-[38px] items-center justify-center rounded-xl border border-[#8B5CF6]/25 bg-[#141422] text-[#A1A1B5] hover:border-[#EC4899]/50 hover:bg-[#2A1424] hover:text-white"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Always-visible Members + Host + Live Join/Leave Banner */}
            <div
              data-testid="room-members-bar"
              className={
                showPipLayout
                  ? 'hidden'
                  : 'flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#8B5CF6]/25 bg-[#10101A]/90 px-3 py-2 shadow-[0_0_20px_rgba(139,92,246,0.08)]'
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                {room.members.map((m) => {
                  const isSelf = m.id === memberId;
                  return (
                    <span
                      key={m.id}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E1E25] pl-1.5 pr-2.5 py-1 text-xs font-medium text-[#E4E4E7]"
                    >
                      <UserAvatar
                        name={m.name}
                        avatar={isSelf ? memberAvatar || m.avatar : m.avatar}
                        color={m.color}
                        size="xs"
                      />
                      <span className="max-w-[110px] truncate">
                        {m.name}
                        {isSelf ? ' (You)' : ''}
                      </span>
                      {m.isHost && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#F59E0B]">
                          <Crown className="h-3 w-3" aria-label="Host" />
                          Host
                        </span>
                      )}
                    </span>
                  );
                })}
                {room.members.length === 0 && (
                  <span className="text-xs text-[#8E8E98]">Joining room…</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {room.notice && (
                  <span
                    data-testid="room-activity-banner"
                    className="rounded-lg bg-[#8B5CF6]/18 px-2.5 py-1 text-xs font-medium text-[#DDD6FE]"
                  >
                    {room.notice}
                  </span>
                )}
                {editingName ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = nameDraft.trim().slice(0, 28);
                      if (clean) {
                        setMemberName(clean);
                        saveName(clean);
                        setProfileSetupRequired(false);
                      }
                      setEditingName(false);
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      placeholder="Your name"
                      aria-label="Edit display name"
                      maxLength={28}
                      autoFocus
                      className="min-h-[32px] w-28 rounded-lg border border-[#2E2E3A] bg-[#0F0F13] px-2 text-xs text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="min-h-[32px] rounded-lg bg-[#8B5CF6] px-2.5 text-xs font-semibold text-white hover:bg-[#9F6BFF]"
                    >
                      Save
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setProfileModalOpen(true)}
                    className="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#1D1D24] pl-1.5 pr-2.5 text-[11px] font-medium text-[#E4E4E7] hover:bg-[#262634] hover:text-white whitespace-nowrap"
                  >
                    <UserAvatar name={memberName} avatar={memberAvatar} size="xs" />
                    <span className="max-w-[96px] truncate">{memberName}</span>
                    <Pencil className="h-3 w-3 text-[#C084FC]" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {/* 2-Column Theater Layout on Desktop, Stacked Player + Tabs on Mobile */}
            <div
              className={
                showPipLayout
                  ? 'h-full w-full'
                  : 'grid grid-cols-1 gap-4 lg:grid-cols-[1fr_360px] lg:items-start'
              }
            >
              <div className={showPipLayout ? 'h-full w-full' : 'space-y-3 -mx-4 sm:mx-0'}>
                {room.media ? (
                  <>
                    <SyncedPlayer
                      title={
                        room.media.id.startsWith('iptv_')
                          ? `${room.media.title} · LIVE`
                          : room.media.subjectType === 2
                            ? `${room.media.title} · S${room.media.season} E${room.media.episode}`
                            : room.media.title
                      }
                      poster={room.media.poster}
                      sources={sources}
                      activeSourceIndex={activeSourceIndex}
                      useProxy={useProxy}
                      isLoadingStream={streamLoading}
                      streamWarning={streamWarning}
                      isHost={room.isHost}
                      playback={room.playback}
                      getServerNowMs={room.getServerNowMs}
                      cues={subtitleCues}
                      subtitlesEnabled={subtitlesEnabled}
                      subtitleOffsetSec={subtitleOffsetSec}
                      subtitleSize={subtitleSize}
                      subtitleFontPx={subtitleFontPx}
                      subtitleBgOpacity={subtitleBgOpacity}
                      reactions={room.reactions}
                      messages={room.messages}
                      members={room.members}
                      memberId={memberId}
                      notice={room.notice}
                      onUserPlayPause={(playing, pos) => room.sendPlaybackUpdate(playing, pos)}
                      onHostHeartbeat={(playing, pos) => room.sendHostHeartbeat(playing, pos)}
                      onWatchHeartbeat={rewards.user ? handleWatchHeartbeat : undefined}
                      onUserSeek={(pos) => room.sendSeek(pos)}
                      onAutoMirrorChange={handleMirrorChange}
                      onToggleSubtitles={() => setSubtitlesEnabled((v) => !v)}
                      subtitles={subtitles}
                      selectedSubtitleId={selectedSubtitleId}
                      onSelectSubtitle={handleSelectSubtitle}
                      onChangeSubtitleOffset={setSubtitleOffsetSec}
                      onRequestResync={room.requestResync}
                      onOpenSources={() => setRoomTab('sources')}
                      onOpenChannels={
                        liveChannels.length > 0 ? () => setRoomTab('channels') : undefined
                      }
                      onRetryStream={handleRetryStream}
                      onSendChat={room.sendChat}
                      onSendReaction={room.sendReaction}
                    />

                    <div className={showPipLayout ? 'hidden' : 'px-4 sm:px-0 space-y-1.5'}>
                      <h1 className="font-display text-lg font-bold text-[#F5F5F7] sm:text-xl">
                        {room.media.title}
                      </h1>
                      <p className="text-xs text-[#A1A1AA]">
                        {activeDetail?.year ? `${activeDetail.year} · ` : ''}
                        {room.media.id.startsWith('iptv_')
                          ? `Live TV · ${activeDetail?.country || 'PH & Cable'}`
                          : room.media.subjectType === 2
                            ? `Season ${room.media.season}, Episode ${room.media.episode}`
                            : 'Movie'}
                        {sources[activeSourceIndex]
                          ? ` · ${sources[activeSourceIndex].label}`
                          : ''}
                        {subtitlesEnabled && subtitleCues.length > 0 ? ' · Subtitles on' : ''}
                      </p>
                      {activeDetail?.description && (
                        <p className="line-clamp-3 pt-1 text-xs leading-relaxed text-[#8E8E98] max-w-2xl">
                          {activeDetail.description}
                        </p>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="mx-4 sm:mx-0 flex aspect-video flex-col items-center justify-center gap-4 rounded-2xl border border-[#24242D] bg-[#141418] p-6 text-center">
                    <div className="space-y-1">
                      <h2 className="font-display text-xl font-bold text-[#F5F5F7]">
                        {room.status === 'connecting' || room.status === 'reconnecting'
                          ? `Joining Room ${roomCode}…`
                          : `Room ${roomCode} is ready`}
                      </h2>
                      <p className="text-xs text-[#A1A1AA] max-w-sm">
                        {room.status === 'connecting' || room.status === 'reconnecting'
                          ? 'Syncing player and room state from the host…'
                          : room.hostId && !room.isHost
                            ? 'Waiting for the host to pick a movie or video link to start watching together.'
                            : 'Pick a movie from the catalog or join or create a room to start watching together.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => openDialog('room')}
                        className="min-h-[44px] rounded-xl bg-[#8B5CF6] px-4 text-xs font-semibold text-white hover:bg-[#9F6BFF]"
                      >
                        Join Room or Create Room
                      </button>
                      <button
                        type="button"
                        onClick={() => setView('search')}
                        className="min-h-[44px] rounded-xl bg-[#23232B] px-4 text-xs font-semibold text-white hover:bg-[#2F2F3B]"
                      >
                        Browse Movies
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right / Bottom Room Panel */}
              <div className={showPipLayout ? 'hidden' : undefined}>
              <RoomPanel
                activeTab={roomTab}
                onTabChange={setRoomTab}
                members={room.members}
                memberId={memberId}
                isHost={room.isHost}
                roomSettings={room.settings}
                onUpdateRoomSettings={room.updateRoomSettings}
                onTransferHost={room.transferHost}
                messages={room.messages}
                onSendChat={room.sendChat}
                onSendReaction={room.sendReaction}
                seasons={activeDetail?.seasons || []}
                currentSeason={room.media?.season || 1}
                currentEpisode={room.media?.episode || 1}
                onSelectEpisode={handleSelectEpisode}
                subtitles={subtitles}
                selectedSubtitleId={selectedSubtitleId}
                subtitlesEnabled={subtitlesEnabled}
                subtitleOffsetSec={subtitleOffsetSec}
                subtitleSize={subtitleSize}
                subtitleFontPx={subtitleFontPx}
                subtitleBgOpacity={subtitleBgOpacity}
                subtitleStatus={subtitleStatus}
                currentMediaTitle={room.media?.title}
                onSelectSubtitle={handleSelectSubtitle}
                onToggleSubtitles={() => setSubtitlesEnabled((v) => !v)}
                onChangeOffset={setSubtitleOffsetSec}
                onChangeSubFontPx={(px) => {
                  setSubtitleFontPx(px);
                  saveSubFontPx(px);
                }}
                onChangeSubBgOpacity={(pct) => {
                  setSubtitleBgOpacity(pct);
                  saveSubBgOpacity(pct);
                }}
                onUploadSubtitleFile={(file) => void handleUploadSubtitleFile(file)}
                onAddCustomSubtitleUrl={handleAddCustomSubtitleUrl}
                onSearchOnlineSubtitles={handleSearchOnlineSubtitles}
                sources={sources}
                activeSourceIndex={activeSourceIndex}
                useProxy={useProxy}
                onSelectMirror={handleMirrorChange}
                onLoadCustomVideoUrl={(url, title, subUrl) =>
                  void handleLoadCustomVideo(url, title, subUrl)
                }
                liveChannels={liveChannels}
                liveChannelMeta={liveChannelMeta}
                currentMediaId={room.media?.id || ''}
                checkingChannels={checkingChannels}
                onSelectChannel={(ch) => void handleSelectMovie(ch, 1, 1)}
                onCheckChannelsHealth={() => void handleCheckChannelsHealth()}
              />
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Compact persistent bar when host or viewer browses Home/Search/World while keeping the room playing */}
      {!showPipLayout && roomCode && room.media && view !== 'room' && (
        <div
          data-testid="active-room-dock"
          className="fixed inset-x-3 bottom-[74px] z-40 mx-auto flex max-w-md items-center justify-between gap-2.5 rounded-2xl border border-[#8B5CF6]/45 bg-[#10101A] p-2 shadow-md lg:inset-x-auto lg:bottom-5 lg:right-5 lg:w-[360px]"
        >
          <button
            type="button"
            onClick={() => setView('room')}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            {room.media.poster ? (
              <img
                src={room.media.poster}
                alt=""
                className="h-10 w-10 shrink-0 rounded-xl object-cover bg-[#181822]"
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#8B5CF6]/20 text-[#C4B5FD]">
                <Film className="h-4.5 w-4.5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-white">
                {room.media.title}
              </p>
              <p className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA]">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    room.playback?.isPlaying ? 'bg-[#10B981] animate-pulse' : 'bg-[#71717A]'
                  }`}
                />
                {room.playback?.isPlaying ? 'Playing' : 'Paused'} · Room {roomCode}
              </p>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setView('room')}
            className="shrink-0 rounded-xl bg-[#8B5CF6] px-3 py-2 text-[11px] font-semibold text-white hover:bg-[#9F6BFF] whitespace-nowrap"
          >
            Return
          </button>
          <button
            type="button"
            onClick={handleLeaveRoom}
            aria-label="Leave room and stop playback"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[#A1A1AA] hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Floating Mobile Bottom Navigation Dock */}
      <nav
        aria-label="Mobile navigation"
        className={
          showPipLayout
            ? 'hidden'
            : 'fixed inset-x-3 bottom-3 z-40 grid h-[62px] grid-cols-5 rounded-[22px] border border-[#8B5CF6]/35 bg-[#0A0A14] shadow-md pb-safe lg:hidden'
        }
      >
        <button
          type="button"
          onClick={() => setView('home')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold whitespace-nowrap transition-colors ${
            view === 'home' ? 'text-[#67E8F9]' : 'text-[#9A9AB2]'
          }`}
        >
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-xl transition-all ${
              view === 'home'
                ? 'bg-gradient-to-br from-[#A855F7] to-[#06B6D4] text-white shadow-[0_0_14px_rgba(168,85,247,0.65)]'
                : ''
            }`}
          >
            <Home className="h-4.5 w-4.5" />
          </span>
          Home
        </button>
        <button
          type="button"
          onClick={() => setView('world')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold whitespace-nowrap transition-colors ${
            view === 'world' ? 'text-[#67E8F9]' : 'text-[#9A9AB2]'
          }`}
        >
          <span
            className={`relative flex h-7 w-7 items-center justify-center rounded-xl transition-all ${
              view === 'world'
                ? 'bg-gradient-to-br from-[#A855F7] to-[#06B6D4] text-white shadow-[0_0_14px_rgba(34,211,238,0.65)]'
                : ''
            }`}
          >
            <Globe className="h-4.5 w-4.5" />
            {world.liveRooms.length > 0 && (
              <span
                className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-[#10101D] bg-[#22D3EE]"
                aria-hidden="true"
              />
            )}
          </span>
          World Chat
        </button>
        <button
          type="button"
          onClick={() => setView('search')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold whitespace-nowrap transition-colors ${
            view === 'search' ? 'text-[#67E8F9]' : 'text-[#9A9AB2]'
          }`}
        >
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-xl transition-all ${
              view === 'search'
                ? 'bg-gradient-to-br from-[#A855F7] to-[#06B6D4] text-white shadow-[0_0_14px_rgba(168,85,247,0.65)]'
                : ''
            }`}
          >
            <Search className="h-4.5 w-4.5" />
          </span>
          Search
        </button>
        <button
          type="button"
          onClick={() => {
            if (roomCode) {
              setView('room');
            } else {
              openDialog('room');
            }
          }}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold whitespace-nowrap transition-colors ${
            view === 'room' ? 'text-[#67E8F9]' : 'text-[#9A9AB2]'
          }`}
        >
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-xl transition-all ${
              view === 'room'
                ? 'bg-gradient-to-br from-[#A855F7] to-[#06B6D4] text-white shadow-[0_0_14px_rgba(168,85,247,0.65)]'
                : ''
            }`}
          >
            <Users className="h-4.5 w-4.5" />
          </span>
          {roomCode ? 'Room' : 'Join'}
        </button>
        <button
          type="button"
          onClick={() => setView('rewards')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold whitespace-nowrap transition-colors ${
            view === 'rewards' ? 'text-[#67E8F9]' : 'text-[#9A9AB2]'
          }`}
        >
          <span
            className={`relative flex h-7 w-7 items-center justify-center rounded-xl transition-all ${
              view === 'rewards'
                ? 'bg-gradient-to-br from-[#06B6D4] to-[#8B5CF6] text-white shadow-[0_0_14px_rgba(34,211,238,0.65)]'
                : ''
            }`}
          >
            <Coins className="h-4.5 w-4.5" />
          </span>
          Rewards
        </button>
      </nav>

      {/* Bottom Sheet / Modal for Room Code & Custom Video Link */}
      <CustomLinkSheet
        key={`${sheetMode}-${sheetOpen}`}
        open={showPipLayout ? false : sheetOpen}
        initialMode={sheetMode}
        currentName={memberName}
        firebaseUserEmail={firebaseUser?.email || null}
        isSignedInToCloud={Boolean(firebaseUser?.emailVerified)}
        unsyncedLocalCount={unsyncedLocalLinks.length}
        onClose={() => setSheetOpen(false)}
        onJoinRoom={handleJoinRoom}
        onCreateRoom={(n) => void handleCreateRoom(n)}
        onLoadCustomLink={(vUrl, t, sUrl, n, poster) =>
          void handleLoadCustomVideo(vUrl, t, sUrl, n, poster)
        }
        onSignInCloud={handleSignInCloud}
        onSignOutCloud={handleSignOutCloud}
        onSyncLocalToCloud={handleSyncLocalToCloud}
        savedLinks={savedDirectLinks}
        onSelectSavedLink={(item) => {
          setSheetOpen(false);
          void handleSelectMovie(item, 1, 1);
        }}
        onSaveToCatalog={handleSaveCustomToCatalog}
      />

      {/* Centered Neon Popup Notice (Host-only lock / Room capacity alerts) */}
      {!showPipLayout && joinRejectedNotice && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="room-notice-title"
          onClick={() => setJoinRejectedNotice('')}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-gradient-to-br from-[#A855F7]/75 via-[#EC4899]/60 to-[#22D3EE]/75 p-[1px] shadow-[0_0_44px_rgba(168,85,247,0.38),0_0_26px_rgba(34,211,238,0.22)]"
          >
            <div className="relative overflow-hidden rounded-[15px] bg-[#0B0B14]/95 p-5 sm:p-6">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-16 left-1/2 h-36 w-56 -translate-x-1/2 rounded-full bg-gradient-to-r from-[#A855F7]/25 via-[#EC4899]/20 to-[#22D3EE]/25 blur-3xl"
              />

              <div className="relative flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#A855F7]/45 bg-gradient-to-br from-[#A855F7]/25 via-[#EC4899]/15 to-[#06B6D4]/25 text-[#F3E8FF] shadow-[0_0_18px_rgba(168,85,247,0.35)]">
                    {roomCode ? (
                      <Crown className="h-5 w-5 text-[#FBBF24]" aria-hidden="true" />
                    ) : (
                      <Lock className="h-5 w-5 text-[#F472B6]" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <h2 id="room-notice-title" className="font-display text-base font-bold text-white">
                      {roomCode ? 'Host Controls Playback' : 'Room Notice'}
                    </h2>
                    {roomCode && (
                      <p className="mt-0.5 text-[11px] font-medium text-[#A1A1B5]">
                        Active room{' '}
                        <span className="font-mono font-bold text-[#67E8F9]">{roomCode}</span>
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setJoinRejectedNotice('')}
                  aria-label="Close popup"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#A1A1B5] transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="relative mt-4 text-sm leading-relaxed text-[#E4E4E7]">
                {joinRejectedNotice}
              </p>

              <div className="relative mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setJoinRejectedNotice('')}
                  className="min-h-[42px] rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-[#D4D4D8] transition-colors hover:bg-white/10 hover:text-white"
                >
                  Dismiss
                </button>
                {roomCode && (
                  <button
                    type="button"
                    onClick={() => {
                      const stayOnSearch = view === 'search';
                      setJoinRejectedNotice('');
                      setSheetOpen(false);
                      handleLeaveRoom();
                      if (stayOnSearch) {
                        setView('search');
                      }
                    }}
                    className="flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#EC4899] via-[#A855F7] to-[#06B6D4] px-5 text-xs font-bold text-white shadow-[0_0_24px_rgba(236,72,153,0.45),0_0_16px_rgba(34,211,238,0.35)] transition-all hover:brightness-110 active:scale-[0.98]"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Out from Room
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {pendingAppReload && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="app-update-title"
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
        >
          <div className="w-full max-w-sm rounded-2xl bg-gradient-to-br from-[#22D3EE]/85 via-[#A855F7]/80 to-[#EC4899]/85 p-[1px] shadow-[0_0_48px_rgba(34,211,238,0.38),0_0_28px_rgba(236,72,153,0.3)]">
            <div className="relative overflow-hidden rounded-[15px] bg-[#0B0B14]/95 p-5 sm:p-6">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-16 left-1/2 h-36 w-60 -translate-x-1/2 rounded-full bg-gradient-to-r from-[#22D3EE]/25 via-[#A855F7]/25 to-[#EC4899]/25 blur-3xl"
              />

              <div className="relative flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#22D3EE]/50 bg-gradient-to-br from-[#22D3EE]/20 via-[#A855F7]/20 to-[#EC4899]/20 text-[#67E8F9] shadow-[0_0_20px_rgba(34,211,238,0.35)]">
                  <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 id="app-update-title" className="font-display text-base font-bold text-white">
                    App Update &amp; Fixes
                  </h2>
                  <p className="mt-0.5 text-[11px] font-medium text-[#A1A1B5]">
                    Announcement from{' '}
                    <span className="font-mono font-bold text-[#67E8F9]">
                      {pendingAppReload.announcedBy || 'kiro'}
                    </span>
                  </p>
                </div>
              </div>

              <p className="relative mt-4 text-sm leading-relaxed text-[#E4E4E7]">
                {pendingAppReload.message}
              </p>

              <div className="relative mt-4 space-y-2">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#22D3EE] via-[#A855F7] to-[#EC4899] transition-all duration-700"
                    style={{
                      width:
                        pendingAppReload.delaySec > 0
                          ? `${Math.max(
                              8,
                              Math.min(
                                100,
                                Math.round(
                                  ((pendingAppReload.delaySec - reloadCountdownSec) /
                                    pendingAppReload.delaySec) *
                                    100,
                                ),
                              ),
                            )}%`
                          : '100%',
                    }}
                  />
                </div>
                <p className="text-center text-xs font-semibold text-[#A5F3FC] tabular-nums">
                  {reloadCountdownSec > 0
                    ? `Refreshing automatically in ${reloadCountdownSec}s...`
                    : 'Reloading app now...'}
                </p>
              </div>

              <div className="relative mt-4 flex justify-end">
                <button
                  type="button"
                  onClick={() => executeAppReload(pendingAppReload.reloadId)}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#06B6D4] via-[#A855F7] to-[#EC4899] px-5 text-xs font-bold text-white shadow-[0_0_24px_rgba(34,211,238,0.4),0_0_16px_rgba(236,72,153,0.35)] transition-all hover:brightness-110 active:scale-[0.98]"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Reload Now
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* First-open profile setup & always-available profile editor */}
      <ProfileModal
        open={!showPipLayout && !appAuthMode.active && profileModalOpen}
        required={profileSetupRequired}
        currentName={profileSetupRequired ? getSavedName() : memberName}
        currentAvatar={memberAvatar}
        googlePhotoUrl={firebaseUser?.photoURL || null}
        onSave={(nextName, nextAvatar) => {
          const saved = saveProfile(nextName, nextAvatar);
          if (saved.name) setMemberName(saved.name);
          setMemberAvatar(saved.avatar);
          setProfileSetupRequired(false);
          setProfileModalOpen(false);
          const nativeBridge = (window as Window & {
            SabayWatchNative?: { onProfileSaved?: (name: string) => void };
          }).SabayWatchNative;
          nativeBridge?.onProfileSaved?.(saved.name);
        }}
        onClose={() => {
          if (!profileSetupRequired) {
            setProfileModalOpen(false);
          }
        }}
      />
    </div>
  );
}
