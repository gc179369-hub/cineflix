import { useEffect, useState, useRef, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { api, MediaItem } from '../services/api';
import { MediaCard } from '../components/MediaCard';
import { Sparkles, TrendingUp, Flame, Loader2 } from 'lucide-react';
import { useScrollReveal } from '../hooks/useScrollReveal';

type SortOption = 'popular' | 'latest' | 'top_rated';

export const Category = () => {
  const { id } = useParams<{ id: string }>();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [sort, setSort] = useState<SortOption>('popular');

  const sentinelRef = useRef<HTMLDivElement>(null);
  const { ref: headerRef, isVisible: headerVisible, motionDirection: headerDirection } = useScrollReveal<HTMLDivElement>();

  const getMeta = () => {
    switch (id) {
      case 'movies':
        return { title: 'Filmes', desc: 'Os maiores sucessos do cinema, lançamentos e clássicos.' };
      case 'series':
        return { title: 'Séries', desc: 'Maratone temporadas completas das suas séries favoritas.' };
      case 'animes':
        return { title: 'Animes', desc: 'As melhores animações japonesas, lançamentos da temporada e clássicos.' };
      case 'cartoons':
        return { title: 'Desenhos Animados', desc: 'Animações para toda a família e cartoons nostálgicos.' };
      default:
        return { title: 'Catálogo', desc: 'Explore todos os títulos disponíveis.' };
    }
  };

  const fetchItems = useCallback(
    async (pageNum: number, sortOption: SortOption, reset = false) => {
      try {
        if (pageNum === 1) setLoading(true);
        else setLoadingMore(true);

        let data: MediaItem[] = [];
        switch (id) {
          case 'movies':
            data = await api.getPopularMovies(pageNum, sortOption);
            break;
          case 'series':
            data = await api.getPopularSeries(pageNum, sortOption);
            break;
          case 'animes':
            data = await api.getAnimes(pageNum, sortOption);
            break;
          case 'cartoons':
            data = await api.getCartoons(pageNum, sortOption);
            break;
          default:
            data = await api.getTrending(pageNum);
        }

        if (reset) {
          setItems(data);
        } else {
          setItems((prev) => {
            const seen = new Set(prev.map((i) => i.id));
            const newOnes = data.filter((i) => !seen.has(i.id));
            return [...prev, ...newOnes];
          });
        }

        if (!data || data.length === 0) setHasMore(false);
      } catch (err) {
        console.error('Erro ao carregar categoria:', err);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [id]
  );

  // Reinicia ao mudar de categoria ou de ordenação
  useEffect(() => {
    setPage(1);
    setHasMore(true);
    fetchItems(1, sort, true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [id, sort, fetchItems]);

  // Observer de Rolagem Infinita
  useEffect(() => {
    if (!sentinelRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        if (first.isIntersecting && !loading && !loadingMore && hasMore) {
          setPage((prev) => {
            const next = prev + 1;
            fetchItems(next, sort, false);
            return next;
          });
        }
      },
      { rootMargin: '400px' }
    );

    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [loading, loadingMore, hasMore, sort, fetchItems]);

  const meta = getMeta();

  return (
    <div className="min-h-screen pt-24 pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Cabeçalho Liquid Glass com filtros */}
        <div ref={headerRef} data-motion-direction={headerDirection} className={`glass rounded-3xl p-6 sm:p-8 mb-8 scroll-reveal ${headerVisible ? 'is-visible' : ''}`}>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <span className="text-xs uppercase font-extrabold tracking-wider text-red-500">
                Catálogo CineFlix
              </span>
              <h1 className="text-3xl sm:text-4xl font-black text-white mt-1">
                {meta.title}
              </h1>
              <p className="text-zinc-400 text-sm mt-1 max-w-xl">{meta.desc}</p>
            </div>

            {/* Abas de ordenação: Em Alta, Lançamentos, Mais Bem Avaliados */}
            <div className="flex items-center gap-1.5 p-1 glass-strong rounded-full self-start md:self-auto flex-wrap">
              <button
                onClick={() => setSort('popular')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                  sort === 'popular' ? 'bg-red-600 text-white shadow-lg' : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Flame className="w-3.5 h-3.5" /> Em Alta
              </button>
              <button
                onClick={() => setSort('latest')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                  sort === 'latest' ? 'bg-red-600 text-white shadow-lg' : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" /> Lançamentos
              </button>
              <button
                onClick={() => setSort('top_rated')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                  sort === 'top_rated' ? 'bg-red-600 text-white shadow-lg' : 'text-zinc-300 hover:text-white'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" /> Mais Recomendados
              </button>
            </div>
          </div>
        </div>

        {/* Grade de títulos */}
        {loading ? (
          <div className="flex justify-center items-center py-24">
            <div className="w-12 h-12 border-4 border-red-600 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : items.length > 0 ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
              {items.map((item, idx) => (
                <MediaCard key={`${item.id}-${idx}`} item={item} />
              ))}
            </div>

            {/* Sentinela de Rolagem Infinita */}
            <div ref={sentinelRef} className="py-8 flex justify-center items-center">
              {loadingMore && (
                <div className="flex items-center gap-2 glass px-4 py-2 rounded-full text-sm text-zinc-300">
                  <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                  Carregando mais títulos...
                </div>
              )}
              {!hasMore && (
                <p className="text-zinc-500 text-xs">Você visualizou todos os títulos disponíveis desta categoria.</p>
              )}
            </div>
          </>
        ) : (
          <div className="text-center py-20 glass rounded-2xl">
            <p className="text-zinc-400 text-base">Nenhum título encontrado.</p>
          </div>
        )}
      </div>
    </div>
  );
};
