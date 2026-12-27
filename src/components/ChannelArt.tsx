import { useState } from 'react';
import type { MediaItem } from '../shared/types';

interface ChannelBrandTheme {
  id: string;
  bg: string;
  ring: string;
  accent: string;
  shortMark: string;
  subMark?: string;
  categoryTag: string;
}

function getChannelTheme(item: MediaItem): ChannelBrandTheme {
  const title = item.title.toLowerCase();
  const id = item.id.toLowerCase();

  if (id.includes('kapamilya') || title.includes('kapamilya')) {
    return {
      id: 'kapamilya',
      bg: 'from-[#2A0E18] via-[#121629] to-[#090B14]',
      ring: 'border-[#EF4444]/40',
      accent: '#F87171',
      shortMark: 'KAPAMILYA',
      subMark: 'CHANNEL HD',
      categoryTag: 'ABS-CBN',
    };
  }
  if (id.includes('gma_7') || /\bgma\b/.test(title)) {
    return {
      id: 'gma',
      bg: 'from-[#2F0F1C] via-[#171226] to-[#090B12]',
      ring: 'border-[#FB7185]/40',
      accent: '#FB7185',
      shortMark: 'GMA 7',
      subMark: 'KAPUSO',
      categoryTag: 'GMA NETWORK',
    };
  }
  if (id.includes('a2z') || /\ba2z\b/.test(title)) {
    return {
      id: 'a2z',
      bg: 'from-[#10263B] via-[#161530] to-[#090B13]',
      ring: 'border-[#38BDF8]/40',
      accent: '#38BDF8',
      shortMark: 'A2Z',
      subMark: 'CH 11',
      categoryTag: 'ABS-CBN · ZOE',
    };
  }
  if (id.includes('tv5') || /\btv5\b/.test(title)) {
    return {
      id: 'tv5',
      bg: 'from-[#36160A] via-[#1D1216] to-[#0A0A10]',
      ring: 'border-[#FB923C]/45',
      accent: '#FB923C',
      shortMark: 'TV5',
      subMark: 'KAPATID',
      categoryTag: 'FREE TV',
    };
  }
  if (id.includes('alltv') || title.includes('alltv')) {
    return {
      id: 'alltv',
      bg: 'from-[#29133C] via-[#13182D] to-[#090B12]',
      ring: 'border-[#C084FC]/40',
      accent: '#C084FC',
      shortMark: 'ALLTV',
      subMark: 'CH 2',
      categoryTag: 'FREE TV',
    };
  }
  if (id.includes('cinemo') || title.includes('cinemo')) {
    return {
      id: 'cinemo',
      bg: 'from-[#3B1018] via-[#1B1222] to-[#090A10]',
      ring: 'border-[#F43F5E]/40',
      accent: '#FB7185',
      shortMark: 'CineMo!',
      subMark: 'MOVIES',
      categoryTag: 'PH MOVIES',
    };
  }
  if (id.includes('cinema_one') || title.includes('cinema one')) {
    return {
      id: 'cinema_one',
      bg: 'from-[#2E200B] via-[#18141E] to-[#09090E]',
      ring: 'border-[#FBBF24]/40',
      accent: '#FBBF24',
      shortMark: 'C1',
      subMark: 'CINEMA ONE',
      categoryTag: 'PH MOVIES',
    };
  }
  if (id.includes('tagalized') || title.includes('tagalized')) {
    return {
      id: 'tmc',
      bg: 'from-[#0D2B2E] via-[#111927] to-[#080B12]',
      ring: 'border-[#2DD4BF]/40',
      accent: '#2DD4BF',
      shortMark: 'TMC',
      subMark: 'TAGALIZED',
      categoryTag: 'PH MOVIES',
    };
  }
  if (id === 'iptv_ph_pbo' || /\bpbo\b/.test(title)) {
    return {
      id: 'pbo',
      bg: 'from-[#38101A] via-[#1A1320] to-[#090A10]',
      ring: 'border-[#F59E0B]/40',
      accent: '#FBBF24',
      shortMark: 'PBO',
      subMark: 'PINOY BOX OFFICE',
      categoryTag: 'PH MOVIES',
    };
  }
  if (id.includes('viva_cinema') || title.includes('viva cinema')) {
    return {
      id: 'viva',
      bg: 'from-[#351133] via-[#1A1226] to-[#090910]',
      ring: 'border-[#E879F9]/40',
      accent: '#E879F9',
      shortMark: 'VIVA',
      subMark: 'CINEMA',
      categoryTag: 'PH MOVIES',
    };
  }
  if (id.includes('hbo') || /\bhbo\b/.test(title)) {
    const sub = title.includes('2')
      ? '2'
      : title.includes('3')
        ? '3'
        : title.includes('comedy')
          ? 'COMEDY'
          : title.includes('family')
            ? 'FAMILY'
            : 'ASIA HD';
    const accent =
      sub === 'COMEDY'
        ? '#38BDF8'
        : sub === 'FAMILY'
          ? '#4ADE80'
          : sub === '2'
            ? '#A78BFA'
            : '#F5F5F7';
    return {
      id: 'hbo',
      bg: 'from-[#1D202C] via-[#10121B] to-[#06070B]',
      ring: 'border-white/25',
      accent,
      shortMark: 'HBO',
      subMark: sub,
      categoryTag: 'CABLE MOVIES',
    };
  }
  if (id.includes('cinemax') || title.includes('cinemax')) {
    const sub = title.includes('hits')
      ? 'HITS'
      : title.includes('classics')
        ? 'CLASSICS'
        : 'ACTION HD';
    return {
      id: 'cinemax',
      bg: 'from-[#3A0B0F] via-[#170E14] to-[#08070A]',
      ring: 'border-[#EF4444]/45',
      accent: '#EF4444',
      shortMark: 'CINEMAX',
      subMark: sub,
      categoryTag: 'CABLE MOVIES',
    };
  }
  if (id.includes('crunchyroll') || title.includes('crunchyroll')) {
    return {
      id: 'crunchyroll',
      bg: 'from-[#3A1906] via-[#1A1212] to-[#09090D]',
      ring: 'border-[#F97316]/50',
      accent: '#F97316',
      shortMark: 'CRUNCHYROLL',
      subMark: 'ANIME LIVE',
      categoryTag: 'ANIME',
    };
  }
  if (id.includes('animax') || title.includes('animax')) {
    return {
      id: 'animax',
      bg: 'from-[#0E2447] via-[#11152C] to-[#070912]',
      ring: 'border-[#38BDF8]/45',
      accent: '#38BDF8',
      shortMark: 'ANIMAX',
      subMark: 'ASIA',
      categoryTag: 'ANIME',
    };
  }
  if (id.includes('hidive') || title.includes('hidive')) {
    return {
      id: 'hidive',
      bg: 'from-[#09293D] via-[#10182B] to-[#070A12]',
      ring: 'border-[#00AEFF]/45',
      accent: '#38BDF8',
      shortMark: 'HIDIVE',
      subMark: 'ANIME ×',
      categoryTag: 'ANIME',
    };
  }
  if (id.includes('retrocrush') || title.includes('retrocrush')) {
    return {
      id: 'retrocrush',
      bg: 'from-[#34103B] via-[#19132E] to-[#090913]',
      ring: 'border-[#F472B6]/45',
      accent: '#F472B6',
      shortMark: 'RETRO',
      subMark: 'CRUSH',
      categoryTag: 'CLASSIC ANIME',
    };
  }
  if (id.includes('pluto_anime') || title.includes('pluto tv anime')) {
    return {
      id: 'pluto_anime',
      bg: 'from-[#2D2A0D] via-[#151722] to-[#09090F]',
      ring: 'border-[#FACC15]/45',
      accent: '#FACC15',
      shortMark: 'PLUTO',
      subMark: title.includes('movies') ? 'ANIME MOVIES' : 'ANIME',
      categoryTag: 'ANIME',
    };
  }
  if (id.includes('toonami') || title.includes('toonami')) {
    return {
      id: 'toonami',
      bg: 'from-[#18293A] via-[#111623] to-[#08090F]',
      ring: 'border-[#60A5FA]/40',
      accent: '#60A5FA',
      shortMark: 'TOONAMI',
      subMark: 'AFTERMATH',
      categoryTag: 'ANIME',
    };
  }
  if (id.includes('cartoon_network') || title.includes('cartoon network')) {
    return {
      id: 'cn',
      bg: 'from-[#1E222E] via-[#12131B] to-[#08090D]',
      ring: 'border-white/30',
      accent: '#F5F5F7',
      shortMark: 'CN',
      subMark: 'CARTOON NETWORK',
      categoryTag: 'KIDS',
    };
  }
  if (id.includes('warner') || title.includes('warner')) {
    return {
      id: 'warner',
      bg: 'from-[#11244A] via-[#12182D] to-[#080A12]',
      ring: 'border-[#FBBF24]/40',
      accent: '#FBBF24',
      shortMark: 'WT',
      subMark: 'WARNER TV',
      categoryTag: 'CABLE MOVIES',
    };
  }
  if (id.includes('axn') || /\baxn\b/.test(title)) {
    return {
      id: 'axn',
      bg: 'from-[#360E15] via-[#16111B] to-[#08080D]',
      ring: 'border-[#EF4444]/45',
      accent: '#F87171',
      shortMark: 'AXN',
      subMark: 'ACTION',
      categoryTag: 'CABLE MOVIES',
    };
  }
  if (id.includes('nat_geo') || title.includes('national geographic')) {
    return {
      id: 'natgeo',
      bg: 'from-[#2A2309] via-[#141418] to-[#08080B]',
      ring: 'border-[#FACC15]/55',
      accent: '#FACC15',
      shortMark: 'NAT GEO',
      subMark: 'WILD',
      categoryTag: 'DOCUMENTARY',
    };
  }
  if (id.includes('discovery') || title.includes('discovery')) {
    return {
      id: 'discovery',
      bg: 'from-[#0D253E] via-[#121725] to-[#080A10]',
      ring: 'border-[#38BDF8]/40',
      accent: '#38BDF8',
      shortMark: 'DISCOVERY',
      subMark: 'CHANNEL',
      categoryTag: 'DOCUMENTARY',
    };
  }
  if (id.includes('nba') || title.includes('nba')) {
    return {
      id: 'nba',
      bg: 'from-[#142347] via-[#261224] to-[#090A10]',
      ring: 'border-[#60A5FA]/45',
      accent: '#60A5FA',
      shortMark: 'NBA TV',
      subMark: 'HOOPS LIVE',
      categoryTag: 'SPORTS',
    };
  }
  if (id.includes('espn') || /\bespn\b/.test(title)) {
    return {
      id: 'espn',
      bg: 'from-[#3A0C12] via-[#1A1016] to-[#09090D]',
      ring: 'border-[#EF4444]/45',
      accent: '#EF4444',
      shortMark: 'ESPN',
      subMark: 'SPORTS',
      categoryTag: 'SPORTS',
    };
  }
  if (id.includes('one_sports') || title.includes('one sports')) {
    return {
      id: 'onesports',
      bg: 'from-[#0D2E28] via-[#131926] to-[#080A10]',
      ring: 'border-[#34D399]/40',
      accent: '#34D399',
      shortMark: 'ONE',
      subMark: 'SPORTS',
      categoryTag: 'PH SPORTS',
    };
  }
  if (id.includes('fx') || title === 'fx') {
    return {
      id: 'fx',
      bg: 'from-[#221F2D] via-[#13131C] to-[#08080D]',
      ring: 'border-white/30',
      accent: '#E4E4E7',
      shortMark: 'FX',
      subMark: 'MOVIES & SERIES',
      categoryTag: 'CABLE',
    };
  }
  if (id.includes('starz') || title.includes('starz')) {
    return {
      id: 'starz',
      bg: 'from-[#12263A] via-[#131526] to-[#08090F]',
      ring: 'border-[#38BDF8]/40',
      accent: '#67E8F9',
      shortMark: 'STARZ',
      subMark: 'CINEMA',
      categoryTag: 'CABLE MOVIES',
    };
  }
  if (id.includes('amc') || title.includes('amc')) {
    return {
      id: 'amc',
      bg: 'from-[#2A1D0E] via-[#16131A] to-[#08080C]',
      ring: 'border-[#F59E0B]/40',
      accent: '#FBBF24',
      shortMark: 'AMC',
      subMark: 'THRILLERS',
      categoryTag: 'CABLE MOVIES',
    };
  }

  const words = item.title
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : item.title.slice(0, 3).toUpperCase();
  const groupTag = item.genre?.replace(/^Live TV\s*·\s*/i, '').toUpperCase() || 'LIVE TV';

  return {
    id: 'generic',
    bg: 'from-[#1E1938] via-[#131629] to-[#080A12]',
    ring: 'border-[#8B5CF6]/35',
    accent: '#A78BFA',
    shortMark: initials,
    subMark: undefined,
    categoryTag: groupTag,
  };
}

function BrandEmblem({ theme, compact }: { theme: ChannelBrandTheme; compact: boolean }) {
  if (theme.id === 'hbo') {
    return (
      <div className="flex flex-col items-center gap-1">
        <div
          className={`flex items-center font-black tracking-tight text-white ${
            compact ? 'text-[22px]' : 'text-4xl'
          }`}
          style={{ fontFamily: 'var(--font-display)' }}
        >
          <span>HB</span>
          <span
            className={`ml-0.5 inline-flex items-center justify-center rounded-full border-[3.5px] border-white ${
              compact ? 'h-[19px] w-[19px]' : 'h-8 w-8 border-[5px]'
            }`}
          >
            <span
              className={`rounded-full bg-white ${compact ? 'h-1.5 w-1.5' : 'h-2.5 w-2.5'}`}
            />
          </span>
        </div>
        {theme.subMark && (
          <span
            className="font-mono text-[9px] font-bold tracking-[0.22em] uppercase"
            style={{ color: theme.accent }}
          >
            {theme.subMark}
          </span>
        )}
      </div>
    );
  }

  if (theme.id === 'cn') {
    return (
      <div className="flex flex-col items-center gap-1.5">
        <div className="grid grid-cols-2 overflow-hidden rounded-md shadow-lg ring-1 ring-white/25">
          <div
            className={`flex items-center justify-center bg-[#09090D] font-black text-white ${
              compact ? 'h-7 w-7 text-sm' : 'h-12 w-12 text-2xl'
            }`}
          >
            C
          </div>
          <div
            className={`flex items-center justify-center bg-white font-black text-[#09090D] ${
              compact ? 'h-7 w-7 text-sm' : 'h-12 w-12 text-2xl'
            }`}
          >
            N
          </div>
        </div>
        <span className="font-mono text-[8.5px] font-bold tracking-[0.14em] text-white/80">
          CARTOON NETWORK
        </span>
      </div>
    );
  }

  if (theme.id === 'natgeo') {
    return (
      <div className="flex flex-col items-center gap-1.5">
        <div
          className={`border-[3.5px] border-[#FACC15] shadow-[0_0_20px_rgba(250,204,21,0.25)] ${
            compact ? 'h-9 w-6' : 'h-14 w-10 border-[4.5px]'
          }`}
        />
        <span className="font-display text-[11px] font-extrabold tracking-wide text-[#FACC15]">
          NAT GEO WILD
        </span>
      </div>
    );
  }

  if (theme.id === 'kapamilya') {
    return (
      <div className="flex flex-col items-center gap-1.5">
        <svg
          viewBox="0 0 64 40"
          className={compact ? 'h-7 w-11' : 'h-11 w-16'}
          aria-hidden="true"
        >
          <circle cx="32" cy="20" r="15" fill="none" stroke="#EF4444" strokeWidth="3.2" />
          <circle cx="32" cy="20" r="10.5" fill="none" stroke="#22C55E" strokeWidth="3.2" />
          <circle cx="32" cy="20" r="6" fill="none" stroke="#3B82F6" strokeWidth="3.2" />
          <rect x="30.5" y="4" width="3" height="32" rx="1.5" fill="#F8FAFC" />
        </svg>
        <span className={`font-display font-extrabold tracking-tight text-white ${compact ? 'text-[11px]' : 'text-lg'}`}>
          KAPAMILYA
        </span>
      </div>
    );
  }

  if (theme.id === 'gma') {
    return (
      <div className="flex flex-col items-center gap-1">
        <svg viewBox="0 0 56 32" className={compact ? 'h-6 w-10' : 'h-9 w-16'} aria-hidden="true">
          <defs>
            <linearGradient id="gma-arc" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#EF4444" />
              <stop offset="50%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#3B82F6" />
            </linearGradient>
          </defs>
          <path
            d="M8 22 C8 8, 28 4, 28 16 C28 4, 48 8, 48 22 C48 27, 36 29, 28 24 C20 29, 8 27, 8 22 Z"
            fill="none"
            stroke="url(#gma-arc)"
            strokeWidth="3.2"
          />
        </svg>
        <span className={`font-display font-black tracking-tight text-white ${compact ? 'text-sm' : 'text-2xl'}`}>
          GMA <span className="text-[#FB7185]">7</span>
        </span>
      </div>
    );
  }

  if (theme.id === 'crunchyroll') {
    return (
      <div className="flex flex-col items-center gap-1.5">
        <svg viewBox="0 0 40 40" className={compact ? 'h-7 w-7' : 'h-12 w-12'} aria-hidden="true">
          <circle cx="20" cy="20" r="16" fill="#F97316" />
          <path
            d="M25.5 14.5a7.5 7.5 0 1 0 2 8.2 4.2 4.2 0 1 1-4.8-5.9c1.2-.2 2.2-.9 2.8-2.3z"
            fill="#0A0A0D"
          />
        </svg>
        <span className={`font-display font-extrabold tracking-tight text-white ${compact ? 'text-[10px]' : 'text-base'}`}>
          CRUNCHYROLL
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1 text-center">
      <div
        className={`inline-flex items-center justify-center rounded-xl border bg-black/35 font-display font-black tracking-tight text-white shadow-inner ${
          theme.ring
        } ${
          compact
            ? theme.shortMark.length > 6
              ? 'px-2 py-1 text-[11px]'
              : 'px-2.5 py-1 text-[15px]'
            : 'px-4 py-2 text-2xl'
        }`}
      >
        {theme.shortMark}
      </div>
      {theme.subMark && (
        <span
          className="line-clamp-1 font-mono text-[8.5px] font-bold tracking-[0.14em] uppercase"
          style={{ color: theme.accent }}
        >
          {theme.subMark}
        </span>
      )}
    </div>
  );
}

interface ChannelArtProps {
  item: MediaItem;
  variant?: 'card' | 'hero' | 'stage';
}

export function ChannelArt({ item, variant = 'card' }: ChannelArtProps) {
  const [logoFailed, setLogoFailed] = useState(false);
  const theme = getChannelTheme(item);
  const hasBespokeMark = theme.id !== 'generic';
  const showExternalLogo = Boolean(item.poster) && !hasBespokeMark && !logoFailed;

  if (variant === 'hero') {
    return (
      <div className={`relative h-full w-full overflow-hidden bg-gradient-to-br ${theme.bg}`}>
        <div
          aria-hidden="true"
          className="absolute -right-12 -top-12 h-64 w-64 rounded-full opacity-30"
          style={{
            background: `radial-gradient(circle, ${theme.accent} 0%, transparent 70%)`,
          }}
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'radial-gradient(rgba(255,255,255,0.65) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        />
        {/* Mobile/Tablet centered channel crest in hero */}
        <div className="flex h-full w-full items-center justify-center pb-14 lg:hidden">
          {showExternalLogo ? (
            <div className="flex h-24 w-44 items-center justify-center rounded-2xl border border-white/15 bg-black/65 p-3">
              <img
                src={item.poster}
                alt={item.title}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="max-h-full max-w-full object-contain"
              />
            </div>
          ) : (
            <BrandEmblem theme={theme} compact={false} />
          )}
        </div>
      </div>
    );
  }

  if (variant === 'stage') {
    return (
      <div
        className={`flex h-full w-full flex-col items-center justify-center gap-3 rounded-2xl border bg-gradient-to-br p-6 shadow-[0_24px_60px_rgba(0,0,0,0.65)] ${theme.bg} ${theme.ring}`}
      >
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[#E5484D]/25 px-2.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-[#FCA5A5] ring-1 ring-[#E5484D]/45">
          <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" aria-hidden="true" />
          LIVE BROADCAST
        </span>
        {showExternalLogo ? (
          <img
            src={item.poster}
            alt={item.title}
            referrerPolicy="no-referrer"
            onError={() => setLogoFailed(true)}
            className="max-h-24 max-w-[75%] object-contain drop-shadow-md"
          />
        ) : (
          <BrandEmblem theme={theme} compact={false} />
        )}
        <p className="line-clamp-2 text-center font-display text-sm font-bold text-white/90">
          {item.title}
        </p>
      </div>
    );
  }

  // variant === 'card' (2:3 PosterCard)
  return (
    <div
      className={`relative flex h-full w-full flex-col items-center justify-between overflow-hidden bg-gradient-to-br px-2 pb-7 pt-2.5 text-center ${theme.bg}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-6 right-0 h-24 w-24 rounded-full opacity-25"
        style={{
          background: `radial-gradient(circle, ${theme.accent} 0%, transparent 70%)`,
        }}
      />
      {/* Top-right compact LIVE tag (leaves top-left completely clear for rank badge) */}
      <div className="flex w-full items-center justify-end">
        <span className="inline-flex items-center gap-1 rounded bg-[#E5484D]/25 px-1.5 py-0.5 font-mono text-[8px] font-bold tracking-wider text-[#FCA5A5] ring-1 ring-[#E5484D]/40">
          <span className="h-1 w-1 rounded-full bg-[#EF4444]" aria-hidden="true" />
          LIVE
        </span>
      </div>

      {/* Centered Logo or Crisp SVG/Typographic Network Crest */}
      <div className="flex flex-1 w-full items-center justify-center px-1">
        {showExternalLogo ? (
          <div className="flex max-h-14 w-full items-center justify-center rounded-xl border border-white/10 bg-black/30 p-2">
            <img
              src={item.poster}
              alt={item.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className="max-h-10 max-w-full object-contain"
            />
          </div>
        ) : (
          <BrandEmblem theme={theme} compact />
        )}
      </div>

      {/* Compact channel title when not already spelled out by shortMark */}
      <div className="w-full px-0.5">
        <p className="line-clamp-1 text-[10.5px] font-semibold leading-tight text-white/95">
          {item.title}
        </p>
      </div>
    </div>
  );
}
