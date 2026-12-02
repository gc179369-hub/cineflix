import { memo } from 'react';
import { Link } from 'react-router-dom';
import { Star, Play } from 'lucide-react';
import { MediaItem } from '../services/api';
import { getImageUrl } from '../services/tmdb';
import { useScrollReveal } from '../hooks/useScrollReveal';

const MediaCardView = ({ item }: { item: MediaItem }) => {
  const { ref, isVisible, motionDirection } = useScrollReveal<HTMLAnchorElement>();
  const title = item.title || item.name;
  const date = item.release_date || item.first_air_date;
  const year = date ? new Date(date).getFullYear() : '';

  return (
    <Link
      ref={ref}
      to={`/details/${item.media_type || 'movie'}/${item.id}`}
      className={`group block scroll-reveal ${isVisible ? 'is-visible' : ''}`}
      data-motion-direction={motionDirection}
      style={{ transitionDelay: `${(Math.abs(Number(item.id) || 0) % 5) * 32}ms` }}
    >
      <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 poster-glow transition-all duration-300 group-hover:scale-105 group-hover:-translate-y-1">
        <img
          src={getImageUrl(item.poster_path)}
          alt={title}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
        <div className="absolute top-2 left-2 glass rounded-full px-2 py-0.5 text-[11px] font-bold flex items-center gap-1 text-yellow-400">
          <Star className="w-3 h-3 fill-current" />{Number(item.vote_average || 0).toFixed(1)}
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition flex flex-col justify-end p-3">
          <div className="glass rounded-full w-11 h-11 flex items-center justify-center mx-auto mb-auto mt-auto"><Play className="w-5 h-5 fill-white" /></div>
          <p className="text-[11px] text-zinc-200 line-clamp-3">{item.overview || 'Sinopse não disponível.'}</p>
        </div>
      </div>
      <h3 className="mt-2 text-sm font-semibold truncate">{title}</h3>
      {year && <p className="text-xs text-zinc-500">{year}</p>}
    </Link>
  );
};

export const MediaCard = memo(MediaCardView);
