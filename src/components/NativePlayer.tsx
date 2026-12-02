import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ChevronDown,
  Download,
  FastForward,
  History,
  ListVideo,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Rewind,
  RotateCcw,
  Scaling,
  Smartphone,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { DirectStream } from '../services/streamService';
import { formatTime } from '../hooks/useVideoProgress';

interface NativePlayerProps {
  title: string;
  poster?: string | null;
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  streams: DirectStream[];
  loading: boolean;
  loadError?: string | null;
  seasonNumber?: number;
  episodeNumber?: number;
  startAt?: number;
  fallbackDuration?: number;
  onSaveProgress: (progress: number, duration: number) => void;
  onRetrySearch?: () => void;
  onAutoRetrySearch?: () => boolean;
}

type VideoWithAudioMetrics = HTMLVideoElement & { webkitAudioDecodedByteCount?: number };
type NativeAudioTrack = { enabled: boolean; language?: string; label?: string; kind?: string };
type NativeAudioTrackList = { length: number; [index: number]: NativeAudioTrack };

function enablePreferredAudioTrack(video: HTMLVideoElement) {
  const tracks = (video as HTMLVideoElement & { audioTracks?: NativeAudioTrackList }).audioTracks;
  if (!tracks || tracks.length < 1) return;
  const items = Array.from({ length: tracks.length }, (_, index) => tracks[index]);
  const preferred = items.find((track) => /^(pt|por|pb)/i.test(track.language ?? '') || /portugu[eê]s|brasil/i.test(`${track.label ?? ''} ${track.kind ?? ''}`));
  const selected = preferred ?? items.find((track) => track.enabled) ?? items[0];
  if (!selected) return;
  for (const track of items) {
    try { track.enabled = track === selected; } catch { /* Faixas não selecionáveis ficam sob controle do navegador. */ }
  }
}

export const NativePlayer: React.FC<NativePlayerProps> = ({
  title,
  poster,
  tmdbId,
  mediaType,
  streams,
  loading,
  loadError,
  seasonNumber,
  episodeNumber,
  startAt = 0,
  fallbackDuration = 5400,
  onSaveProgress,
  onRetrySearch,
  onAutoRetrySearch,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityTimerResetRef = useRef(0);
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoveryWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallStartPositionRef = useRef<number | null>(null);
  const handledFailureSourceRef = useRef<string | null>(null);
  const playbackStartedRef = useRef(false);
  const hlsRecoveryAttemptsRef = useRef(new Set<string>());
  const hlsRecoverySourceRef = useRef<string | null>(null);
  const hlsRecoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sourceLoadWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleErrorRef = useRef<(failureMessage?: string) => void>(() => {});
  const lastTimeRef = useRef(startAt);
  const pendingResumeRef = useRef<number | null>(null);
  const didInitialSeekRef = useRef(false);
  const mutedByUserRef = useRef(false);
  const renewalAttemptedRef = useRef(new Set<string>());
  const activeItemKeyRef = useRef(`${mediaType}:${tmdbId}:${seasonNumber ?? ''}:${episodeNumber ?? ''}`);
  const previousStreamCountRef = useRef(streams.length);

  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [showList, setShowList] = useState(false);
  const [aspect, setAspect] = useState<'21/9' | '16/9'>('16/9');
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [isFs, setIsFs] = useState(false);
  const [currentTime, setCurrentTime] = useState(startAt);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [selectedSubtitle, setSelectedSubtitle] = useState('');
  const [activeServer, setActiveServer] = useState<'server1' | 'server2'>('server1');
  const [seekFeedback, setSeekFeedback] = useState<'back' | 'forward' | null>(null);
  const [audioMessage, setAudioMessage] = useState('');
  const [resolvedNativeSource, setResolvedNativeSource] = useState<{ sourceUrl: string; playbackUrl: string } | null>(null);
  const [renewedSource, setRenewedSource] = useState<{ id: string; url: string } | null>(null);
  const pendingVideoTapRef = useRef<{ at: number; zone: 'left' | 'center' | 'right' } | null>(null);
  const videoTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silentStreamUrlsRef = useRef<Set<string>>(new Set());
  const selectedStream = streams[index];
  const active = selectedStream && renewedSource?.id === selectedStream.id
    ? { ...selectedStream, url: renewedSource.url }
    : selectedStream;
  const activeSourceUrlRef = useRef<string | null>(active?.url ?? null);
  activeSourceUrlRef.current = active?.url ?? null;
  const nativeHlsSupported = typeof document !== 'undefined'
    && Boolean(document.createElement('video').canPlayType('application/vnd.apple.mpegurl'));
  const requiresUserPlayback = (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
    || (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
  const useHlsJs = Boolean(active?.isHls && Hls.isSupported());
  const embedUrl = mediaType === 'movie'
    ? `https://myembed.biz/filme/${encodeURIComponent(String(tmdbId))}`
    : `https://myembed.biz/serie/${encodeURIComponent(String(tmdbId))}/${encodeURIComponent(String(seasonNumber ?? 1))}/${encodeURIComponent(String(episodeNumber ?? 1))}`;
  const nativePlaybackUrl = resolvedNativeSource && resolvedNativeSource.sourceUrl === active?.url
    ? resolvedNativeSource.playbackUrl
    : undefined;
  const sourceNeedsRelay = (() => {
    if (!active?.url) return false;
    try {
      const sourceUrl = new URL(active.url);
      return sourceUrl.protocol === 'http:'
        && sourceUrl.hostname.toLowerCase() === 'dbonline.tech-cdn.top'
        && sourceUrl.pathname.toLowerCase().endsWith('.mp4');
    } catch {
      return false;
    }
  })();
  const downloadUrl = sourceNeedsRelay
    ? (nativePlaybackUrl?.startsWith('/api/media/mp4/') ? nativePlaybackUrl : undefined)
    : active?.url;

  useEffect(() => {
    if (activeServer !== 'server1' || !active) return;
    const controller = new AbortController();
    let current = true;
    let needsHttpRelay = false;
    try {
      const parsed = new URL(active.url);
      needsHttpRelay = parsed.protocol === 'http:'
        && parsed.hostname.toLowerCase() === 'dbonline.tech-cdn.top'
        && parsed.pathname.toLowerCase().endsWith('.mp4');
    } catch {
      needsHttpRelay = false;
    }

    if (!useHlsJs && needsHttpRelay) {
      setMessage('Preparando MP4 para reprodução segura…');
      setStatus('loading');
      void (async () => {
        try {
          const response = await fetch('/api/media/prepare', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: active.url }),
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!response.ok) throw new Error('Fonte MP4 indisponível.');
          const payload: unknown = await response.json();
          const proxyUrl = payload && typeof payload === 'object' && 'url' in payload
            ? (payload as { url?: unknown }).url
            : null;
          if (typeof proxyUrl !== 'string' || !/^\/api\/media\/mp4\/[A-Za-z0-9_-]{32}$/.test(proxyUrl)) {
            throw new Error('Autorização MP4 inválida.');
          }
          if (!current) return;
          setResolvedNativeSource({ sourceUrl: active.url, playbackUrl: proxyUrl });
          setMessage((message) => message === 'Preparando MP4 para reprodução segura…' ? '' : message);
        } catch {
          if (!current || controller.signal.aborted) return;
          setResolvedNativeSource(null);
          handleErrorRef.current('Não foi possível preparar a fonte MP4 com segurança; tentando a próxima fonte carregada.');
        }
      })();
    } else if (!useHlsJs) {
      setResolvedNativeSource({ sourceUrl: active.url, playbackUrl: active.url });
    } else {
      setResolvedNativeSource(null);
    }

    return () => {
      current = false;
      controller.abort();
    };
  }, [active?.isHls, active?.url, activeServer, useHlsJs]);

  const persist = useCallback(() => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.currentTime)) return;
    const progress = v.readyState < HTMLMediaElement.HAVE_METADATA && lastTimeRef.current > 0
      ? lastTimeRef.current
      : v.currentTime;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : fallbackDuration;
    onSaveProgress(progress, dur);
  }, [fallbackDuration, onSaveProgress]);

  const captureResumePosition = useCallback(() => {
    const video = videoRef.current;
    const currentPosition = video && Number.isFinite(video.currentTime) && video.currentTime > 0
      ? video.currentTime
      : lastTimeRef.current;
    const resumePosition = Number.isFinite(currentPosition) ? Math.max(0, currentPosition) : 0;
    pendingResumeRef.current = resumePosition;
    lastTimeRef.current = resumePosition;
    didInitialSeekRef.current = false;
    setCurrentTime(resumePosition);
    return resumePosition;
  }, []);

  const clearRecoveryTimers = useCallback(() => {
    if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current);
    if (recoveryWatchdogRef.current) clearTimeout(recoveryWatchdogRef.current);
    if (hlsRecoveryTimerRef.current) clearTimeout(hlsRecoveryTimerRef.current);
    recoveryTimerRef.current = null;
    recoveryWatchdogRef.current = null;
    hlsRecoveryTimerRef.current = null;
    hlsRecoverySourceRef.current = null;
    stallStartPositionRef.current = null;
  }, []);

  const clearAudioWatchdog = useCallback(() => {
    if (audioWatchdogRef.current) clearTimeout(audioWatchdogRef.current);
    audioWatchdogRef.current = null;
  }, []);

  const clearSourceLoadWatchdog = useCallback(() => {
    if (sourceLoadWatchdogRef.current) clearTimeout(sourceLoadWatchdogRef.current);
    sourceLoadWatchdogRef.current = null;
  }, []);

  // O autosave atualiza startAt a cada poucos segundos; não use esse valor como
  // dependência, pois isso reiniciaria a seleção e o estado do player em reprodução.
  useEffect(() => {
    const nextItemKey = `${mediaType}:${tmdbId}:${seasonNumber ?? ''}:${episodeNumber ?? ''}`;
    const itemChanged = activeItemKeyRef.current !== nextItemKey;
    activeItemKeyRef.current = nextItemKey;
    handledFailureSourceRef.current = null;
    renewalAttemptedRef.current.clear();
    setRenewedSource(null);
    playbackStartedRef.current = false;
    hlsRecoveryAttemptsRef.current.clear();
    hlsRecoverySourceRef.current = null;
    if (hlsRecoveryTimerRef.current) clearTimeout(hlsRecoveryTimerRef.current);
    hlsRecoveryTimerRef.current = null;
    if (itemChanged) pendingResumeRef.current = null;
    if (itemChanged) mutedByUserRef.current = false;
    const pendingPosition = !itemChanged ? pendingResumeRef.current : null;
    const initialPosition = Math.max(0, pendingPosition ?? startAt ?? 0);
    pendingResumeRef.current = initialPosition;
    lastTimeRef.current = initialPosition;
    setIndex(0);
    setStatus('idle');
    setMessage('');
    setCurrentTime(initialPosition);
    setDuration(0);
    setAspect('16/9');
    setFitMode('contain');
    setIsPlaying(false);
    setIsBuffering(false);
    setControlsVisible(true);
    setAudioMessage('');
    didInitialSeekRef.current = false;
    silentStreamUrlsRef.current.clear();
  }, [title, tmdbId, mediaType, seasonNumber, episodeNumber]);

  useEffect(() => {
    setActiveServer('server1');
    setShowList(false);
    setIsMuted(false);
    setVolume(1);
  }, [tmdbId, mediaType, seasonNumber, episodeNumber]);

  useEffect(() => {
    if (activeServer !== 'server1') return;
    const v = videoRef.current;
    if (!v) return;
    v.muted = isMuted;
    v.volume = volume;
  }, [activeServer, active?.url, isMuted, volume]);

  useEffect(() => {
    setSelectedSubtitle('');
    const textTracks = videoRef.current?.textTracks;
    if (textTracks) Array.from(textTracks).forEach((track) => { track.mode = 'disabled'; });
  }, [active?.url]);

  const selectSource = useCallback(
    (nextIndex: number, nextMessage = '') => {
      const v = videoRef.current;
      const currentPosition = v && Number.isFinite(v.currentTime) && v.currentTime > 0
        ? v.currentTime
        : lastTimeRef.current;
      const resumeAt = Number.isFinite(currentPosition) ? Math.max(0, currentPosition) : 0;
      pendingResumeRef.current = resumeAt;
      lastTimeRef.current = resumeAt;
      didInitialSeekRef.current = false;
      clearRecoveryTimers();
      clearAudioWatchdog();
      hlsRecoveryAttemptsRef.current.delete(active?.url ?? '');
      setRenewedSource(null);
      setIndex(nextIndex);
      setStatus('loading');
      setMessage(nextMessage);
      setAudioMessage('');
      setIsPlaying(false);
      setIsBuffering(false);
      setControlsVisible(true);
    },
    [active?.url, clearAudioWatchdog, clearRecoveryTimers],
  );

  useEffect(() => {
    const previousCount = previousStreamCountRef.current;
    if (streams.length === 0) {
      previousStreamCountRef.current = 0;
      if (previousCount > 0) {
        clearAudioWatchdog();
        clearRecoveryTimers();
        clearSourceLoadWatchdog();
        handledFailureSourceRef.current = null;
        hlsRecoveryAttemptsRef.current.clear();
        setIndex(0);
        setStatus('idle');
        setMessage('');
        setAudioMessage('');
        setIsPlaying(false);
        setIsBuffering(false);
      }
      return;
    }

    if (streams.length > previousCount && status === 'error') {
      selectSource(previousCount, 'Novas fontes chegaram; tentando a próxima opção encontrada.');
    }
    previousStreamCountRef.current = streams.length;
  }, [clearAudioWatchdog, clearRecoveryTimers, clearSourceLoadWatchdog, selectSource, status, streams]);

  const scheduleAudioWatchdog = useCallback(() => {
    clearAudioWatchdog();
    const video = videoRef.current as VideoWithAudioMetrics | null;
    const sourceUrl = active?.url;
    if (!video || !sourceUrl || isMuted || volume <= 0) return;
    const startingBytes = video.webkitAudioDecodedByteCount;
    if (typeof startingBytes !== 'number') return;

    audioWatchdogRef.current = setTimeout(() => {
      audioWatchdogRef.current = null;
      const current = videoRef.current as VideoWithAudioMetrics | null;
      if (!current || current.paused || current.muted || current.volume <= 0 || current.currentTime < 3) return;
      if (active?.url !== sourceUrl || (current.src !== sourceUrl && current.currentSrc !== sourceUrl)) return;
      const currentBytes = current.webkitAudioDecodedByteCount;
      if (typeof currentBytes !== 'number' || currentBytes > startingBytes) {
        setAudioMessage('');
        return;
      }
      if (silentStreamUrlsRef.current.has(sourceUrl)) return;

      // Essa métrica não é consistente em todos os navegadores/decoders. Um
      // zero não prova que a faixa está muda e não pode disparar troca de URL.
      silentStreamUrlsRef.current.add(sourceUrl);
      setAudioMessage('O navegador não confirmou dados de áudio nesta fonte. Mantive o mesmo vídeo sem recarregar; você pode escolher outra faixa/link em “Fontes”.');
    }, 8000);
  }, [active?.url, clearAudioWatchdog, isMuted, volume]);

  /** Renova uma vez a URL assinada da fonte atual; depois usa o fallback já carregado. */
  const handleError = useCallback((failureMessage = '') => {
    if (activeServer !== 'server1' || !active || activeSourceUrlRef.current !== active.url) return;
    if (handledFailureSourceRef.current === active.url) return;
    const failedUrl = active.url;
    const sourceId = active.id;
    handledFailureSourceRef.current = failedUrl;
    persist();
    const resumeAt = captureResumePosition();
    clearRecoveryTimers();
    clearAudioWatchdog();
    clearSourceLoadWatchdog();
    setIsPlaying(false);
    setIsBuffering(false);

    const advanceToFallback = () => {
      if (activeSourceUrlRef.current !== failedUrl) return;
      const nextIndex = index + 1;
      if (nextIndex >= 0 && nextIndex < streams.length) {
        setRenewedSource(null);
        selectSource(nextIndex, failureMessage || 'A fonte não iniciou; tentando a próxima opção carregada.');
        return;
      }
      const retryingSearch = onAutoRetrySearch?.() === true;
      if (retryingSearch) {
        setStatus('loading');
        setMessage('As fontes iniciais falharam. Buscando automaticamente outras fontes para este título…');
        return;
      }
      setStatus('error');
      setMessage('As fontes carregadas falharam. Não vou buscar novos tokens em segundo plano; escolha outra fonte ou use “Buscar novamente” manualmente.');
    };

    if (active.renew && !renewalAttemptedRef.current.has(sourceId)) {
      renewalAttemptedRef.current.add(sourceId);
      setStatus('loading');
      setMessage('A fonte falhou; tentando renovar o token antes de alternar…');
      void active.renew().then((freshUrl) => {
        if (activeSourceUrlRef.current !== failedUrl) return;
        if (freshUrl && freshUrl !== failedUrl) {
          pendingResumeRef.current = resumeAt;
          lastTimeRef.current = resumeAt;
          didInitialSeekRef.current = false;
          handledFailureSourceRef.current = null;
          setRenewedSource({ id: sourceId, url: freshUrl });
          setMessage('');
          setStatus('loading');
          return;
        }
        advanceToFallback();
      }).catch(advanceToFallback);
      return;
    }
    advanceToFallback();
  }, [active, activeServer, captureResumePosition, clearAudioWatchdog, clearRecoveryTimers, clearSourceLoadWatchdog, index, onAutoRetrySearch, persist, renewalAttemptedRef, selectSource, streams]);

  handleErrorRef.current = handleError;

  // Uma URL que não entrega nem um quadro não deve manter o player preto indefinidamente.
  // A falha pode avançar pelas fontes já carregadas, mas não dispara nova consulta/token.
  useEffect(() => {
    if (activeServer !== 'server1' || !active || loading) return;
    clearSourceLoadWatchdog();
    const sourceTimeoutMs = 25_000;
    sourceLoadWatchdogRef.current = setTimeout(() => {
      sourceLoadWatchdogRef.current = null;
      const video = videoRef.current;
      if (!video || video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return;
      handleErrorRef.current('A fonte não iniciou a reprodução no tempo esperado; tentando outra opção.');
    }, sourceTimeoutMs);
    return clearSourceLoadWatchdog;
  }, [active?.url, activeServer, clearSourceLoadWatchdog, loading, streams]);

  // Waiting/stalled é buffer transitório: conserva URL/posição e nunca avança nem
  // renova fontes. Só um erro real do elemento/HLS pode acionar o fallback.
  const recoverCurrentSource = useCallback(
    () => {
      const v = videoRef.current;
      if (!v || !active || v.paused || v.ended) return;
      if (recoveryWatchdogRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setMessage('Sem conexão com a internet. Aguardando a rede para retomar...');
        setIsBuffering(true);
        return;
      }

      const stalledAt = stallStartPositionRef.current ?? (Number.isFinite(v.currentTime) ? v.currentTime : lastTimeRef.current);
      setMessage('Conexão lenta. Aguardando o buffer da fonte atual sem recarregá-la...');
      setIsBuffering(true);

      recoveryWatchdogRef.current = setTimeout(() => {
        recoveryWatchdogRef.current = null;
        const current = videoRef.current;
        if (!current || current.paused || current.ended) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setMessage('Sem conexão com a internet. Aguardando a rede para retomar a mesma fonte...');
          setIsBuffering(true);
          return;
        }

        const hasNoCurrentData = current.readyState < HTMLMediaElement.HAVE_CURRENT_DATA;
        const madeNoProgress = Math.abs(current.currentTime - stalledAt) < 0.35;
        const hardNetworkError = current.error?.code === MediaError.MEDIA_ERR_NETWORK;
        if (hardNetworkError) {
          stallStartPositionRef.current = null;
          handleError('A fonte perdeu a conexão. Tentando o próximo link disponível.');
          return;
        }

        if (hasNoCurrentData || madeNoProgress) {
          setMessage('A fonte ainda está carregando. Mantendo o mesmo link e aguardando a rede...');
          setIsBuffering(true);
          stallStartPositionRef.current = current.currentTime;
          return;
        }

        setMessage('A fonte atual segue conectada. Continuando sem recarregar o link de reprodução...');
        setIsBuffering(false);
        stallStartPositionRef.current = null;
      }, 15000);
    }, [active, handleError],
  );

  const queueRecovery = useCallback(
    () => {
      if (recoveryTimerRef.current || recoveryWatchdogRef.current) return;
      recoveryTimerRef.current = setTimeout(() => {
        recoveryTimerRef.current = null;
        const v = videoRef.current;
        if (!v || v.paused || v.ended) return;
        recoverCurrentSource();
      }, 7000);
    },
    [recoverCurrentSource],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (activeServer !== 'server1' || !active?.isHls || !video) return;
    if (!Hls.isSupported()) {
      if (!nativeHlsSupported) {
        setStatus('error');
        setMessage('Este navegador não oferece suporte à reprodução HLS desta fonte.');
      }
      return;
    }

    const hls = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 90, maxBufferLength: 30 });
    const selectPortugueseAudio = () => {
      const preferred = hls.audioTracks.find((track) =>
        /^(pt|por|pb)/i.test(track.lang ?? '') || /portugu[eê]s|brazil|brasil/i.test(track.name ?? ''),
      );
      if (preferred && hls.audioTrack !== preferred.id) hls.audioTrack = preferred.id;
    };
    hls.loadSource(active.url);
    hls.attachMedia(video);
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, selectPortugueseAudio);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      selectPortugueseAudio();
      setStatus('loading');
      void video.play().catch(() => {
        setStatus('idle');
        setIsPlaying(false);
        setIsBuffering(false);
        setMessage('Toque em Play para iniciar esta fonte.');
      });
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      const recoveryAlreadyUsed = hlsRecoveryAttemptsRef.current.has(active.url);
      if (!recoveryAlreadyUsed && (data.type === Hls.ErrorTypes.NETWORK_ERROR || data.type === Hls.ErrorTypes.MEDIA_ERROR)) {
        hlsRecoveryAttemptsRef.current.add(active.url);
        hlsRecoverySourceRef.current = active.url;
        setMessage('Retomando a mesma transmissão, sem buscar outro token...');
        setIsBuffering(true);
        if (hlsRecoveryTimerRef.current) clearTimeout(hlsRecoveryTimerRef.current);
        hlsRecoveryTimerRef.current = setTimeout(() => {
          hlsRecoveryTimerRef.current = null;
          if (hlsRecoverySourceRef.current === active.url) {
            hlsRecoverySourceRef.current = null;
            handleErrorRef.current('A transmissão HLS falhou após uma tentativa de recuperação no mesmo link.');
          }
        }, 9000);
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else hls.startLoad(Math.max(0, video.currentTime));
        return;
      }
      if (hlsRecoveryTimerRef.current) clearTimeout(hlsRecoveryTimerRef.current);
      hlsRecoveryTimerRef.current = null;
      hlsRecoverySourceRef.current = null;
      handleErrorRef.current('A transmissão HLS falhou após a recuperação no mesmo link. Tentando outra fonte já carregada.');
    });
    return () => {
      if (hlsRecoveryTimerRef.current) clearTimeout(hlsRecoveryTimerRef.current);
      hlsRecoveryTimerRef.current = null;
      if (hlsRecoverySourceRef.current === active.url) hlsRecoverySourceRef.current = null;
      hls.destroy();
    };
  }, [active?.isHls, active?.url, activeServer, handleError, nativeHlsSupported, requiresUserPlayback]);

  // Limpa timers ao trocar de link e aplica uma única vez o ponto pendente,
  // preservando a posição exata ao cair para outra fonte.
  useEffect(() => {
    const resumeAt = pendingResumeRef.current ?? Math.max(0, startAt || 0);
    pendingResumeRef.current = null;
    didInitialSeekRef.current = false;
    lastTimeRef.current = resumeAt;
    clearRecoveryTimers();
    setCurrentTime(resumeAt);
    setDuration(0);
    setIsBuffering(false);
    clearAudioWatchdog();
    if (active) setStatus('loading');
    return clearRecoveryTimers;
  }, [active?.url, clearAudioWatchdog, clearRecoveryTimers]);

  // Os controles ficam sempre visíveis em pausa; durante Play somem após 5s.
  useEffect(() => {
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = null;
    if (isPlaying && controlsVisible) {
      controlsTimerRef.current = setTimeout(() => {
        controlsTimerRef.current = null;
        setControlsVisible(false);
      }, 5000);
    }
    return () => {
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    };
  }, [isPlaying, controlsVisible]);

  // Autosave + eventos de ciclo de vida.
  useEffect(() => {
    if (!isPlaying) return;
    const id = setInterval(persist, 5000);
    const onHide = () => document.visibilityState === 'hidden' && persist();
    const onPageHide = () => persist();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    return () => {
      clearInterval(id);
      persist();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
    };
  }, [isPlaying, persist]);

  // Ao voltar a internet, tenta retomar o mesmo elemento; não pede novas rotas ao servidor.
  useEffect(() => {
    const onOnline = () => {
      const v = videoRef.current;
      if (v && !v.paused && isBuffering) {
        if (v.error && hlsRecoverySourceRef.current !== active?.url) {
          handleError(v.error.code === MediaError.MEDIA_ERR_NETWORK
            ? 'A fonte perdeu a conexão. Tentando o próximo link disponível.'
            : 'A fonte não pode ser reproduzida. Tentando o próximo link disponível.');
          return;
        }
        setMessage('Conexão restabelecida. Retomando a mesma fonte de vídeo...');
        void v.play().catch(() => undefined);
        queueRecovery();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [active?.url, handleError, isBuffering, queueRecovery]);

  const noteActivity = useCallback(() => {
    if (!controlsVisible) setControlsVisible(true);
    if (!isPlaying) return;

    const now = Date.now();
    if (now - lastActivityTimerResetRef.current < 180) return;
    lastActivityTimerResetRef.current = now;
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => {
      controlsTimerRef.current = null;
      setControlsVisible(false);
    }, 5000);
  }, [controlsVisible, isPlaying]);

  const toggleControls = useCallback(() => {
    // Em pausa, a regra de visibilidade permanente prevalece sobre o toque na tela.
    if (videoRef.current?.paused !== false) {
      setControlsVisible(true);
    } else {
      setControlsVisible((visible) => !visible);
    }
  }, []);

  const togglePlay = () => {
    noteActivity();
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      // Um gesto explícito de Play pode restaurar o som após autoplay mudo.
      const shouldUnmute = !mutedByUserRef.current;
      const nextVolume = volume > 0 ? volume : 1;
      v.defaultMuted = false;
      v.removeAttribute('muted');
      v.muted = !shouldUnmute;
      v.volume = nextVolume;
      if (shouldUnmute) {
        setIsMuted(false);
        setVolume(nextVolume);
      }
      void v.play().catch(() => {
        setMessage('Não foi possível iniciar a reprodução. Verifique a fonte e tente novamente.');
      });
    } else {
      v.pause();
    }
  };

  const changeServer = (nextServer: 'server1' | 'server2') => {
    if (nextServer === activeServer) return;
    const v = videoRef.current;
    if (activeServer === 'server1' && v) {
      const resumeAt = Number.isFinite(v.currentTime) ? Math.max(0, v.currentTime) : lastTimeRef.current;
      pendingResumeRef.current = resumeAt;
      lastTimeRef.current = resumeAt;
      persist();
      v.pause();
    }
    clearRecoveryTimers();
    setActiveServer(nextServer);
    setShowList(false);
    setControlsVisible(true);
    setIsPlaying(false);
    setIsBuffering(false);
    if (nextServer === 'server1') didInitialSeekRef.current = false;
    setStatus(nextServer === 'server1' && active ? 'loading' : 'idle');
    noteActivity();
  };

  const toggleFullscreen = async () => {
    const el = boxRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void }) | null;
    const video = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
      webkitExitFullscreen?: () => void;
      webkitDisplayingFullscreen?: boolean;
    }) | null;
    const webkitDocument = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const orientation = (screen as Screen & {
      orientation?: ScreenOrientation & { lock?: (value: string) => Promise<void>; unlock?: () => void };
    }).orientation;
    const isNativeFullscreen = Boolean(
      document.fullscreenElement || webkitDocument.webkitFullscreenElement || video?.webkitDisplayingFullscreen,
    );

    if (isNativeFullscreen) {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (webkitDocument.webkitFullscreenElement && webkitDocument.webkitExitFullscreen) {
          await webkitDocument.webkitExitFullscreen();
        } else video?.webkitExitFullscreen?.();
      } catch {
        // Alguns navegadores móveis encerram o fullscreen nativo sem uma Promise.
      }
      orientation?.unlock?.();
      setIsFs(false);
      return;
    }

    if (isFs) {
      setIsFs(false);
      orientation?.unlock?.();
      return;
    }

    try {
      if (el?.requestFullscreen) await el.requestFullscreen();
      else if (el?.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      else if (video?.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else setIsFs(true);
      if (orientation?.lock) await orientation.lock('landscape').catch(() => undefined);
    } catch {
      try {
        if (video?.webkitEnterFullscreen) video.webkitEnterFullscreen();
      } catch {
        // O fallback CSS ainda expande o player quando o ambiente bloqueia Fullscreen API.
      }
      setIsFs(true);
      if (orientation?.lock) void orientation.lock('landscape').catch(() => undefined);
    }
  };

  useEffect(() => {
    const video = videoRef.current as (HTMLVideoElement & { webkitDisplayingFullscreen?: boolean }) | null;
    const webkitDocument = document as Document & { webkitFullscreenElement?: Element | null };
    const syncFullscreen = () => {
      setIsFs(Boolean(document.fullscreenElement || webkitDocument.webkitFullscreenElement || video?.webkitDisplayingFullscreen));
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !document.fullscreenElement &&
        !webkitDocument.webkitFullscreenElement &&
        !video?.webkitDisplayingFullscreen
      ) setIsFs(false);
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    video?.addEventListener('webkitbeginfullscreen', syncFullscreen);
    video?.addEventListener('webkitendfullscreen', syncFullscreen);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
      video?.removeEventListener('webkitbeginfullscreen', syncFullscreen);
      video?.removeEventListener('webkitendfullscreen', syncFullscreen);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [active?.url, activeServer]);

  useEffect(() => {
    if (!isFs) return;
    const previousOverflow = document.body.style.overflow;
    const previousRootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
      document.documentElement.style.overflow = previousRootOverflow;
    };
  }, [isFs]);

  const stepVolume = (value: number) => {
    const v = videoRef.current;
    if (!v) return;
    const next = Math.max(0, Math.min(1, value));
    mutedByUserRef.current = next === 0;
    v.volume = next;
    v.muted = next === 0;
    setVolume(next);
    setIsMuted(next === 0);
    if (next > 0) scheduleAudioWatchdog();
    noteActivity();
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    mutedByUserRef.current = v.muted;
    setIsMuted(v.muted);
    if (!v.muted && v.volume === 0) {
      v.volume = 0.7;
      setVolume(0.7);
    }
    if (!v.muted && v.volume > 0) scheduleAudioWatchdog();
    noteActivity();
  };

  const seekTo = (value: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(value)) return;
    const mutedBeforeSeek = v.muted;
    const volumeBeforeSeek = v.volume;
    const restoreAudio = () => {
      if (!v.isConnected) return;
      v.volume = volumeBeforeSeek;
      v.muted = mutedBeforeSeek;
    };
    v.addEventListener('seeked', restoreAudio, { once: true });
    try {
      v.currentTime = value;
    } catch {
      v.removeEventListener('seeked', restoreAudio);
      return;
    }
    restoreAudio();
    window.requestAnimationFrame(restoreAudio);
    window.setTimeout(restoreAudio, 120);
    lastTimeRef.current = value;
    pendingResumeRef.current = value;
    setCurrentTime(value);
    noteActivity();
  };

  const seekBy = (delta: -10 | 10) => {
    const video = videoRef.current;
    if (!video) return;
    const maximum = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Number.POSITIVE_INFINITY;
    const current = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    seekTo(Math.min(maximum, Math.max(0, current + delta)));
    setSeekFeedback(delta < 0 ? 'back' : 'forward');
    if (seekFeedbackTimerRef.current) clearTimeout(seekFeedbackTimerRef.current);
    seekFeedbackTimerRef.current = setTimeout(() => setSeekFeedback(null), 750);
  };

  const handleVideoPointerDown = (event: PointerEvent<HTMLVideoElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.stopPropagation();
    const bounds = boxRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0) return;
    const position = (event.clientX - bounds.left) / bounds.width;
    const zone: 'left' | 'center' | 'right' = position < 0.36 ? 'left' : position > 0.64 ? 'right' : 'center';
    if (zone === 'center') {
      if (videoTapTimerRef.current) clearTimeout(videoTapTimerRef.current);
      videoTapTimerRef.current = null;
      pendingVideoTapRef.current = null;
      setControlsVisible(true);
      noteActivity();
      return;
    }

    noteActivity();
    const now = Date.now();
    const previousTap = pendingVideoTapRef.current;

    if (previousTap && previousTap.zone === zone && now - previousTap.at <= 320) {
      if (videoTapTimerRef.current) clearTimeout(videoTapTimerRef.current);
      videoTapTimerRef.current = null;
      pendingVideoTapRef.current = null;
      if (zone === 'left') seekBy(-10);
      else seekBy(10);
      return;
    }

    if (videoTapTimerRef.current) clearTimeout(videoTapTimerRef.current);
    pendingVideoTapRef.current = { at: now, zone };
    videoTapTimerRef.current = setTimeout(() => {
      pendingVideoTapRef.current = null;
      videoTapTimerRef.current = null;
      setControlsVisible(true);
    }, 320);
  };

    useEffect(() => () => {
      if (videoTapTimerRef.current) clearTimeout(videoTapTimerRef.current);
      if (seekFeedbackTimerRef.current) clearTimeout(seekFeedbackTimerRef.current);
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
      if (audioWatchdogRef.current) clearTimeout(audioWatchdogRef.current);
    }, []);

  const handleTimeUpdate = (v: HTMLVideoElement) => {
    const nextTime = v.currentTime;
    const previousTime = lastTimeRef.current;
    if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
    if (!v.paused && v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      playbackStartedRef.current = true;
      setStatus('playing');
      setIsPlaying(true);
      setIsBuffering(false);
    }
    setCurrentTime(nextTime);
    if (nextTime > previousTime + 0.15) {
      if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
      setIsBuffering(false);
    }
    lastTimeRef.current = nextTime;
  };

  const aspectClass = aspect === '21/9' ? 'aspect-[21/9]' : 'aspect-[16/9]';
  const effectiveFitMode = fitMode;
  const effectiveDuration = duration || fallbackDuration;
  const progress = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;
  const showOverlay = activeServer === 'server1' && (
    status === 'error' || !active || (!playbackStartedRef.current && (loading || status === 'loading'))
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="glass flex w-fit gap-1 rounded-full p-1" role="group" aria-label="Selecionar servidor de reprodução">
          <button
            type="button"
            onClick={() => changeServer('server1')}
            aria-pressed={activeServer === 'server1'}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${activeServer === 'server1' ? 'bg-red-600 text-white shadow-lg shadow-red-950/40' : 'text-zinc-300 hover:bg-white/10 hover:text-white'}`}
          >
            Servidor 1
          </button>
          <button
            type="button"
            onClick={() => changeServer('server2')}
            aria-pressed={activeServer === 'server2'}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${activeServer === 'server2' ? 'bg-red-600 text-white shadow-lg shadow-red-950/40' : 'text-zinc-300 hover:bg-white/10 hover:text-white'}`}
          >
            Servidor 2
          </button>
        </div>
        {activeServer === 'server1' ? (
          <span className="text-xs text-zinc-500" aria-live="polite">Reprodução HTML5</span>
        ) : (
          <span className="glass rounded-full px-3 py-2 text-xs font-semibold text-zinc-300" aria-label="Provedor do Servidor 2">
            MyEmbed
          </span>
        )}
      </div>
      <div
        ref={boxRef}
        className={`overflow-hidden bg-black poster-glow player-glass-frame transition-all duration-300 ${
          isFs ? 'cineflix-player-fullscreen fixed inset-0 z-[100] h-[100dvh] w-[100dvw] max-w-none rounded-none' : `relative w-full rounded-2xl ${aspectClass}`
        }`}
        data-aspect={aspect}
        data-fit={fitMode}
        onClick={(event) => {
          if (event.target === event.currentTarget) toggleControls();
        }}
        onPointerMove={noteActivity}
      >
        <div className="absolute inset-0 flex h-full w-full items-center justify-center overflow-hidden bg-black">
          {activeServer === 'server1' && active && (
            <video
              key={active.url}
              id="cineflix-native-video"
              ref={videoRef}
              src={activeServer === 'server1' && !useHlsJs ? nativePlaybackUrl : undefined}
              poster={poster || undefined}
              autoPlay
              playsInline
              muted={isMuted}
              preload="metadata"
              controls={false}
              className={`player-video-object h-full w-full bg-black ${effectiveFitMode === 'cover' ? 'object-cover' : 'object-contain'}`}
              onPointerDown={handleVideoPointerDown}
              onClick={(event) => {
                event.stopPropagation();
              }}
              onLoadStart={() => setStatus('loading')}
              onLoadedMetadata={(event) => {
                const v = event.currentTarget;
                enablePreferredAudioTrack(v);
                v.muted = isMuted;
                v.volume = volume;
                // Repete a tentativa de autoplay do player pré-perfis. Android e
                // iOS podem bloquear autoplay com som; nesse caso o botão Play
                // continua disponível, sem deixar a busca/fonte em carregamento.
                if (v.paused && !playbackStartedRef.current) {
                  void v.play().catch(() => {
                    setStatus('idle');
                    setIsPlaying(false);
                    setIsBuffering(false);
                    setMessage('O navegador exige um toque para iniciar com som. Toque em Play.');
                  });
                }
                const sourceAspect = v.videoWidth > 0 && v.videoHeight > 0 ? v.videoWidth / v.videoHeight : 0;
                if (sourceAspect > 0) {
                  const isCinematic = sourceAspect >= 2.08;
                  setAspect(isCinematic ? '21/9' : '16/9');
                  setFitMode(isCinematic ? 'cover' : 'contain');
                }
                setDuration(Number.isFinite(v.duration) ? v.duration : 0);
                if (!didInitialSeekRef.current) {
                  const resumeAt = Math.max(0, pendingResumeRef.current ?? lastTimeRef.current);
                  if (resumeAt > 0 && (!v.duration || resumeAt < v.duration * 0.96)) {
                    try {
                      v.currentTime = resumeAt;
                    } catch {
                      // A posição inicial será aplicada quando o navegador permitir seek.
                    }
                  }
                  pendingResumeRef.current = null;
                  lastTimeRef.current = resumeAt;
                  didInitialSeekRef.current = true;
                }
              }}
              onLoadedData={(event) => {
                const v = event.currentTarget;
                const hasCurrentData = v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
                setStatus(v.paused ? 'idle' : hasCurrentData ? 'playing' : 'loading');
                setDuration(Number.isFinite(v.duration) ? v.duration : 0);
                setIsPlaying(!v.paused && hasCurrentData);
                setIsBuffering(!v.paused && !hasCurrentData);
              }}
              onCanPlay={(event) => {
                const v = event.currentTarget;
                const hasCurrentData = v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
                setStatus(v.paused ? 'idle' : hasCurrentData ? 'playing' : 'loading');
                setIsPlaying(!v.paused && hasCurrentData);
                setIsBuffering(!v.paused && !hasCurrentData);
              }}
              onPlay={(event) => {
                const v = event.currentTarget;
                const hasCurrentData = v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
                setStatus(hasCurrentData ? 'playing' : 'loading');
                setIsPlaying(!v.paused && hasCurrentData);
                setIsBuffering(!hasCurrentData);
              }}
              onPlaying={() => {
                playbackStartedRef.current = true;
                setStatus('playing');
                setIsPlaying(true);
                setIsBuffering(false);
                if (hlsRecoveryTimerRef.current) clearTimeout(hlsRecoveryTimerRef.current);
                hlsRecoveryTimerRef.current = null;
                hlsRecoverySourceRef.current = null;
                setControlsVisible(true);
                if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
                controlsTimerRef.current = setTimeout(() => {
                  controlsTimerRef.current = null;
                  setControlsVisible(false);
                }, 5000);
                clearRecoveryTimers();
                setAudioMessage('');
                scheduleAudioWatchdog();
              }}
              onPause={(event) => {
                const v = event.currentTarget;
                clearRecoveryTimers();
                setIsPlaying(false);
                setIsBuffering(false);
                if (v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !v.error) setStatus('playing');
                if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
                controlsTimerRef.current = null;
                setControlsVisible(true);
                persist();
              }}
              onWaiting={(event) => {
                const v = event.currentTarget;
                if (!v.paused) {
                  if (stallStartPositionRef.current === null) stallStartPositionRef.current = v.currentTime;
                  setIsBuffering(true);
                  queueRecovery();
                }
              }}
              onStalled={(event) => {
                const v = event.currentTarget;
                if (!v.paused) {
                  if (stallStartPositionRef.current === null) stallStartPositionRef.current = v.currentTime;
                  setIsBuffering(true);
                  queueRecovery();
                }
              }}
              onError={(event) => {
                const v = event.currentTarget;
                if (active?.isHls && useHlsJs && hlsRecoverySourceRef.current === active.url) return;
                handleError(v.error?.code === MediaError.MEDIA_ERR_NETWORK
                  ? 'A fonte perdeu a conexão. Tentando o próximo link disponível.'
                  : 'A fonte não pode ser reproduzida. Tentando o próximo link disponível.');
              }}
              onTimeUpdate={(event) => handleTimeUpdate(event.currentTarget)}
              onDurationChange={(event) => {
                const nextDuration = event.currentTarget.duration;
                if (Number.isFinite(nextDuration)) setDuration(nextDuration);
              }}
              onVolumeChange={(event) => {
                setVolume(event.currentTarget.volume);
                setIsMuted(event.currentTarget.muted || event.currentTarget.volume === 0);
              }}
              onEnded={() => {
                persist();
                setIsPlaying(false);
                setControlsVisible(true);
              }}
              onSeeked={persist}
            >
              {(active.subtitles ?? []).map((subtitle) => (
                <track
                  key={subtitle.id}
                  kind="subtitles"
                  src={subtitle.url}
                  srcLang={subtitle.language}
                  label={subtitle.label}
                />
              ))}
            </video>
          )}
          {activeServer === 'server2' && (
            <iframe
              key={embedUrl}
              src={embedUrl}
              title={`Servidor 2 — ${title}`}
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              sandbox="allow-scripts allow-same-origin allow-presentation"
              allowFullScreen
              className="absolute inset-0 z-10 h-full w-full border-0 bg-black"
            />
          )}
        </div>

        {activeServer === 'server1' && active && (
          <div
            className={`pointer-events-none absolute inset-0 z-[25] flex items-center justify-center gap-5 transition-opacity duration-200 sm:gap-10 ${controlsVisible ? 'opacity-100' : 'opacity-0'}`}
            aria-label="Controles centrais de reprodução"
            aria-hidden={!controlsVisible}
          >
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); seekBy(-10); setControlsVisible(true); }}
              className={`player-glass-control h-12 w-12 flex-col rounded-full sm:h-14 sm:w-14 ${controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'}`}
              aria-label="Voltar 10 segundos"
              title="Voltar 10 segundos"
            >
              <Rewind className="h-5 w-5" />
              <span className="-mt-0.5 text-[9px] font-extrabold leading-none">10 s</span>
            </button>
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); togglePlay(); }}
              className={`player-glass-control player-glass-control-main h-16 w-16 rounded-full sm:h-20 sm:w-20 ${controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'}`}
              aria-label={isPlaying ? 'Pausar' : requiresUserPlayback && !playbackStartedRef.current ? 'Reproduzir com som' : 'Retomar reprodução'}
              title={isPlaying ? 'Pausar' : requiresUserPlayback && !playbackStartedRef.current ? 'Reproduzir com som' : 'Retomar reprodução'}
            >
              {isPlaying ? <Pause className="h-7 w-7 fill-current sm:h-8 sm:w-8" /> : <Play className="ml-1 h-7 w-7 fill-current sm:h-8 sm:w-8" />}
            </button>
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); seekBy(10); setControlsVisible(true); }}
              className={`player-glass-control h-12 w-12 flex-col rounded-full sm:h-14 sm:w-14 ${controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'}`}
              aria-label="Avançar 10 segundos"
              title="Avançar 10 segundos"
            >
              <FastForward className="h-5 w-5" />
              <span className="-mt-0.5 text-[9px] font-extrabold leading-none">10 s</span>
            </button>
          </div>
        )}

        {activeServer === 'server1' && active && requiresUserPlayback && !playbackStartedRef.current && status === 'idle' && (
          <div className="pointer-events-none absolute bottom-[5.25rem] left-1/2 z-20 -translate-x-1/2 whitespace-nowrap">
            <span className="glass rounded-full px-3 py-1.5 text-xs font-medium text-white">Toque em Play para iniciar com som</span>
          </div>
        )}

        {activeServer === 'server1' && seekFeedback && (
          <div
            className={`pointer-events-none absolute inset-y-0 z-20 flex w-[36%] items-center justify-center ${
              seekFeedback === 'back'
                ? 'left-0 bg-gradient-to-r from-black/55 to-transparent'
                : 'right-0 bg-gradient-to-l from-black/55 to-transparent'
            }`}
            role="status"
            aria-live="polite"
          >
            <span className="glass flex items-center gap-2 rounded-full px-4 py-3 text-sm font-bold text-white animate-fade-in">
              {seekFeedback === 'back' ? <Rewind className="h-5 w-5" /> : <FastForward className="h-5 w-5" />}
              10 s
            </span>
          </div>
        )}

        {activeServer === 'server1' && audioMessage && (
          <div className="absolute bottom-[5.25rem] left-1/2 z-40 flex w-[min(34rem,calc(100%-1.5rem))] -translate-x-1/2 items-start gap-3 rounded-2xl border border-amber-400/20 bg-zinc-950/95 px-4 py-3 text-left text-xs text-amber-100 shadow-2xl sm:text-sm" role="status">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span className="flex-1">{audioMessage}</span>
            <button type="button" className="rounded px-1 text-zinc-400 hover:text-white" aria-label="Fechar aviso de áudio" onClick={() => setAudioMessage('')}>×</button>
          </div>
        )}

        {activeServer === 'server1' && active && (
          <div className="player-safe-area-top-left pointer-events-none absolute left-3 top-3 z-20 flex max-w-[70%] flex-wrap items-center gap-2 sm:left-4 sm:top-4">
            <span className="glass flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold text-green-400">
              <Volume2 className="h-3.5 w-3.5" />
              {active.isDubbed ? 'DUBLADO PT-BR' : 'LEGENDADO'}
            </span>
            <span className="glass rounded-full px-2.5 py-1 text-[11px] font-bold text-white">{active.quality}</span>
            {active.isHls && (
              <span className="glass flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold text-cyan-300">
                <Zap className="h-3 w-3" /> HLS
              </span>
            )}
            <span className="glass rounded-full px-2.5 py-1 text-[11px] text-zinc-300">{active.provider}</span>
          </div>
        )}

        {activeServer === 'server1' && active && streams.length > 1 && (
          <div
            className={`player-safe-area-top-right absolute right-3 top-3 z-30 transition-opacity duration-300 sm:right-4 sm:top-4 ${
              controlsVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
            onClick={(event) => {
              event.stopPropagation();
              noteActivity();
            }}
          >
            <button
              type="button"
              onClick={() => setShowList((visible) => !visible)}
              className="glass-btn flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold text-white"
              aria-label="Escolher fonte de vídeo"
            >
              <ListVideo className="h-3.5 w-3.5 text-red-400" />
              <span className="hidden sm:inline">Fontes</span>
              <span className="rounded bg-red-600 px-1.5 text-[10px] font-bold">{streams.length}</span>
              <ChevronDown className="h-3 w-3" />
            </button>
          </div>
        )}

        {activeServer === 'server1' && isBuffering && isPlaying && !showOverlay && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
            <div className="glass rounded-full p-3" aria-label="Carregando vídeo">
              <Loader2 className="h-7 w-7 animate-spin text-red-500" />
            </div>
          </div>
        )}

        {activeServer === 'server1' && showOverlay && (
          <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-black/85 p-5 text-center backdrop-blur-sm">
            {loading ? (
              <>
                <Loader2 className="mb-3 h-12 w-12 animate-spin text-red-500" />
                <p className="text-sm text-zinc-300">Buscando link direto de reprodução...</p>
                <p className="mt-1 text-xs text-zinc-500">
                  {title}
                  {seasonNumber && ` · T${seasonNumber}:E${episodeNumber}`}
                </p>
              </>
            ) : active && status === 'loading' ? (
              <>
                <Loader2 className="mb-3 h-12 w-12 animate-spin text-red-500" />
                <p className="text-sm text-zinc-300">{message || 'Carregando vídeo...'}</p>
                <p className="mt-1 text-xs text-zinc-500">
                  {active.provider} · {active.quality}
                </p>
              </>
            ) : (
              <div className="glass w-full max-w-sm rounded-2xl p-6">
                <AlertTriangle className="mx-auto mb-3 h-11 w-11 text-yellow-500" />
                <h4 className="mb-1 font-bold text-white">Nenhuma fonte disponível</h4>
                <p className="mb-4 text-xs text-zinc-400">
                  {loadError || message || 'Não encontramos um link direto para este título agora.'}
                </p>
                <div className="flex flex-col gap-2">
                  {onRetrySearch && (
                    <button
                      type="button"
                      onClick={() => {
                        noteActivity();
                        persist();
                        captureResumePosition();
                        handledFailureSourceRef.current = null;
                        onRetrySearch();
                      }}
                      className="flex items-center justify-center gap-2 rounded-xl bg-red-600 py-2.5 text-xs font-bold hover:bg-red-700"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Buscar novamente
                    </button>
                  )}
                  {streams.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setShowList(true);
                          setControlsVisible(true);
                          noteActivity();
                        }}
                        className="glass-btn flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold text-zinc-100"
                      >
                        <ListVideo className="h-4 w-4" /> Escolher entre {streams.length} fontes
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const retryingSameSource = index === 0;
                          handledFailureSourceRef.current = null;
                          selectSource(0);
                          if (retryingSameSource) videoRef.current?.load();
                          noteActivity();
                        }}
                        className="glass-btn rounded-xl py-2.5 text-xs font-semibold text-zinc-200"
                      >
                        Tentar a primeira fonte novamente
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {activeServer === 'server1' && active && (
          <div
            className={`player-safe-area-bottom absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-3 pb-3 pt-14 transition-all duration-300 sm:px-5 sm:pb-4 ${
              controlsVisible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0'
            }`}
            onClick={(event) => {
              event.stopPropagation();
              noteActivity();
            }}
          >
            <label className="sr-only" htmlFor="cineflix-progress">Progresso do vídeo</label>
            <input
              id="cineflix-progress"
              aria-label="Progresso do vídeo"
              className="cineflix-timeline mb-2 block h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none transition-[height] hover:h-2.5"
              type="range"
              min={0}
              max={effectiveDuration || 1}
              step={1}
              value={Math.min(currentTime, effectiveDuration || currentTime)}
              onChange={(event) => seekTo(Number(event.currentTarget.value))}
              style={{
                background: `linear-gradient(to right, #e50914 0%, #e50914 ${progress}%, rgba(255,255,255,.27) ${progress}%, rgba(255,255,255,.27) 100%)`,
              }}
            />
            <div className="flex items-center gap-2 text-white sm:gap-3">
              <button
                type="button"
                onClick={toggleMute}
                className="rounded-full p-1.5 transition hover:bg-white/15"
                aria-label={isMuted ? 'Ativar som' : 'Silenciar'}
                title={isMuted ? 'Ativar som' : 'Silenciar'}
              >
                {isMuted ? <VolumeX className="h-4 w-4 sm:h-5 sm:w-5" /> : <Volume2 className="h-4 w-4 sm:h-5 sm:w-5" />}
              </button>
              <input
                aria-label="Volume"
                className="hidden h-1 w-16 cursor-pointer accent-red-600 sm:block"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(event) => stepVolume(Number(event.currentTarget.value))}
              />
              {!!active.subtitles?.length && (
                <select
                  aria-label="Legendas"
                  title="Legendas"
                  value={selectedSubtitle}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setSelectedSubtitle(value);
                    const textTracks = videoRef.current?.textTracks;
                    if (textTracks) {
                      Array.from(textTracks).forEach((track, trackIndex) => {
                        track.mode = value === String(trackIndex) ? 'showing' : 'disabled';
                      });
                    }
                    noteActivity();
                  }}
                  className="glass-btn max-w-28 rounded-full bg-black/40 px-2 py-2 text-[10px] text-white sm:max-w-36 sm:px-3 sm:text-xs"
                >
                  <option value="">Legendas: off</option>
                  {active.subtitles.map((subtitle, subtitleIndex) => (
                    <option key={subtitle.id} value={String(subtitleIndex)}>{subtitle.label}</option>
                  ))}
                </select>
              )}
              <span className="min-w-[4rem] whitespace-nowrap font-mono text-[10px] text-zinc-200 sm:min-w-[5rem] sm:text-xs">
                {formatTime(currentTime)} <span className="text-zinc-500">/</span> {formatTime(duration)}
              </span>
              <div className="flex-1" />
              <button
                type="button"
                onClick={() => {
                  setFitMode((mode) => (mode === 'contain' ? 'cover' : 'contain'));
                  noteActivity();
                }}
                className="glass-btn flex items-center gap-1.5 rounded-full px-2.5 py-2 text-[10px] font-semibold text-white sm:px-3 sm:text-xs"
                aria-label={fitMode === 'contain' ? 'Preencher tela cortando bordas' : 'Mostrar proporção original'}
                title={fitMode === 'contain' ? 'Preencher a tela' : 'Proporção original'}
              >
                <Scaling className="h-4 w-4 text-red-400" />
                <span className="hidden min-[390px]:inline">{fitMode === 'contain' ? 'Ajustar' : 'Preencher'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextAspect = aspect === '21/9' ? '16/9' : '21/9';
                  setAspect(nextAspect);
                  setFitMode(nextAspect === '21/9' ? 'cover' : 'contain');
                  noteActivity();
                }}
                className="glass-btn flex items-center gap-1 rounded-full px-2.5 py-2 text-[10px] font-semibold text-white sm:text-xs"
                title={`Mudar para ${aspect === '21/9' ? '16:9' : '21:9'}`}
                aria-label={`Mudar proporção para ${aspect === '21/9' ? '16 por 9' : '21 por 9'}`}
                aria-pressed={aspect === '21/9'}
              >
                <Smartphone className="h-3.5 w-3.5" /> {aspect === '21/9' ? '21:9' : '16:9'}
              </button>
              {typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && (
                <button
                  type="button"
                  onClick={async () => {
                    noteActivity();
                    try {
                      if (document.pictureInPictureElement) await document.exitPictureInPicture();
                      else await videoRef.current?.requestPictureInPicture();
                    } catch {
                      // Picture-in-Picture depende do suporte do navegador e da fonte de mídia.
                    }
                  }}
                  className="glass-btn hidden rounded-full p-2 sm:inline-flex"
                  title="Picture-in-Picture"
                  aria-label="Abrir Picture-in-Picture"
                >
                  <PictureInPicture2 className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  noteActivity();
                  void toggleFullscreen();
                }}
                className="glass-btn rounded-full p-2"
                title={isFs ? 'Sair da tela cheia' : 'Tela cheia'}
                aria-label={isFs ? 'Sair da tela cheia' : 'Tela cheia'}
              >
                {isFs ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          </div>
        )}

        {activeServer === 'server1' && active && !isFs && (
          <div className="pointer-events-none absolute bottom-[4.5rem] left-3 z-20 sm:bottom-[5.5rem] sm:left-4">
            <span className="glass rounded-full px-3 py-1 font-mono text-[11px] text-zinc-300">
              {formatTime(currentTime)}
            </span>
          </div>
        )}

        {activeServer === 'server1' && showList && streams.length > 0 && (
          <div className="glass-strong absolute inset-x-3 bottom-[5.5rem] z-50 animate-fade-in rounded-2xl p-3 sm:inset-x-auto sm:bottom-24 sm:right-4 sm:w-[min(28rem,calc(100%-2rem))] sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h4 className="flex items-center gap-2 text-sm font-bold">
                <ListVideo className="h-4 w-4 text-red-500" /> Links diretos disponíveis
              </h4>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setShowList(false);
                  noteActivity();
                }}
                className="glass-btn rounded-lg px-2.5 py-1 text-xs text-zinc-300"
              >
                Fechar
              </button>
            </div>
            <div className="scrollbar-hide max-h-52 space-y-2 overflow-y-auto pr-1 sm:max-h-60">
              {streams.map((stream, streamIndex) => (
                <div
                  key={stream.id}
                  className={`flex items-center justify-between gap-3 rounded-xl p-3 transition ${
                    streamIndex === index ? 'bg-red-600/25 ring-1 ring-red-500' : 'glass-btn hover:bg-white/10'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      persist();
                      handledFailureSourceRef.current = null;
                      selectSource(streamIndex);
                      setShowList(false);
                      noteActivity();
                    }}
                    className="min-w-0 flex-1 text-left"
                    aria-current={streamIndex === index ? 'true' : undefined}
                  >
                    <span className="mb-1 flex flex-wrap items-center gap-2">
                      <span className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-extrabold uppercase">
                        {stream.quality}
                      </span>
                      {stream.isDubbed ? (
                        <span className="rounded bg-green-600/30 px-2 py-0.5 text-[10px] font-bold text-green-300">
                          DUBLADO
                        </span>
                      ) : (
                        <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] font-bold text-zinc-300">
                          LEGENDADO
                        </span>
                      )}
                      {streamIndex === index && status === 'playing' && <Play className="h-3.5 w-3.5 fill-current text-green-400" />}
                    </span>
                    <span className="block truncate text-xs text-zinc-300">{stream.label}</span>
                    <span className="mt-0.5 block truncate text-[10px] text-zinc-500">{stream.provider}</span>
                  </button>
                  <a
                    href={stream.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => event.stopPropagation()}
                    title="Baixar / abrir vídeo direto"
                    className="rounded-full p-2 text-zinc-400 hover:bg-white/10 hover:text-white"
                    aria-label={`Abrir link direto ${stream.quality}`}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {activeServer === 'server1' && active && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-zinc-400">
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <History className="h-3.5 w-3.5 shrink-0 text-red-500" />
            Reprodução nativa · <b className="text-zinc-300">{active.provider}</b> · {active.quality}
            {seasonNumber && ` · T${seasonNumber}E${episodeNumber}`}
          </span>
          <div className="flex shrink-0 items-center gap-3">
            {downloadUrl && (
              <a
                href={downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                download
                className="flex items-center gap-1 transition hover:text-white"
              >
                <Download className="h-3 w-3" /> Download direto
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                handledFailureSourceRef.current = null;
                persist();
                const v = videoRef.current;
                if (v) {
                  const resumeAt = v.currentTime;
                  v.addEventListener('loadedmetadata', () => {
                    if (resumeAt > 0) v.currentTime = resumeAt;
                    void v.play().catch(() => undefined);
                  }, { once: true });
                  setStatus('loading');
                  noteActivity();
                  v.load();
                }
              }}
              className="flex items-center gap-1 transition hover:text-white"
            >
              <RotateCcw className="h-3 w-3" /> Recarregar
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
