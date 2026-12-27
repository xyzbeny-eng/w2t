import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crown,
  Globe,
  Link2,
  Loader2,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Send,
  Subtitles,
  Tv,
  Upload,
  Users,
} from 'lucide-react';
import type {
  ChatMessage,
  LiveTvChannelSummary,
  MediaItem,
  MediaSeason,
  RoomMember,
  RoomSettings,
  StreamSource,
  SubtitleTrack,
} from '../shared/types';
import { formatOffset } from '../shared/sync';
import type { SubtitleSize } from '../lib/storage';
import { UserAvatar } from './UserAvatar';

export type RoomTab = 'chat' | 'channels' | 'episodes' | 'subtitles' | 'sources';

interface RoomPanelProps {
  activeTab: RoomTab;
  onTabChange: (tab: RoomTab) => void;
  members: RoomMember[];
  memberId: string;
  isHost: boolean;
  roomSettings?: RoomSettings;
  onUpdateRoomSettings?: (next: { isPublic?: boolean; maxMembers?: number }) => void;
  onTransferHost?: (memberId: string) => void;
  messages: ChatMessage[];
  onSendChat: (text: string) => void;
  onSendReaction: (emoji: string) => void;
  seasons: MediaSeason[];
  currentSeason: number;
  currentEpisode: number;
  onSelectEpisode: (season: number, episode: number) => void;
  subtitles: SubtitleTrack[];
  selectedSubtitleId: string | null;
  subtitlesEnabled: boolean;
  subtitleOffsetSec: number;
  subtitleSize?: SubtitleSize;
  subtitleFontPx: number;
  subtitleBgOpacity: number;
  subtitleStatus: string;
  currentMediaTitle?: string;
  onSelectSubtitle: (track: SubtitleTrack | null) => void;
  onToggleSubtitles: () => void;
  onChangeOffset: (nextOffset: number) => void;
  onChangeSubSize?: (size: SubtitleSize) => void;
  onChangeSubFontPx: (px: number) => void;
  onChangeSubBgOpacity: (pct: number) => void;
  onUploadSubtitleFile: (file: File) => void;
  onAddCustomSubtitleUrl: (url: string, label: string) => void;
  onSearchOnlineSubtitles: (query: string) => Promise<SubtitleTrack[]>;
  sources: StreamSource[];
  activeSourceIndex: number;
  useProxy: boolean;
  onSelectMirror: (index: number, proxy: boolean) => void;
  onLoadCustomVideoUrl: (videoUrl: string, title: string, subtitleUrl: string) => void;
  liveChannels?: MediaItem[];
  liveChannelMeta?: LiveTvChannelSummary[];
  currentMediaId?: string;
  checkingChannels?: boolean;
  onSelectChannel?: (item: MediaItem) => void;
  onCheckChannelsHealth?: () => void;
}

const REACTION_EMOJIS = ['❤️', '😂', '🔥', '😮', '👏'];

const FONT_PRESETS = [
  { label: 'S', px: 14 },
  { label: 'M', px: 18 },
  { label: 'L', px: 22 },
  { label: 'XL', px: 26 },
] as const;

const OPACITY_PRESETS = [
  { label: 'Clear', pct: 0 },
  { label: '25%', pct: 25 },
  { label: '60%', pct: 60 },
  { label: '85%', pct: 85 },
] as const;

const VIEWER_LIMIT_OPTIONS = [0, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 50] as const;

export function RoomPanel({
  activeTab,
  onTabChange,
  members,
  memberId,
  isHost,
  roomSettings = { isPublic: true, maxMembers: 0 },
  onUpdateRoomSettings,
  onTransferHost,
  messages,
  onSendChat,
  onSendReaction,
  seasons,
  currentSeason,
  currentEpisode,
  onSelectEpisode,
  subtitles,
  selectedSubtitleId,
  subtitlesEnabled,
  subtitleOffsetSec,
  subtitleFontPx,
  subtitleBgOpacity,
  subtitleStatus,
  currentMediaTitle,
  onSelectSubtitle,
  onToggleSubtitles,
  onChangeOffset,
  onChangeSubFontPx,
  onChangeSubBgOpacity,
  onUploadSubtitleFile,
  onAddCustomSubtitleUrl,
  onSearchOnlineSubtitles,
  sources,
  activeSourceIndex,
  useProxy,
  onSelectMirror,
  onLoadCustomVideoUrl,
  liveChannels = [],
  liveChannelMeta = [],
  currentMediaId = '',
  checkingChannels = false,
  onSelectChannel,
  onCheckChannelsHealth,
}: RoomPanelProps) {
  const [chatInput, setChatInput] = useState('');
  const [viewSeason, setViewSeason] = useState(currentSeason || 1);
  const [channelQuery, setChannelQuery] = useState('');
  const [channelGroup, setChannelGroup] = useState('All');
  const [subQuery, setSubQuery] = useState('');
  const [subResults, setSubResults] = useState<SubtitleTrack[]>([]);
  const [hasSearchedSubs, setHasSearchedSubs] = useState(false);
  const [isSearchingSubs, setIsSearchingSubs] = useState(false);
  const [customSubUrl, setCustomSubUrl] = useState('');
  const [customVideoUrl, setCustomVideoUrl] = useState('');
  const [customVideoTitle, setCustomVideoTitle] = useState('');
  const [customVideoSub, setCustomVideoSub] = useState('');

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setViewSeason(currentSeason || 1);
  }, [currentSeason]);

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, activeTab]);

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    onSendChat(text);
    setChatInput('');
  };

  const runSubtitleSearch = async (rawQuery: string) => {
    const q = rawQuery.trim();
    if (!q) return;
    setIsSearchingSubs(true);
    setHasSearchedSubs(false);
    try {
      const results = await onSearchOnlineSubtitles(q);
      setSubResults(results);
      setHasSearchedSubs(true);
    } finally {
      setIsSearchingSubs(false);
    }
  };

  const handleSubSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await runSubtitleSearch(subQuery);
  };

  const seasonObj = seasons.find((s) => s.seasonNumber === viewSeason) || seasons[0];

  const tabs: Array<{ id: RoomTab; label: string; count?: number }> = [
    { id: 'chat', label: 'Chat', count: members.length },
    ...(liveChannels.length > 0
      ? [{ id: 'channels' as const, label: 'TV', count: liveChannels.length }]
      : []),
    ...(seasons.length > 0 ? [{ id: 'episodes' as const, label: 'Episodes' }] : []),
    { id: 'subtitles', label: 'Subtitles', count: subtitles.length || undefined },
    { id: 'sources', label: 'Mirrors', count: sources.length || undefined },
  ];

  return (
    <div className="flex h-full min-h-[380px] flex-col rounded-2xl bg-[#10101A]/95 border border-[#8B5CF6]/30 shadow-[0_0_28px_rgba(139,92,246,0.12)] overflow-hidden">
      {/* Segmented Tab Bar */}
      <div
        role="tablist"
        aria-label="Room panel tabs"
        className="flex items-center gap-1 border-b border-[#8B5CF6]/20 bg-[#0B0B14] p-1.5"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(tab.id)}
              className={`min-h-[40px] flex-1 rounded-xl px-2 text-xs font-semibold transition-all whitespace-nowrap ${
                active
                  ? 'bg-gradient-to-r from-[#8B5CF6]/30 to-[#06B6D4]/20 text-white border border-[#8B5CF6]/45 shadow-[0_0_14px_rgba(139,92,246,0.25)]'
                  : 'text-[#8E8E98] hover:text-[#E4E4E7]'
              }`}
            >
              {tab.label}
              {typeof tab.count === 'number' && tab.count > 0 ? (
                <span className="ml-1 font-mono text-[11px] text-[#67E8F9] tabular-nums">
                  {tab.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="flex min-h-0 flex-1 flex-col">
        {activeTab === 'chat' && (
          <>
            {/* Active Members strip */}
            <div className="flex items-center gap-2 overflow-x-auto border-b border-[#24242D] px-3.5 py-2.5 no-scrollbar">
              {members.map((m) => {
                const isSelf = m.id === memberId;
                return (
                  <div
                    key={m.id}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1C1C23] pl-1.5 pr-2 py-1 text-xs text-[#E4E4E7]"
                  >
                    <UserAvatar
                      name={m.name}
                      avatar={m.avatar}
                      color={m.color}
                      size="xs"
                    />
                    <span className="max-w-[96px] truncate font-medium">
                      {m.name}
                      {isSelf ? ' (you)' : ''}
                    </span>
                    {m.isHost ? (
                      <span className="flex items-center gap-0.5 text-[10px] font-semibold text-[#F59E0B]">
                        <Crown className="h-3 w-3" aria-label="Room host" />
                        Host
                      </span>
                    ) : isHost && onTransferHost ? (
                      <button
                        type="button"
                        onClick={() => onTransferHost(m.id)}
                        aria-label={`Make ${m.name} host`}
                        className="ml-0.5 rounded px-1 py-0.5 text-[10px] font-medium text-[#8E8E98] hover:bg-[#2A2A34] hover:text-white"
                      >
                        Give host
                      </button>
                    ) : null}
                  </div>
                );
              })}
              {members.length === 0 && (
                <span className="text-xs text-[#71717A]">Connecting to room…</span>
              )}
            </div>

            {/* Host Room Privacy & Viewer Limit Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#24242D] bg-[#0D0D16] px-3.5 py-2">
              {isHost && onUpdateRoomSettings ? (
                <>
                  <div className="inline-flex items-center rounded-lg border border-[#2A2A34] bg-[#16161D] p-0.5">
                    <button
                      type="button"
                      onClick={() => onUpdateRoomSettings({ isPublic: true })}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                        roomSettings.isPublic
                          ? 'bg-[#8B5CF6] text-white'
                          : 'text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      <Globe className="h-3 w-3" aria-hidden="true" />
                      Public
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateRoomSettings({ isPublic: false })}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                        !roomSettings.isPublic
                          ? 'bg-[#EC4899] text-white'
                          : 'text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      Private
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#A1A1B5]">
                    <Users className="h-3 w-3 text-[#67E8F9]" aria-hidden="true" />
                    <span>Limit:</span>
                    <select
                      aria-label="Maximum viewers allowed in room"
                      value={roomSettings.maxMembers}
                      onChange={(e) =>
                        onUpdateRoomSettings({ maxMembers: Number(e.target.value) })
                      }
                      className="rounded-md border border-[#2A2A34] bg-[#16161D] px-2 py-1 text-[11px] font-semibold text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
                    >
                      {VIEWER_LIMIT_OPTIONS.map((cap) => (
                        <option key={cap} value={cap}>
                          {cap === 0 ? 'Unlimited' : `${cap} max`}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <div className="flex w-full items-center justify-between gap-2 text-[11px] text-[#A1A1B5]">
                  <span className="inline-flex items-center gap-1 font-medium">
                    {roomSettings.isPublic ? (
                      <>
                        <Globe className="h-3 w-3 text-[#22D3EE]" aria-hidden="true" />
                        Public room
                      </>
                    ) : (
                      <>
                        <Lock className="h-3 w-3 text-[#F472B6]" aria-hidden="true" />
                        Private room (code only)
                      </>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[#E4E4E7]">
                    <Users className="h-3 w-3 text-[#A78BFA]" aria-hidden="true" />
                    {roomSettings.maxMembers > 0
                      ? `${members.length}/${roomSettings.maxMembers}`
                      : `${members.length} · Unlimited`}
                  </span>
                </div>
              )}
            </div>

            {/* Chat message list */}
            <div className="thin-scroll flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3 max-h-[340px] lg:max-h-[420px]">
              {messages.length === 0 && (
                <p className="py-6 text-center text-xs text-[#71717A]">
                  Say hi to your friends or drop a reaction while watching.
                </p>
              )}
              {messages.map((msg) => {
                if (msg.kind === 'system') {
                  return (
                    <div key={msg.id} className="flex justify-center">
                      <p className="rounded-lg bg-[#1C1C23] px-2.5 py-1 text-center text-[11px] font-medium text-[#D4D4D8]">
                        {msg.text}
                      </p>
                    </div>
                  );
                }
                return (
                  <div key={msg.id} className="flex items-start gap-2">
                    <UserAvatar
                      name={msg.senderName}
                      avatar={msg.senderAvatar}
                      color={msg.senderColor}
                      size="sm"
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                      <span
                        className="text-[11px] font-semibold"
                        style={{ color: msg.senderColor }}
                      >
                        {msg.senderName}
                      </span>
                      <p className="break-words text-[13px] leading-relaxed text-[#E4E4E7]">
                        {msg.text}
                      </p>
                    </div>
                  </div>
                );
              })}
              <div ref={chatEndRef} />
            </div>

            {/* Quick reactions + Chat composer */}
            <div className="border-t border-[#24242D] bg-[#121216] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-1">
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onSendReaction(emoji)}
                    aria-label={`Send ${emoji} reaction`}
                    className="flex h-9 flex-1 items-center justify-center rounded-lg bg-[#1C1C22] text-base transition-transform hover:bg-[#272730] active:scale-90"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <form onSubmit={handleChatSubmit} className="flex items-center gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Write a message…"
                  aria-label="Chat message"
                  className="min-h-[44px] flex-1 rounded-xl border border-[#2A2A34] bg-[#1A1A20] px-3.5 text-sm text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Send message"
                  disabled={!chatInput.trim()}
                  className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl bg-[#8B5CF6] text-white transition-colors hover:bg-[#9F6BFF] disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </div>
          </>
        )}

        {activeTab === 'episodes' && (
          <div className="thin-scroll flex-1 space-y-4 overflow-y-auto p-3.5 max-h-[440px]">
            {seasons.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                {seasons.map((s) => (
                  <button
                    key={s.seasonNumber}
                    type="button"
                    onClick={() => setViewSeason(s.seasonNumber)}
                    className={`min-h-[38px] shrink-0 rounded-lg px-3 text-xs font-semibold whitespace-nowrap ${
                      s.seasonNumber === viewSeason
                        ? 'bg-[#8B5CF6] text-white'
                        : 'bg-[#212128] text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    Season {s.seasonNumber}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-5 lg:grid-cols-4">
              {seasonObj?.episodes.map((ep) => {
                const isCurrent =
                  seasonObj.seasonNumber === currentSeason &&
                  ep.episodeNumber === currentEpisode;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    disabled={!isHost}
                    onClick={() => {
                      if (!isHost) return;
                      onSelectEpisode(seasonObj.seasonNumber, ep.episodeNumber);
                    }}
                    className={`min-h-[44px] rounded-xl font-mono text-xs font-semibold tabular-nums transition-colors ${
                      isCurrent
                        ? 'bg-[#8B5CF6] text-white'
                        : isHost
                          ? 'bg-[#212128] text-[#E4E4E7] hover:bg-[#2C2C36]'
                          : 'cursor-not-allowed bg-[#1B1B22] text-[#71717A] opacity-65'
                    }`}
                  >
                    Ep {ep.episodeNumber}
                  </button>
                );
              })}
            </div>
            {!isHost && (
              <p className="text-[11px] text-[#8E8E98]">
                Only the host can switch episodes.
              </p>
            )}
          </div>
        )}

        {activeTab === 'subtitles' && (
          <div className="thin-scroll flex-1 space-y-4 overflow-y-auto p-3.5 max-h-[460px]">
            {/* Toggle & Timing / Size */}
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#F5F5F7]">Subtitles</p>
                <p className="text-[11px] text-[#8E8E98]">{subtitleStatus || 'Choose a track below'}</p>
              </div>
              <button
                type="button"
                onClick={onToggleSubtitles}
                className={`min-h-[40px] rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap ${
                  subtitlesEnabled
                    ? 'bg-[#8B5CF6] text-white'
                    : 'bg-[#23232B] text-[#A1A1AA]'
                }`}
              >
                {subtitlesEnabled ? 'On' : 'Off'}
              </button>
            </div>

            <div className="space-y-3 border-y border-[#24242D] py-3">
              {/* Font Size presets + slider */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] text-[#8E8E98]">Font Size</span>
                  <span className="font-mono text-[11px] font-semibold text-[#E4E4E7] tabular-nums">
                    {subtitleFontPx}px
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex gap-1">
                    {FONT_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => onChangeSubFontPx(p.px)}
                        className={`min-h-[34px] min-w-[32px] rounded-lg px-2 text-xs font-semibold ${
                          subtitleFontPx === p.px
                            ? 'bg-[#8B5CF6] text-white'
                            : 'bg-[#1D1D24] text-[#8E8E98] hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="range"
                    aria-label="Subtitle font size"
                    min={12}
                    max={32}
                    step={1}
                    value={subtitleFontPx}
                    onChange={(e) => onChangeSubFontPx(Number(e.target.value))}
                    className="h-2 flex-1 accent-[#8B5CF6] cursor-pointer"
                  />
                </div>
              </div>

              {/* Background Opacity presets + slider */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] text-[#8E8E98]">Background Opacity</span>
                  <span className="font-mono text-[11px] font-semibold text-[#E4E4E7] tabular-nums">
                    {subtitleBgOpacity === 0 ? 'Transparent (0%)' : `${subtitleBgOpacity}%`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex gap-1">
                    {OPACITY_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => onChangeSubBgOpacity(p.pct)}
                        className={`min-h-[34px] rounded-lg px-2 text-[11px] font-semibold whitespace-nowrap ${
                          subtitleBgOpacity === p.pct
                            ? 'bg-[#8B5CF6] text-white'
                            : 'bg-[#1D1D24] text-[#8E8E98] hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="range"
                    aria-label="Subtitle background opacity"
                    min={0}
                    max={100}
                    step={5}
                    value={subtitleBgOpacity}
                    onChange={(e) => onChangeSubBgOpacity(Number(e.target.value))}
                    className="h-2 flex-1 accent-[#8B5CF6] cursor-pointer"
                  />
                </div>
              </div>

              {/* Subtitle Delay */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] text-[#8E8E98]">
                    Timing Delay ({formatOffset(subtitleOffsetSec)})
                  </span>
                  <span className="text-[10px] text-[#71717A]">
                    - Earlier · + Later
                  </span>
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    aria-label="Show subtitles 0.5 seconds earlier"
                    onClick={() => onChangeOffset(Math.round((subtitleOffsetSec - 0.5) * 10) / 10)}
                    className="flex min-h-[34px] flex-1 items-center justify-center gap-0.5 rounded-lg bg-[#1D1D24] font-mono text-[11px] font-semibold text-[#E4E4E7] hover:bg-[#2A2A34]"
                  >
                    <Minus className="h-3 w-3" />
                    0.5s
                  </button>
                  <button
                    type="button"
                    aria-label="Show subtitles 0.2 seconds earlier"
                    onClick={() => onChangeOffset(Math.round((subtitleOffsetSec - 0.2) * 10) / 10)}
                    className="flex min-h-[34px] flex-1 items-center justify-center rounded-lg bg-[#1D1D24] font-mono text-[11px] font-semibold text-[#E4E4E7] hover:bg-[#2A2A34]"
                  >
                    -0.2s
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeOffset(0)}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#1D1D24] text-[11px] font-medium text-[#A1A1AA] hover:text-white"
                  >
                    0s
                  </button>
                  <button
                    type="button"
                    aria-label="Delay subtitles by 0.2 seconds"
                    onClick={() => onChangeOffset(Math.round((subtitleOffsetSec + 0.2) * 10) / 10)}
                    className="flex min-h-[34px] flex-1 items-center justify-center rounded-lg bg-[#1D1D24] font-mono text-[11px] font-semibold text-[#E4E4E7] hover:bg-[#2A2A34]"
                  >
                    +0.2s
                  </button>
                  <button
                    type="button"
                    aria-label="Delay subtitles by 0.5 seconds"
                    onClick={() => onChangeOffset(Math.round((subtitleOffsetSec + 0.5) * 10) / 10)}
                    className="flex min-h-[34px] flex-1 items-center justify-center gap-0.5 rounded-lg bg-[#1D1D24] font-mono text-[11px] font-semibold text-[#E4E4E7] hover:bg-[#2A2A34]"
                  >
                    <Plus className="h-3 w-3" />
                    0.5s
                  </button>
                </div>
              </div>
            </div>

            {/* Available Tracks */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-[#8E8E98]">Available Tracks</p>
              <button
                type="button"
                onClick={() => onSelectSubtitle(null)}
                className={`flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 text-left text-xs font-medium ${
                  !selectedSubtitleId
                    ? 'bg-[#25252E] text-white'
                    : 'bg-[#1B1B22] text-[#A1A1AA] hover:text-white'
                }`}
              >
                <span>Off (no subtitles)</span>
                {!selectedSubtitleId && <Check className="h-4 w-4 text-[#A78BFA]" />}
              </button>
              {subtitles.map((track) => {
                const selected = track.id === selectedSubtitleId;
                return (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => onSelectSubtitle(track)}
                    className={`flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 text-left text-xs font-medium ${
                      selected
                        ? 'bg-[#25252E] text-white'
                        : 'bg-[#1B1B22] text-[#D4D4D8] hover:bg-[#23232C]'
                    }`}
                  >
                    <span className="truncate pr-2">
                      {track.label} · {track.format.toUpperCase()}
                    </span>
                    {selected && <Check className="h-4 w-4 shrink-0 text-[#A78BFA]" />}
                  </button>
                );
              })}
            </div>

            {/* Upload Local Subtitle (.srt / .vtt) */}
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".srt,.vtt,text/vtt,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadSubtitleFile(file);
                  e.currentTarget.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#2A2A34] bg-[#1C1C23] px-3 text-xs font-semibold text-[#E4E4E7] hover:bg-[#25252E]"
              >
                <Upload className="h-4 w-4" />
                Upload .srt or .vtt file
              </button>
            </div>

            {/* Paste Subtitle URL */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!customSubUrl.trim()) return;
                onAddCustomSubtitleUrl(customSubUrl.trim(), 'Custom Subtitle');
                setCustomSubUrl('');
              }}
              className="space-y-2 pt-1"
            >
              <label className="block text-[11px] font-semibold text-[#8E8E98]">
                Load Subtitle URL (.srt / .vtt)
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={customSubUrl}
                  onChange={(e) => setCustomSubUrl(e.target.value)}
                  placeholder="https://…/subs.srt"
                  className="min-h-[42px] flex-1 rounded-xl border border-[#2A2A34] bg-[#1A1A20] px-3 text-xs text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-[42px] shrink-0 rounded-xl bg-[#25252E] px-3 text-xs font-semibold text-white hover:bg-[#32323D]"
                >
                  Load
                </button>
              </div>
            </form>

            {/* Search Online Subtitles */}
            <form onSubmit={handleSubSearch} className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[11px] font-semibold text-[#8E8E98]">
                  Search Online Subtitles
                </label>
                {currentMediaTitle && !subQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubQuery(currentMediaTitle);
                      void runSubtitleSearch(currentMediaTitle);
                    }}
                    className="max-w-[180px] truncate text-[11px] font-semibold text-[#A78BFA] hover:underline"
                  >
                    Use &ldquo;{currentMediaTitle}&rdquo;
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={subQuery}
                  onChange={(e) => setSubQuery(e.target.value)}
                  placeholder="Movie title for captions…"
                  className="min-h-[42px] flex-1 rounded-xl border border-[#2A2A34] bg-[#1A1A20] px-3 text-xs text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isSearchingSubs}
                  className="flex min-h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl bg-[#25252E] text-white hover:bg-[#32323D]"
                  aria-label="Search subtitles"
                >
                  {isSearchingSubs ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                </button>
              </div>
              {subResults.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {subResults.map((res) => {
                    const isPicked = res.id === selectedSubtitleId;
                    return (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => onSelectSubtitle(res)}
                        className={`flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 text-left text-xs transition-colors ${
                          isPicked
                            ? 'bg-[#25252E] text-white ring-1 ring-[#8B5CF6]/50'
                            : 'bg-[#1B1B22] text-[#E4E4E7] hover:bg-[#25252E]'
                        }`}
                      >
                        <span className="truncate pr-2">{res.label}</span>
                        {isPicked ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
                        ) : (
                          <Subtitles className="h-3.5 w-3.5 shrink-0 text-[#8E8E98]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
              {hasSearchedSubs && !isSearchingSubs && subResults.length === 0 && (
                <p className="rounded-xl bg-[#1B1B22] px-3 py-2 text-xs text-[#8E8E98]">
                  No subtitles found for &ldquo;{subQuery.trim()}&rdquo;. Try another keyword or release title.
                </p>
              )}
            </form>
          </div>
        )}

        {activeTab === 'sources' && (
          <div className="thin-scroll flex-1 space-y-4 overflow-y-auto p-3.5 max-h-[460px]">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold text-[#8E8E98]">
                  Active Mirrors (auto-switches if one fails)
                </p>
                {sources.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectMirror(activeSourceIndex, !useProxy)}
                    className="text-[11px] font-semibold text-[#A78BFA] hover:underline"
                  >
                    {useProxy ? 'Try direct' : 'Use proxy'}
                  </button>
                )}
              </div>

              {sources.length === 0 && (
                <p className="rounded-xl bg-[#1B1B22] p-3 text-xs text-[#8E8E98]">
                  No catalog mirrors loaded yet. Pick a title or paste a direct stream link below.
                </p>
              )}

              {sources.map((src, idx) => {
                const active = idx === activeSourceIndex;
                return (
                  <button
                    key={`${src.id}-${idx}`}
                    type="button"
                    onClick={() =>
                      onSelectMirror(idx, src.hasCookie || Boolean(src.referer) ? true : useProxy)
                    }
                    className={`flex min-h-[48px] w-full items-center justify-between rounded-xl px-3 py-2 text-left transition-colors ${
                      active
                        ? 'bg-[#25252E] text-white'
                        : 'bg-[#1B1B22] text-[#D4D4D8] hover:bg-[#23232C]'
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <p className="truncate text-xs font-semibold">{src.label}</p>
                      <p className="truncate font-mono text-[11px] text-[#8E8E98]">
                        {src.codec.toUpperCase()} · {src.hostLabel}
                        {src.hasCookie ? ' · Signed' : ''}
                      </p>
                    </div>
                    {active && <Check className="h-4 w-4 shrink-0 text-[#A78BFA]" />}
                  </button>
                );
              })}
            </div>

            {/* Paste Custom Stream Link */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const url = customVideoUrl.trim();
                if (!url) return;
                onLoadCustomVideoUrl(
                  url,
                  customVideoTitle.trim() || 'Custom Video Stream',
                  customVideoSub.trim(),
                );
                setCustomVideoUrl('');
                setCustomVideoTitle('');
                setCustomVideoSub('');
              }}
              className="space-y-2.5 border-t border-[#24242D] pt-3.5"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F5F5F7]">
                <Link2 className="h-3.5 w-3.5 text-[#A78BFA]" />
                Direct Link / FB / Bilibili
              </div>
              <input
                type="url"
                required
                value={customVideoUrl}
                onChange={(e) => setCustomVideoUrl(e.target.value)}
                placeholder="https://facebook.com/... or bili.im/... or .mp4"
                className="min-h-[42px] w-full rounded-xl border border-[#2A2A34] bg-[#1A1A20] px-3 text-xs text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
              />
              <input
                type="text"
                value={customVideoTitle}
                onChange={(e) => setCustomVideoTitle(e.target.value)}
                placeholder="Title (optional)"
                className="min-h-[42px] w-full rounded-xl border border-[#2A2A34] bg-[#1A1A20] px-3 text-xs text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
              />
              <input
                type="url"
                value={customVideoSub}
                onChange={(e) => setCustomVideoSub(e.target.value)}
                placeholder="Subtitle .srt/.vtt URL (optional)"
                className="min-h-[42px] w-full rounded-xl border border-[#2A2A34] bg-[#1A1A20] px-3 text-xs text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[44px] w-full rounded-xl bg-[#8B5CF6] text-xs font-semibold text-white hover:bg-[#9F6BFF]"
              >
                Load for everyone in room
              </button>
            </form>
          </div>
        )}
        {activeTab === 'channels' && (
          <div className="thin-scroll flex-1 space-y-3 overflow-y-auto p-3.5 max-h-[460px]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold text-[#A1A1B5]">
                Live TV Channels ({liveChannels.length})
              </p>
              {onCheckChannelsHealth && (
                <button
                  type="button"
                  disabled={checkingChannels}
                  onClick={onCheckChannelsHealth}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#22D3EE]/35 bg-[#082F49]/60 px-2.5 py-1 text-[11px] font-semibold text-[#67E8F9] hover:bg-[#082F49] disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${checkingChannels ? 'animate-spin' : ''}`} />
                  {checkingChannels ? 'Checking…' : 'Check links'}
                </button>
              )}
            </div>

            <input
              type="search"
              value={channelQuery}
              onChange={(e) => setChannelQuery(e.target.value)}
              placeholder="Search ABS-CBN, GMA, HBO, Cinemax, Animax…"
              aria-label="Filter Live TV channels"
              className="min-h-[38px] w-full rounded-xl border border-[#2A2A34] bg-[#1A1A20] px-3 text-xs text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#8B5CF6] focus:outline-none"
            />

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {['All', 'ABS-CBN', 'GMA', 'Free TV', 'Cable', 'Movies', 'Anime', 'Kids', 'News', 'Sports'].map((grp) => (
                <button
                  key={grp}
                  type="button"
                  onClick={() => setChannelGroup(grp)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    channelGroup === grp
                      ? 'bg-[#8B5CF6] text-white'
                      : 'bg-[#1B1B22] text-[#A1A1B5] hover:text-white'
                  }`}
                >
                  {grp}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              {(() => {
                const metaById = new Map(liveChannelMeta.map((m) => [m.id, m]));
                const q = channelQuery.trim().toLowerCase();
                const filtered = liveChannels.filter((ch) => {
                  const meta = metaById.get(ch.id);
                  const grp = meta?.group || ch.genre || '';
                  if (channelGroup !== 'All' && !grp.toLowerCase().includes(channelGroup.toLowerCase())) {
                    return false;
                  }
                  if (!q) return true;
                  const hay = `${ch.title} ${ch.genre || ''} ${ch.description || ''}`.toLowerCase();
                  return hay.includes(q);
                });

                if (filtered.length === 0) {
                  return (
                    <p className="rounded-xl bg-[#1B1B22] p-3 text-xs text-[#8E8E98]">
                      No channels match that filter.
                    </p>
                  );
                }

                return filtered.map((ch) => {
                  const meta = metaById.get(ch.id);
                  const isActive = ch.id === currentMediaId;
                  const health = meta?.health || 'unknown';
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      disabled={!isHost}
                      onClick={() => {
                        if (!isHost) return;
                        onSelectChannel?.(ch);
                      }}
                      className={`flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition-colors ${
                        isActive
                          ? 'bg-[#8B5CF6]/20 text-white ring-1 ring-[#8B5CF6]/55'
                          : isHost
                            ? 'bg-[#1B1B22] text-[#E4E4E7] hover:bg-[#24242E]'
                            : 'cursor-not-allowed bg-[#1B1B22] text-[#71717A] opacity-65'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#111118] text-[#67E8F9]">
                          <Tv className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{ch.title}</p>
                          <p className="truncate text-[10px] text-[#8E8E98]">
                            {meta?.group || 'Live TV'}
                            {meta?.sourceLabel ? ` · ${meta.sourceLabel}` : ''}
                            {meta && meta.mirrorsCount > 1 ? ` · ${meta.mirrorsCount} mirrors` : ''}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          health === 'online'
                            ? 'bg-[#10B981]/15 text-[#6EE7B7]'
                            : health === 'offline'
                              ? 'bg-[#E5484D]/15 text-[#FCA5A5]'
                              : 'bg-white/8 text-[#A1A1AA]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            health === 'online'
                              ? 'bg-[#10B981]'
                              : health === 'offline'
                                ? 'bg-[#EF4444]'
                                : 'bg-[#71717A]'
                          }`}
                          aria-hidden="true"
                        />
                        {health === 'online' ? 'Live' : health === 'offline' ? 'Down' : 'Ready'}
                      </span>
                    </button>
                  );
                });
              })()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
