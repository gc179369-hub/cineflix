import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Hero } from '../components/Hero';
import { MediaRow } from '../components/MediaRow';
import { MediaCard } from '../components/MediaCard';
import { ContinueWatching } from '../components/ContinueWatching';
import { api, MediaItem } from '../services/api';
import { Loader2, Sparkles, Flame, TrendingUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useScrollReveal } from '../hooks/useScrollReveal';

const mediaKey = (item: MediaItem) => `${item.media_type ?? 'movie'}:${item.id}`;

export const Home = () => {
  const { ref: categoryLinksRef, isVisible: categoryLinksVisible, motionDirection: categoryLinksDirection } = useScrollReveal<HTMLDivElement>();
  const { ref: feedTitleRef, isVisible: feedTitleVisible, motionDirection: feedTitleDirection } = useScrollReveal<HTMLHeadingElement>();
  const [rows, setRows] = useState<Record<string, MediaItem[]>>({});
  const [latestMovies, setLatestMovies] = useState<MediaItem[]>([]);
  const [topRated, setTopRated] = useState<MediaItem[]>([]);
  const [feedItems, setFeedItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [feedError, setFeedError] = useState(false);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef(1);
  const loadingMoreRef = useRef(false);
  const hasMoreRef = useRef(true);
  const feedErrorRef = useRef(false);

  const loadNextPage = useCallback(async () => {
    if (loadingMoreRef.current || !hasMoreRef.current || feedErrorRef.current) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    const nextPage = pageRef.current + 1;

    try {
      const nextItems = await api.getTrending(nextPage);
      pageRef.current = nextPage;

      if (nextItems.length === 0) {
        hasMoreRef.current = false;
        setHasMore(false);
        return;
      }

      setFeedItems((previous) => {
        const seen = new Set(previous.map(mediaKey));
        const uniqueItems = nextItems.filter((item) => {
          const key = mediaKey(item);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        return uniqueItems.length ? [...previous, ...uniqueItems] : previous;
      });
    } catch (error) {
      feedErrorRef.current = true;
      setFeedError(true);
      console.error('Erro ao carregar mais títulos na Home:', error);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    Promise.allSettled([
      api.getTrending(),
      api.getPopularMovies(1, 'popular'),
      api.getPopularSeries(1, 'popular'),
      api.getAnimes(1, 'popular'),
      api.getCartoons(1, 'popular'),
      api.getPopularMovies(1, 'latest'),
      api.getPopularMovies(1, 'top_rated'),
    ])
      .then(([t, m, s, a, c, lm, tr]) => {
        const v = (r: PromiseSettledResult<MediaItem[]>) => (r.status === 'fulfilled' ? r.value : []);
        const data = {
          trending: v(t),
          movies: v(m),
          series: v(s),
          animes: v(a),
          cartoons: v(c),
        };
        pageRef.current = data.trending.length > 0 ? 1 : 0;
        hasMoreRef.current = true;
        feedErrorRef.current = false;
        setFeedItems([]);
        setHasMore(true);
        setFeedError(false);
        setRows(data);
        setLatestMovies(v(lm));
        setTopRated(v(tr));
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (loading || !sentinelRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadNextPage();
      },
      { rootMargin: '500px' },
    );

    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [loading, loadNextPage]);

  const trending = rows.trending || [];
  const hero = useMemo(
    () => trending.length ? trending[Math.floor(Math.random() * Math.min(5, trending.length))] : undefined,
    [trending],
  );

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-14 h-14 border-4 border-red-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const retryFeed = () => {
    feedErrorRef.current = false;
    setFeedError(false);
    void loadNextPage();
  };

  return (
    <div className="min-h-screen pb-16">
      {hero && <Hero item={hero} />}

      {/* Atalhos rápidos de categorias com visual Liquid Glass */}
      <div
        ref={categoryLinksRef}
        className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-8 sm:-mt-14 relative z-20 mb-8 scroll-reveal ${categoryLinksVisible ? 'is-visible' : ''}`}
        data-motion-direction={categoryLinksDirection}
      >
        <div className="glass rounded-2xl p-2.5 sm:p-3 flex items-center justify-around gap-2 overflow-x-auto scrollbar-hide text-xs sm:text-sm font-bold">
          <Link
            to="/category/movies"
            className="flex items-center gap-2 px-4 py-2 rounded-xl glass-btn text-white hover:bg-red-600/30 transition shrink-0"
          >
            <Flame className="w-4 h-4 text-red-500" /> Filmes
          </Link>
          <Link
            to="/category/series"
            className="flex items-center gap-2 px-4 py-2 rounded-xl glass-btn text-white hover:bg-red-600/30 transition shrink-0"
          >
            <TrendingUp className="w-4 h-4 text-indigo-400" /> Séries
          </Link>
          <Link
            to="/category/animes"
            className="flex items-center gap-2 px-4 py-2 rounded-xl glass-btn text-white hover:bg-red-600/30 transition shrink-0"
          >
            <Sparkles className="w-4 h-4 text-amber-400" /> Animes (Infinito)
          </Link>
          <Link
            to="/category/cartoons"
            className="flex items-center gap-2 px-4 py-2 rounded-xl glass-btn text-white hover:bg-red-600/30 transition shrink-0"
          >
            🎨 Desenhos
          </Link>
        </div>
      </div>

      <div className="relative z-10 space-y-6">
        <ContinueWatching />

        {/* Lançamentos Recentes */}
        {latestMovies.length > 0 && (
          <MediaRow title="✨ Últimos Lançamentos nos Cinemas" items={latestMovies} />
        )}

        <MediaRow title="🔥 Em Alta Esta Semana" items={trending} />
        <MediaRow title="🎬 Filmes Populares" items={rows.movies || []} />
        <MediaRow title="📺 Séries em Alta" items={rows.series || []} />

        {/* Mais bem avaliados / recomendações */}
        {topRated.length > 0 && (
          <MediaRow title="⭐ Mais Recomendados pelo Público" items={topRated} />
        )}

        <MediaRow title="⚡ Animes Populares" items={rows.animes || []} />
        <MediaRow title="🎨 Desenhos Animados" items={rows.cartoons || []} />

        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4" aria-labelledby="home-feed-title">
          <h2 ref={feedTitleRef} data-motion-direction={feedTitleDirection} id="home-feed-title" className={`text-xl sm:text-2xl font-black text-white mb-5 scroll-reveal ${feedTitleVisible ? 'is-visible' : ''}`}>
            Mais para descobrir
          </h2>

          {feedItems.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
              {feedItems.map((item) => (
                <MediaCard key={mediaKey(item)} item={item} />
              ))}
            </div>
          )}

          <div ref={sentinelRef} className="py-8 flex justify-center items-center" aria-live="polite">
            {loadingMore && (
              <div className="flex items-center gap-2 glass px-4 py-2 rounded-full text-sm text-zinc-300">
                <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                Carregando mais títulos...
              </div>
            )}
            {feedError && (
              <button type="button" onClick={retryFeed} className="glass px-4 py-2 rounded-full text-sm text-zinc-300 hover:text-white">
                Falha ao carregar. Tentar novamente
              </button>
            )}
            {!hasMore && <p className="text-zinc-500 text-xs">Você visualizou todos os títulos disponíveis.</p>}
          </div>
        </section>
      </div>
    </div>
  );
};
