import { Cat, Dog, Gamepad2, LockKeyhole, Smile, Star, UserRound, Zap } from 'lucide-react';
import type { ProfileAvatarId } from '../context/ProfileContext';

const avatarIcons = {
  dog: Dog,
  guest: UserRound,
  cat: Cat,
  smile: Smile,
  star: Star,
  game: Gamepad2,
  bolt: Zap,
};

const iconColors: Record<ProfileAvatarId, string> = {
  dog: 'text-red-300',
  guest: 'text-white',
  cat: 'text-amber-200',
  smile: 'text-cyan-200',
  star: 'text-yellow-200',
  game: 'text-violet-200',
  bolt: 'text-emerald-200',
};

const sizeClasses = {
  small: { outer: 'h-9 w-9 rounded-xl', icon: 'h-5 w-5', lock: 'h-2.5 w-2.5' },
  medium: { outer: 'h-12 w-12 rounded-2xl', icon: 'h-6 w-6', lock: 'h-3 w-3' },
  large: { outer: 'h-24 w-24 rounded-[1.7rem]', icon: 'h-12 w-12', lock: 'h-4 w-4' },
};

export function ProfileAvatar({
  avatarId,
  size = 'medium',
  locked = false,
}: {
  avatarId: ProfileAvatarId;
  size?: keyof typeof sizeClasses;
  locked?: boolean;
}) {
  const Icon = avatarIcons[avatarId] ?? UserRound;
  const dimensions = sizeClasses[size];

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center border border-white/15 bg-gradient-to-br from-white/12 to-white/[0.03] shadow-lg ${dimensions.outer}`}>
      <Icon aria-hidden="true" className={`${dimensions.icon} ${iconColors[avatarId]}`} strokeWidth={1.7} />
      {locked && (
        <span className="absolute -bottom-1 -right-1 inline-flex h-6 w-6 items-center justify-center rounded-full border border-red-300/40 bg-[#151519] text-red-300 shadow-lg" aria-label="Perfil protegido por PIN">
          <LockKeyhole className={dimensions.lock} aria-hidden="true" />
        </span>
      )}
    </span>
  );
}
