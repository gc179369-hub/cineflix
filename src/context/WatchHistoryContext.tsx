import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useProfile, type CineflixProfile } from './ProfileContext';

export interface WatchHistoryItem {
  id: string;
  tmdbId: number;
  type: 'movie' | 'tv';
  title: string;
  posterPath: string | null;
  backdropPath?: string | null;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  progress: number;
  duration: number;
  lastWatched: number;
  percentage: number;
}

type NewItem = Omit<WatchHistoryItem, 'lastWatched' | 'percentage' | 'id'>;
type HistoryStatus = 'loading' | 'ready' | 'error';

interface Ctx {
  history: WatchHistoryItem[];
  historyStatus: HistoryStatus;
  historyLoadError: string | null;
  syncError: string | null;
  retryHistoryLoad: () => void;
  saveProgress: (item: NewItem) => void;
  getItem: (tmdbId: number, type: string, season?: number, episode?: number) => WatchHistoryItem | undefined;
  getLastForTitle: (tmdbId: number, type: string) => WatchHistoryItem | undefined;
  removeFromHistory: (id: string) => void;
  clearHistory: () => void;
  getContinueWatching: () => WatchHistoryItem[];
}

const STORAGE_KEY = 'cineflix_watch_history_v2';
const WatchHistoryContext = createContext<Ctx | undefined>(undefined);

export const useWatchHistory = () => {
  const context = useContext(WatchHistoryContext);
  if (!context) throw new Error('useWatchHistory fora do provider');
  return context;
};

export const historyId = (tmdbId: number, type: string, season?: number, episode?: number) =>
  type === 'tv' && season !== undefined && episode !== undefined
    ? `tv_${tmdbId}_s${season}_e${episode}`
    : `${type}_${tmdbId}`;

const profileStorageKey = (profileId: string) => `${STORAGE_KEY}:${profileId}`;

function parseHistory(value: string | null): WatchHistoryItem[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is WatchHistoryItem =>
      Boolean(item) && typeof item.id === 'string' && Number.isFinite(Number(item.tmdbId)) &&
      (item.type === 'movie' || item.type === 'tv') && typeof item.title === 'string' &&
      Number.isFinite(Number(item.progress)) && Number.isFinite(Number(item.duration))
    ).slice(0, 100);
  } catch {
    return [];
  }
}

function loadLocalHistory(profile: CineflixProfile): WatchHistoryItem[] {
  try {
    const key = profileStorageKey(profile.id);
    const existing = localStorage.getItem(key);
    if (existing !== null) return parseHistory(existing);

    // O histórico legado sem identidade sempre pertence ao Convidado, nunca a Brayan Mods.
    if (profile.id === 'guest') {
      const legacy = localStorage.getItem(STORAGE_KEY);
      if (legacy !== null) {
        const migrated = parseHistory(legacy);
        localStorage.setItem(key, JSON.stringify(migrated));
        localStorage.removeItem(STORAGE_KEY);
        return migrated;
      }
    }
  } catch {
    return [];
  }
  return [];
}

function persistLocalHistory(profile: CineflixProfile, history: WatchHistoryItem[]) {
  localStorage.setItem(profileStorageKey(profile.id), JSON.stringify(history.slice(0, 100)));
}

export function WatchHistoryProvider({ children }: { children: ReactNode }) {
  const { activeProfile } = useProfile();
  const activeProfileId = activeProfile?.id ?? null;
  const [history, setHistory] = useState<WatchHistoryItem[]>([]);
  const historyRef = useRef<WatchHistoryItem[]>([]);
  const [loadedProfileId, setLoadedProfileId] = useState<string | null>(null);
  const [syncFailure, setSyncFailure] = useState<{ profileId: string; message: string } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const historyStatus: HistoryStatus = !activeProfileId || loadedProfileId === activeProfileId ? 'ready' : 'loading';
  const historyLoadError: string | null = null;
  const syncError = syncFailure?.profileId === activeProfileId ? syncFailure.message : null;

  useEffect(() => {
    let cancelled = false;
    const profile = activeProfile;
    historyRef.current = [];
    setHistory([]);
    setLoadedProfileId(null);
    setSyncFailure(null);

    if (!profile) return () => { cancelled = true; };

    const localHistory = loadLocalHistory(profile);
    if (!cancelled) {
      historyRef.current = localHistory;
      setHistory(localHistory);
      setLoadedProfileId(profile.id);
    }
    return () => { cancelled = true; };
  }, [activeProfileId, retryNonce]);

  const retryHistoryLoad = useCallback(() => {
    if (!activeProfileId) return;
    setRetryNonce((current) => current + 1);
  }, [activeProfileId]);

  const saveProgress = useCallback((item: NewItem) => {
    const profile = activeProfile;
    if (!profile || loadedProfileId !== profile.id) return;

    const id = historyId(item.tmdbId, item.type, item.seasonNumber, item.episodeNumber);
    const percentage = item.duration > 0 ? Math.min(100, (item.progress / item.duration) * 100) : 0;
    const previousTimestamp = historyRef.current.find((entry) => entry.id === id)?.lastWatched ?? 0;
    const savedItem: WatchHistoryItem = { ...item, id, percentage, lastWatched: Math.max(Date.now(), previousTimestamp + 1) };
    const next = [savedItem, ...historyRef.current.filter((entry) => entry.id !== id)].slice(0, 100);
    historyRef.current = next;
    setHistory(next);

    try {
      persistLocalHistory(profile, next);
      setSyncFailure(null);
    } catch {
      setSyncFailure({ profileId: profile.id, message: 'Não foi possível gravar o histórico neste navegador.' });
    }
  }, [activeProfile, loadedProfileId]);

  const getItem = useCallback(
    (tmdbId: number, type: string, season?: number, episode?: number) => history.find((item) => item.id === historyId(tmdbId, type, season, episode)),
    [history],
  );

  const getLastForTitle = useCallback(
    (tmdbId: number, type: string) => history.find((item) => item.tmdbId === tmdbId && item.type === type),
    [history],
  );

  const removeFromHistory = useCallback((id: string) => {
    const profile = activeProfile;
    if (!profile || loadedProfileId !== profile.id) return;
    const next = historyRef.current.filter((item) => item.id !== id);
    historyRef.current = next;
    setHistory(next);
    try {
      persistLocalHistory(profile, next);
      setSyncFailure(null);
    } catch {
      setSyncFailure({ profileId: profile.id, message: 'Não foi possível atualizar o histórico neste navegador.' });
    }
  }, [activeProfile, loadedProfileId]);

  const clearHistory = useCallback(() => {
    const profile = activeProfile;
    if (!profile || loadedProfileId !== profile.id) return;
    historyRef.current = [];
    setHistory([]);
    try {
      persistLocalHistory(profile, []);
      setSyncFailure(null);
    } catch {
      setSyncFailure({ profileId: profile.id, message: 'Não foi possível limpar o histórico neste navegador.' });
    }
  }, [activeProfile, loadedProfileId]);

  const getContinueWatching = useCallback(() => {
    const seen = new Set<string>();
    return history
      .filter((item) => item.percentage < 95)
      .sort((left, right) => right.lastWatched - left.lastWatched)
      .filter((item) => {
        const key = `${item.type}_${item.tmdbId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 15);
  }, [history]);

  const value = useMemo(() => ({
    history,
    historyStatus,
    historyLoadError,
    syncError,
    retryHistoryLoad,
    saveProgress,
    getItem,
    getLastForTitle,
    removeFromHistory,
    clearHistory,
    getContinueWatching,
  }), [history, historyStatus, historyLoadError, syncError, retryHistoryLoad, saveProgress, getItem, getLastForTitle, removeFromHistory, clearHistory, getContinueWatching]);

  return <WatchHistoryContext.Provider value={value}>{children}</WatchHistoryContext.Provider>;
}
