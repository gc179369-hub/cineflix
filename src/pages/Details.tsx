import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { ArrowLeft, Star, Calendar, Clock, Play, RotateCcw, History, Sparkles } from 'lucide-react';
import { api, MediaItem } from '../services/api';
import { getImageUrl } from '../services/tmdb';
import { MediaCard } from '../components/MediaCard';
import { NativePlayer } from '../components/NativePlayer';
import { findDirectStreams, DirectStream } from '../services/streamService';
import { useWatchHistory } from '../context/WatchHistoryContext';
import { formatTime } from '../hooks/useVideoProgress';
import { useScrollReveal } from '../hooks/useScrollReveal';

export const Details = () => {
  const { type, id } = useParams<{ type: 'movie' | 'tv'; id: string }>();
  const [searchParams] = useSearchParams();
  const { saveProgress, getItem, getLastForTitle } = useWatchHistory();

  const [details, setDetails] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [season, setSeason] = useState<number>(1);
  const [episode, setEpisode] = useState<number>(1);
  const [episodes, setEpisodes] = useState<any[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [episodesError, setEpisodesError] = useState<string | null>(null);

  const [streams, setStreams] = useState<DirectStream[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchNonce, setSearchNonce] = useState(0);
  const automaticRetryKeyRef = useRef('');
  const automaticRetryUsedRef = useRef(false);

  const [recommendations, setRecommendations] = useState<MediaItem[]>([]);
  const [recommendationsLoading, setRecommendationsLoading] = useState(false);
  const [showResume, setShowResume] = useState(true);

  const tmdbId = Number(id);
  const retrySearchOnce = useCallback((): boolean => {
    const attemptKey = `${type ?? ''}:${tmdbId}:${season}:${episode}`;
    if (automaticRetryKeyRef.current !== attemptKey) {
      automaticRetryKeyRef.current = attemptKey;
      automaticRetryUsedRef.current = false;
    }
    if (automaticRetryUsedRef.current) return false;
    automaticRetryUsedRef.current = true;
    setSearchError(null);
    setSearchNonce((nonce) => nonce + 1);
    return true;
  }, [episode, season, tmdbId, type]);

  const { ref: detailsRevealRef, isVisible: detailsVisible, motionDirection: detailsDirection } = useScrollReveal<HTMLDivElement>();

  const mergeSourcesStable = (current: DirectStream[], incoming: DirectStream[]) => {
    const knownUrls = new Set(current.map((source) => source.url));
    return [...current, ...incoming.filter((source) => !knownUrls.has(source.url))];
  };

  // 1) Detalhes do catálogo TMDb + recomendações
  useEffect(() => {
    if (!id || !type) return;
    setLoading(true);
    setDetails(null);
    setRecommendations([]);
    setRecommendationsLoading(true);
    setStreams([]);
    setShowResume(true);

    let cancelled = false;
    api.getDetails(id, type)
      .then((data) => {
        if (cancelled) return;
        setDetails(data);
        if (type === 'tv') {
          const seasonParam = searchParams.get('season');
          const episodeParam = searchParams.get('episode');
          const sp = seasonParam === null ? undefined : Number(seasonParam);
          const ep = episodeParam === null ? undefined : Number(episodeParam);
          const last = getLastForTitle(tmdbId, 'tv');
          const first = data.seasons?.find((s: any) => s.season_number > 0) ?? data.seasons?.[0];
          setSeason((sp !== undefined && Number.isFinite(sp) ? sp : undefined) ?? last?.seasonNumber ?? first?.season_number ?? 1);
          setEpisode((ep !== undefined && Number.isFinite(ep) ? ep : undefined) ?? last?.episodeNumber ?? first?.episode_number ?? 1);
        }
      })
      .catch(() => {
        if (!cancelled) setDetails(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    window.scrollTo(0, 0);
    return () => { cancelled = true; };
  }, [id, type]);

  // 2) Episódios da temporada
  useEffect(() => {
    if (type !== 'tv' || !id || !Number.isFinite(season)) return;
    let cancelled = false;
    setEpisodes([]);
    setEpisodesLoading(true);
    setEpisodesError(null);
    api.getSeasonEpisodes(id, season)
      .then((items) => {
        if (cancelled) return;
        const nextEpisodes = Array.isArray(items) ? items : [];
        setEpisodes(nextEpisodes);
        if (nextEpisodes.length && !nextEpisodes.some((item) => item.episode_number === episode)) {
          setEpisode(nextEpisodes[0].episode_number);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setEpisodes([]);
        setEpisodesError('Não foi possível carregar os episódios desta temporada. Tente novamente.');
      })
      .finally(() => {
        if (!cancelled) setEpisodesLoading(false);
      });
    return () => { cancelled = true; };
  }, [id, type, season]);

  // As recomendações aguardam o título real; IDs importados de outras APIs podem
  // não ser IDs TMDb, então api.ts também usa o nome/franquia como fallback.
  useEffect(() => {
    if (!id || !type || !details) return;
    let cancelled = false;
    setRecommendationsLoading(true);
    api.getRecommendations(id, type, details.title || details.name || '')
      .then((items) => {
        if (!cancelled) setRecommendations(items.filter((item) => item.id !== tmdbId).slice(0, 12));
      })
      .catch(() => {
        if (!cancelled) setRecommendations([]);
      })
      .finally(() => {
        if (!cancelled) setRecommendationsLoading(false);
      });
    return () => { cancelled = true; };
  }, [id, type, details?.title, details?.name, tmdbId]);

  // 3) Busca fontes TMDb imediatamente e acrescenta os resultados IMDb/provedores conforme chegam.
  useEffect(() => {
    if (!id || !type || loading) return;
    let cancelled = false;
    const searchController = new AbortController();
    setSearching(true);
    setSearchError(null);
    setStreams([]);

    findDirectStreams({ tmdbId, type, season, episode }, searchController.signal, (partial) => {
      if (cancelled) return;
      setSearchError(null);
      setStreams((current) => mergeSourcesStable(current, partial));
      setSearching(false);
    })
      .then(({ streams: found }) => {
        if (cancelled) return;
        setStreams((current) => mergeSourcesStable(current, found));
        if (found.length === 0 && !retrySearchOnce()) {
          setSearchError('Nenhum link direto encontrado para este título agora.');
        }
      })
      .catch(() => {
        if (!cancelled && !retrySearchOnce()) {
          setSearchError('Falha ao consultar as rotas de reprodução.');
        }
      })
      .finally(() => !cancelled && setSearching(false));

    return () => {
      cancelled = true;
      searchController.abort();
    };
  }, [tmdbId, type, season, episode, loading, searchNonce, retrySearchOnce]);

  const saved = getItem(tmdbId, type!, season, episode);
  const startAt = saved && saved.percentage < 95 ? saved.progress : 0;
  const epData = episodes.find((e) => e.episode_number === episode);
  const fallbackDuration =
    ((type === 'movie' ? details?.runtime : epData?.runtime || details?.episode_run_time?.[0]) ||
      (type === 'movie' ? 110 : 45)) * 60;

  const onSave = useCallback(
    (progress: number, duration: number) => {
      if (!details) return;
      saveProgress({
        tmdbId,
        type: type!,
        title: details.title || details.name,
        posterPath: details.poster_path,
        backdropPath: details.backdrop_path,
        seasonNumber: type === 'tv' ? season : undefined,
        episodeNumber: type === 'tv' ? episode : undefined,
        episodeTitle: type === 'tv' ? epData?.name || `Episódio ${episode}` : undefined,
        progress,
        duration,
      });
    },
    [details, tmdbId, type, season, episode, epData, saveProgress]
  );

  if (loading || !details) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-14 h-14 border-4 border-red-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const title = details.title || details.name;
  const date = details.release_date || details.first_air_date;
  const year = date ? new Date(date).getFullYear() : '';
  const runtime = details.runtime || details.episode_run_time?.[0];
  const availableSeasons = (details.seasons || []).filter((item: any) => Number(item.season_number) >= 0);

  return (
    <div className="min-h-screen pt-20 pb-12 relative">
      {/* Fundo desfocado */}
      <div className="fixed inset-0 -z-10 pointer-events-none">
        <img
          src={getImageUrl(details.backdrop_path || details.poster_path, 'original')}
          className="w-full h-full object-cover opacity-20 blur-3xl scale-110"
          alt=""
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/85 to-[#050507]" />
      </div>

      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <Link
          to="/"
          className="inline-flex items-center gap-2 glass-btn rounded-full px-4 py-2 text-sm text-zinc-200 mb-4 hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4" /> Voltar
        </Link>

        {/* O vídeo fica fora de ancestrais com transform/filter: alguns browsers móveis deixam a camada de vídeo preta quando ela é composta por CSS. */}
        <NativePlayer
          title={title}
          poster={getImageUrl(details.backdrop_path || details.poster_path, 'w780')}
          tmdbId={tmdbId}
          mediaType={type!}
          streams={streams}
          loading={searching}
          loadError={searchError}
          seasonNumber={type === 'tv' ? season : undefined}
          episodeNumber={type === 'tv' ? episode : undefined}
          startAt={startAt}
          fallbackDuration={fallbackDuration}
          onSaveProgress={onSave}
          onRetrySearch={() => setSearchNonce((n) => n + 1)}
          onAutoRetrySearch={retrySearchOnce}
        />

        {/* AVISO DE RETOMADA */}
        {startAt > 30 && showResume && (
          <div className="mt-3 glass rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border border-red-500/20 animate-fade-in">
            <p className="text-sm text-zinc-200 flex items-center gap-2">
              <History className="w-4 h-4 text-red-500" />
              Você parou em <b className="text-white">{formatTime(startAt)}</b>
              {type === 'tv' && <span className="text-zinc-400">· T{season}E{episode}</span>}
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => {
                  const video = document.getElementById('cineflix-native-video') as HTMLVideoElement | null;
                  if (!video || searching || streams.length === 0) return;
                  setShowResume(false);
                  // O toque explícito do usuário é a janela confiável para
                  // remover mute imposto pelo autoplay em browsers móveis.
                  video.defaultMuted = false;
                  video.removeAttribute('muted');
                  video.muted = false;
                  if (video.volume <= 0) video.volume = 1;
                  void video.play().catch(() => undefined);
                }}
                disabled={searching || streams.length === 0}
                title={searching || streams.length === 0 ? 'Aguardando o link de reprodução' : 'Continuar assistindo com som'}
                className="bg-red-600 hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50 rounded-full px-4 py-1.5 text-sm font-semibold flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" /> {searching ? 'Aguardando fonte…' : streams.length === 0 ? 'Fonte indisponível' : 'Continuar assistindo'}
              </button>
              <button
                onClick={() => {
                  onSave(0, fallbackDuration);
                  setShowResume(false);
                  setSearchNonce((n) => n + 1);
                }}
                className="glass-btn rounded-full px-4 py-1.5 text-sm text-zinc-300 hover:text-white flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Do início
              </button>
            </div>
          </div>
        )}

        {type === 'tv' && (
          <section id="tv-season-selector" className="mt-5 glass rounded-3xl p-4 sm:p-5" aria-labelledby="tv-season-heading">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 id="tv-season-heading" className="text-lg sm:text-xl font-black">Temporadas e episódios</h2>
                <p className="text-xs text-zinc-400 mt-1">Escolha uma temporada e toque no episódio para reproduzir.</p>
              </div>
              <span className="rounded-full bg-red-600/15 border border-red-500/30 px-3 py-1 text-xs font-semibold text-red-200">
                T{season} · E{episode}
              </span>
            </div>

            {availableSeasons.length > 0 ? (
              <div className="flex gap-2 overflow-x-auto scrollbar-hide pb-2" aria-label="Temporadas">
                {availableSeasons.map((item: any) => {
                  const seasonNumber = Number(item.season_number);
                  const active = season === seasonNumber;
                  const label = seasonNumber === 0 ? 'Especiais' : item.name || `Temporada ${seasonNumber}`;
                  return (
                    <button
                      key={item.id ?? seasonNumber}
                      type="button"
                      aria-pressed={active}
                      aria-label={`Selecionar ${label}`}
                      onClick={() => {
                        setSeason(seasonNumber);
                        setEpisode(1);
                        setShowResume(true);
                      }}
                      className={`shrink-0 px-4 py-2 rounded-full text-sm font-semibold transition ${
                        active ? 'bg-red-600 shadow-lg shadow-red-950/30' : 'glass-btn text-zinc-200 hover:bg-white/10'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-zinc-400" role="status">Não foi possível localizar as temporadas deste título.</p>
            )}

            <div className="mt-4" aria-live="polite">
              {episodesLoading ? (
                <p className="text-sm text-zinc-400 py-3">Carregando episódios da temporada {season}…</p>
              ) : episodesError ? (
                <p className="text-sm text-red-300 py-3">{episodesError}</p>
              ) : episodes.length === 0 ? (
                <p className="text-sm text-zinc-400 py-3">Nenhum episódio disponível nesta temporada.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {episodes.map((ep) => {
                    const h = getItem(tmdbId, 'tv', season, ep.episode_number);
                    const active = episode === ep.episode_number;
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        aria-pressed={active}
                        aria-label={`Reproduzir temporada ${season}, episódio ${ep.episode_number}: ${ep.name || ''}`}
                        onClick={() => {
                          setEpisode(ep.episode_number);
                          setShowResume(true);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className={`flex gap-3 p-2.5 rounded-2xl text-left transition ${
                          active ? 'bg-red-600/25 ring-1 ring-red-500' : 'glass-btn hover:bg-white/10'
                        }`}
                      >
                        <div className="relative w-28 aspect-video shrink-0 rounded-xl overflow-hidden bg-zinc-800">
                          {ep.still_path ? (
                            <img src={getImageUrl(ep.still_path)} className="w-full h-full object-cover" loading="lazy" alt="" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-zinc-600">
                              <Play className="w-6 h-6" />
                            </div>
                          )}
                          {h && (
                            <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
                              <div className="h-full bg-red-600" style={{ width: `${h.percentage}%` }} />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold truncate">{ep.episode_number}. {ep.name}</p>
                          <p className="text-xs text-zinc-400 line-clamp-2 mt-1">{ep.overview || 'Sinopse não disponível.'}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {/* RECOMENDAÇÕES logo após o player, para descoberta sem rolar toda a lista de episódios. */}
        <div className="mt-6">
          <div className="flex items-center gap-2 mb-4">
            <Sparkles className="w-5 h-5 text-red-500" />
            <h2 className="text-xl sm:text-2xl font-black">Quem assistiu também gostou</h2>
          </div>
          {recommendations.length > 0 ? (
            <div className="flex gap-3.5 overflow-x-auto scrollbar-hide snap-x snap-mandatory pb-3 sm:gap-4">
              {recommendations.map((rec) => (
                <div key={`${rec.media_type}-${rec.id}`} className="w-[38vw] max-w-[170px] shrink-0 snap-start sm:w-[22%] lg:w-[16%]">
                  <MediaCard item={rec} />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-zinc-400" role="status" aria-live="polite">
              {recommendationsLoading ? 'Buscando títulos relacionados…' : 'Não encontramos outros títulos relacionados agora.'}
            </p>
          )}
        </div>

        {/* INFORMAÇÕES */}
        <div ref={detailsRevealRef} data-motion-direction={detailsDirection} className={`mt-8 grid grid-cols-1 md:grid-cols-[240px_1fr] gap-8 scroll-reveal ${detailsVisible ? 'is-visible' : ''}`}>
          <img
            src={getImageUrl(details.poster_path)}
            alt={title}
            className="hidden md:block w-full rounded-2xl poster-glow object-cover"
          />
          <div className="glass rounded-3xl p-5 sm:p-7">
            <h1 className="text-3xl sm:text-4xl font-black mb-3">{title}</h1>
            <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-300 mb-5">
              <span className="flex items-center gap-1 text-yellow-400 font-semibold">
                <Star className="w-4 h-4 fill-current" />
                {Number(details.vote_average || 0).toFixed(1)}
              </span>
              {year && (
                <span className="flex items-center gap-1">
                  <Calendar className="w-4 h-4" />
                  {year}
                </span>
              )}
              {runtime && (
                <span className="flex items-center gap-1">
                  <Clock className="w-4 h-4" />
                  {runtime} min
                </span>
              )}
              {details.genres?.map((g: any) => (
                <span key={g.id} className="glass-btn rounded-full px-3 py-0.5 text-xs">
                  {g.name}
                </span>
              ))}
            </div>
            <p className="text-zinc-300 leading-relaxed text-sm sm:text-base">
              {details.overview || 'Sinopse não disponível em português.'}
            </p>

          </div>
        </div>

      </div>
    </div>
  );
};
