import { sanitizeAvatar } from '../shared/avatars';

const NAME_KEY = 'sabaywatch_name';
const AVATAR_KEY = 'sabaywatch_avatar';
const PROFILE_SET_KEY = 'sabaywatch_profile_set';
const MEMBER_ID_KEY = 'sabaywatch_member_id';
const SUB_SIZE_KEY = 'sabaywatch_sub_size';
const SUB_FONT_PX_KEY = 'sabaywatch_sub_font_px';
const SUB_BG_OPACITY_KEY = 'sabaywatch_sub_bg_opacity';
const RECENT_KEY = 'sabaywatch_recent';

export type SubtitleSize = 'sm' | 'md' | 'lg' | 'xl';

export interface RecentTitle {
  id: string;
  title: string;
  poster: string;
  year: string;
  subjectType: 1 | 2;
  season?: number;
  episode?: number;
  isCustom?: boolean;
  customUrl?: string;
  customSubtitleUrl?: string;
}

export function getSavedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    const clean = name.trim().slice(0, 28);
    localStorage.setItem(NAME_KEY, clean);
  } catch {
    // ignore storage errors
  }
}

export function getSavedAvatar(): string {
  try {
    return sanitizeAvatar(localStorage.getItem(AVATAR_KEY) || '');
  } catch {
    return '';
  }
}

export function saveAvatar(avatar: string): void {
  try {
    const clean = sanitizeAvatar(avatar);
    if (clean) {
      localStorage.setItem(AVATAR_KEY, clean);
    } else {
      localStorage.removeItem(AVATAR_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function isProfileSet(): boolean {
  try {
    return localStorage.getItem(PROFILE_SET_KEY) === '1';
  } catch {
    return false;
  }
}

export function markProfileSet(): void {
  try {
    localStorage.setItem(PROFILE_SET_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function saveProfile(name: string, avatar: string): { name: string; avatar: string } {
  const cleanName = name.trim().slice(0, 28);
  const cleanAvatar = sanitizeAvatar(avatar);
  if (cleanName) {
    saveName(cleanName);
  }
  saveAvatar(cleanAvatar);
  markProfileSet();
  return { name: cleanName, avatar: cleanAvatar };
}

export function getOrCreateMemberId(): string {
  try {
    const existing = localStorage.getItem(MEMBER_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    const created = `u_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    localStorage.setItem(MEMBER_ID_KEY, created);
    return created;
  } catch {
    return `u_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function getDefaultGuestName(memberId: string): string {
  const tag = memberId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || '1001';
  return `Guest ${tag}`;
}

export function getSavedSubSize(): SubtitleSize {
  try {
    const v = localStorage.getItem(SUB_SIZE_KEY);
    if (v === 'sm' || v === 'md' || v === 'lg' || v === 'xl') return v;
  } catch {
    // ignore
  }
  return 'md';
}

export function saveSubSize(size: SubtitleSize): void {
  try {
    localStorage.setItem(SUB_SIZE_KEY, size);
  } catch {
    // ignore
  }
}

export function clampSubFontPx(px: number): number {
  if (!Number.isFinite(px)) return 18;
  return Math.max(12, Math.min(32, Math.round(px)));
}

export function getSavedSubFontPx(): number {
  try {
    const raw = localStorage.getItem(SUB_FONT_PX_KEY);
    if (raw !== null) {
      return clampSubFontPx(Number(raw));
    }
    const legacy = getSavedSubSize();
    if (legacy === 'sm') return 14;
    if (legacy === 'lg') return 22;
    if (legacy === 'xl') return 26;
  } catch {
    // ignore
  }
  return 18;
}

export function saveSubFontPx(px: number): void {
  try {
    localStorage.setItem(SUB_FONT_PX_KEY, String(clampSubFontPx(px)));
  } catch {
    // ignore
  }
}

export function clampSubBgOpacity(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

export function getSavedSubBgOpacity(): number {
  try {
    const raw = localStorage.getItem(SUB_BG_OPACITY_KEY);
    if (raw !== null) {
      return clampSubBgOpacity(Number(raw));
    }
  } catch {
    // ignore
  }
  return 0;
}

export function saveSubBgOpacity(pct: number): void {
  try {
    localStorage.setItem(SUB_BG_OPACITY_KEY, String(clampSubBgOpacity(pct)));
  } catch {
    // ignore
  }
}

export function getRecentTitles(): RecentTitle[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function pushRecentTitle(item: RecentTitle): RecentTitle[] {
  const next = [item, ...getRecentTitles().filter((x) => x.id !== item.id)].slice(0, 10);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function removeRecentTitle(id: string): RecentTitle[] {
  const next = getRecentTitles().filter((x) => x.id !== id);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

