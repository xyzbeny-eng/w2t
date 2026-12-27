import crypto from 'node:crypto';
import type {
  ChatMessage,
  LiveRoomSummary,
  OnlineUser,
  RoomMediaState,
  RoomMember,
  RoomPlaybackState,
  RoomSettings,
  RoomSnapshot,
} from '../src/shared/types';
import { computeExpectedTime, generateRoomCode, normalizeRoomCode } from '../src/shared/sync';
import { sanitizeAvatar } from '../src/shared/avatars';

const MEMBER_COLORS = [
  '#E5484D',
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#14B8A6',
  '#F97316',
  '#6366F1',
];

const MAX_CHAT_HISTORY = 120;
const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;

export function clampMaxMembers(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(2, Math.min(50, n));
}

export interface InternalRoom {
  code: string;
  hostId: string;
  createdAtMs: number;
  lastActivityMs: number;
  isPublic: boolean;
  maxMembers: number; // 0 = unlimited, otherwise 2..50
  media: RoomMediaState | null;
  playback: RoomPlaybackState;
  members: Map<string, RoomMember>;
  messages: ChatMessage[];
  seenMessageIds: Set<string>;
}

export class RoomManager {
  private rooms = new Map<string, InternalRoom>();

  public createRoomCode(): string {
    let code = generateRoomCode(6);
    while (this.rooms.has(code)) {
      code = generateRoomCode(6);
    }
    return code;
  }

  public getOrCreateRoom(rawCode: string, nowMs = Date.now()): InternalRoom {
    const code = normalizeRoomCode(rawCode) || this.createRoomCode();
    let room = this.rooms.get(code);
    if (!room) {
      room = {
        code,
        hostId: '',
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
          version: 1,
        },
        members: new Map(),
        messages: [],
        seenMessageIds: new Set(),
      };
      this.rooms.set(code, room);
    }
    room.lastActivityMs = nowMs;
    return room;
  }

  public joinMember(
    rawCode: string,
    memberId: string,
    rawName: string,
    nowMs = Date.now(),
    rawAvatar?: string,
  ): {
    room: InternalRoom;
    member: RoomMember;
    joinedSystemMsg: ChatMessage | null;
    renamedSystemMsg: ChatMessage | null;
    avatarChanged?: boolean;
    rejected?: 'full';
  } {
    const room = this.getOrCreateRoom(rawCode, nowMs);
    const cleanName = rawName.trim().slice(0, 28) || 'Guest';
    const cleanAvatar = sanitizeAvatar(rawAvatar);
    const existing = room.members.get(memberId);

    if (existing) {
      const previousName = existing.name;
      const previousAvatar = existing.avatar || '';
      existing.name = cleanName;
      if (rawAvatar !== undefined) {
        existing.avatar = cleanAvatar || undefined;
      }
      const avatarChanged = (existing.avatar || '') !== previousAvatar;
      if (!room.hostId) {
        room.hostId = existing.id;
        existing.isHost = true;
      }
      const renamedSystemMsg =
        previousName !== cleanName
          ? this.appendMessage(room, {
              id: `sys-${crypto.randomUUID()}`,
              senderId: 'system',
              senderName: 'Room',
              senderColor: '#71717A',
              text: `${previousName} is now ${cleanName}`,
              timestamp: nowMs,
              kind: 'system',
            })
          : null;
      return { room, member: existing, joinedSystemMsg: null, renamedSystemMsg, avatarChanged };
    }

    if (room.maxMembers > 0 && room.members.size >= room.maxMembers) {
      return {
        room,
        member: {
          id: memberId,
          name: cleanName,
          color: MEMBER_COLORS[0],
          avatar: cleanAvatar || undefined,
          isHost: false,
          joinedAt: nowMs,
          ready: false,
        },
        joinedSystemMsg: null,
        renamedSystemMsg: null,
        rejected: 'full',
      };
    }

    const isHost = !room.hostId || room.members.size === 0;
    const color = MEMBER_COLORS[room.members.size % MEMBER_COLORS.length];
    const member: RoomMember = {
      id: memberId,
      name: cleanName,
      color,
      avatar: cleanAvatar || undefined,
      isHost,
      joinedAt: nowMs,
      ready: true,
    };

    room.members.set(memberId, member);
    if (isHost) {
      room.hostId = memberId;
    }

    const joinedSystemMsg = this.appendMessage(room, {
      id: `sys-${crypto.randomUUID()}`,
      senderId: 'system',
      senderName: 'Room',
      senderColor: '#71717A',
      text: isHost ? `${cleanName} joined as host` : `${cleanName} joined the room`,
      timestamp: nowMs,
      kind: 'system',
    });

    return { room, member, joinedSystemMsg, renamedSystemMsg: null };
  }

  public removeMember(
    roomCode: string,
    memberId: string,
    nowMs = Date.now(),
  ): {
    room: InternalRoom | null;
    leftMember: RoomMember | null;
    promotedHost: RoomMember | null;
    leftSystemMsg: ChatMessage | null;
  } {
    const room = this.rooms.get(roomCode);
    if (!room) return { room: null, leftMember: null, promotedHost: null, leftSystemMsg: null };

    const member = room.members.get(memberId);
    if (!member) return { room, leftMember: null, promotedHost: null, leftSystemMsg: null };

    room.members.delete(memberId);
    room.lastActivityMs = nowMs;

    let promotedHost: RoomMember | null = null;
    if (room.hostId === memberId) {
      const next = Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt)[0];
      room.hostId = next ? next.id : '';
      promotedHost = next || null;
      for (const m of room.members.values()) {
        m.isHost = m.id === room.hostId;
      }
    }

    const leftText = promotedHost
      ? `${member.name} left · ${promotedHost.name} is now host`
      : `${member.name} left the room`;

    const leftSystemMsg = this.appendMessage(room, {
      id: `sys-${crypto.randomUUID()}`,
      senderId: 'system',
      senderName: 'Room',
      senderColor: '#71717A',
      text: leftText,
      timestamp: nowMs,
      kind: 'system',
    });

    return { room, leftMember: member, promotedHost, leftSystemMsg };
  }

  public updatePlayback(
    roomCode: string,
    update: { isPlaying: boolean; positionSec: number; playbackRate?: number },
    nowMs = Date.now(),
    actorId?: string,
  ): RoomPlaybackState | null {
    const room = this.rooms.get(roomCode);
    if (!room) return null;

    let safePos = Math.max(0, Number.isFinite(update.positionSec) ? update.positionSec : 0);
    const expected = computeExpectedTime(room.playback, nowMs);

    // Host-only room control: reject playback mutations from non-hosts
    if (actorId && room.hostId && actorId !== room.hostId) {
      return null;
    }

    const safeRate =
      update.playbackRate && Number.isFinite(update.playbackRate)
        ? Math.min(2, Math.max(0.5, update.playbackRate))
        : room.playback.playbackRate;

    room.playback = {
      isPlaying: Boolean(update.isPlaying),
      positionSec: safePos,
      updatedAtMs: nowMs,
      playbackRate: safeRate,
      version: room.playback.version + 1,
    };
    room.lastActivityMs = nowMs;
    return room.playback;
  }

  public heartbeatPlayback(
    roomCode: string,
    actorId: string,
    update: { isPlaying: boolean; positionSec: number; playbackRate?: number },
    nowMs = Date.now(),
  ): { playback: RoomPlaybackState; shouldBroadcast: boolean } | null {
    const room = this.rooms.get(roomCode);
    if (!room || room.hostId !== actorId) return null;

    const safePos = Math.max(0, Number.isFinite(update.positionSec) ? update.positionSec : 0);
    const expected = computeExpectedTime(room.playback, nowMs);
    const playStateChanged = Boolean(update.isPlaying) !== room.playback.isPlaying;
    const driftFromExpected = Math.abs(safePos - expected);
    const shouldBroadcast = playStateChanged || driftFromExpected >= 0.9;

    const safeRate =
      update.playbackRate && Number.isFinite(update.playbackRate)
        ? Math.min(2, Math.max(0.5, update.playbackRate))
        : room.playback.playbackRate;

    room.playback = {
      isPlaying: Boolean(update.isPlaying),
      positionSec: safePos,
      updatedAtMs: nowMs,
      playbackRate: safeRate,
      version: shouldBroadcast ? room.playback.version + 1 : room.playback.version,
    };
    room.lastActivityMs = nowMs;
    return { playback: room.playback, shouldBroadcast };
  }

  public seekPlayback(
    roomCode: string,
    positionSec: number,
    nowMs = Date.now(),
    actorId?: string,
  ): RoomPlaybackState | null {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    if (actorId && room.hostId && actorId !== room.hostId) {
      return null;
    }
    return this.updatePlayback(
      roomCode,
      { isPlaying: room.playback.isPlaying, positionSec, playbackRate: room.playback.playbackRate },
      nowMs,
      actorId,
    );
  }

  public changeMedia(
    roomCode: string,
    media: RoomMediaState,
    nowMs = Date.now(),
    actorId?: string,
  ): { media: RoomMediaState; playback: RoomPlaybackState } | null {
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
      episode: Math.max(1, media.episode || 1),
    };
    room.playback = {
      isPlaying: false,
      positionSec: 0,
      updatedAtMs: nowMs,
      playbackRate: 1,
      version: room.playback.version + 1,
    };
    room.lastActivityMs = nowMs;
    return { media: room.media, playback: room.playback };
  }

  public updateMirror(
    roomCode: string,
    sourceIndex: number,
    useProxy: boolean,
    nowMs = Date.now(),
    actorId?: string,
  ): RoomMediaState | null {
    const room = this.rooms.get(roomCode);
    if (!room || !room.media) return null;
    if (actorId && room.hostId && actorId !== room.hostId) {
      return null;
    }
    room.media = {
      ...room.media,
      sourceIndex: Math.max(0, sourceIndex),
      useProxy: Boolean(useProxy),
    };
    room.lastActivityMs = nowMs;
    return room.media;
  }

  public selectSubtitle(roomCode: string, subtitleId: string | null, nowMs = Date.now()): boolean {
    const room = this.rooms.get(roomCode);
    if (!room || !room.media) return false;
    room.media.selectedSubtitleId = subtitleId;
    room.lastActivityMs = nowMs;
    return true;
  }

  public transferHost(
    roomCode: string,
    targetMemberId: string,
    nowMs = Date.now(),
  ): { room: InternalRoom; hostMember: RoomMember; hostSystemMsg: ChatMessage | null } | null {
    const room = this.rooms.get(roomCode);
    const target = room?.members.get(targetMemberId);
    if (!room || !target) return null;
    room.hostId = targetMemberId;
    for (const m of room.members.values()) {
      m.isHost = m.id === targetMemberId;
    }
    const hostSystemMsg = this.appendMessage(room, {
      id: `sys-${crypto.randomUUID()}`,
      senderId: 'system',
      senderName: 'Room',
      senderColor: '#71717A',
      text: `${target.name} is now host`,
      timestamp: nowMs,
      kind: 'system',
    });
    return { room, hostMember: target, hostSystemMsg };
  }

  public updateSettings(
    roomCode: string,
    actorId: string,
    next: { isPublic?: boolean; maxMembers?: number },
    nowMs = Date.now(),
  ): { room: InternalRoom; settings: RoomSettings; settingsSystemMsg: ChatMessage | null } | null {
    const room = this.rooms.get(roomCode);
    if (!room || room.hostId !== actorId) return null;

    const prevPublic = room.isPublic;
    const prevMax = room.maxMembers;

    if (typeof next.isPublic === 'boolean') {
      room.isPublic = next.isPublic;
    }
    if (next.maxMembers !== undefined) {
      room.maxMembers = clampMaxMembers(next.maxMembers);
    }

    room.lastActivityMs = nowMs;
    const settings: RoomSettings = { isPublic: room.isPublic, maxMembers: room.maxMembers };

    const changedParts: string[] = [];
    if (prevPublic !== room.isPublic) {
      changedParts.push(room.isPublic ? 'Public' : 'Private');
    }
    if (prevMax !== room.maxMembers) {
      changedParts.push(room.maxMembers > 0 ? `Max ${room.maxMembers} viewers` : 'Unlimited viewers');
    }

    const actorName = room.members.get(actorId)?.name || 'Host';
    const settingsSystemMsg =
      changedParts.length > 0
        ? this.appendMessage(room, {
            id: `sys-${crypto.randomUUID()}`,
            senderId: 'system',
            senderName: 'Room',
            senderColor: '#71717A',
            text: `${actorName} updated room: ${changedParts.join(' · ')}`,
            timestamp: nowMs,
            kind: 'system',
          })
        : null;

    return { room, settings, settingsSystemMsg };
  }

  public appendMessage(room: InternalRoom, message: ChatMessage): ChatMessage | null {
    if (room.seenMessageIds.has(message.id)) return null;
    room.seenMessageIds.add(message.id);
    room.messages.push(message);
    if (room.messages.length > MAX_CHAT_HISTORY) {
      const removed = room.messages.shift();
      if (removed) room.seenMessageIds.delete(removed.id);
    }
    return message;
  }

  public getRoomSnapshot(roomCode: string, nowMs = Date.now()): RoomSnapshot | null {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    const expectedPos = computeExpectedTime(room.playback, nowMs);
    return {
      code: room.code,
      hostId: room.hostId,
      createdAtMs: room.createdAtMs,
      settings: {
        isPublic: room.isPublic,
        maxMembers: room.maxMembers,
      },
      media: room.media ? { ...room.media } : null,
      playback: {
        ...room.playback,
        positionSec: expectedPos,
        updatedAtMs: nowMs,
      },
      members: Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt),
      messages: room.messages.slice(-MAX_CHAT_HISTORY),
    };
  }

  public getPublicRoomInfo(rawCode: string): {
    exists: boolean;
    code: string;
    memberCount: number;
    maxMembers?: number;
    isPublic?: boolean;
    mediaTitle?: string;
  } {
    const code = normalizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) return { exists: false, code, memberCount: 0 };
    return {
      exists: true,
      code: room.code,
      memberCount: room.members.size,
      maxMembers: room.maxMembers,
      isPublic: room.isPublic,
      mediaTitle: room.isPublic ? room.media?.title : undefined,
    };
  }

  public getColorForMemberId(memberId: string): string {
    let hash = 0;
    for (let i = 0; i < memberId.length; i++) {
      hash = (hash * 31 + memberId.charCodeAt(i)) | 0;
    }
    return MEMBER_COLORS[Math.abs(hash) % MEMBER_COLORS.length];
  }

  public getLiveRooms(): LiveRoomSummary[] {
    const live: LiveRoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.members.size === 0 || !room.media) continue;
      const hostMember =
        room.members.get(room.hostId) || Array.from(room.members.values())[0];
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
        updatedAtMs: room.lastActivityMs,
      });
    }
    return live.sort((a, b) => {
      if (b.memberCount !== a.memberCount) return b.memberCount - a.memberCount;
      if (a.isPlaying !== b.isPlaying) return a.isPlaying ? -1 : 1;
      return b.updatedAtMs - a.updatedAtMs;
    });
  }

  public getAllActiveRoomMembers(): Array<{
    member: RoomMember;
    roomCode: string;
    mediaTitle?: string;
  }> {
    const out: Array<{ member: RoomMember; roomCode: string; mediaTitle?: string }> = [];
    for (const room of this.rooms.values()) {
      if (room.members.size === 0) continue;
      for (const member of room.members.values()) {
        out.push({
          member,
          roomCode: room.code,
          mediaTitle: room.media?.title,
        });
      }
    }
    return out;
  }

  public pruneEmptyRooms(nowMs = Date.now()): void {
    for (const [code, room] of this.rooms.entries()) {
      if (room.members.size === 0 && nowMs - room.lastActivityMs > EMPTY_ROOM_TTL_MS) {
        this.rooms.delete(code);
      }
    }
  }
}

export interface WorldClientPresenceInput {
  memberId: string;
  name: string;
  avatar?: string;
  roomCode?: string;
  connectedAtMs: number;
}

export class WorldChatManager {
  private messages: ChatMessage[] = [];
  private seenMessageIds = new Set<string>();

  public appendMessage(message: ChatMessage): ChatMessage | null {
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

  public getMessages(): ChatMessage[] {
    return this.messages.slice(-MAX_CHAT_HISTORY);
  }

  public buildOnlineUsers(
    worldClients: WorldClientPresenceInput[],
    roomManager: RoomManager,
  ): OnlineUser[] {
    const byId = new Map<string, OnlineUser>();

    for (const client of worldClients) {
      if (!client.memberId) continue;
      const existing = byId.get(client.memberId);
      const cleanName = client.name.trim().slice(0, 28) || 'Guest';
      const cleanAvatar = sanitizeAvatar(client.avatar);
      if (!existing) {
        byId.set(client.memberId, {
          memberId: client.memberId,
          name: cleanName,
          color: roomManager.getColorForMemberId(client.memberId),
          avatar: cleanAvatar || undefined,
          roomCode: client.roomCode || undefined,
          connectedAtMs: client.connectedAtMs,
        });
      } else {
        existing.name = cleanName;
        if (client.avatar !== undefined) {
          existing.avatar = cleanAvatar || undefined;
        }
        if (client.roomCode) existing.roomCode = client.roomCode;
        existing.connectedAtMs = Math.min(existing.connectedAtMs, client.connectedAtMs);
      }
    }

    for (const { member, roomCode, mediaTitle } of roomManager.getAllActiveRoomMembers()) {
      const existing = byId.get(member.id);
      if (existing) {
        existing.name = member.name;
        existing.color = member.color;
        if (member.avatar !== undefined) existing.avatar = member.avatar;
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
          connectedAtMs: member.joinedAt,
        });
      }
    }

    return Array.from(byId.values()).sort((a, b) => {
      const rank = (u: OnlineUser) => (u.isHost && u.watchingTitle ? 0 : u.watchingTitle ? 1 : u.roomCode ? 2 : 3);
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return a.name.localeCompare(b.name);
    });
  }
}
