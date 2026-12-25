import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns3,
  Crown,
  Film,
  Globe,
  LayoutGrid,
  Pencil,
  Plus,
  Send,
  Tv,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { ChatMessage, LiveRoomSummary, OnlineUser } from '../shared/types';
import type { ConnectionStatus } from '../hooks/useWatchRoom';

interface WorldChatViewProps {
  status: ConnectionStatus;
  memberId: string;
  memberName: string;
  activeRoomCode: string | null;
  onlineUsers: OnlineUser[];
  liveRooms: LiveRoomSummary[];
  messages: ChatMessage[];
  onSendMessage: (text: string) => boolean;
  onJoinLiveRoom: (roomCode: string) => void;
  onCreateRoom: () => void;
  onSaveName: (name: string) => void;
}

function formatChatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function WorldChatView({
  status,
  memberId,
  memberName,
  activeRoomCode,
  onlineUsers,
  liveRooms,
  messages,
  onSendMessage,
  onJoinLiveRoom,
  onCreateRoom,
  onSaveName,
}: WorldChatViewProps) {
  const [draft, setDraft] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [failedPosters, setFailedPosters] = useState<Set<string>>(() => new Set());
  const [carouselMode, setCarouselMode] = useState<'slide' | 'grid'>('slide');
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const scrollCarousel = (dir: -1 | 1) => {
    const el = carouselRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 340, behavior: 'smooth' });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const sent = onSendMessage(draft);
    if (sent) {
      setDraft('');
    }
  };

  return (
    <div className="space-y-6 pb-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-[#8B5CF6]" aria-hidden="true" />
            <h1 className="font-display text-xl font-bold tracking-tight text-white sm:text-2xl">
              World Chat
            </h1>
          </div>
          <p className="text-xs text-[#A1A1AA]">
            See who is online, browse live watch parties, and chat with everyone.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span
            data-testid="world-online-count"
            className="flex items-center gap-1.5 rounded-xl border border-[#22D3EE]/50 bg-[#06B6D4]/15 px-3 py-1.5 text-xs font-bold text-[#67E8F9] shadow-[0_0_16px_rgba(34,211,238,0.28)] tabular-nums"
          >
            {status === 'connected' ? (
              <Wifi className="h-3.5 w-3.5 text-[#22D3EE]" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-[#F59E0B]" />
            )}
            {status === 'connected' ? `${onlineUsers.length} online` : 'Connecting…'}
          </span>

          {editingName ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = nameDraft.trim().slice(0, 28);
                if (clean) onSaveName(clean);
                setEditingName(false);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder="Your name"
                aria-label="Edit your display name"
                maxLength={28}
                autoFocus
                className="min-h-[38px] w-32 rounded-xl border border-[#A855F7]/50 bg-[#0C0C16] px-2.5 text-xs text-white focus:border-[#22D3EE] focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[38px] rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#6366F1] px-3 text-xs font-semibold text-white shadow-[0_0_14px_rgba(139,92,246,0.45)] hover:from-[#A855F7] hover:to-[#818CF8]"
              >
                Save
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNameDraft(memberName);
                setEditingName(true);
              }}
              className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#8B5CF6]/35 bg-[#12121E] px-3 text-xs font-medium text-[#F5F3FF] shadow-[0_0_14px_rgba(139,92,246,0.12)] hover:border-[#22D3EE]/50 hover:bg-[#19192A] whitespace-nowrap"
            >
              <Pencil className="h-3.5 w-3.5 text-[#C084FC]" />
              {memberName}
            </button>
          )}
        </div>
      </div>

      {/* Live Watching Carousel (compact Home poster proportions, 6-grid, slide-left & swipe-down) */}
      <section aria-label="Live watch parties" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-base font-bold text-white sm:text-lg">
              Live Watching Now
            </h2>
            <span className="rounded-lg border border-[#A855F7]/45 bg-[#A855F7]/15 px-2 py-0.5 text-xs font-bold text-[#E9D5FF] shadow-[0_0_12px_rgba(168,85,247,0.28)] tabular-nums">
              {liveRooms.length} {liveRooms.length === 1 ? 'host live' : 'hosts live'}
            </span>
          </div>

          {liveRooms.length > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCarouselMode((m) => (m === 'slide' ? 'grid' : 'slide'))}
                aria-label={
                  carouselMode === 'slide'
                    ? 'Switch to 6-grid swipe-down view'
                    : 'Switch to slide-left carousel view'
                }
                className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#8B5CF6]/35 bg-[#12121E] px-2.5 text-[11px] font-semibold text-[#E9D5FF] hover:border-[#22D3EE]/55 hover:bg-[#19192B] whitespace-nowrap"
              >
                {carouselMode === 'slide' ? (
                  <>
                    <LayoutGrid className="h-3.5 w-3.5 text-[#22D3EE]" />
                    <span>Grid · Swipe Down</span>
                  </>
                ) : (
                  <>
                    <Columns3 className="h-3.5 w-3.5 text-[#22D3EE]" />
                    <span>Slide Left</span>
                  </>
                )}
              </button>

              {carouselMode === 'slide' && liveRooms.length > 3 && (
                <div className="hidden sm:flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => scrollCarousel(-1)}
                    aria-label="Scroll live rooms left"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#8B5CF6]/35 bg-[#12121E] text-[#E9D5FF] hover:border-[#22D3EE]/55 hover:bg-[#19192B]"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollCarousel(1)}
                    aria-label="Scroll live rooms right"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#8B5CF6]/35 bg-[#12121E] text-[#E9D5FF] hover:border-[#22D3EE]/55 hover:bg-[#19192B]"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {liveRooms.length === 0 ? (
          <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-[#8B5CF6]/30 bg-[#10101A]/92 p-5 shadow-[0_0_24px_rgba(139,92,246,0.1)] sm:flex-row sm:items-center">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#F5F5F7]">
                No live streams right now
              </p>
              <p className="text-xs text-[#A1A1B5]">
                Start a room and play any movie or series — it appears here live with your host name so others can join.
              </p>
            </div>
            <button
              type="button"
              onClick={onCreateRoom}
              className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] px-4 text-xs font-semibold text-white shadow-[0_0_18px_rgba(139,92,246,0.45)] hover:from-[#A855F7] hover:to-[#22D3EE] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Go Live in Room
            </button>
          </div>
        ) : (
          <div
            ref={carouselRef}
            data-testid="live-rooms-carousel"
            className={
              carouselMode === 'grid'
                ? 'grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 max-h-[420px] overflow-y-auto pr-1'
                : `grid gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 ${
                    liveRooms.length >= 4
                      ? 'grid-rows-2 grid-flow-col auto-cols-[calc((100%-24px)/3)] sm:grid-rows-1 sm:auto-cols-[152px] md:auto-cols-[164px] lg:auto-cols-[calc((100%-60px)/6)]'
                      : 'grid-rows-1 grid-flow-col auto-cols-[calc((100%-24px)/3)] sm:auto-cols-[152px] md:auto-cols-[164px] lg:auto-cols-[calc((100%-60px)/6)]'
                  }`
            }
          >
            {liveRooms.map((room) => {
              const isCurrent = activeRoomCode === room.roomCode;
              const posterBroken = !room.poster || failedPosters.has(room.roomCode);
              const subMeta = isCurrent
                ? 'In Room'
                : room.subjectType === 2
                  ? `S${room.season} · E${room.episode}`
                  : 'Watch Live';

              return (
                <button
                  key={room.roomCode}
                  type="button"
                  onClick={() => onJoinLiveRoom(room.roomCode)}
                  aria-label={`${isCurrent ? 'Return to' : 'Join'} ${room.mediaTitle} hosted by ${room.hostName}`}
                  className="group snap-start text-left w-full flex flex-col gap-1.5 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6] transition-transform active:scale-[0.98]"
                >
                  <div
                    className={`relative aspect-[2/3] w-full overflow-hidden rounded-xl border bg-[#12121D] shadow-[0_8px_22px_rgba(0,0,0,0.48)] transition-all duration-300 group-hover:border-[#22D3EE]/70 group-hover:shadow-[0_0_22px_rgba(34,211,238,0.3)] ${
                      isCurrent
                        ? 'border-[#22D3EE] ring-2 ring-[#22D3EE]/70 shadow-[0_0_22px_rgba(34,211,238,0.35)]'
                        : 'border-[#8B5CF6]/35'
                    }`}
                  >
                    {!posterBroken ? (
                      <img
                        src={room.poster}
                        alt={room.mediaTitle}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() => {
                          setFailedPosters((prev) => {
                            const next = new Set(prev);
                            next.add(room.roomCode);
                            return next;
                          });
                        }}
                        className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[#2B1F48] via-[#1C1929] to-[#121218] p-2.5 text-center">
                        {room.subjectType === 2 ? (
                          <Tv className="h-6 w-6 text-[#A78BFA]/75" />
                        ) : (
                          <Film className="h-6 w-6 text-[#A78BFA]/75" />
                        )}
                        <span className="line-clamp-2 text-[11px] font-medium text-[#D4D4D8]">
                          {room.mediaTitle}
                        </span>
                      </div>
                    )}

                    {/* Top scrim for live dot & highlighted watching count */}
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/85 via-black/35 to-transparent" />
                    <div className="pointer-events-none absolute inset-x-1.5 top-1.5 flex items-center justify-between gap-1 text-[10px] font-semibold text-white">
                      <span className="inline-flex items-center gap-1 drop-shadow">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            room.isPlaying ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
                          }`}
                          aria-hidden="true"
                        />
                        {room.isPlaying ? 'LIVE' : 'PAUSED'}
                      </span>
                      <span
                        data-testid="live-watching-count"
                        className="inline-flex items-center gap-1 rounded-md border border-[#22D3EE]/60 bg-[#082F49]/85 px-1.5 py-0.5 font-bold tabular-nums text-[#67E8F9] shadow-[0_0_12px_rgba(34,211,238,0.4)] backdrop-blur-xs"
                      >
                        <Users className="h-2.5 w-2.5 text-[#22D3EE]" aria-hidden="true" />
                        {room.maxMembers && room.maxMembers > 0
                          ? `${room.memberCount}/${room.maxMembers}`
                          : room.memberCount}
                      </span>
                    </div>

                    {/* Bottom scrim with highlighted room code */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/95 via-black/50 to-transparent" />
                    <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1 text-[10px] font-medium text-white/95">
                      <span className="truncate">{subMeta}</span>
                      <span
                        data-testid="live-room-code"
                        className="shrink-0 rounded-md border border-[#A855F7]/70 bg-[#2E1065]/90 px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wider text-[#F3E8FF] shadow-[0_0_12px_rgba(168,85,247,0.45)] backdrop-blur-xs"
                      >
                        {room.roomCode}
                      </span>
                    </div>
                  </div>

                  <div className="min-w-0 px-0.5">
                    <h3 className="truncate text-[13px] font-semibold leading-snug text-[#F5F5F7] group-hover:text-white">
                      {room.mediaTitle}
                    </h3>
                    <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] font-medium text-[#A1A1AA]">
                      <Crown className="h-3 w-3 shrink-0 text-[#F59E0B]" aria-label="Host" />
                      <span className="truncate">{room.hostName}</span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Main 2-Column Workspace: Online Users + World Chat */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_1fr] lg:items-stretch">
        {/* Online Members */}
        <section
          aria-label="Online users"
          className="rounded-2xl border border-[#8B5CF6]/30 bg-[#10101A]/95 p-4 shadow-[0_0_24px_rgba(139,92,246,0.1)]"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-white">Online Now</h2>
            <span className="rounded-lg border border-[#10B981]/50 bg-[#10B981]/15 px-2 py-0.5 text-xs font-bold text-[#34D399] shadow-[0_0_12px_rgba(16,185,129,0.28)] tabular-nums">
              {onlineUsers.length} active
            </span>
          </div>

          {onlineUsers.length === 0 ? (
            <p className="py-4 text-xs text-[#8E8E98]">
              Waiting for connected members…
            </p>
          ) : (
            <ul
              data-testid="world-online-list"
              className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar lg:flex-col lg:max-h-[460px] lg:overflow-y-auto lg:pb-0"
            >
              {onlineUsers.map((user) => {
                const isSelf = user.memberId === memberId;
                const canJoinUser =
                  Boolean(user.roomCode) &&
                  Boolean(user.watchingTitle) &&
                  user.roomCode !== activeRoomCode;
                const activityLine = user.watchingTitle
                  ? `${user.isHost ? 'Hosting' : 'Watching'} ${user.watchingTitle}`
                  : user.roomCode
                    ? 'In room'
                    : 'Online in lobby';

                return (
                  <li
                    key={user.memberId}
                    className="flex min-w-[216px] shrink-0 items-center justify-between gap-2.5 rounded-xl border border-[#8B5CF6]/25 bg-[#151524] px-3 py-2.5 transition-colors hover:border-[#22D3EE]/45 lg:min-w-0"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                        style={{ backgroundColor: user.color }}
                      >
                        {(user.name || 'G').charAt(0).toUpperCase()}
                        <span
                          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#151524] bg-[#10B981]"
                          aria-hidden="true"
                        />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-[#F5F5F7]">
                            {user.name}
                            {isSelf ? ' (You)' : ''}
                          </span>
                          {user.isHost && (
                            <Crown
                              className="h-3 w-3 shrink-0 text-[#F59E0B]"
                              aria-label="Room Host"
                            />
                          )}
                          {user.roomCode && (
                            <span className="shrink-0 rounded border border-[#A855F7]/55 bg-[#2E1065]/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#E9D5FF] shadow-[0_0_8px_rgba(168,85,247,0.3)]">
                              {user.roomCode}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[11px] text-[#A1A1B5]">{activityLine}</p>
                      </div>
                    </div>

                    {canJoinUser && user.roomCode && (
                      <button
                        type="button"
                        onClick={() => onJoinLiveRoom(user.roomCode!)}
                        className="min-h-[34px] shrink-0 rounded-lg border border-[#22D3EE]/45 bg-[#06B6D4]/20 px-2.5 text-[11px] font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/30"
                      >
                        Join
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Global Chat Thread */}
        <section
          aria-label="Global chat messages"
          className="flex h-[460px] flex-col overflow-hidden rounded-2xl border border-[#8B5CF6]/30 bg-[#10101A]/95 shadow-[0_0_28px_rgba(139,92,246,0.12)] sm:h-[520px]"
        >
          <div className="flex items-center justify-between border-b border-[#8B5CF6]/20 bg-[#0B0B14]/90 px-4 py-3">
            <h2 className="font-display text-sm font-bold text-white">Public Chat</h2>
            <span className="text-[11px] font-medium text-[#67E8F9]">
              Live across SabayWatch
            </span>
          </div>

          <div
            data-testid="world-chat-messages"
            className="flex-1 space-y-3 overflow-y-auto px-4 py-3"
          >
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center px-4">
                <p className="text-sm font-medium text-[#E4E4E7]">
                  World Chat is quiet right now
                </p>
                <p className="mt-1 text-xs text-[#8E8E98]">
                  Say hi, share what you are watching, or invite people to your room.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isSelf = msg.senderId === memberId;
                return (
                  <div key={msg.id} className="flex items-start gap-2.5">
                    <span
                      className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                      style={{ backgroundColor: msg.senderColor || '#8B5CF6' }}
                    >
                      {(msg.senderName || 'G').charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span
                          className="text-xs font-semibold"
                          style={{ color: isSelf ? '#67E8F9' : msg.senderColor || '#F5F5F7' }}
                        >
                          {msg.senderName}
                          {isSelf ? ' (You)' : ''}
                        </span>
                        <span className="text-[10px] text-[#71717A] tabular-nums">
                          {formatChatTime(msg.timestamp)}
                        </span>
                      </div>
                      <p className="mt-0.5 break-words text-[13px] leading-relaxed text-[#E4E4E7]">
                        {msg.text}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 border-t border-[#8B5CF6]/20 bg-[#0B0B14] p-3"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={
                status === 'connected'
                  ? 'Message everyone in World Chat…'
                  : 'Connecting to World Chat…'
              }
              aria-label="World chat message"
              maxLength={400}
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#8B5CF6]/35 bg-[#141422] px-3.5 text-sm text-white placeholder:text-[#71717A] focus:border-[#22D3EE] focus:shadow-[0_0_16px_rgba(34,211,238,0.22)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!draft.trim() || status !== 'connected'}
              aria-label="Send world chat message"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] px-4 text-xs font-semibold text-white shadow-[0_0_16px_rgba(139,92,246,0.45)] transition-all hover:from-[#A855F7] hover:to-[#22D3EE] disabled:opacity-45 disabled:shadow-none"
            >
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
