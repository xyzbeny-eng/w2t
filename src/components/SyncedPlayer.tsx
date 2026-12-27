import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { MediaPlayer, supportsMediaSource, type MediaPlayerClass } from 'dashjs';
import {
  AlertCircle,
  Loader2,
  Maximize,
  MessageSquare,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Check,
  Send,
  Smartphone,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ChatMessage, RoomMember, RoomPlaybackState, StreamSource, SubtitleTrack } from '../shared/types';
import { computeDriftCorrection, computeExpectedTime, formatTime } from '../shared/sync';
import { findActiveCueText, type SubtitleCue } from '../shared/subtitles';
import type { ReactionBurst } from '../hooks/useWatchRoom';
import type { SubtitleSize } from '../lib/storage';
import { UserAvatar } from './UserAvatar';

interface SyncedPlayerProps {
  title: string;
  poster?: string;
  sources: StreamSource[];
  activeSourceIndex: number;
  useProxy: boolean;
  isLoadingStream: boolean;
  streamWarning?: string;
  isHost: boolean;
  playback: RoomPlaybackState | null;
  getServerNowMs: () => number;
  cues: SubtitleCue[];
  subtitlesEnabled: boolean;
  subtitleOffsetSec: number;
  subtitleSize?: SubtitleSize;
  subtitleFontPx?: number;
  subtitleBgOpacity?: number;
  reactions: ReactionBurst[];
  messages?: ChatMessage[];
  members?: RoomMember[];
  memberId?: string;
  notice: string;
  onUserPlayPause: (isPlaying: boolean, positionSec: number) => void;
  onHostHeartbeat?: (isPlaying: boolean, positionSec: number) => void;
  onWatchHeartbeat?: (isPlaying: boolean, positionSec: number) => void;
  onUserSeek: (positionSec: number) => void;
  onAutoMirrorChange: (nextIndex: number, nextUseProxy: boolean, isAutoFailover?: boolean) => void;
  onToggleSubtitles: () => void;
  onRequestResync: () => void;
  onOpenSources: () => void;
  onOpenChannels?: () => void;
  onRetryStream: () => void;
  subtitles?: SubtitleTrack[];
  selectedSubtitleId?: string | null;
  onSelectSubtitle?: (track: SubtitleTrack | null) => void;
  onChangeSubtitleOffset?: (nextOffset: number) => void;
  onSendChat?: (text: string) => void;
  onSendReaction?: (emoji: string) => void;
}

const MINI_REACTIONS = ['❤️', '😂', '🔥', '😮', '👏'];

const SUB_SIZE_PX: Record<SubtitleSize, number> = {
  sm: 14,
  md: 18,
  lg: 22,
  xl: 26,
};

function canPlayDashSource(source: StreamSource | null): boolean {
  if (!source || !supportsMediaSource()) return false;
  const codec = (source.codec || '').toLowerCase();
  if (codec.includes('265') || codec.includes('hevc') || codec.includes('hev') || codec.includes('hvc')) {
    if (typeof MediaSource === 'undefined' || typeof MediaSource.isTypeSupported !== 'function') {
      return false;
    }
    return (
      MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L90.90"') ||
      MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L90.90"')
    );
  }
  return true;
}

export function SyncedPlayer({
  title,
  poster,
  sources,
  activeSourceIndex,
  useProxy,
  isLoadingStream,
  streamWarning,
  isHost,
  playback,
  getServerNowMs,
  cues,
  subtitlesEnabled,
  subtitleOffsetSec,
  subtitleSize = 'md',
  subtitleFontPx,
  subtitleBgOpacity = 0,
  reactions,
  messages = [],
  members = [],
  memberId = '',
  notice,
  onUserPlayPause,
  onHostHeartbeat,
  onWatchHeartbeat,
  onUserSeek,
  onAutoMirrorChange,
  onToggleSubtitles,
  onRequestResync,
  onOpenSources,
  onOpenChannels,
  onRetryStream,
  subtitles = [],
  selectedSubtitleId = null,
  onSelectSubtitle,
  onChangeSubtitleOffset,
  onSendChat,
  onSendReaction,
}: SyncedPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const dashRef = useRef<MediaPlayerClass | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const miniChatEndRef = useRef<HTMLDivElement | null>(null);
  const miniPeekTimerRef = useRef<number | null>(null);
  const failedAttemptsRef = useRef<Set<string>>(new Set());
  const isSeekingLocalRef = useRef<boolean>(false);

  const [isPlayingLocal, setIsPlayingLocal] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [autoMutedNotice, setAutoMutedNotice] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
  const [inPip, setInPip] = useState(false);
  const [orientationMode, setOrientationMode] = useState<'portrait' | 'landscape'>(() =>
    typeof window !== 'undefined' && window.innerWidth > window.innerHeight ? 'landscape' : 'portrait',
  );
  const [miniChatOpen, setMiniChatOpen] = useState(false);
  const [miniChatInput, setMiniChatInput] = useState('');
  const [miniUnread, setMiniUnread] = useState(0);
  const [miniPeek, setMiniPeek] = useState<ChatMessage | null>(null);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const lastSeenMsgCountRef = useRef(messages.length);
  const [playerError, setPlayerError] = useState<string>('');
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [mirrorNotice, setMirrorNotice] = useState<string>('');
  const [compatMode, setCompatMode] = useState(false);
  const [compatBaseSec, setCompatBaseSec] = useState(0);
  const [liveCompatSeq, setLiveCompatSeq] = useState(0);
  const [volumeBoost, setVolumeBoost] = useState<number>(1.0); // default 1.0x keeps native hardware A/V lip-sync zero-lag
  const autoplayBlockedRef = useRef(false);
  const isBufferingRef = useRef(false);
  const playerErrorRef = useRef('');
  const playbackRef = useRef<RoomPlaybackState | null>(playback);
  const noVideoTimerRef = useRef<number | null>(null);
  const compatSeekGraceUntilRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);

  const inFullscreen = isFullscreen || isPseudoFullscreen;
  const resolvedSubFontPx = subtitleFontPx ?? SUB_SIZE_PX[subtitleSize] ?? 18;
  const clampedSubOpacity = Math.max(0, Math.min(100, subtitleBgOpacity));

  playbackRef.current = playback;

  useEffect(() => {
    autoplayBlockedRef.current = autoplayBlocked;
  }, [autoplayBlocked]);

  useEffect(() => {
    isBufferingRef.current = isBuffering;
  }, [isBuffering]);

  useEffect(() => {
    playerErrorRef.current = playerError;
  }, [playerError]);

  const activeSource = sources[activeSourceIndex] || sources[0] || null;
  const activeIsDash = Boolean(
    activeSource && (activeSource.isDash || activeSource.url.toLowerCase().includes('.mpd')),
  );
  const dashSupportedForActive = activeIsDash ? canPlayDashSource(activeSource) : false;
  const usingCompat = Boolean(
    activeSource &&
      activeSource.compatUrl &&
      (activeSource.needsCompat || compatMode || (activeIsDash && !dashSupportedForActive)),
  );

  useEffect(() => {
    if (activeSource?.isLive && compatBaseSec !== 0) {
      setCompatBaseSec(0);
    }
  }, [activeSource?.isLive, compatBaseSec]);

  const updateCompatBase = useCallback((sec: number) => {
    const clean = Math.max(0, Math.round(sec * 100) / 100);
    compatSeekGraceUntilRef.current = Date.now() + 14_000;
    setCompatBaseSec(clean);
    setCurrentTime(0);
  }, []);

  const activeUrl = useMemo(() => {
    if (!activeSource) return '';
    if (usingCompat && activeSource.compatUrl) {
      if (activeSource.isLive) {
        return `${activeSource.compatUrl}&live=1&dur=300${liveCompatSeq > 0 ? `&seq=${liveCompatSeq}` : ''}`;
      }
      const cleanSs = compatBaseSec > 0 ? compatBaseSec.toFixed(2).replace(/\.?0+$/, '') : '';
      const base = cleanSs
        ? `${activeSource.compatUrl}&ss=${cleanSs}`
        : activeSource.compatUrl;
      return `${base}&dur=300`;
    }
    return useProxy ? activeSource.proxiedUrl : activeSource.url;
  }, [activeSource, useProxy, usingCompat, compatBaseSec, liveCompatSeq]);

  const displayDuration = useMemo(() => {
    const finiteDur = Number.isFinite(duration) && duration > 0 ? duration : 0;
    if (usingCompat && activeSource?.durationSec) {
      return activeSource.durationSec;
    }
    return finiteDur || activeSource?.durationSec || 0;
  }, [duration, usingCompat, activeSource?.durationSec]);

  const displayTime = usingCompat ? compatBaseSec + currentTime : currentTime;

  const activeCueText = useMemo(() => {
    if (!subtitlesEnabled || cues.length === 0) return '';
    return findActiveCueText(cues, displayTime, subtitleOffsetSec);
  }, [subtitlesEnabled, cues, displayTime, subtitleOffsetSec]);

  const tryPlayVideo = useCallback((video: HTMLVideoElement, allowMutedFallback = false) => {
    const attempt = video.play();
    if (!attempt || typeof attempt.then !== 'function') return;
    attempt
      .then(() => {
        autoplayBlockedRef.current = false;
        setAutoplayBlocked(false);
      })
      .catch((err: unknown) => {
        const name =
          err && typeof err === 'object' && 'name' in err
            ? String((err as { name?: unknown }).name)
            : '';
        if (name === 'NotAllowedError') {
          if (allowMutedFallback && !video.muted) {
            video.muted = true;
            setMuted(true);
            setAutoMutedNotice(true);
            video
              .play()
              .then(() => {
                autoplayBlockedRef.current = false;
                setAutoplayBlocked(false);
              })
              .catch((inner: unknown) => {
                const innerName =
                  inner && typeof inner === 'object' && 'name' in inner
                    ? String((inner as { name?: unknown }).name)
                    : '';
                if (innerName === 'NotAllowedError') {
                  autoplayBlockedRef.current = true;
                  setAutoplayBlocked(true);
                }
              });
          } else {
            autoplayBlockedRef.current = true;
            setAutoplayBlocked(true);
          }
        }
        // Ignore AbortError / NotSupportedError / buffering rejections so
        // "Tap to join playback" never loops over the player controls.
      });
  }, []);

  // Reset failed mirror memory only when the title changes (preserve playback position if sources reload)
  useEffect(() => {
    failedAttemptsRef.current.clear();
    setPlayerError('');
    setMirrorNotice('');
    setCompatMode(false);
    setLiveCompatSeq(0);
    const seed =
      !activeSource?.isLive && playback
        ? Math.floor(computeExpectedTime(playback, getServerNowMs()))
        : 0;
    updateCompatBase(seed > 2 ? seed : 0);
    setDuration(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title]);

  const handleSelectQualitySource = useCallback(
    (idx: number) => {
      const targetSrc = sources[idx];
      if (!targetSrc) return;
      const expected = playback
        ? computeExpectedTime(playback, getServerNowMs(), targetSrc.durationSec)
        : displayTime;
      setPlayerError('');
      setShowQualityMenu(false);
      if (targetSrc.needsCompat) {
        setCompatMode(true);
        updateCompatBase(targetSrc.isLive ? 0 : Math.max(displayTime, expected));
      } else {
        setCompatMode(false);
        setCompatBaseSec(0);
      }
      setMirrorNotice(`Switched to ${targetSrc.quality || `Mirror ${idx + 1}`}`);
      window.setTimeout(() => setMirrorNotice(''), 2200);
      onAutoMirrorChange(
        idx,
        targetSrc.hasCookie || Boolean(targetSrc.referer) || Boolean(targetSrc.needsCompat)
          ? true
          : useProxy,
        false,
      );
    },
    [sources, playback, getServerNowMs, displayTime, updateCompatBase, onAutoMirrorChange, useProxy],
  );

  const tryFailoverMirror = useCallback(
    (reason: string) => {
      if (sources.length === 0) {
        setPlayerError(reason);
        return;
      }
      const attemptKey = `${activeSourceIndex}:${usingCompat ? 'c' : useProxy ? 'p' : 'd'}`;
      failedAttemptsRef.current.add(attemptKey);

      // 1. Try FFmpeg H.264 compatibility mode on the same mirror before giving up
      const current = sources[activeSourceIndex];
      if (current?.compatUrl && !usingCompat && !failedAttemptsRef.current.has(`${activeSourceIndex}:c`)) {
        const expected = playback ? computeExpectedTime(playback, getServerNowMs(), current.durationSec) : currentTime;
        setPlayerError('');
        updateCompatBase(current.isLive ? 0 : Math.max(currentTime, expected));
        setMirrorNotice('Switching to compatibility stream (H.264)…');
        setCompatMode(true);
        window.setTimeout(() => setMirrorNotice(''), 2800);
        return;
      }

      // 2. Try other mirrors and proxy modes
      const candidates: Array<{ idx: number; proxy: boolean; compat: boolean }> = [];
      for (let offset = 0; offset < sources.length; offset++) {
        const idx = (activeSourceIndex + offset) % sources.length;
        const src = sources[idx];
        candidates.push({ idx, proxy: true, compat: Boolean(src.needsCompat) });
        if (src.compatUrl && !src.needsCompat) {
          candidates.push({ idx, proxy: true, compat: true });
        }
        candidates.push({ idx, proxy: false, compat: false });
      }

      const next = candidates.find(
        (c) => !failedAttemptsRef.current.has(`${c.idx}:${c.compat ? 'c' : c.proxy ? 'p' : 'd'}`),
      );

      if (next) {
        const nextSource = sources[next.idx];
        const expected = playback ? computeExpectedTime(playback, getServerNowMs(), nextSource?.durationSec) : displayTime;
        setPlayerError('');
        setCompatMode(next.compat);
        updateCompatBase(next.compat && !nextSource?.isLive ? Math.max(displayTime, expected) : 0);
        setMirrorNotice(
          `Switching to Mirror ${next.idx + 1}${
            next.compat ? ' (H.264 compat)' : next.proxy ? ' (proxy)' : ''
          }…`,
        );
        onAutoMirrorChange(next.idx, next.proxy, true);
        window.setTimeout(() => setMirrorNotice(''), 2800);
        return;
      }

      setIsBuffering(false);
      setPlayerError(reason);
    },
    [sources, activeSourceIndex, useProxy, usingCompat, currentTime, displayTime, playback, getServerNowMs, updateCompatBase, onAutoMirrorChange],
  );

  // Mount video URL using hls.js or dash.js when appropriate
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (dashRef.current) {
      try {
        dashRef.current.destroy();
      } catch {
        // ignore cleanup error
      }
      dashRef.current = null;
    }

    setPlayerError('');
    autoplayBlockedRef.current = false;
    setAutoplayBlocked(false);

    if (!activeUrl || !activeSource) {
      isBufferingRef.current = false;
      setIsBuffering(false);
      video.removeAttribute('src');
      video.load();
      return;
    }

    const lowerActive = activeUrl.toLowerCase();
    const isHls = !usingCompat && (activeSource.isHls || lowerActive.includes('.m3u8'));
    const isDash = !usingCompat && (activeIsDash || lowerActive.includes('.mpd'));
    isBufferingRef.current = true;
    setIsBuffering(true);

    if (isHls && Hls.isSupported()) {
      let networkRecoveries = 0;
      let mediaRecoveries = 0;
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 60,
        maxBufferLength: 45,
        maxMaxBufferLength: 90,
        maxBufferHole: 0.8,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 5,
        startFragPrefetch: true,
        progressive: true,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 800,
        manifestLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4,
        abrEwmaDefaultEstimate: 1_200_000,
      });
      hlsRef.current = hls;
      hls.loadSource(activeUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 2) {
          networkRecoveries += 1;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
          mediaRecoveries += 1;
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        tryFailoverMirror('This HLS stream mirror stopped responding.');
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        isBufferingRef.current = false;
        setIsBuffering(false);
        if (playbackRef.current?.isPlaying && !autoplayBlockedRef.current) {
          tryPlayVideo(video, true);
        }
      });
    } else if (isDash && canPlayDashSource(activeSource)) {
      const player = MediaPlayer().create();
      dashRef.current = player;
      const isLiveStream = Boolean(activeSource.isLive);
      player.updateSettings({
        debug: { logLevel: 0 },
        streaming: {
          buffer: {
            fastSwitchEnabled: true,
            bufferTimeAtTopQuality: isLiveStream ? 16 : 28,
            bufferTimeAtTopQualityLongForm: isLiveStream ? 20 : 45,
            bufferTimeDefault: isLiveStream ? 12 : 22,
            bufferToKeep: isLiveStream ? 16 : 30,
            initialBufferLevel: isLiveStream ? 2 : 4,
            stallThreshold: 0.5,
          },
          retryAttempts: {
            MPD: 4,
            MediaSegment: 5,
            InitializationSegment: 4,
          },
          retryIntervals: {
            MPD: 600,
            MediaSegment: 600,
            InitializationSegment: 600,
          },
          gaps: {
            jumpGaps: true,
            jumpLargeGaps: true,
            smallGapLimit: 0.8,
          },
          scheduling: {
            scheduleWhilePaused: true,
          },
        },
      });
      const seedSec =
        !isLiveStream && playback
          ? Math.max(0, computeExpectedTime(playback, getServerNowMs(), activeSource.durationSec))
          : 0;
      player.on(MediaPlayer.events.ERROR, (evt) => {
        if (dashRef.current !== player) return;
        const err = (evt as { error?: { message?: string } })?.error;
        if (err) {
          try {
            player.destroy();
          } catch {
            // ignore
          }
          dashRef.current = null;
          tryFailoverMirror('This DASH stream mirror stopped responding.');
        }
      });
      player.on(MediaPlayer.events.STREAM_INITIALIZED, () => {
        isBufferingRef.current = false;
        setIsBuffering(false);
        if (
          dashRef.current === player &&
          playbackRef.current?.isPlaying &&
          video.paused &&
          !autoplayBlockedRef.current
        ) {
          tryPlayVideo(video, true);
        }
      });
      player.on(MediaPlayer.events.PLAYBACK_NOT_ALLOWED, () => {
        if (dashRef.current !== player) return;
        if (!video.muted) {
          video.muted = true;
          setMuted(true);
          setAutoMutedNotice(true);
          tryPlayVideo(video, false);
        } else {
          autoplayBlockedRef.current = true;
          setAutoplayBlocked(true);
        }
      });
      if (!isLiveStream && seedSec > 1.5) {
        player.initialize(video, activeUrl, Boolean(playbackRef.current?.isPlaying), seedSec);
      } else {
        player.initialize(video, activeUrl, Boolean(playbackRef.current?.isPlaying));
      }
    } else {
      video.src = activeUrl;
      video.load();
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (dashRef.current) {
        try {
          dashRef.current.destroy();
        } catch {
          // ignore
        }
        dashRef.current = null;
      }
      if (noVideoTimerRef.current) {
        window.clearTimeout(noVideoTimerRef.current);
        noVideoTimerRef.current = null;
      }
    };
    // Intentionally only reload when source URL changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUrl]);

  const scheduleNoVideoFallback = useCallback(
    (video: HTMLVideoElement) => {
      if (usingCompat || !activeSource?.compatUrl) return;
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        if (noVideoTimerRef.current) {
          window.clearTimeout(noVideoTimerRef.current);
          noVideoTimerRef.current = null;
        }
        return;
      }
      if (noVideoTimerRef.current) return;
      // Allow mobile hardware H.264 decoders time to output the first frame before falling back to FFmpeg transcoding
      noVideoTimerRef.current = window.setTimeout(() => {
        noVideoTimerRef.current = null;
        const v = videoRef.current;
        if (v && v.readyState >= 2 && v.videoWidth === 0 && v.videoHeight === 0 && !usingCompat) {
          tryFailoverMirror('This device cannot decode the video track on this mirror.');
        }
      }, 1800);
    },
    [usingCompat, activeSource?.compatUrl, tryFailoverMirror],
  );

  // Apply authoritative room playback state (play/pause/seek + gentle drift correction)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playback || !activeUrl) return;

    const syncNow = () => {
      if (isSeekingLocalRef.current || playerErrorRef.current) return;
      const effectiveTime = usingCompat ? compatBaseSec + (video.currentTime || 0) : (video.currentTime || 0);
      const effectiveDur =
        usingCompat && activeSource?.durationSec
          ? activeSource.durationSec
          : Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : activeSource?.durationSec;
      const expected = computeExpectedTime(playback, getServerNowMs(), effectiveDur);

      if (usingCompat && activeSource?.isLive) {
        if (video.playbackRate !== 1) {
          video.playbackRate = 1;
        }
      } else if (usingCompat) {
        // Seed compatBaseSec immediately when entering an in-progress room (>3s) so we never buffer 0:00 first
        if (compatBaseSec === 0 && expected >= 4) {
          updateCompatBase(expected);
          return;
        }
        const inSeekGrace = Date.now() < compatSeekGraceUntilRef.current;
        const drift = expected - effectiveTime;
        const absDrift = Math.abs(drift);

        if (!isHost && !inSeekGrace && !isBufferingRef.current && video.readyState >= 1) {
          if (absDrift > 35 || (!playback.isPlaying && absDrift > 8)) {
            updateCompatBase(expected);
            return;
          }
        }
        if (playback.isPlaying && !isBufferingRef.current && video.readyState >= 2 && absDrift >= 1.2) {
          const catchRate =
            drift > 4 ? 1.2 : drift > 0 ? 1.08 : drift < -4 ? 0.85 : 0.94;
          if (video.playbackRate !== catchRate) {
            video.playbackRate = catchRate;
          }
        } else if (video.playbackRate !== 1) {
          video.playbackRate = 1;
        }
      } else if (activeSource?.isLive || !Number.isFinite(video.duration)) {
        if (video.playbackRate !== 1) {
          video.playbackRate = 1;
        }
      } else if (!isHost) {
        const correction = computeDriftCorrection(
          effectiveTime,
          expected,
          playback.isPlaying,
          playback.playbackRate || 1,
        );

        if (correction.action === 'seek' && video.readyState >= 1) {
          try {
            video.currentTime = correction.targetTimeSec;
            setCurrentTime(correction.targetTimeSec);
          } catch {
            // ignore if not seekable yet
          }
        }
        if (video.playbackRate !== correction.recommendedRate) {
          video.playbackRate = correction.recommendedRate;
        }
      } else if (video.playbackRate !== (playback.playbackRate || 1)) {
        video.playbackRate = playback.playbackRate || 1;
      }

      if (playback.isPlaying && video.paused) {
        if (!autoplayBlockedRef.current && video.readyState >= 2) {
          tryPlayVideo(video, true);
        }
      } else if (!playback.isPlaying && !video.paused) {
        video.pause();
      }
    };

    syncNow();
    const timer = window.setInterval(syncNow, 750);
    return () => window.clearInterval(timer);
  }, [playback, activeUrl, usingCompat, compatBaseSec, activeSource?.durationSec, activeSource?.isLive, isHost, getServerNowMs, tryPlayVideo, updateCompatBase]);

  // Host live timestamp heartbeat every 2.5s so joiners stay tightly locked around host's real position
  useEffect(() => {
    if (!isHost || !activeUrl || !onHostHeartbeat) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || isBufferingRef.current || isSeekingLocalRef.current || playerErrorRef.current) return;
      if (video.readyState < 1) return;
      const effectiveTime = usingCompat ? compatBaseSec + (video.currentTime || 0) : (video.currentTime || 0);
      onHostHeartbeat(!video.paused, effectiveTime);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [isHost, activeUrl, usingCompat, compatBaseSec, onHostHeartbeat]);

  // Watch-to-Earn active playback heartbeat (fires for both host and guests every 15s while actually playing)
  useEffect(() => {
    if (!activeUrl || !onWatchHeartbeat) return;
    const sendTick = () => {
      const video = videoRef.current;
      if (!video || playerErrorRef.current) return;
      const isActivelyPlaying =
        !video.paused && !video.ended && video.readyState >= 2 && !isBufferingRef.current;
      if (!isActivelyPlaying) return;
      const effectiveTime = usingCompat ? compatBaseSec + (video.currentTime || 0) : (video.currentTime || 0);
      onWatchHeartbeat(true, effectiveTime);
    };
    const timer = window.setInterval(sendTick, 15_000);
    return () => window.clearInterval(timer);
  }, [activeUrl, usingCompat, compatBaseSec, onWatchHeartbeat]);

  // Stall watchdog: gently nudge HLS or fail over if playback stays completely frozen while buffering
  useEffect(() => {
    if (!activeUrl || playerError || autoplayBlocked || !isBuffering) return;
    let lastTime = videoRef.current?.currentTime || 0;
    let stuckMs = 0;
    let nudged = false;
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused || video.ended || autoplayBlockedRef.current || playerErrorRef.current) {
        stuckMs = 0;
        return;
      }
      const nowTime = video.currentTime || 0;
      if (Math.abs(nowTime - lastTime) > 0.05) {
        lastTime = nowTime;
        stuckMs = 0;
        nudged = false;
        setIsBuffering(false);
        return;
      }
      stuckMs += 1500;
      if (!nudged && stuckMs >= 6000) {
        nudged = true;
        if (hlsRef.current) {
          hlsRef.current.startLoad();
        }
      } else if (stuckMs >= 15000 && sources.length > 1) {
        stuckMs = 0;
        tryFailoverMirror('Stream stalled while buffering. Switching mirror…');
      }
    }, 1500);
    return () => window.clearInterval(interval);
  }, [activeUrl, isBuffering, playerError, autoplayBlocked, sources.length, tryFailoverMirror]);

  // High-frequency (~60fps) subtitle clock loop so captions track spoken dialogue cleanly instead of waiting on ~250-500ms HTML5 timeupdate events
  useEffect(() => {
    if (!isPlayingLocal || !activeUrl) return;
    let rafId = 0;
    let lastReported = -1;

    const tick = () => {
      const v = videoRef.current;
      if (v && !isSeekingLocalRef.current) {
        const t = v.currentTime || 0;
        if (Math.abs(t - lastReported) >= 0.02) {
          lastReported = t;
          setCurrentTime(t);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlayingLocal, activeUrl]);

  const showSubMenuRef = useRef(false);
  const showQualityMenuRef = useRef(false);

  useEffect(() => {
    showSubMenuRef.current = showSubMenu;
  }, [showSubMenu]);

  useEffect(() => {
    showQualityMenuRef.current = showQualityMenu;
  }, [showQualityMenu]);

  const scheduleControlsHide = useCallback((delayMs = 1500) => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (
        videoRef.current &&
        !videoRef.current.paused &&
        !showSubMenuRef.current &&
        !showQualityMenuRef.current
      ) {
        setShowControls(false);
      }
    }, delayMs);
  }, []);

  useEffect(() => {
    if (!showSubMenu && !showQualityMenu && isPlayingLocal) {
      scheduleControlsHide(1200);
    }
  }, [showSubMenu, showQualityMenu, isPlayingLocal, scheduleControlsHide]);

  // Auto-hide controls quickly while playing
  const pokeControls = useCallback(
    (delayMs = 1600) => {
      setShowControls(true);
      scheduleControlsHide(delayMs);
    },
    [scheduleControlsHide],
  );

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const unlockOrientation = useCallback(() => {
    try {
      const nativeBridge = (window as Window & {
        SabayWatchNative?: { setOrientation?: (mode: string) => void };
      }).SabayWatchNative;
      nativeBridge?.setOrientation?.('auto');
      if (screen.orientation && typeof screen.orientation.unlock === 'function') {
        screen.orientation.unlock();
      }
    } catch {
      // ignore if unsupported
    }
  }, []);

  // Fullscreen & Escape listener + hardware orientation sync
  useEffect(() => {
    const onFs = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active) {
        setIsPseudoFullscreen(false);
      } else {
        setMiniChatOpen(false);
        setMiniUnread(0);
        setMiniPeek(null);
        unlockOrientation();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (miniChatOpen) {
          setMiniChatOpen(false);
        } else if (isPseudoFullscreen) {
          setIsPseudoFullscreen(false);
          setMiniUnread(0);
          setMiniPeek(null);
          unlockOrientation();
        }
      }
    };
    const onOrientationChange = () => {
      const type = screen.orientation?.type || '';
      if (type.startsWith('landscape')) {
        setOrientationMode('landscape');
      } else if (type.startsWith('portrait')) {
        setOrientationMode('portrait');
      } else {
        setOrientationMode(window.innerWidth > window.innerHeight ? 'landscape' : 'portrait');
      }
    };

    document.addEventListener('fullscreenchange', onFs);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onOrientationChange);
    screen.orientation?.addEventListener?.('change', onOrientationChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onOrientationChange);
      screen.orientation?.removeEventListener?.('change', onOrientationChange);
    };
  }, [miniChatOpen, isPseudoFullscreen, unlockOrientation]);

  // Listen for native Android Picture-in-Picture (PiP) mode changes
  useEffect(() => {
    type PipWindow = Window & {
      __sabayWatchOnPipChange?: (active: boolean) => void;
    };
    const win = window as PipWindow;
    const applyPip = (active: boolean) => {
      const next = Boolean(active);
      setInPip(next);
      document.documentElement.classList.toggle('sabaywatch-pip', next);
      window.dispatchEvent(new CustomEvent('sabaywatch-pip-change', { detail: next }));
      if (next) {
        setShowControls(false);
        setShowQualityMenu(false);
        setShowSubMenu(false);
        setMiniChatOpen(false);
        setMiniPeek(null);
      } else {
        setShowControls(true);
      }
    };
    win.__sabayWatchOnPipChange = applyPip;
    return () => {
      delete win.__sabayWatchOnPipChange;
      document.documentElement.classList.remove('sabaywatch-pip');
      window.dispatchEvent(new CustomEvent('sabaywatch-pip-change', { detail: false }));
    };
  }, []);

  // Keep native Android PiP eligibility and aspect ratio synchronized with active player state
  useEffect(() => {
    const nativeBridge = (
      window as Window & {
        SabayWatchNative?: {
          setPipState?: (eligible: boolean, width: number, height: number) => void;
        };
      }
    ).SabayWatchNative;
    if (typeof nativeBridge?.setPipState !== 'function') return;

    const video = videoRef.current;
    const width = video?.videoWidth || 16;
    const height = video?.videoHeight || 9;
    const eligible = Boolean(activeUrl && (inFullscreen || isPlayingLocal));
    nativeBridge.setPipState(eligible, width, height);
  }, [activeUrl, inFullscreen, isPlayingLocal, duration]);

  useEffect(() => {
    return () => {
      const nativeBridge = (
        window as Window & {
          SabayWatchNative?: {
            setPipState?: (eligible: boolean, width: number, height: number) => void;
          };
        }
      ).SabayWatchNative;
      nativeBridge?.setPipState?.(false, 16, 9);
    };
  }, []);

  // Track unread chat messages & brief peek when mini-chat is closed in fullscreen
  useEffect(() => {
    const prevCount = lastSeenMsgCountRef.current;
    lastSeenMsgCountRef.current = messages.length;
    if (messages.length <= prevCount) return;

    if (miniChatOpen) {
      setMiniUnread(0);
      setMiniPeek(null);
      miniChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      return;
    }

    if (inFullscreen) {
      const latest = messages[messages.length - 1];
      if (latest && latest.senderId !== memberId) {
        setMiniUnread((c) => Math.min(99, c + (messages.length - prevCount)));
        setMiniPeek(latest);
        if (miniPeekTimerRef.current) window.clearTimeout(miniPeekTimerRef.current);
        miniPeekTimerRef.current = window.setTimeout(() => {
          miniPeekTimerRef.current = null;
          setMiniPeek(null);
        }, 4000);
      }
    }
  }, [messages, miniChatOpen, inFullscreen, memberId]);

  useEffect(() => {
    if (miniChatOpen) {
      miniChatEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
  }, [miniChatOpen]);

  useEffect(() => {
    return () => {
      if (miniPeekTimerRef.current) window.clearTimeout(miniPeekTimerRef.current);
    };
  }, []);

  // Lock page scroll while in pseudo-fullscreen
  useEffect(() => {
    if (!isPseudoFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isPseudoFullscreen]);

  const initAudioBoost = useCallback(
    (forceBoost?: number) => {
      const targetBoost = forceBoost ?? volumeBoost;
      const video = videoRef.current;
      if (!video) return;
      if (audioCtxRef.current) {
        if (audioCtxRef.current.state === 'suspended') {
          void audioCtxRef.current.resume().catch(() => {});
        }
        return;
      }
      // Do not attach Web Audio API at default 1.0x volume — createMediaElementSource detaches native A/V sync and adds audio latency on mobile/Bluetooth
      if (targetBoost <= 1.01) return;
      const isSameOrigin =
        activeUrl.startsWith('/') ||
        (typeof window !== 'undefined' && activeUrl.startsWith(window.location.origin));
      if (!isSameOrigin) return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const gainNode = ctx.createGain();
        gainNode.gain.value = targetBoost;
        gainNodeRef.current = gainNode;
        const srcNode = ctx.createMediaElementSource(video);
        sourceNodeRef.current = srcNode;
        srcNode.connect(gainNode);
        gainNode.connect(ctx.destination);
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
      } catch {
        // ignore AudioContext cross-origin or already connected
      }
    },
    [activeUrl, volumeBoost],
  );

  useEffect(() => {
    if (volumeBoost > 1.01 && !audioCtxRef.current) {
      initAudioBoost(volumeBoost);
    }
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = volumeBoost;
    }
  }, [volumeBoost, initAudioBoost]);

  const handleOrientationLock = async (mode: 'portrait' | 'landscape') => {
    setOrientationMode(mode);
    pokeControls();
    try {
      const nativeBridge = (window as Window & {
        SabayWatchNative?: { setOrientation?: (nextMode: string) => void };
      }).SabayWatchNative;
      nativeBridge?.setOrientation?.(mode);
      if (screen.orientation && typeof screen.orientation.lock === 'function') {
        await screen.orientation.lock(mode === 'portrait' ? 'portrait-primary' : 'landscape-primary');
      }
    } catch {
      // ignore if unsupported or permission denied
    }
  };

  const handleTogglePlay = () => {
    const video = videoRef.current;
    if (!video || !activeUrl) return;
    const expected = playback ? computeExpectedTime(playback, getServerNowMs(), displayDuration) : displayTime;

    // Non-hosts can only locally resume/unlock audio when the host is already playing
    if (!isHost) {
      if (playback?.isPlaying) {
        if (video.paused) {
          autoplayBlockedRef.current = false;
          setAutoplayBlocked(false);
          pokeControls(1000);
          if (!activeSource?.isLive) {
            if (usingCompat) {
              if (Math.abs(expected - displayTime) > 5) {
                updateCompatBase(expected);
              }
            } else if (video.readyState >= 1 && Math.abs(expected - video.currentTime) > 1.2) {
              try {
                video.currentTime = expected;
              } catch {
                // ignore
              }
            }
          }
          tryPlayVideo(video, true);
        }
      } else {
        pokeControls();
      }
      return;
    }

    if (video.paused) {
      autoplayBlockedRef.current = false;
      setAutoplayBlocked(false);
      pokeControls(1000);
      tryPlayVideo(video);
      onUserPlayPause(true, displayTime);
    } else {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      setShowControls(true);
      video.pause();
      onUserPlayPause(false, displayTime);
    }
  };

  const handleSkip = (deltaSec: number) => {
    if (!isHost) return;
    const video = videoRef.current;
    if (!video || !activeUrl) return;
    pokeControls();
    const max = displayDuration > 0 ? displayDuration : 999999;
    const target = Math.max(0, Math.min(max, displayTime + deltaSec));
    if (usingCompat) {
      updateCompatBase(target);
    } else {
      try {
        video.currentTime = target;
      } catch {
        // ignore if not seekable yet
      }
      setCurrentTime(target);
    }
    onUserSeek(target);
  };

  const handleScrubChange = (val: number) => {
    if (!isHost) return;
    isSeekingLocalRef.current = true;
    if (usingCompat) {
      setCurrentTime(Math.max(0, val - compatBaseSec));
    } else {
      setCurrentTime(val);
    }
    pokeControls();
  };

  const handleScrubCommit = (val: number) => {
    if (!isHost) return;
    if (!isSeekingLocalRef.current) return;
    isSeekingLocalRef.current = false;
    const video = videoRef.current;
    if (usingCompat) {
      updateCompatBase(val);
    } else {
      if (video) {
        try {
          video.currentTime = val;
        } catch {
          // ignore if not seekable yet
        }
      }
      setCurrentTime(val);
    }
    onUserSeek(val);
  };

  const handleToggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const next = !muted;
    video.muted = next;
    setMuted(next);
    if (!next) setAutoMutedNotice(false);
    pokeControls();
  };

  const handleToggleFullscreen = async () => {
    const container = containerRef.current;
    pokeControls();
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
      setIsPseudoFullscreen(false);
      setMiniChatOpen(false);
      unlockOrientation();
      return;
    }
    if (isPseudoFullscreen) {
      setIsPseudoFullscreen(false);
      setMiniChatOpen(false);
      setMiniUnread(0);
      setMiniPeek(null);
      unlockOrientation();
      return;
    }
    // Keep current portrait/landscape orientation on fullscreen enter instead of forcing landscape
    const initialMode: 'portrait' | 'landscape' =
      window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
    setOrientationMode(initialMode);
    try {
      if (container?.requestFullscreen) {
        await container.requestFullscreen();
        if (initialMode === 'portrait') {
          void handleOrientationLock('portrait');
        }
        return;
      }
    } catch {
      // Fallback to CSS fullscreen so custom subtitles + mini-chat stay usable on iOS/mobile
    }
    setIsPseudoFullscreen(true);
    if (initialMode === 'portrait') {
      void handleOrientationLock('portrait');
    }
  };

  const handleToggleMiniChat = () => {
    if (!inFullscreen) {
      void handleToggleFullscreen().then(() => {
        setMiniChatOpen(true);
        setMiniUnread(0);
        setMiniPeek(null);
      });
      return;
    }
    setMiniChatOpen((open) => {
      const next = !open;
      if (next) {
        setMiniUnread(0);
        setMiniPeek(null);
      }
      return next;
    });
    pokeControls();
  };

  const handleMiniChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = miniChatInput.trim();
    if (!clean || !onSendChat) return;
    onSendChat(clean);
    setMiniChatInput('');
  };

  const progressPct = displayDuration > 0 ? Math.min(100, (displayTime / displayDuration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      data-testid="synced-player"
      data-fullscreen={inFullscreen ? 'true' : 'false'}
      data-pip={inPip ? 'true' : 'false'}
      className={`overflow-hidden bg-black select-none ${
        inPip
          ? 'fixed inset-0 z-[99999] h-dvh w-screen rounded-none'
          : inFullscreen
            ? isPseudoFullscreen
              ? 'fixed inset-0 z-50 h-[100dvh] w-screen rounded-none'
              : 'relative h-screen w-screen'
            : 'relative aspect-video w-full rounded-none sm:rounded-2xl'
      }`}
      onClick={() => {
        if (showControls) {
          if (isPlayingLocal) setShowControls(false);
        } else {
          pokeControls();
        }
      }}
    >
      <video
        ref={videoRef}
        playsInline
        preload="auto"
        poster={poster || undefined}
        muted={muted}
        className="h-full w-full object-contain"
        onPlay={() => {
          setIsPlayingLocal(true);
          initAudioBoost();
          scheduleControlsHide(1100);
        }}
        onPause={() => {
          setIsPlayingLocal(false);
          if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
          setShowControls(true);
        }}
        onWaiting={(e) => {
          if (!e.currentTarget.ended) {
            isBufferingRef.current = true;
            setIsBuffering(true);
          }
        }}
        onStalled={() => {
          if (hlsRef.current) {
            hlsRef.current.startLoad();
          }
        }}
        onPlaying={(e) => {
          setIsPlayingLocal(true);
          isBufferingRef.current = false;
          setIsBuffering(false);
          playerErrorRef.current = '';
          setPlayerError('');
          autoplayBlockedRef.current = false;
          setAutoplayBlocked(false);
          initAudioBoost();
          scheduleNoVideoFallback(e.currentTarget);
          scheduleControlsHide(1100);
          if (isHost && onHostHeartbeat && e.currentTarget.readyState >= 1) {
            const effectiveTime = usingCompat
              ? compatBaseSec + (e.currentTarget.currentTime || 0)
              : (e.currentTarget.currentTime || 0);
            onHostHeartbeat(true, effectiveTime);
          }
        }}
        onLoadedData={(e) => {
          scheduleNoVideoFallback(e.currentTarget);
        }}
        onCanPlay={(e) => {
          isBufferingRef.current = false;
          setIsBuffering(false);
          scheduleNoVideoFallback(e.currentTarget);
          if (playback?.isPlaying && e.currentTarget.paused && !autoplayBlockedRef.current) {
            tryPlayVideo(e.currentTarget, true);
          }
        }}
        onCanPlayThrough={() => {
          setIsBuffering(false);
        }}
        onTimeUpdate={(e) => {
          if (!isSeekingLocalRef.current) {
            setCurrentTime(e.currentTarget.currentTime);
          }
        }}
        onSeeked={(e) => {
          if (!isSeekingLocalRef.current) {
            setCurrentTime(e.currentTarget.currentTime);
          }
        }}
        onLoadedMetadata={(e) => {
          const d = Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0;
          setDuration(d);
          setIsBuffering(false);
          if (playback) {
            const effectiveDur = usingCompat && activeSource?.durationSec
              ? activeSource.durationSec
              : d > 0
                ? d
                : activeSource?.durationSec;
            const expected = computeExpectedTime(playback, getServerNowMs(), effectiveDur);
            if (
              !activeSource?.isLive &&
              !usingCompat &&
              Number.isFinite(e.currentTarget.duration) &&
              Math.abs(expected - e.currentTarget.currentTime) > 1.2
            ) {
              try {
                e.currentTarget.currentTime = expected;
                setCurrentTime(expected);
              } catch {
                // ignore
              }
            }
            if (playback.isPlaying && !autoplayBlockedRef.current) {
              tryPlayVideo(e.currentTarget, true);
            }
          }
        }}
        onEnded={(e) => {
          if (usingCompat) {
            if (activeSource?.isLive) {
              setCompatBaseSec(0);
              setCurrentTime(0);
              setLiveCompatSeq((s) => s + 1);
              return;
            }
            const played = Math.max(1, e.currentTarget.currentTime || 300);
            const nextStart = compatBaseSec + played;
            const totalDur = displayDuration || 0;
            if (!totalDur || nextStart < totalDur - 2) {
              updateCompatBase(nextStart);
            }
          }
        }}
        onError={() => {
          if (!activeUrl) return;
          tryFailoverMirror('Unable to play this mirror on your device.');
        }}
      />

      {/* Custom Subtitle Overlay (consistent on iOS, Android, Desktop, and Fullscreen) */}
      {activeCueText && !playerError && (
        <div
          className={`pointer-events-none absolute inset-x-4 z-20 flex justify-center transition-[bottom] duration-150 ${
            showControls ? 'bottom-[74px] sm:bottom-[84px]' : 'bottom-5 sm:bottom-8'
          }`}
        >
          <p
            data-testid="subtitle-overlay"
            style={{
              fontSize: `${resolvedSubFontPx}px`,
              lineHeight: 1.35,
              backgroundColor:
                clampedSubOpacity > 0
                  ? `rgba(0, 0, 0, ${(clampedSubOpacity / 100).toFixed(2)})`
                  : 'transparent',
              backdropFilter: clampedSubOpacity > 0 ? 'blur(4px)' : undefined,
              textShadow:
                '0 2px 4px rgba(0,0,0,0.96), 0 0 10px rgba(0,0,0,0.92), 1px 1px 0 rgba(0,0,0,0.88), -1px -1px 0 rgba(0,0,0,0.88)',
            }}
            className={`max-w-[92%] whitespace-pre-line rounded-lg px-4 py-1.5 text-center font-medium text-white ${
              clampedSubOpacity > 0 ? 'shadow-2xl' : ''
            }`}
          >
            {activeCueText}
          </p>
        </div>
      )}

      {/* Floating reaction bursts */}
      {!inPip && (
        <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
          {reactions.map((r) => (
            <div
              key={r.id}
              style={{ left: `${r.xPercent}%` }}
              className="absolute bottom-16 flex flex-col items-center animate-bounce text-3xl drop-shadow-md"
            >
              <span>{r.emoji}</span>
            </div>
          ))}
        </div>
      )}

      {/* Transient sync / mirror notice */}
      {!inPip && (notice || mirrorNotice) && (
        <div className="pointer-events-none absolute left-3 top-3 z-30 rounded-lg bg-black/75 px-3 py-1.5 text-xs font-medium text-[#F5F5F7] backdrop-blur-sm">
          {mirrorNotice || notice}
        </div>
      )}

      {/* Non-blocking unmute chip when browser required muted sync autoplay */}
      {!inPip && autoMutedNotice && muted && !playerError && activeUrl && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const video = videoRef.current;
            if (video) {
              video.muted = false;
            }
            setMuted(false);
            setAutoMutedNotice(false);
          }}
          className="absolute right-3 top-14 z-30 flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#8B5CF6] px-3 py-1.5 text-xs font-semibold text-white shadow-lg hover:bg-[#9F6BFF]"
        >
          <VolumeX className="h-3.5 w-3.5" />
          Tap to unmute
        </button>
      )}

      {/* Loading / Buffering Overlay */}
      {(isLoadingStream || (isBuffering && !playerError && activeUrl)) && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/35">
          <Loader2 className={`animate-spin text-[#F5F5F7] ${inPip ? 'h-5 w-5' : 'h-8 w-8'}`} />
          {!inPip && (
            <span className="text-xs font-medium text-[#E4E4E7]">
              {isLoadingStream ? 'Finding fastest mirror…' : 'Buffering…'}
            </span>
          )}
        </div>
      )}

      {/* Autoplay permission prompt (only when browser blocks unmuted autoplay) */}
      {!inPip && autoplayBlocked && !playerError && activeUrl && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 p-4">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const video = videoRef.current;
              autoplayBlockedRef.current = false;
              setAutoplayBlocked(false);
              const expected = playback
                ? computeExpectedTime(playback, getServerNowMs(), displayDuration)
                : displayTime;
              if (!activeSource?.isLive) {
                if (usingCompat && playback && Math.abs(expected - displayTime) > 6) {
                  updateCompatBase(expected);
                }
                if (
                  video &&
                  !usingCompat &&
                  playback &&
                  video.readyState >= 1 &&
                  Math.abs(expected - video.currentTime) > 1.2
                ) {
                  try {
                    video.currentTime = expected;
                  } catch {
                    // ignore
                  }
                }
              }
              if (video) {
                video.muted = false;
                setMuted(false);
                setAutoMutedNotice(false);
                tryPlayVideo(video, true);
                scheduleControlsHide(900);
              }
              if (!isHost) {
                onRequestResync();
              }
            }}
            className="flex min-h-[48px] items-center gap-2 rounded-xl bg-[#8B5CF6] px-5 py-3 text-sm font-semibold text-white shadow-lg active:scale-[0.98]"
          >
            <Play className="h-4 w-4 fill-current" />
            Tap to join playback
          </button>
        </div>
      )}

      {/* Error / Empty Stream State */}
      {!isLoadingStream && (playerError || (!activeUrl && streamWarning)) && (
        <div
          className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-[#111115]/95 px-6 text-center"
          onClick={(e) => e.stopPropagation()}
        >
          <AlertCircle className="h-7 w-7 text-[#E5484D]" />
          <p className="max-w-sm text-sm font-medium text-[#F5F5F7]">
            {playerError || streamWarning}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onRetryStream}
              className="min-h-[44px] rounded-xl bg-[#8B5CF6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9F6BFF] whitespace-nowrap"
            >
              Retry mirrors
            </button>
            {onOpenChannels && (
              <button
                type="button"
                onClick={onOpenChannels}
                className="min-h-[44px] rounded-xl border border-[#22D3EE]/45 bg-[#082F49]/75 px-4 py-2 text-xs font-semibold text-[#67E8F9] hover:bg-[#082F49] whitespace-nowrap"
              >
                Switch channel
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSources}
              className="min-h-[44px] rounded-xl border border-[#2A2A34] bg-[#1F1F26] px-4 py-2 text-xs font-semibold text-[#F5F5F7] hover:bg-[#2A2A34] whitespace-nowrap"
            >
              Paste link
            </button>
          </div>
        </div>
      )}

      {/* Custom Touch Controls Overlay */}
      {!inPip && !playerError && activeUrl && (
        <div
          className={`absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-200 ${
            showControls || !isPlayingLocal ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Top bar gradient + title + quick sync + fullscreen mini-chat toggle */}
          <div className="flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/35 to-transparent px-3.5 py-2.5 sm:px-4">
            <p className="min-w-0 truncate text-xs font-semibold text-white/95 sm:text-sm">
              {title}
            </p>
            <div className="flex shrink-0 items-center gap-1.5">
              {inFullscreen && onSendChat && (
                <button
                  type="button"
                  onClick={handleToggleMiniChat}
                  aria-label={miniChatOpen ? 'Hide fullscreen chat' : 'Open fullscreen chat'}
                  className={`relative flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    miniChatOpen
                      ? 'bg-[#8B5CF6] text-white'
                      : 'bg-black/55 text-[#F5F5F7] hover:bg-black/75'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Chat
                  {miniUnread > 0 && !miniChatOpen && (
                    <span className="ml-0.5 rounded-full bg-[#8B5CF6] px-1.5 py-0.5 font-mono text-[10px] leading-none text-white tabular-nums">
                      {miniUnread}
                    </span>
                  )}
                </button>
              )}
              {inFullscreen && (
                <div className="flex items-center gap-1 rounded-xl bg-black/45 p-0.5 backdrop-blur-sm">
                  <button
                    type="button"
                    onClick={() => void handleOrientationLock('portrait')}
                    aria-label="Portrait orientation"
                    aria-pressed={orientationMode === 'portrait'}
                    className={`flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                      orientationMode === 'portrait'
                        ? 'bg-[#8B5CF6] text-white shadow-sm ring-1 ring-white/25'
                        : 'text-[#E4E4E7] hover:bg-white/10'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    Portrait
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOrientationLock('landscape')}
                    aria-label="Landscape orientation"
                    aria-pressed={orientationMode === 'landscape'}
                    className={`flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                      orientationMode === 'landscape'
                        ? 'bg-[#8B5CF6] text-white shadow-sm ring-1 ring-white/25'
                        : 'text-[#E4E4E7] hover:bg-white/10'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5 rotate-90" />
                    Landscape
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={onRequestResync}
                aria-label="Re-sync playback"
                className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-black/55 px-2.5 text-xs font-medium text-[#F5F5F7] hover:bg-black/75 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync
              </button>
            </div>
          </div>

          {/* Center transport buttons */}
          <div className="flex items-center justify-center gap-7 sm:gap-10">
            {!activeSource?.isLive && isHost && (
              <button
                type="button"
                onClick={() => handleSkip(-10)}
                aria-label="Seek back 10 seconds"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md ring-1 ring-white/15 transition-transform active:scale-95 hover:bg-black/70"
              >
                <RotateCcw className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleTogglePlay}
              disabled={!isHost && !playback?.isPlaying}
              title={!isHost ? (playback?.isPlaying ? 'Catch up to host' : 'Waiting for host to play') : undefined}
              aria-label={
                !isHost
                  ? playback?.isPlaying
                    ? 'Sync play with host'
                    : 'Waiting for host'
                  : isPlayingLocal
                    ? 'Pause video'
                    : 'Play video'
              }
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#8B5CF6] text-white shadow-lg shadow-[#8B5CF6]/40 transition-transform active:scale-95 hover:bg-[#9F6BFF] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPlayingLocal ? (
                <Pause className="h-6 w-6 fill-current" />
              ) : (
                <Play className="ml-0.5 h-6 w-6 fill-current" />
              )}
            </button>
            {!activeSource?.isLive && isHost && (
              <button
                type="button"
                onClick={() => handleSkip(10)}
                aria-label="Seek forward 10 seconds"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md ring-1 ring-white/15 transition-transform active:scale-95 hover:bg-black/70"
              >
                <RotateCw className="h-5 w-5" />
              </button>
            )}
          </div>

          {/* Bottom scrubber & utility controls */}
          <div className="bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pb-2 pt-5 sm:px-4 sm:pb-3">
            {activeSource?.isLive ? (
              <div className="flex items-center justify-between gap-2 pb-1">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-[#E5484D]/25 px-2 py-0.5 font-mono text-[11px] font-bold text-[#FCA5A5] ring-1 ring-[#E5484D]/45">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444] animate-pulse" aria-hidden="true" />
                  LIVE TV
                </span>
                <span className="truncate font-mono text-[11px] text-[#A1A1AA]">
                  {activeSource.hostLabel}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[11px] text-[#E4E4E7] tabular-nums">
                  {formatTime(displayTime)}
                </span>
                <div className="relative flex flex-1 items-center">
                  <div className="pointer-events-none absolute inset-x-0 h-1 rounded-full bg-white/25">
                    <div
                      className="h-full rounded-full bg-[#8B5CF6]"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    aria-label="Seek timeline"
                    disabled={!isHost}
                    min={0}
                    max={displayDuration || 100}
                    step={0.1}
                    value={Math.min(displayTime, displayDuration || 100)}
                    onChange={(e) => handleScrubChange(Number(e.target.value))}
                    onMouseUp={(e) => handleScrubCommit(Number(e.currentTarget.value))}
                    onTouchEnd={(e) => handleScrubCommit(Number(e.currentTarget.value))}
                    onPointerUp={(e) => handleScrubCommit(Number(e.currentTarget.value))}
                    className={`cinema-range relative z-10 h-6 w-full ${!isHost ? 'cursor-not-allowed opacity-75' : ''}`}
                  />
                </div>
                <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                  {formatTime(displayDuration)}
                </span>
              </div>
            )}

            <div className="mt-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white/90 hover:bg-white/10"
                >
                  {muted ? <VolumeX className="h-4.5 w-4.5" /> : <Volume2 className="h-4.5 w-4.5" />}
                </button>
                <div className="flex items-center gap-0.5 rounded-lg bg-white/8 p-0.5">
                  {([1.0, 1.3, 1.6, 2.0] as const).map((boost) => (
                    <button
                      key={boost}
                      type="button"
                      onClick={() => setVolumeBoost(boost)}
                      aria-label={`Volume boost ${Math.round(boost * 100)}%`}
                      className={`min-h-[28px] rounded px-1.5 text-[10px] font-semibold tabular-nums transition-colors ${
                        volumeBoost === boost ? 'bg-[#8B5CF6] text-white' : 'text-white/70 hover:text-white'
                      }`}
                    >
                      {Math.round(boost * 100)}%
                    </button>
                  ))}
                </div>
                <span className="hidden text-[11px] text-[#A1A1AA] whitespace-nowrap sm:inline">
                  {!isHost
                    ? 'Host controls playback'
                    : activeSource
                      ? `${activeSource.quality}${usingCompat ? ' · Compat' : useProxy ? ' · Proxy' : ''}`
                      : 'No source'}
                </span>
              </div>

              <div className="flex items-center gap-1">
                {onSendChat && (
                  <button
                    type="button"
                    onClick={handleToggleMiniChat}
                    aria-label={miniChatOpen ? 'Close mini chat' : 'Open mini chat'}
                    className={`relative flex h-10 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      miniChatOpen
                        ? 'bg-[#8B5CF6]/30 text-white'
                        : 'text-white/80 hover:bg-white/10'
                    }`}
                  >
                    <MessageSquare className="h-4 w-4" />
                    <span className="hidden sm:inline">Chat</span>
                    {miniUnread > 0 && !miniChatOpen && (
                      <span className="rounded-full bg-[#8B5CF6] px-1.5 py-0.5 font-mono text-[10px] leading-none text-white tabular-nums">
                        {miniUnread}
                      </span>
                    )}
                  </button>
                )}
                {sources.length > 0 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        pokeControls();
                        setShowSubMenu(false);
                        setShowQualityMenu((prev) => !prev);
                      }}
                      aria-label="Select stream quality"
                      className={`flex h-10 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                        showQualityMenu
                          ? 'bg-[#8B5CF6] text-white shadow-md'
                          : 'text-white/85 hover:bg-white/10'
                      }`}
                    >
                      {activeSource?.quality || 'HD'}
                    </button>

                    {showQualityMenu && (
                      <div
                        className="absolute bottom-12 right-0 z-40 w-52 max-h-64 overflow-y-auto rounded-xl border border-white/15 bg-[#14141A]/95 p-1.5 shadow-2xl backdrop-blur-xl no-scrollbar"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <p className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[#A1A1AA] uppercase">
                          Quality / Stream
                        </p>
                        {sources.map((src, idx) => {
                          const isSel = idx === activeSourceIndex;
                          return (
                            <button
                              key={`${src.id}-q-${idx}`}
                              type="button"
                              onClick={() => handleSelectQualitySource(idx)}
                              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium ${
                                isSel
                                  ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                                  : 'text-white/80 hover:bg-white/10'
                              }`}
                            >
                              <span className="truncate pr-2">
                                {src.quality || 'Auto'}{' '}
                                <span className="text-[10px] text-[#8E8E98]">
                                  · {src.codec.toUpperCase()}
                                </span>
                              </span>
                              {isSel && <Check className="h-3.5 w-3.5 shrink-0 text-[#8B5CF6]" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      pokeControls();
                      setShowQualityMenu(false);
                      if (onSelectSubtitle && subtitles.length > 0) {
                        setShowSubMenu((prev) => !prev);
                      } else {
                        onToggleSubtitles();
                      }
                    }}
                    aria-label={subtitlesEnabled ? 'Subtitles menu' : 'Toggle subtitles'}
                    className={`flex h-10 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      subtitlesEnabled
                        ? 'bg-[#8B5CF6] text-white shadow-md'
                        : 'text-white/75 hover:bg-white/10'
                    }`}
                  >
                    <Subtitles className="h-4 w-4" />
                    CC
                  </button>

                  {/* Subtitle language dropdown & live sync nudge */}
                  {showSubMenu && onSelectSubtitle && (
                    <div
                      className="absolute bottom-12 right-0 z-40 w-56 max-h-64 overflow-y-auto rounded-xl border border-white/15 bg-[#14141A]/95 p-1.5 shadow-2xl backdrop-blur-xl no-scrollbar"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {onChangeSubtitleOffset && (
                        <div className="mb-1.5 rounded-lg bg-white/6 p-2">
                          <div className="mb-1 flex items-center justify-between text-[10px] font-semibold">
                            <span className="text-[#A1A1AA] uppercase tracking-wider">Sync</span>
                            <span className="font-mono text-[#DDD6FE] tabular-nums">
                              {subtitleOffsetSec > 0 ? `+${subtitleOffsetSec.toFixed(1)}s` : `${subtitleOffsetSec.toFixed(1)}s`}
                            </span>
                          </div>
                          <div className="grid grid-cols-5 gap-1">
                            {[
                              { label: '-.5', delta: -0.5 },
                              { label: '-.2', delta: -0.2 },
                              { label: '0', delta: null },
                              { label: '+.2', delta: 0.2 },
                              { label: '+.5', delta: 0.5 },
                            ].map((btn) => (
                              <button
                                key={btn.label}
                                type="button"
                                onClick={() =>
                                  onChangeSubtitleOffset(
                                    btn.delta === null
                                      ? 0
                                      : Math.round((subtitleOffsetSec + btn.delta) * 10) / 10,
                                  )
                                }
                                className="min-h-[26px] rounded bg-black/55 px-1 font-mono text-[10px] font-semibold text-white/90 hover:bg-[#8B5CF6] transition-colors"
                              >
                                {btn.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <p className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[#A1A1AA] uppercase">
                        Subtitles
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSubtitle(null);
                          setShowSubMenu(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium ${
                          !selectedSubtitleId || !subtitlesEnabled
                            ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                            : 'text-white/80 hover:bg-white/10'
                        }`}
                      >
                        <span>Off</span>
                        {(!selectedSubtitleId || !subtitlesEnabled) && (
                          <Check className="h-3.5 w-3.5 text-[#8B5CF6]" />
                        )}
                      </button>
                      {subtitles.map((track) => {
                        const isSel = subtitlesEnabled && track.id === selectedSubtitleId;
                        return (
                          <button
                            key={track.id}
                            type="button"
                            onClick={() => {
                              onSelectSubtitle(track);
                              setShowSubMenu(false);
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium truncate ${
                              isSel
                                ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                                : 'text-white/80 hover:bg-white/10'
                            }`}
                          >
                            <span className="truncate pr-1">{track.label}</span>
                            {isSel && <Check className="h-3.5 w-3.5 shrink-0 text-[#8B5CF6]" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleFullscreen()}
                  aria-label={inFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-white/90 hover:bg-white/10"
                >
                  {inFullscreen ? (
                    <Minimize className="h-4.5 w-4.5" />
                  ) : (
                    <Maximize className="h-4.5 w-4.5" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Incoming chat preview toast while mini-chat is closed in fullscreen */}
      {!inPip && inFullscreen && !miniChatOpen && miniPeek && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMiniChatOpen(true);
            setMiniUnread(0);
            setMiniPeek(null);
          }}
          className="absolute bottom-[92px] right-3 z-30 max-w-[260px] rounded-xl border border-white/15 bg-black/75 px-3 py-2 text-left shadow-lg backdrop-blur-md sm:right-4"
        >
          <div className="flex items-start gap-2">
            <UserAvatar
              name={miniPeek.senderName}
              avatar={miniPeek.senderAvatar}
              color={miniPeek.senderColor || '#A78BFA'}
              size="xs"
              className="mt-0.5"
            />
            <div className="min-w-0 flex-1">
              <span
                className="block truncate text-[11px] font-semibold"
                style={{ color: miniPeek.senderColor || '#A78BFA' }}
              >
                {miniPeek.senderName}
              </span>
              <span className="line-clamp-2 text-xs text-white/95">{miniPeek.text}</span>
            </div>
          </div>
        </button>
      )}

      {/* Fullscreen Floating Mini-Chat Box */}
      {!inPip && inFullscreen && miniChatOpen && onSendChat && (
        <aside
          data-testid="fullscreen-minichat"
          aria-label="Fullscreen mini chat"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="absolute bottom-[82px] right-3 z-40 flex h-[min(300px,calc(100%-156px))] w-[min(320px,calc(100%-24px))] flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0D0D11]/82 shadow-2xl backdrop-blur-md sm:bottom-[92px] sm:right-4 sm:h-[min(340px,calc(100%-148px))] sm:w-[340px]"
        >
          <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-white">Room Chat</p>
              <p className="text-[11px] text-white/60 tabular-nums">
                {members.length || 1} watching
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMiniChatOpen(false)}
              aria-label="Close mini chat"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-white/75 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="thin-scroll flex-1 space-y-2 overflow-y-auto px-3 py-2.5">
            {messages.length === 0 && (
              <p className="py-6 text-center text-xs text-white/55">
                Drop a message without leaving fullscreen.
              </p>
            )}
            {messages.slice(-40).map((msg) => {
              if (msg.kind === 'system') {
                return (
                  <p
                    key={msg.id}
                    className="mx-auto w-fit max-w-full rounded-md bg-white/10 px-2 py-0.5 text-center text-[10px] text-white/75"
                  >
                    {msg.text}
                  </p>
                );
              }
              return (
                <div key={msg.id} className="flex items-start gap-1.5 leading-snug">
                  <UserAvatar
                    name={msg.senderName}
                    avatar={msg.senderAvatar}
                    color={msg.senderColor}
                    size="xs"
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <span
                      className="mr-1.5 text-[11px] font-semibold"
                      style={{ color: msg.senderColor }}
                    >
                      {msg.senderName}
                    </span>
                    <span className="break-words text-xs text-white/95">{msg.text}</span>
                  </div>
                </div>
              );
            })}
            <div ref={miniChatEndRef} />
          </div>

          <div className="border-t border-white/10 bg-black/35 p-2">
            {onSendReaction && (
              <div className="mb-1.5 flex items-center gap-1">
                {MINI_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onSendReaction(emoji)}
                    aria-label={`Send ${emoji} reaction`}
                    className="flex h-7 flex-1 items-center justify-center rounded-md bg-white/8 text-sm transition-transform hover:bg-white/18 active:scale-90"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
            <form onSubmit={handleMiniChatSubmit} className="flex items-center gap-1.5">
              <input
                type="text"
                value={miniChatInput}
                onChange={(e) => setMiniChatInput(e.target.value)}
                placeholder="Message room…"
                aria-label="Fullscreen chat message"
                maxLength={400}
                className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-white/15 bg-black/55 px-2.5 text-xs text-white placeholder:text-white/45 focus:border-[#8B5CF6] focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Send fullscreen message"
                disabled={!miniChatInput.trim()}
                className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg bg-[#8B5CF6] text-white hover:bg-[#9F6BFF] disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </aside>
      )}
    </div>
  );
}
