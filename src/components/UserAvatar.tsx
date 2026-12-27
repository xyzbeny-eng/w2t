import { useEffect, useState } from 'react';
import { resolveAvatarSrc } from '../lib/avatars';

export type UserAvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface UserAvatarProps {
  name: string;
  avatar?: string | null;
  color?: string;
  size?: UserAvatarSize;
  showOnlineDot?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<UserAvatarSize, { box: string; text: string; dot: string }> = {
  xs: { box: 'h-5 w-5', text: 'text-[10px]', dot: 'h-1.5 w-1.5' },
  sm: { box: 'h-7 w-7', text: 'text-[11px]', dot: 'h-2 w-2' },
  md: { box: 'h-8 w-8', text: 'text-xs', dot: 'h-2.5 w-2.5' },
  lg: { box: 'h-11 w-11', text: 'text-sm', dot: 'h-3 w-3' },
  xl: { box: 'h-20 w-20', text: 'text-2xl', dot: 'h-3.5 w-3.5' },
};

export function UserAvatar({
  name,
  avatar,
  color = '#8B5CF6',
  size = 'md',
  showOnlineDot = false,
  className = '',
}: UserAvatarProps) {
  const src = resolveAvatarSrc(avatar);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [src]);

  const dims = SIZE_CLASSES[size];
  const initial = (name || 'G').trim().charAt(0).toUpperCase() || 'G';
  const showImage = Boolean(src && failedSrc !== src);

  return (
    <span className={`relative inline-flex shrink-0 ${dims.box} ${className}`}>
      {showImage ? (
        <img
          src={src!}
          alt={`${name || 'User'} avatar`}
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src)}
          className="h-full w-full rounded-full object-cover bg-[#141422] ring-1 ring-white/15"
        />
      ) : (
        <span
          className={`flex h-full w-full items-center justify-center rounded-full font-bold text-white ring-1 ring-white/15 ${dims.text}`}
          style={{ backgroundColor: color }}
          aria-hidden="true"
        >
          {initial}
        </span>
      )}
      {showOnlineDot && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-[#151524] bg-[#10B981] ${dims.dot}`}
          aria-hidden="true"
        />
      )}
    </span>
  );
}
