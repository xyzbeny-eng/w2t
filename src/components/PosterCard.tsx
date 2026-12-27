import { memo, useState } from 'react';
import { Film, Flame, Trash2 } from 'lucide-react';
import type { MediaItem } from '../shared/types';
import { ChannelArt } from './ChannelArt';

interface PosterCardProps {
  item: MediaItem;
  onSelect: (item: MediaItem) => void;
  onDelete?: (item: MediaItem) => void;
  rank?: number;
  className?: string;
}

const RANK_BADGE_STYLE: Record<number, string> = {
  1: 'bg-gradient-to-br from-[#FCD34D] to-[#D97706] text-[#1A1204]',
  2: 'bg-gradient-to-br from-[#BFDBFE] to-[#60A5FA] text-[#0D1B2E]',
  3: 'bg-gradient-to-br from-[#FDBA74] to-[#C2410C] text-[#1E0E06]',
};

export const PosterCard = memo(function PosterCard({
  item,
  onSelect,
  onDelete,
  rank,
  className = '',
}: PosterCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const canDelete = Boolean(item.isCustom && onDelete);
  const cardImage = item.poster || item.banner || '';
  const isLive = item.year === 'LIVE' || item.id.startsWith('iptv_');
  const liveChannelType =
    item.country === 'Cable & Anime'
      ? item.genre?.replace(/^Live TV\s*·\s*/i, '') || 'Cable TV'
      : 'PH Channel';

  const metaParts: string[] = [];
  if (item.isCustom && item.addedByName) {
    metaParts.push(`by ${item.addedByName}`);
  } else {
    if (item.year) metaParts.push(item.year);
    metaParts.push(isLive ? liveChannelType : item.subjectType === 2 ? 'Series' : 'Movie');
  }

  const overlayLabel = item.runtime
    ? item.runtime
    : item.year
      ? `${item.year} · ${item.subjectType === 2 ? 'Series' : 'Movie'}`
      : item.subjectType === 2
        ? 'Series'
        : 'Movie';

  const rankBadgeClass = rank
    ? RANK_BADGE_STYLE[rank] || 'bg-black/80 text-white/95'
    : '';

  const cardContent = (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className={`group text-left w-full flex flex-col gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6] rounded-xl transition-transform active:scale-[0.98] ${
        canDelete ? '' : className
      }`}
      aria-label={`Watch ${item.title}`}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl border border-[#8B5CF6]/20 bg-[#12121D] transition-colors duration-200 group-hover:border-[#22D3EE]/55">
        {isLive ? (
          <ChannelArt item={item} variant="card" />
        ) : cardImage && !imgFailed ? (
          <img
            src={cardImage}
            alt={item.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover [@media(hover:hover)]:transition-transform [@media(hover:hover)]:duration-200 [@media(hover:hover)]:ease-out [@media(hover:hover)]:group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#27203A] via-[#191822] to-[#111115] p-3 text-center">
            <Film className="h-6 w-6 text-[#71717A]" strokeWidth={1.6} />
            <span className="line-clamp-3 text-xs font-medium text-[#A1A1AA]">
              {item.title}
            </span>
          </div>
        )}

        {/* Top-left rank ribbon for Top Picks grid */}
        {typeof rank === 'number' && rank > 0 && (
          <span
            aria-label={`Rank ${rank}`}
            className={`absolute left-0 top-0 z-10 flex h-5 min-w-[20px] items-center justify-center rounded-br-lg px-1 font-mono text-[10px] font-bold shadow-md tabular-nums sm:h-6 sm:min-w-[24px] sm:px-1.5 sm:text-[12px] ${rankBadgeClass}`}
          >
            {rank}
          </span>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/85 via-black/35 to-transparent sm:h-16" />
        <span className="pointer-events-none absolute inset-x-1.5 bottom-1 truncate text-[9px] font-medium text-white/90 tabular-nums sm:inset-x-2 sm:bottom-1.5 sm:text-[10px]">
          {overlayLabel}
        </span>
      </div>

      <div className="min-w-0 px-0.5">
        <h3 className="truncate text-[11.5px] font-semibold leading-snug text-[#F5F5F7] group-hover:text-white sm:text-[13px]">
          {item.title}
        </h3>
        {item.score ? (
          <p className="mt-0.5 flex items-center gap-0.5 truncate text-[10px] font-semibold text-[#FF6B5E] tabular-nums sm:gap-1 sm:text-[11px]">
            <Flame className="h-2.5 w-2.5 shrink-0 fill-[#FF5B4D] text-[#FF5B4D] sm:h-3 sm:w-3" aria-hidden="true" />
            IMDb {item.score}
          </p>
        ) : (
          <p className="mt-0.5 truncate text-[10px] text-[#8E8E98] tabular-nums sm:text-[11px]">
            {metaParts.join(' · ')}
          </p>
        )}
      </div>
    </button>
  );

  if (!canDelete) return cardContent;

  return (
    <div className={`relative ${className}`}>
      {cardContent}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onDelete?.(item);
        }}
        aria-label={`Remove saved link ${item.title}`}
        title="Remove saved link"
        className="absolute right-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white/85 ring-1 ring-white/20 transition-colors hover:bg-[#DC2626] hover:text-white sm:h-7 sm:w-7"
      >
        <Trash2 className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
      </button>
    </div>
  );
});
