import React from 'react';
import { Globe, Users } from 'lucide-react';

interface AvatarProps {
  name: string;
  color: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  isOnline?: boolean;
  showPresence?: boolean;
  type?: 'user' | 'group' | 'global';
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
};

const DOT_SIZES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-2 w-2 border',
  sm: 'h-2.5 w-2.5 border-2',
  md: 'h-3 w-3 border-2',
  lg: 'h-3.5 w-3.5 border-2',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  color,
  size = 'md',
  isOnline = false,
  showPresence = false,
  type = 'user',
}) => {
  return (
    <div className="relative shrink-0 select-none">
      <div
        className={`${SIZE_CLASSES[size]} flex items-center justify-center rounded-full font-semibold text-white tracking-tight`}
        style={{ backgroundColor: color || '#0F766E' }}
        aria-hidden="true"
      >
        {type === 'global' ? (
          <Globe className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} strokeWidth={1.9} />
        ) : type === 'group' ? (
          <Users className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} strokeWidth={1.9} />
        ) : (
          getInitials(name)
        )}
      </div>
      {showPresence && type === 'user' && (
        <span
          className={`${DOT_SIZES[size]} absolute -bottom-0.5 -right-0.5 rounded-full border-white dark:border-[#121922] ${
            isOnline ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
          }`}
          title={isOnline ? 'Online' : 'Offline'}
          aria-label={isOnline ? 'Online' : 'Offline'}
        />
      )}
    </div>
  );
};
