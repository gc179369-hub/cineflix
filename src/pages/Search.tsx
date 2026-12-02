import { useEffect, useState, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, MediaItem } from '../services/api';
import { MediaCard } from '../components/MediaCard';
import { Search as SearchIcon, Loader2 } from 'lucide-react';
import { useScrollReveal } from '../hooks/useScrollReveal';

export const Search = () => {
  const [searchParams] = useSearchParams();
  const query = searchParams.get('q') || '';
  const [results, setResults] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const { ref: headerRef, isVisible: headerVisible, motionDirection: headerDirection } = useScrollReveal<HTMLDivElement>();

  const fetchResults = useCallback(async (q: string, pageNum: number, reset = false) => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    try {
      if (pageNum === 1) setLoading(true);
      else setLoadingMore(true);

      const data = await api.search(q, pageNum);

      if (reset) {
        setResults(data);
      } else {
        setResults((prev) => {
          const seen = new Set(prev.map((i) => i.id));
          const newOnes = data.filter((i) => !seen.has(i.id));
          return [...prev, ...newOnes];
        });
      }

      if (!data || data.length === 0) setHasMore(false);
    } catch (error) {
      console.error('Error searching:', error);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    setPage(1);
    setHasMore(true);
    fetchResults(query, 1, true);
  }, [query, fetchResults]);

  // Rolagem infinita na busca também
  useEffect(() => {
    if (!sentinelRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        if (first.isIntersecting && !loading && !loadingMore && hasMore && query.trim()) {
          setPage((prev) => {
            const next = prev + 1;
            fetchResults(query, next, false);
            return next;
          });
        }
      },
      { rootMargin: '400px' }
    );

    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [loading, loadingMore, hasMore, query, fetchResults]);

  return (
    <div className="min-h-screen pt-24 pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div ref={headerRef} data-motion-direction={headerDirection} className={`glass rounded-3xl p-6 sm:p-8 mb-8 flex items-center gap-4 scroll-reveal ${headerVisible ? 'is-visible' : ''}`}>
          <div className="glass-btn p-3 rounded-2xl text-red-500">
            <SearchIcon className="w-8 h-8" />
          </div>
          <div>
            <span className="text-xs uppercase font-extrabold tracking-wider text-red-500">
              Busca em tempo real
            </span>
            <h1 className="text-2xl sm:text-3xl font-black text-white mt-0.5">
              Resultados para "{query}"
            </h1>
            <p className="text-zinc-400 text-xs mt-1">
              {results.length > 0 ? `${results.length} títulos encontrados` : 'Digite algo para buscar'}
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center items-center py-24">
            <div className="w-12 h-12 border-4 border-red-600 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : results.length > 0 ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
              {results.map((item, idx) => (
                <MediaCard key={`${item.id}-${idx}`} item={item} />
              ))}
            </div>

            <div ref={sentinelRef} className="py-8 flex justify-center items-center">
              {loadingMore && (
                <div className="flex items-center gap-2 glass px-4 py-2 rounded-full text-sm text-zinc-300">
                  <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                  Carregando mais resultados...
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="text-center py-20 glass rounded-2xl">
            <p className="text-zinc-400 text-base">Nenhum resultado encontrado para sua busca.</p>
          </div>
        )}
      </div>
    </div>
  );
};
