import { useEffect, useRef, RefObject } from 'react';

interface Options {
  enabled: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  startAt: number;
  fallbackDuration: number;
  onSave: (progress: number, duration: number) => void;
}

/**
 * Salva automaticamente o progresso da reprodução do elemento <video> nativo:
 * - A cada 5 segundos de reprodução
 * - Ao pausar (pause)
 * - Ao buscar/avançar (seeked)
 * - Ao trocar de aba (visibilitychange)
 * - Ao sair/fechar a página (pagehide/beforeunload)
 */
export function useNativeVideoProgress({ enabled, videoRef, startAt, fallbackDuration, onSave }: Options) {
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const initialSeekDone = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    const video = videoRef.current;
    if (!video) return;

    initialSeekDone.current = false;

    const saveCurrent = () => {
      const ct = video.currentTime;
      const du = isFinite(video.duration) && video.duration > 0 ? video.duration : fallbackDuration;
      if (ct > 0) {
        saveRef.current(Math.floor(ct), Math.floor(du));
      }
    };

    // Retomada automática quando os metadados estiverem carregados
    const handleLoadedMetadata = () => {
      if (!initialSeekDone.current && startAt > 10 && startAt < (video.duration || fallbackDuration) * 0.95) {
        try {
          video.currentTime = startAt;
          initialSeekDone.current = true;
        } catch {
          // Navegador pode atrasar seek até buffer inicial
        }
      }
    };

    const handleCanPlay = () => {
      if (!initialSeekDone.current && startAt > 10) {
        try {
          video.currentTime = startAt;
          initialSeekDone.current = true;
        } catch {
          // Ignora
        }
      }
    };

    const handlePause = () => saveCurrent();
    const handleEnded = () => saveCurrent();
    const handleSeeked = () => saveCurrent();

    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('seeked', handleSeeked);

    // Salva a cada 5 segundos se estiver tocando
    const interval = setInterval(() => {
      if (!video.paused && !video.ended) {
        saveCurrent();
      }
    }, 5000);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') saveCurrent();
    };

    const onPageHide = () => saveCurrent();

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);

    return () => {
      saveCurrent();
      clearInterval(interval);
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('canplay', handleCanPlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('seeked', handleSeeked);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
    };
  }, [enabled, videoRef, startAt, fallbackDuration]);
}

export const formatTime = (s: number) => {
  if (!s || isNaN(s) || s < 0) return '0:00';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
};

export const formatSpeed = (bytesPerSec: number) => {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
};

export const formatBytes = (bytes: number) => {
  if (!bytes || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
