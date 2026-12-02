import { Link } from 'react-router-dom';
import { History, Play, X } from 'lucide-react';
import { useWatchHistory } from '../context/WatchHistoryContext';
import { getImageUrl } from '../services/tmdb';
import { formatTime } from '../hooks/useVideoProgress';
import { useScrollReveal } from '../hooks/useScrollReveal';

export const ContinueWatching = () => {
  const { ref, isVisible, motionDirection } = useScrollReveal<HTMLElement>();
  const { getContinueWatching, removeFromHistory } = useWatchHistory();
  const items = getContinueWatching();
  if (!items.length) return null;

  return (
    <section ref={ref} data-motion-direction={motionDirection} className={`mb-4 scroll-reveal ${isVisible ? 'is-visible' : ''}`}>
      <h2 className="text-lg sm:text-xl font-bold mb-3 px-4 sm:px-6 lg:px-8 flex items-center gap-2">
        <History className="w-5 h-5 text-red-500" /> Continuar Assistindo
      </h2>
      <div className="flex gap-4 overflow-x-auto scrollbar-hide px-4 sm:px-6 lg:px-8 pb-4 pt-1">
        {items.map((it) => (
          <Link key={it.id}
            to={it.type === 'movie' ? `/details/movie/${it.tmdbId}` : `/details/tv/${it.tmdbId}?season=${it.seasonNumber}&episode=${it.episodeNumber}`}
            className="group relative w-[260px] sm:w-[300px] shrink-0">
            <div className="relative aspect-video rounded-xl overflow-hidden poster-glow transition-transform group-hover:scale-[1.03]">
              <img src={getImageUrl(it.backdropPath || it.posterPath, 'w500')} alt={it.title} className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
              <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                <div className="glass rounded-full p-4"><Play className="w-7 h-7 fill-white" /></div>
              </div>
              <button onClick={(e) => { e.preventDefault(); removeFromHistory(it.id); }}
                className="absolute top-2 right-2 glass-btn rounded-full p-1.5 opacity-0 group-hover:opacity-100 transition">
                <X className="w-4 h-4" />
              </button>
              <div className="absolute bottom-3 left-3 right-3">
                <p className="font-semibold text-sm truncate">{it.title}</p>
                <p className="text-xs text-zinc-300">
                  {it.type === 'tv' && `T${it.seasonNumber}:E${it.episodeNumber} · `}
                  {formatTime(it.progress)} de {formatTime(it.duration)}
                </p>
              </div>
              <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
                <div className="h-full bg-red-600" style={{ width: `${Math.max(it.percentage, 2)}%` }} />
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
};
