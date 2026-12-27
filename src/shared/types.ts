export interface MediaItem {
  id: string;
  title: string;
  poster: string;
  year: string;
  score: string;
  subjectType: 1 | 2; // 1 = movie, 2 = series
  runtime?: string;
  description?: string;
  genre?: string;
  country?: string;
  isCustom?: boolean;
  customUrl?: string;
  customSubtitleUrl?: string;
  catalogCategory?: string;
  banner?: string;
  createdAtMs?: number;
  createdByUid?: string;
  addedByName?: string;
}

export interface MediaEpisode {
  episodeNumber: number;
  title: string;
  id: string;
}

export interface MediaSeason {
  seasonNumber: number;
  episodes: MediaEpisode[];
}

export interface MediaDetail extends MediaItem {
  seasons: MediaSeason[];
  actors: Array<{ name: string; role: string; avatar: string }>;
  trailerUrl?: string;
}

export interface StreamSource {
  id: string;
  label: string;
  url: string;
  proxiedUrl: string;
  compatUrl?: string;
  needsCompat?: boolean;
  isLive?: boolean;
  durationSec?: number;
  quality: string;
  codec: string;
  isHls: boolean;
  isDash?: boolean;
  hasCookie: boolean;
  cookieHeader?: string;
  referer?: string;
  hostLabel: string;
}

export interface LiveTvChannelSummary {
  id: string;
  title: string;
  group: string;
  quality: string;
  sourceLabel: string;
  isGeoBlocked: boolean;
  health: 'online' | 'offline' | 'unknown';
  mirrorsCount: number;
}

export interface SubtitleTrack {
  id: string;
  label: string;
  lang: string;
  url: string;
  proxiedUrl: string;
  format: 'vtt' | 'srt' | 'custom';
  delaySec?: number;
  resourceId?: string;
}

export interface StreamBundle {
  subjectId: string;
  season: number;
  episode: number;
  title: string;
  sources: StreamSource[];
  subtitles: SubtitleTrack[];
  activeHost?: string;
  warning?: string;
}

export interface RoomMember {
  id: string;
  name: string;
  color: string;
  avatar?: string;
  isHost: boolean;
  joinedAt: number;
  ready: boolean;
  lastPingMs?: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  senderAvatar?: string;
  text: string;
  timestamp: number;
  kind: 'chat' | 'system';
}

export interface RoomMediaState {
  id: string;
  title: string;
  poster: string;
  subjectType: 1 | 2;
  season: number;
  episode: number;
  customUrl?: string;
  customSubtitleUrl?: string;
  customSubtitleLabel?: string;
  sourceIndex: number;
  useProxy: boolean;
  selectedSubtitleId: string | null;
}

export interface RoomPlaybackState {
  isPlaying: boolean;
  positionSec: number;
  updatedAtMs: number;
  playbackRate: number;
  version: number;
}

export interface RoomSettings {
  isPublic: boolean;
  maxMembers: number; // 0 = unlimited, otherwise 2..50
}

export interface RoomSnapshot {
  code: string;
  hostId: string;
  createdAtMs: number;
  settings: RoomSettings;
  media: RoomMediaState | null;
  playback: RoomPlaybackState;
  members: RoomMember[];
  messages: ChatMessage[];
}

export interface OnlineUser {
  memberId: string;
  name: string;
  color: string;
  avatar?: string;
  roomCode?: string;
  isHost?: boolean;
  watchingTitle?: string;
  connectedAtMs: number;
}

export interface LiveRoomSummary {
  roomCode: string;
  hostId: string;
  hostName: string;
  hostColor: string;
  memberCount: number;
  maxMembers?: number;
  mediaTitle: string;
  poster: string;
  subjectType: 1 | 2;
  season: number;
  episode: number;
  isPlaying: boolean;
  updatedAtMs: number;
}

export type ClientWsEvent =
  | { type: 'join'; roomCode: string; memberId: string; name: string; avatar?: string }
  | { type: 'leave' }
  | { type: 'playback:update'; isPlaying: boolean; positionSec: number; playbackRate?: number }
  | { type: 'playback:heartbeat'; isPlaying: boolean; positionSec: number; playbackRate?: number }
  | { type: 'playback:seek'; positionSec: number }
  | { type: 'media:change'; media: RoomMediaState }
  | { type: 'media:mirror'; sourceIndex: number; useProxy: boolean }
  | { type: 'subtitle:select'; subtitleId: string | null }
  | { type: 'chat:send'; id: string; text: string }
  | { type: 'reaction:send'; emoji: string }
  | { type: 'member:ready'; ready: boolean }
  | { type: 'sync:ping'; clientTimeMs: number }
  | { type: 'sync:request' }
  | { type: 'host:transfer'; targetMemberId: string }
  | { type: 'room:settings'; isPublic?: boolean; maxMembers?: number }
  | { type: 'world:hello'; memberId: string; name: string; avatar?: string; roomCode?: string | null }
  | { type: 'world:chat:send'; id: string; text: string };

export interface MemberChangeEvent {
  kind: 'join' | 'leave' | 'host' | 'rename';
  memberId: string;
  memberName: string;
  hostId: string;
  hostName?: string;
}

export interface AppReloadAnnouncement {
  reloadId: string;
  message: string;
  delaySec: number;
  senderMemberId?: string;
  announcedBy: string;
  issuedAtMs: number;
}

export type ServerWsEvent =
  | { type: 'room:state'; room: RoomSnapshot; serverTimeMs: number }
  | { type: 'room:settings:updated'; settings: RoomSettings; actorName: string }
  | { type: 'playback:state'; playback: RoomPlaybackState; serverTimeMs: number; actorId: string; actorName: string; reason: 'play' | 'pause' | 'seek' | 'rate' | 'sync' }
  | { type: 'media:updated'; media: RoomMediaState; playback: RoomPlaybackState; serverTimeMs: number; actorName: string }
  | { type: 'subtitle:updated'; subtitleId: string | null; actorName: string }
  | { type: 'member:updated'; members: RoomMember[]; hostId: string; event?: MemberChangeEvent }
  | { type: 'chat:message'; message: ChatMessage }
  | { type: 'reaction:burst'; id: string; emoji: string; senderName: string }
  | { type: 'sync:pong'; clientTimeMs: number; serverTimeMs: number }
  | { type: 'world:state'; onlineUsers: OnlineUser[]; liveRooms: LiveRoomSummary[]; messages: ChatMessage[]; serverTimeMs: number }
  | { type: 'world:presence'; onlineUsers: OnlineUser[]; liveRooms: LiveRoomSummary[]; serverTimeMs: number }
  | { type: 'world:chat:message'; message: ChatMessage }
  | { type: 'app:reload'; reload: AppReloadAnnouncement }
  | { type: 'error'; message: string; code?: 'ROOM_FULL' };

export interface SampleMediaPreset {
  id: string;
  title: string;
  description: string;
  year: string;
  runtime: string;
  genre: string;
  streamUrl: string;
  subtitleVtt: string;
  subtitleLabel: string;
  subtitleLang: string;
  posterGradient: string;
}
