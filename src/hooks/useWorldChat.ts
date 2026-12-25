import { useCallback, useEffect, useRef, useState } from 'react';
import type {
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
  activeRoomCode: string | null;
}

export function useWorldChat({
  memberId,
  memberName,
  activeRoomCode,
}: UseWorldChatOptions) {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);
  const [liveRooms, setLiveRooms] = useState<LiveRoomSummary[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const disposedRef = useRef<boolean>(false);

  const memberNameRef = useRef(memberName);
  const activeRoomCodeRef = useRef(activeRoomCode);
  memberNameRef.current = memberName;
  activeRoomCodeRef.current = activeRoomCode;

  const sendEvent = useCallback((event: ClientWsEvent): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    disposedRef.current = false;

    const connect = () => {
      if (disposedRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      setStatus(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposedRef.current) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setStatus('connected');
        ws.send(
          JSON.stringify({
            type: 'world:hello',
            memberId,
            name: memberNameRef.current || 'Guest',
            roomCode: activeRoomCodeRef.current,
          } satisfies ClientWsEvent),
        );
      };

      ws.onmessage = (evt) => {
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
        }
      };

      ws.onclose = () => {
        if (disposedRef.current) return;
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
      if (disposedRef.current || document.visibilityState !== 'visible') return;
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
      disposedRef.current = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [memberId]);

  // Sync display name or active room changes immediately to global presence
  useEffect(() => {
    if (status === 'connected') {
      sendEvent({
        type: 'world:hello',
        memberId,
        name: memberName || 'Guest',
        roomCode: activeRoomCode,
      });
    }
  }, [status, memberId, memberName, activeRoomCode, sendEvent]);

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
