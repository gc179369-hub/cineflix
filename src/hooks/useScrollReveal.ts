import { useEffect, useRef, useState } from 'react';

type RevealDirection = 'up' | 'down';
type RevealCallback = (isVisible: boolean, hiddenDirection: RevealDirection) => void;

const revealCallbacks = new Map<Element, RevealCallback>();
let sharedObserver: IntersectionObserver | null = null;
let lastKnownScrollY = 0;

function getSharedObserver() {
  if (!sharedObserver) {
    lastKnownScrollY = typeof window === 'undefined' ? 0 : window.scrollY;
    sharedObserver = new IntersectionObserver(
      (entries) => {
        const currentScrollY = window.scrollY;
        const scrollDirection: RevealDirection = currentScrollY >= lastKnownScrollY ? 'down' : 'up';
        lastKnownScrollY = currentScrollY;

        entries.forEach((entry) => {
          const reveal = revealCallbacks.get(entry.target);
          if (!reveal) return;

          const rootTop = entry.rootBounds?.top ?? 0;
          const rootBottom = entry.rootBounds?.bottom ?? window.innerHeight;
          const hiddenDirection: RevealDirection = entry.isIntersecting
            ? scrollDirection
            : entry.boundingClientRect.bottom <= rootTop
              ? 'up'
              : entry.boundingClientRect.top >= rootBottom
                ? 'down'
                : scrollDirection === 'down' ? 'up' : 'down';
          reveal(entry.isIntersecting, hiddenDirection);
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -7% 0px' },
    );
  }
  return sharedObserver;
}

export function useScrollReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [motionDirection, setMotionDirection] = useState<RevealDirection>('down');

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = getSharedObserver();
    revealCallbacks.set(element, (visible, direction) => {
      setMotionDirection(direction);
      setIsVisible(visible);
    });
    observer.observe(element);

    return () => {
      revealCallbacks.delete(element);
      observer.unobserve(element);
    };
  }, []);

  return { ref, isVisible, motionDirection };
}
