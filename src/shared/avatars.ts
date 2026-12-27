export const AVATAR_PRESET_IDS = [
  'cyber-cat',
  'astro-panda',
  'neon-fox',
  'retro-robot',
  'shiba-director',
  'ghost-gamer',
] as const;

export type AvatarPresetId = (typeof AVATAR_PRESET_IDS)[number];

export const MAX_AVATAR_URL_LENGTH = 512;
export const MAX_AVATAR_DATA_URL_LENGTH = 64_000;

const PRESET_ID_SET = new Set<string>(AVATAR_PRESET_IDS);
const SAFE_DATA_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function makePresetAvatarValue(id: AvatarPresetId): string {
  return `preset:${id}`;
}

export function extractPresetAvatarId(raw: string | undefined | null): AvatarPresetId | null {
  if (!raw || typeof raw !== 'string') return null;
  if (!raw.startsWith('preset:')) return null;
  const id = raw.slice('preset:'.length);
  return PRESET_ID_SET.has(id) ? (id as AvatarPresetId) : null;
}

export function sanitizeAvatar(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('preset:')) {
    const id = trimmed.slice('preset:'.length);
    return PRESET_ID_SET.has(id) ? `preset:${id}` : '';
  }

  if (trimmed.startsWith('data:image/')) {
    if (trimmed.length > MAX_AVATAR_DATA_URL_LENGTH) return '';
    return SAFE_DATA_IMAGE_RE.test(trimmed) ? trimmed : '';
  }

  if (trimmed.length > MAX_AVATAR_URL_LENGTH) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}
