import {
  extractPresetAvatarId,
  makePresetAvatarValue,
  MAX_AVATAR_DATA_URL_LENGTH,
  type AvatarPresetId,
} from '../shared/avatars';

export interface AvatarPreset {
  id: AvatarPresetId;
  label: string;
  src: string;
  value: string;
}

export const AVATAR_PRESETS: readonly AvatarPreset[] = [
  {
    id: 'cyber-cat',
    label: 'Cyber Cat',
    src: '/src/assets/images/avatar_cyber_cat_1798329460768.jpg',
    value: makePresetAvatarValue('cyber-cat'),
  },
  {
    id: 'astro-panda',
    label: 'Astro Panda',
    src: '/src/assets/images/avatar_astro_panda_1798329461217.jpg',
    value: makePresetAvatarValue('astro-panda'),
  },
  {
    id: 'neon-fox',
    label: 'Neon Fox',
    src: '/src/assets/images/avatar_neon_fox_1798329460322.jpg',
    value: makePresetAvatarValue('neon-fox'),
  },
  {
    id: 'retro-robot',
    label: 'Cinema Bot',
    src: '/src/assets/images/avatar_retro_robot_1798329459757.jpg',
    value: makePresetAvatarValue('retro-robot'),
  },
  {
    id: 'shiba-director',
    label: 'Shiba Director',
    src: '/src/assets/images/avatar_shiba_director_1798329461727.jpg',
    value: makePresetAvatarValue('shiba-director'),
  },
  {
    id: 'ghost-gamer',
    label: 'Night Ghost',
    src: '/src/assets/images/avatar_ghost_gamer_1798329461971.jpg',
    value: makePresetAvatarValue('ghost-gamer'),
  },
] as const;

const PRESET_SRC_BY_ID: Record<AvatarPresetId, string> = AVATAR_PRESETS.reduce(
  (acc, item) => {
    acc[item.id] = item.src;
    return acc;
  },
  {} as Record<AvatarPresetId, string>,
);

export function resolveAvatarSrc(avatar: string | undefined | null): string | null {
  if (!avatar) return null;
  const presetId = extractPresetAvatarId(avatar);
  if (presetId) return PRESET_SRC_BY_ID[presetId];
  if (
    avatar.startsWith('https://') ||
    avatar.startsWith('http://') ||
    avatar.startsWith('data:image/')
  ) {
    return avatar;
  }
  return null;
}

export async function compressImageToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Image is too large. Please pick a photo under 10 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that image file.'));
      el.src = objectUrl;
    });

    const targetSize = 160;
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas is unavailable in this browser.');
    }

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const side = Math.min(srcW, srcH);
    const sx = (srcW - side) / 2;
    const sy = (srcH - side) / 2;

    ctx.fillStyle = '#0B0B14';
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

    const qualities = [0.82, 0.68, 0.54, 0.4];
    for (const q of qualities) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.length <= MAX_AVATAR_DATA_URL_LENGTH) {
        return dataUrl;
      }
    }
    throw new Error('Could not compress that photo small enough. Try another image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
