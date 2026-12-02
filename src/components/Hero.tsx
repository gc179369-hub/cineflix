import { Link } from 'react-router-dom';
import { Play, Info, Star } from 'lucide-react';
import { MediaItem } from '../services/api';
import { getImageUrl } from '../services/tmdb';
import { useScrollReveal } from '../hooks/useScrollReveal';

export const Hero = ({ item }: { item: MediaItem }) => {
  const { ref, isVisible, motionDirection } = useScrollReveal<HTMLDivElement>();
  const title = item.title || item.name;
  const to = `/details/${item.media_type || 'movie'}/${item.id}`;
  return (
    <div ref={ref} data-motion-direction={motionDirection} className={`relative h-[78vh] min-h-[520px] w-full overflow-hidden scroll-reveal ${isVisible ? 'is-visible' : ''}`}>
      <img src={getImageUrl(item.backdrop_path || item.poster_path, 'original')} alt={title} className="absolute inset-0 w-full h-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/40 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-r from-[#050507]/90 via-transparent to-transparent" />
      <div className="absolute bottom-24 sm:bottom-36 left-0 w-full px-4 sm:px-6 lg:px-8">
        <div className="max-w-xl glass rounded-3xl p-6 sm:p-8 animate-fade-in">
          <span className="inline-flex items-center gap-1 text-xs font-bold text-yellow-400 mb-2">
            <Star className="w-3.5 h-3.5 fill-current" /> {Number(item.vote_average || 0).toFixed(1)} · EM ALTA
          </span>
          <h1 className="text-3xl sm:text-5xl font-black mb-3 leading-tight">{title}</h1>
          <p className="text-zinc-300 text-sm sm:text-base line-clamp-3 mb-6">{item.overview}</p>
          <div className="flex gap-3">
            <Link to={to} className="flex items-center gap-2 bg-white text-black px-6 py-2.5 rounded-full font-bold hover:bg-zinc-200 transition">
              <Play className="w-5 h-5 fill-current" /> Assistir
            </Link>
            <Link to={to} className="flex items-center gap-2 glass-btn px-6 py-2.5 rounded-full font-semibold">
              <Info className="w-5 h-5" /> Detalhes
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
