import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppReloadAnnouncement,
  ChatMessage,
  ClientWsEvent,
  RoomMediaState,
  RoomMember,
  RoomPlaybackState,
  RoomSettings,
  RoomSnapshot,
  ServerWsEvent,
} from '../shared/types';

export interface ReactionBurst {
  id: string;
  emoji: string;
  senderName: string;
  xPercent: number;
}

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting';

interface UseWatchRoomOptions {
  roomCode: string | null;
  memberId: string;
  memberName: string;
  memberAvatar?: string;
  onRemotePlayback?: (playback: RoomPlaybackState, serverTimeMs: number, actorName: string, reason: string) => void;
  onRemoteMedia?: (media: RoomMediaState, playback: RoomPlaybackState, serverTimeMs: number) => void;
  onRemoteSubtitle?: (subtitleId: string | null) => void;
  onJoinRejected?: (message: string) => void;
  onAppReload?: (announcement: AppReloadAnnouncement) => void;
}

export function useWatchRoom({
  roomCode,
  memberId,
  memberName,
  memberAvatar = '',
  onRemotePlayback,
  onRemoteMedia,
  onRemoteSubtitle,
  onJoinRejected,
  onAppReload,
}: UseWatchRoomOptions) {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [hostId, setHostId] = useState<string>('');
  const [settings, setSettings] = useState<RoomSettings>({ isPublic: true, maxMembers: 0 });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [media, setMedia] = useState<RoomMediaState | null>(null);
  const [playback, setPlayback] = useState<RoomPlaybackState | null>(null);
  const [reactions, setReactions] = useState<ReactionBurst[]>([]);
  const [notice, setNotice] = useState<string>('');

  const wsRef = useRef<WebSocket | null>(null);
  const clockOffsetRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const disposedRef = useRef<boolean>(false);
  const pendingEventsRef = useRef<ClientWsEvent[]>([]);
  const pendingMediaRef = useRef<RoomMediaState | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const prevHostIdRef = useRef<string>('');
  const lastJoinedProfileKeyRef = useRef<string>('');

  const onRemotePlaybackRef = useRef(onRemotePlayback);
  const onRemoteMediaRef = useRef(onRemoteMedia);
  const onRemoteSubtitleRef = useRef(onRemoteSubtitle);
  const onJoinRejectedRef = useRef(onJoinRejected);
  const onAppReloadRef = useRef(onAppReload);
  const memberNameRef = useRef(memberName);
  const memberAvatarRef = useRef(memberAvatar);

  onRemotePlaybackRef.current = onRemotePlayback;
  onRemoteMediaRef.current = onRemoteMedia;
  onRemoteSubtitleRef.current = onRemoteSubtitle;
  onJoinRejectedRef.current = onJoinRejected;
  onAppReloadRef.current = onAppReload;
  memberNameRef.current = memberName;
  memberAvatarRef.current = memberAvatar;

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice('');
    }, 6000);
  }, []);

  const sendEvent = useCallback((event: ClientWsEvent, queueIfDisconnected = false) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
      return true;
    }
    if (queueIfDisconnected) {
      pendingEventsRef.current.push(event);
    }
    return false;
  }, []);

  const getServerNowMs = useCallback(() => {
    return Date.now() + clockOffsetRef.current;
  }, []);

  useEffect(() => {
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectAttemptRef.current = 0;

    if (!roomCode) {
      disposedRef.current = true;
      setStatus('idle');
      setMembers([]);
      setHostId('');
      prevHostIdRef.current = '';
      lastJoinedProfileKeyRef.current = '';
      setSettings({ isPublic: true, maxMembers: 0 });
      setMessages([]);
      setMedia(null);
      setPlayback(null);
      pendingEventsRef.current = [];
      pendingMediaRef.current = null;
      return;
    }

    // Clear stale host/media/members from any previous room unless a media:change is queued for this new room
    const hasQueuedMedia = pendingEventsRef.current.some((e) => e.type === 'media:change');
    setHostId('');
    prevHostIdRef.current = '';
    lastJoinedProfileKeyRef.current = '';
    setMembers([]);
    setMessages([]);
    if (hasQueuedMedia && pendingMediaRef.current) {
      setMedia(pendingMediaRef.current);
      setPlayback(null);
    } else {
      pendingMediaRef.current = null;
      pendingEventsRef.current = [];
      setMedia(null);
      setPlayback(null);
    }

    let effectDisposed = false;
    disposedRef.current = false;

    const connect = () => {
      if (effectDisposed || disposedRef.current) return;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      const prevWs = wsRef.current;
      if (prevWs) {
        prevWs.onopen = null;
        prevWs.onmessage = null;
        prevWs.onclose = null;
        prevWs.onerror = null;
        try {
          prevWs.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      setStatus(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (effectDisposed || disposedRef.current || wsRef.current !== ws) {
          ws.onclose = null;
          try {
            ws.close();
          } catch {
            // ignore
          }
          return;
        }
        reconnectAttemptRef.current = 0;
        setStatus('connected');
        const joinName = memberNameRef.current || 'Guest';
        const joinAvatar = memberAvatarRef.current || '';
        lastJoinedProfileKeyRef.current = `${joinName}\0${joinAvatar}`;
        ws.send(
          JSON.stringify({
            type: 'join',
            roomCode,
            memberId,
            name: joinName,
            avatar: joinAvatar,
          } satisfies ClientWsEvent),
        );
        // Flush any events queued before socket opened (e.g. clicking a movie from Home)
        const queued = pendingEventsRef.current;
        pendingEventsRef.current = [];
        for (const evt of queued) {
          ws.send(JSON.stringify(evt));
        }
        ws.send(JSON.stringify({ type: 'sync:ping', clientTimeMs: Date.now() } satisfies ClientWsEvent));
      };

      ws.onmessage = (evt) => {
        if (effectDisposed || disposedRef.current || wsRef.current !== ws) return;
        let data: ServerWsEvent;
        try {
          data = JSON.parse(String(evt.data)) as ServerWsEvent;
        } catch {
          return;
        }

        if (data.type === 'sync:pong') {
          const rtt = Date.now() - data.clientTimeMs;
          const estimatedServerNow = data.serverTimeMs + rtt / 2;
          clockOffsetRef.current = estimatedServerNow - Date.now();
          return;
        }

        if (data.type === 'room:state') {
          const snapshot: RoomSnapshot = data.room;
          clockOffsetRef.current = data.serverTimeMs - Date.now();
          setMembers(snapshot.members);
          setHostId(snapshot.hostId);
          setSettings(snapshot.settings || { isPublic: true, maxMembers: 0 });
          prevHostIdRef.current = snapshot.hostId;
          setMessages(snapshot.messages);
          // Do not overwrite an optimistic pending media selection with null
          if (snapshot.media) {
            pendingMediaRef.current = null;
            setMedia(snapshot.media);
            setPlayback(snapshot.playback);
            onRemoteMediaRef.current?.(snapshot.media, snapshot.playback, data.serverTimeMs);
          } else if (pendingMediaRef.current) {
            setMedia(pendingMediaRef.current);
            setPlayback(snapshot.playback);
          } else {
            setMedia(null);
            setPlayback(snapshot.playback);
          }
          return;
        }

        if (data.type === 'member:updated') {
          const prevHost = prevHostIdRef.current;
          prevHostIdRef.current = data.hostId;
          setMembers(data.members);
          setHostId(data.hostId);

          const evt = data.event;
          if (evt) {
            if (evt.kind === 'join' && evt.memberId !== memberId) {
              showNotice(`${evt.memberName} joined the room`);
            } else if (evt.kind === 'leave') {
              if (evt.hostName && prevHost !== data.hostId) {
                showNotice(
                  evt.hostId === memberId
                    ? `${evt.memberName} left · You are now host`
                    : `${evt.memberName} left · ${evt.hostName} is now host`,
                );
              } else {
                showNotice(`${evt.memberName} left the room`);
              }
            } else if (evt.kind === 'host') {
              showNotice(
                evt.hostId === memberId
                  ? 'You are now host'
                  : `${evt.hostName || evt.memberName} is now host`,
              );
            } else if (evt.kind === 'rename' && evt.memberId !== memberId) {
              showNotice(`${evt.memberName} updated name`);
            }
          } else if (prevHost && prevHost !== data.hostId && data.hostId === memberId) {
            showNotice('You are now host');
          }
          return;
        }

        if (data.type === 'playback:state') {
          clockOffsetRef.current = data.serverTimeMs - Date.now();
          setPlayback(data.playback);
          if (data.actorId !== memberId && data.reason !== 'sync') {
            showNotice(
              data.reason === 'seek'
                ? `${data.actorName} jumped timeline`
                : data.reason === 'play'
                  ? `${data.actorName} pressed play`
                  : `${data.actorName} paused`,
            );
          }
          onRemotePlaybackRef.current?.(data.playback, data.serverTimeMs, data.actorName, data.reason);
          return;
        }

        if (data.type === 'media:updated') {
          clockOffsetRef.current = data.serverTimeMs - Date.now();
          pendingMediaRef.current = null;
          setMedia(data.media);
          setPlayback(data.playback);
          showNotice(`${data.actorName} changed video`);
          onRemoteMediaRef.current?.(data.media, data.playback, data.serverTimeMs);
          return;
        }

        if (data.type === 'subtitle:updated') {
          setMedia((prev) => (prev ? { ...prev, selectedSubtitleId: data.subtitleId } : prev));
          onRemoteSubtitleRef.current?.(data.subtitleId);
          return;
        }

        if (data.type === 'chat:message') {
          setMessages((prev) => {
            if (prev.some((m) => m.id === data.message.id)) return prev;
            return [...prev.slice(-119), data.message];
          });
          return;
        }

        if (data.type === 'reaction:burst') {
          const burst: ReactionBurst = {
            id: data.id,
            emoji: data.emoji,
            senderName: data.senderName,
            xPercent: 15 + Math.floor(Math.random() * 70),
          };
          setReactions((prev) => [...prev.slice(-8), burst]);
          window.setTimeout(() => {
            setReactions((prev) => prev.filter((r) => r.id !== burst.id));
          }, 2200);
          return;
        }

        if (data.type === 'room:settings:updated') {
          setSettings(data.settings);
          const capLabel =
            data.settings.maxMembers > 0 ? `Max ${data.settings.maxMembers}` : 'Unlimited';
          showNotice(
            `${data.actorName} set room to ${data.settings.isPublic ? 'Public' : 'Private'} · ${capLabel}`,
          );
          return;
        }

        if (data.type === 'app:reload') {
          onAppReloadRef.current?.(data.reload);
          return;
        }

        if (data.type === 'error') {
          if (data.code === 'ROOM_FULL') {
            effectDisposed = true;
            disposedRef.current = true;
            if (reconnectTimerRef.current) {
              window.clearTimeout(reconnectTimerRef.current);
              reconnectTimerRef.current = null;
            }
            onJoinRejectedRef.current?.(data.message);
            return;
          }
          showNotice(data.message);
        }
      };

      ws.onclose = () => {
        if (effectDisposed || disposedRef.current || wsRef.current !== ws) return;
        setStatus('reconnecting');
        const delay = Math.min(5000, 800 * Math.pow(1.4, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // Close event handles reconnect cleanly
      };
    };

    connect();

    const pingInterval = window.setInterval(() => {
      if (effectDisposed || disposedRef.current) return;
      sendEvent({ type: 'sync:ping', clientTimeMs: Date.now() });
    }, 12_000);

    const handleVisibility = () => {
      if (effectDisposed || disposedRef.current || document.visibilityState !== 'visible') return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        sendEvent({ type: 'sync:ping', clientTimeMs: Date.now() });
        return;
      }
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectTimerRef.current) {
          window.clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        reconnectAttemptRef.current = 0;
        connect();
      }
    };

    const handleBeforeUnload = () => {
      effectDisposed = true;
      disposedRef.current = true;
      try {
        wsRef.current?.close(1000, 'unload');
      } catch {
        // ignore
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      effectDisposed = true;
      disposedRef.current = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.clearInterval(pingInterval);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      const ws = wsRef.current;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'leave' } satisfies ClientWsEvent));
          } catch {
            // ignore
          }
        }
        try {
          ws.close(1000, 'switch');
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [roomCode, memberId, sendEvent, showNotice]);

  // Re-join quietly only when display name or avatar actually changes after initial connect
  useEffect(() => {
    const cleanName = memberName || 'Guest';
    const profileKey = `${cleanName}\0${memberAvatar}`;
    if (
      roomCode &&
      status === 'connected' &&
      lastJoinedProfileKeyRef.current !== profileKey
    ) {
      lastJoinedProfileKeyRef.current = profileKey;
      sendEvent({ type: 'join', roomCode, memberId, name: cleanName, avatar: memberAvatar });
    }
  }, [memberName, memberAvatar, roomCode, memberId, status, sendEvent]);

  const sendPlaybackUpdate = useCallback(
    (isPlaying: boolean, positionSec: number, playbackRate = 1) => {
      sendEvent({ type: 'playback:update', isPlaying, positionSec, playbackRate });
    },
    [sendEvent],
  );

  const sendHostHeartbeat = useCallback(
    (isPlaying: boolean, positionSec: number, playbackRate = 1) => {
      sendEvent({ type: 'playback:heartbeat', isPlaying, positionSec, playbackRate });
    },
    [sendEvent],
  );

  const sendSeek = useCallback(
    (positionSec: number) => {
      sendEvent({ type: 'playback:seek', positionSec });
    },
    [sendEvent],
  );

  const sendMediaChange = useCallback(
    (nextMedia: RoomMediaState) => {
      pendingMediaRef.current = nextMedia;
      setMedia(nextMedia);
      // Replace any earlier queued media:change so only the latest selection fires
      pendingEventsRef.current = pendingEventsRef.current.filter((e) => e.type !== 'media:change');
      sendEvent({ type: 'media:change', media: nextMedia }, true);
    },
    [sendEvent],
  );

  const sendMirrorSwitch = useCallback(
    (sourceIndex: number, useProxy: boolean) => {
      sendEvent({ type: 'media:mirror', sourceIndex, useProxy }, true);
    },
    [sendEvent],
  );

  const sendSubtitleSelect = useCallback(
    (subtitleId: string | null) => {
      setMedia((prev) => (prev ? { ...prev, selectedSubtitleId: subtitleId } : prev));
      sendEvent({ type: 'subtitle:select', subtitleId }, true);
    },
    [sendEvent],
  );

  const sendChat = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const id = `msg_${memberId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      sendEvent({ type: 'chat:send', id, text: clean });
    },
    [memberId, sendEvent],
  );

  const sendReaction = useCallback(
    (emoji: string) => {
      sendEvent({ type: 'reaction:send', emoji });
    },
    [sendEvent],
  );

  const requestResync = useCallback(() => {
    sendEvent({ type: 'sync:request' });
    showNotice('Re-synced with host');
  }, [sendEvent, showNotice]);

  const transferHost = useCallback(
    (targetMemberId: string) => {
      sendEvent({ type: 'host:transfer', targetMemberId });
    },
    [sendEvent],
  );

  const updateRoomSettings = useCallback(
    (next: { isPublic?: boolean; maxMembers?: number }) => {
      sendEvent({ type: 'room:settings', ...next });
    },
    [sendEvent],
  );

  const leaveRoom = useCallback(() => {
    disposedRef.current = true;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'leave' } satisfies ClientWsEvent));
      } catch {
        // ignore
      }
    }
    setHostId('');
    prevHostIdRef.current = '';
    setMedia(null);
    setPlayback(null);
    try {
      ws?.close(1000, 'leave');
    } catch {
      // ignore
    }
    wsRef.current = null;
  }, []);

  return {
    status,
    members,
    hostId,
    isHost: hostId === memberId,
    settings,
    messages,
    media,
    playback,
    reactions,
    notice,
    getServerNowMs,
    sendPlaybackUpdate,
    sendHostHeartbeat,
    sendSeek,
    sendMediaChange,
    sendMirrorSwitch,
    sendSubtitleSelect,
    sendChat,
    sendReaction,
    requestResync,
    transferHost,
    updateRoomSettings,
    leaveRoom,
  };
}
