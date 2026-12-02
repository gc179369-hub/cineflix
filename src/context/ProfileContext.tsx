import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type ProfileAvatarId = 'dog' | 'guest' | 'cat' | 'smile' | 'star' | 'game' | 'bolt';
export type ProfileKind = 'guest' | 'local';

export interface CineflixProfile {
  id: string;
  name: string;
  avatarId: ProfileAvatarId;
  kind: ProfileKind;
}

export const BRAYAN_PROFILE: CineflixProfile = {
  id: 'brayan-mods',
  name: 'Brayan Mods',
  avatarId: 'dog',
  kind: 'local',
};

export const GUEST_PROFILE: CineflixProfile = {
  id: 'guest',
  name: 'Convidado',
  avatarId: 'guest',
  kind: 'guest',
};

const ACTIVE_PROFILE_KEY = 'cineflix_active_profile_v1';
const PROFILES = [BRAYAN_PROFILE, GUEST_PROFILE];

function readActiveProfile(): CineflixProfile | null {
  try {
    const id = sessionStorage.getItem(ACTIVE_PROFILE_KEY);
    return PROFILES.find((profile) => profile.id === id) ?? null;
  } catch {
    return null;
  }
}

interface ProfileContextValue {
  profiles: CineflixProfile[];
  activeProfile: CineflixProfile | null;
  activateProfile: (profile: CineflixProfile) => void;
  returnToProfileSelection: () => void;
}

const ProfileContext = createContext<ProfileContextValue | undefined>(undefined);

export function useProfile() {
  const value = useContext(ProfileContext);
  if (!value) throw new Error('useProfile precisa estar dentro de ProfileProvider');
  return value;
}

export function ProfileProvider({ children }: { children: ReactNode }) {
  const [activeProfile, setActiveProfile] = useState<CineflixProfile | null>(readActiveProfile);
  const profiles = useMemo(() => PROFILES, []);

  const activateProfile = useCallback((profile: CineflixProfile) => {
    if (!PROFILES.some((knownProfile) => knownProfile.id === profile.id)) return;
    try {
      sessionStorage.setItem(ACTIVE_PROFILE_KEY, profile.id);
    } catch {
      // A seleção continua ativa em memória se o navegador bloquear sessionStorage.
    }
    setActiveProfile(profile);
  }, []);

  const returnToProfileSelection = useCallback(() => {
    try {
      sessionStorage.removeItem(ACTIVE_PROFILE_KEY);
    } catch {
      // A seleção também é limpa em memória.
    }
    setActiveProfile(null);
  }, []);

  return (
    <ProfileContext.Provider value={{ profiles, activeProfile, activateProfile, returnToProfileSelection }}>
      {children}
    </ProfileContext.Provider>
  );
}
