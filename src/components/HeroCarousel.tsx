import { useEffect, useState } from 'react';
import { Link2, Menu, Play, Search, User, Users } from 'lucide-react';
import type { MediaItem } from '../shared/types';
import { ChannelArt } from './ChannelArt';
import { UserAvatar } from './UserAvatar';

export type HeroNavId = 'trending' | 'livetv' | 'movie' | 'tv' | 'anime' | 'kdrama' | 'aireels';

interface HeroCarouselProps {
  items: MediaItem[];
  activeCategory: HeroNavId;
  roomCode: string | null;
  memberName?: string;
  memberAvatar?: string;
  onSelectCategory: (id: HeroNavId) => void;
  onSelectMovie: (item: MediaItem) => void;
  onOpenSearch: (prefill?: string) => void;
  onOpenRoomDialog: () => void;
  onOpenLinkDialog: () => void;
  onOpenActiveRoom: () => void;
  onOpenProfile?: () => void;
}

const HERO_TABS: Array<{ id: HeroNavId; label: string }> = [
  { id: 'trending', label: 'Home' },
  { id: 'livetv', label: 'Live TV' },
  { id: 'movie', label: 'Movies' },
  { id: 'tv', label: 'TV & Series' },
  { id: 'anime', label: 'Anime' },
  { id: 'kdrama', label: 'K-Drama' },
  { id: 'aireels', label: 'AI Reels' },
];

export function HeroCarousel({
  items,
  activeCategory,
  roomCode,
  memberName = 'Guest',
  memberAvatar = '',
  onSelectCategory,
  onSelectMovie,
  onOpenSearch,
  onOpenRoomDialog,
  onOpenLinkDialog,
  onOpenActiveRoom,
  onOpenProfile,
}: HeroCarouselProps) {
  const slides = items.slice(0, 5);
  const [activeIndex, setActiveIndex] = useState(0);
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());
  const [paused, setPaused] = useState(false);

  const safeIdx = slides.length > 0 ? activeIndex % slides.length : 0;
  const active = slides[safeIdx] || null;
  const isLive = Boolean(active && (active.year === 'LIVE' || active.id.startsWith('iptv_')));

  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((idx) => (idx + 1) % slides.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [slides.length, paused]);

  const rawActivePoster = active && !isLive && !failedIds.has(active.id) ? (active.banner || active.poster) : '';
  const activePoster =
    rawActivePoster.startsWith('/api/poster-proxy?') && !rawActivePoster.includes('&w=')
      ? `${rawActivePoster}&w=720`
      : rawActivePoster;
  const metaParts: string[] = [];
  if (active?.year) metaParts.push(active.year);
  if (active) {
    const liveType =
      active.country === 'Cable & Anime'
        ? active.genre?.replace(/^Live TV\s*·\s*/i, '') || 'Cable TV'
        : 'PH Channel';
    metaParts.push(
      active.isCustom
        ? active.runtime || 'Direct Link'
        : isLive
          ? liveType
          : active.subjectType === 2
            ? 'Series'
            : 'Movie',
    );
  }
  if (active?.score) metaParts.push(`IMDb ${active.score}`);

  return (
    <section
      aria-label="Featured titles"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative -mx-4 -mt-4 h-[350px] overflow-hidden bg-[#0E0E18] sm:mx-0 sm:mt-0 sm:h-[395px] sm:rounded-3xl sm:border sm:border-white/8 lg:h-[440px]"
    >
      {/* Full-bleed hero artwork or crisp broadcast channel stage */}
      {isLive && active ? (
        <>
          <ChannelArt key={`hero-live-${active.id}`} item={active} variant="hero" />
          <div className="pointer-events-none hidden lg:flex lg:items-center lg:justify-end absolute inset-y-0 right-10 z-10 py-7">
            <div className="h-full w-[250px] max-w-[28vw]">
              <ChannelArt key={`stage-live-${active.id}`} item={active} variant="stage" />
            </div>
          </div>
        </>
      ) : activePoster ? (
        <>
          <img
            key={`bg-${active?.id}`}
            src={activePoster}
            alt={active?.title || 'Featured title'}
            referrerPolicy="no-referrer"
            onError={() => {
              if (!active) return;
              setFailedIds((prev) => {
                const next = new Set(prev);
                next.add(active.id);
                return next;
              });
            }}
            className="h-full w-full object-cover object-center transition-opacity duration-500 lg:scale-105 lg:opacity-35"
          />
          <div className="pointer-events-none hidden lg:flex lg:items-center lg:justify-end absolute inset-y-0 right-10 z-10 py-7">
            <img
              key={`fg-${active?.id}`}
              src={activePoster}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className={`rounded-2xl object-cover shadow-[0_24px_60px_rgba(0,0,0,0.65)] ring-1 ring-white/15 ${
                active?.isCustom ? 'aspect-video w-[380px] max-w-[40vw]' : 'h-full w-auto max-w-[270px]'
              }`}
            />
          </div>
        </>
      ) : (
        <div className="h-full w-full bg-gradient-to-br from-[#2E1E4F] via-[#1B172A] to-[#07070D]" />
      )}

      {/* Measured top + bottom scrims for crisp contrast over any artwork */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/80 via-black/15 to-[#07070D] lg:bg-gradient-to-r lg:from-[#07070D] lg:via-[#07070D]/75 lg:to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-[#07070D] via-[#07070D]/70 to-transparent" />

      {/* Overlaid Header Controls */}
      <div className="absolute inset-x-0 top-0 z-20 px-4 pt-3 pb-2 sm:px-6 sm:pt-4 pt-safe">
        <div className="flex items-center justify-between gap-2 lg:hidden">
          <nav
            aria-label="Featured categories"
            className="flex min-w-0 flex-1 items-center gap-3.5 overflow-x-auto no-scrollbar pr-1"
          >
            {HERO_TABS.map((tab) => {
              const isActive = activeCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectCategory(tab.id)}
                  className={`relative shrink-0 py-1.5 text-[14px] font-bold tracking-tight whitespace-nowrap transition-colors ${
                    isActive ? 'text-white' : 'text-white/75 hover:text-white'
                  }`}
                >
                  {tab.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-0.5 mx-auto h-[3.5px] w-6 rounded-full bg-gradient-to-r from-[#22D3EE] to-[#A855F7] shadow-[0_0_12px_rgba(139,92,246,0.75)]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                aria-label="Edit nickname and avatar"
                data-testid="mobile-profile-btn"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/55 p-0.5 transition-transform hover:border-[#22D3EE]/70 active:scale-95"
              >
                <UserAvatar name={memberName} avatar={memberAvatar} size="sm" />
              </button>
            )}
            <button
              type="button"
              onClick={roomCode ? onOpenActiveRoom : onOpenRoomDialog}
              aria-label={roomCode ? `Open room ${roomCode}` : 'Open room menu'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/55 text-white hover:bg-black/75"
            >
              {roomCode ? <Users className="h-4.5 w-4.5 text-[#C4B5FD]" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Frosted Translucent Search Pill + Compact Quick Actions */}
        <div className="mt-2.5 flex items-center gap-2 lg:mt-1 lg:max-w-md">
          <button
            type="button"
            onClick={() => onOpenSearch()}
            aria-label="Search movies and series"
            className="flex h-[42px] min-w-0 flex-1 items-center justify-between gap-2 rounded-full border border-white/15 bg-black/75 px-4 text-left text-[13px] font-medium text-white/90 transition-colors hover:bg-black/85"
          >
            <span className="truncate">
              {active ? active.title : 'Search movies, Live TV, anime…'}
            </span>
            <Search className="h-4 w-4 shrink-0 text-white/85" />
          </button>

          <button
            type="button"
            onClick={onOpenLinkDialog}
            aria-label="Paste stream link"
            className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/75 text-white/90 hover:bg-black/85 lg:hidden"
          >
            <Link2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={roomCode ? onOpenActiveRoom : onOpenRoomDialog}
            aria-label={roomCode ? `Go to room ${roomCode}` : 'Create or join watch room'}
            className="flex h-[42px] shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-[#8B5CF6]/90 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#9F6BFF] whitespace-nowrap lg:hidden"
          >
            <Users className="h-3.5 w-3.5" />
            <span className={roomCode ? 'font-mono' : ''}>
              {roomCode || 'Room'}
            </span>
          </button>
        </div>
      </div>

      {/* Bottom Featured Title, Meta, Watch CTA & Pagination Dots (padded clear of right desktop showcase) */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-3 px-4 pb-4 sm:flex-row sm:items-end sm:justify-between sm:gap-4 sm:px-6 sm:pb-6 lg:pr-[330px]">
        <div className="min-w-0 flex-1 space-y-1.5 sm:space-y-2">
          {active ? (
            <>
              <button
                type="button"
                onClick={() => onSelectMovie(active)}
                className="block max-w-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6] rounded-lg"
              >
                <h1 className="font-display line-clamp-2 text-[22px] font-bold leading-tight text-white drop-shadow-sm sm:text-4xl [text-wrap:balance]">
                  {active.title}
                </h1>
              </button>
              {metaParts.length > 0 && (
                <p className="text-xs font-medium text-white/80 tabular-nums sm:text-sm">
                  {metaParts.join(' · ')}
                </p>
              )}
              {active.isCustom && active.addedByName && (
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C4B5FD] sm:text-[13px]">
                  <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Added by {active.addedByName}</span>
                </p>
              )}
              <div className="flex items-center justify-between gap-3 pt-0.5">
                <button
                  type="button"
                  onClick={() => onSelectMovie(active)}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-full bg-gradient-to-r from-[#8B5CF6] to-[#7C3AED] px-4 text-xs font-semibold text-white shadow-lg shadow-[#8B5CF6]/35 transition-transform hover:from-[#9F6BFF] hover:to-[#8B5CF6] active:scale-[0.97] whitespace-nowrap sm:min-h-[42px] sm:px-5 sm:text-sm"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Watch Together
                </button>

                {slides.length > 1 && (
                  <div className="flex shrink-0 items-center gap-1.5 sm:hidden" role="tablist" aria-label="Featured slides">
                    {slides.map((s, idx) => {
                      const isCurrent = idx === safeIdx;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          role="tab"
                          aria-selected={isCurrent}
                          aria-label={`Show featured title ${idx + 1}: ${s.title}`}
                          onClick={() => setActiveIndex(idx)}
                          className={`h-1.5 rounded-full transition-all ${
                            isCurrent ? 'w-5 bg-[#22D3EE]' : 'w-1.5 bg-white/45 hover:bg-white/75'
                          }`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
                SabayWatch
              </h1>
              <p className="text-xs text-white/75 sm:text-sm">
                Watch movies, Live TV, and series together in real time with synced subtitles.
              </p>
            </div>
          )}
        </div>

        {/* Slide pagination indicator dots (tablet/desktop) */}
        {slides.length > 1 && (
          <div className="hidden shrink-0 items-center gap-1.5 pb-1.5 sm:flex" role="tablist" aria-label="Featured slides">
            {slides.map((s, idx) => {
              const isCurrent = idx === safeIdx;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={`Show featured title ${idx + 1}: ${s.title}`}
                  onClick={() => setActiveIndex(idx)}
                  className={`h-1.5 rounded-full transition-all ${
                    isCurrent ? 'w-5 bg-[#22D3EE]' : 'w-1.5 bg-white/45 hover:bg-white/75'
                  }`}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
