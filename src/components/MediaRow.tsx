import { memo, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { MediaCard } from './MediaCard';
import { MediaItem } from '../services/api';
import { useScrollReveal } from '../hooks/useScrollReveal';

interface MediaRowProps {
  title: string;
  items: MediaItem[];
}

const MediaRowView: React.FC<MediaRowProps> = ({ title, items }) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const { ref: revealRef, isVisible, motionDirection } = useScrollReveal<HTMLDivElement>();

  const handleScroll = (direction: 'left' | 'right') => {
    if (rowRef.current) {
      const { scrollLeft, clientWidth } = rowRef.current;
      const scrollTo = direction === 'left' ? scrollLeft - clientWidth : scrollLeft + clientWidth;
      rowRef.current.scrollTo({ left: scrollTo, behavior: 'smooth' });
    }
  };

  if (!items || items.length === 0) return null;

  return (
    <div ref={revealRef} data-motion-direction={motionDirection} className={`mb-8 scroll-reveal ${isVisible ? 'is-visible' : ''}`}>
      <h2 className="text-xl font-bold text-white mb-4 px-4 sm:px-6 lg:px-8">
        {title}
      </h2>
      <div className="group relative">
        <button
          type="button"
          onClick={() => handleScroll('left')}
          className="absolute left-0 top-0 bottom-0 z-40 w-12 bg-black/50 opacity-0 transition-opacity hover:bg-black/80 group-hover:opacity-100 flex items-center justify-center focus:outline-none"
          aria-label={`Rolar ${title} para a esquerda`}
        >
          <ChevronLeft className="w-8 h-8 text-white" />
        </button>

        <div
          ref={rowRef}
          className="flex gap-4 overflow-x-auto scrollbar-hide px-4 sm:px-6 lg:px-8 pb-4 pt-2 snap-x"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {items.map((item) => (
            <div key={`${item.media_type}-${item.id}`} className="min-w-[140px] max-w-[140px] sm:min-w-[180px] sm:max-w-[180px] md:min-w-[200px] md:max-w-[200px] flex-none snap-start">
              <MediaCard item={item} />
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => handleScroll('right')}
          className="absolute right-0 top-0 bottom-0 z-40 w-12 bg-black/50 opacity-0 transition-opacity hover:bg-black/80 group-hover:opacity-100 flex items-center justify-center focus:outline-none"
          aria-label={`Rolar ${title} para a direita`}
        >
          <ChevronRight className="w-8 h-8 text-white" />
        </button>
      </div>
    </div>
  );
};

export const MediaRow = memo(MediaRowView);
