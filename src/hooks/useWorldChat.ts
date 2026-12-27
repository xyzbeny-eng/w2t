import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppReloadAnnouncement,
  ChatMessage,
  ClientWsEvent,
  LiveRoomSummary,
  OnlineUser,
  ServerWsEvent,
} from '../shared/types';
import type { ConnectionStatus } from './useWatchRoom';

interface UseWorldChatOptions {
  memberId: string;
  memberName: string;
  memberAvatar?: string;
  activeRoomCode: string | null;
  onAppReload?: (announcement: AppReloadAnnouncement) => void;
}

export function useWorldChat({
  memberId,
  memberName,
  memberAvatar = '',
  activeRoomCode,
  onAppReload,
}: UseWorldChatOptions) {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);
  const [liveRooms, setLiveRooms] = useState<LiveRoomSummary[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const disposedRef = useRef<boolean>(false);

  const lastHelloKeyRef = useRef<string>('');

  const memberNameRef = useRef(memberName);
  const memberAvatarRef = useRef(memberAvatar);
  const activeRoomCodeRef = useRef(activeRoomCode);
  const onAppReloadRef = useRef(onAppReload);
  memberNameRef.current = memberName;
  memberAvatarRef.current = memberAvatar;
  activeRoomCodeRef.current = activeRoomCode;
  onAppReloadRef.current = onAppReload;

  const sendEvent = useCallback((event: ClientWsEvent): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    let effectDisposed = false;
    disposedRef.current = false;
    reconnectAttemptRef.current = 0;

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
        const helloName = memberNameRef.current || 'Guest';
        const helloAvatar = memberAvatarRef.current || '';
        const helloRoom = activeRoomCodeRef.current || undefined;
        lastHelloKeyRef.current = `${memberId}\0${helloName}\0${helloAvatar}\0${helloRoom || ''}`;
        ws.send(
          JSON.stringify({
            type: 'world:hello',
            memberId,
            name: helloName,
            avatar: helloAvatar,
            roomCode: helloRoom,
          } satisfies ClientWsEvent),
        );
      };

      ws.onmessage = (evt) => {
        if (effectDisposed || disposedRef.current || wsRef.current !== ws) return;
        let data: ServerWsEvent;
        try {
          data = JSON.parse(String(evt.data)) as ServerWsEvent;
        } catch {
          return;
        }

        if (data.type === 'world:state') {
          setOnlineUsers(data.onlineUsers);
          setLiveRooms(data.liveRooms);
          setMessages(data.messages);
          return;
        }

        if (data.type === 'world:presence') {
          setOnlineUsers(data.onlineUsers);
          setLiveRooms(data.liveRooms);
          return;
        }

        if (data.type === 'world:chat:message') {
          setMessages((prev) => {
            if (prev.some((m) => m.id === data.message.id)) return prev;
            return [...prev.slice(-119), data.message];
          });
          return;
        }

        if (data.type === 'app:reload') {
          onAppReloadRef.current?.(data.reload);
        }
      };

      ws.onclose = () => {
        if (effectDisposed || disposedRef.current || wsRef.current !== ws) return;
        setStatus('reconnecting');
        const delay = Math.min(5000, 900 * Math.pow(1.4, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // Close listener drives clean reconnection
      };
    };

    connect();

    const handleVisibility = () => {
      if (effectDisposed || disposedRef.current || document.visibilityState !== 'visible') return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectTimerRef.current) {
          window.clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        reconnectAttemptRef.current = 0;
        connect();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      effectDisposed = true;
      disposedRef.current = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      const ws = wsRef.current;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [memberId]);

  // Sync display name, avatar, or active room changes immediately to global presence
  useEffect(() => {
    const helloName = memberName || 'Guest';
    const helloKey = `${memberId}\0${helloName}\0${memberAvatar}\0${activeRoomCode || ''}`;
    if (status === 'connected' && lastHelloKeyRef.current !== helloKey) {
      lastHelloKeyRef.current = helloKey;
      sendEvent({
        type: 'world:hello',
        memberId,
        name: helloName,
        avatar: memberAvatar,
        roomCode: activeRoomCode,
      });
    }
  }, [status, memberId, memberName, memberAvatar, activeRoomCode, sendEvent]);

  const sendWorldMessage = useCallback(
    (text: string): boolean => {
      const clean = text.trim().slice(0, 400);
      if (!clean) return false;
      const id = `w_${memberId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      return sendEvent({ type: 'world:chat:send', id, text: clean });
    },
    [memberId, sendEvent],
  );

  return {
    status,
    onlineUsers,
    liveRooms,
    messages,
    sendWorldMessage,
  };
}
