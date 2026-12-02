import { useEffect, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { ArrowDown } from 'lucide-react';
import { WatchHistoryProvider } from './context/WatchHistoryContext';
import { ProfileProvider, useProfile } from './context/ProfileContext';
import { useWatchHistory } from './context/WatchHistoryContext';
import { Navbar } from './components/Navbar';
import { Home } from './pages/Home';
import { Details } from './pages/Details';
import { Search } from './pages/Search';
import { Category } from './pages/Category';
import { ProfileSelection } from './pages/ProfileSelection';
import { runApiHealthCheck } from './services/newApi';

const PULL_TRIGGER = 72;
const MAX_PULL_DISTANCE = 112;

type TouchOrigin = { x: number; y: number };

function PullToRefresh() {
  const indicatorRef = useRef<HTMLDivElement>(null);
  const touchOriginRef = useRef<TouchOrigin | null>(null);
  const pullDistanceRef = useRef(0);
  const pendingDistanceRef = useRef(0);
  const refreshingRef = useRef(false);
  const visualFrameRef = useRef<number | null>(null);
  const reloadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const scheduleVisualUpdate = (distance: number) => {
      pendingDistanceRef.current = distance;
      if (visualFrameRef.current !== null) return;

      visualFrameRef.current = window.requestAnimationFrame(() => {
        visualFrameRef.current = null;
        const currentDistance = pendingDistanceRef.current;
        const progress = Math.min(1, currentDistance / PULL_TRIGGER);
        const visible = refreshingRef.current || currentDistance > 4;
        const yOffset = currentDistance === 0 ? -56 : Math.min(18, currentDistance - 48);
        const indicator = indicatorRef.current;
        if (!indicator) return;

        indicator.style.opacity = visible ? String(Math.min(1, progress * 2 + 0.12)) : '0';
        indicator.style.transform = `translate(-50%, ${yOffset}px) scale(${0.84 + progress * 0.16})`;
        indicator.setAttribute('aria-hidden', String(!visible));
        const arrow = indicator.querySelector<HTMLElement>('[data-pull-arrow]');
        if (arrow) {
          arrow.style.transform = `rotate(${progress >= 1 ? 180 : 0}deg)`;
          arrow.classList.toggle('animate-spin', refreshingRef.current);
        }
        const status = indicator.querySelector<HTMLElement>('[data-pull-status]');
        if (status) {
          status.textContent = refreshingRef.current
            ? 'Atualizando a página'
            : progress >= 1 ? 'Solte para atualizar' : 'Puxe para atualizar';
        }
      });
    };

    const resetPull = () => {
      touchOriginRef.current = null;
      pullDistanceRef.current = 0;
      if (!refreshingRef.current) scheduleVisualUpdate(0);
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (refreshingRef.current) return;
      if (event.touches.length !== 1) {
        resetPull();
        return;
      }
      const target = event.target;
      if (target instanceof Element && target.closest('button, input, select, textarea, video, iframe, [data-no-pull-refresh]')) {
        resetPull();
        return;
      }
      const atPageTop = window.scrollY <= 1 && document.documentElement.scrollTop <= 1;
      if (!atPageTop) {
        resetPull();
        return;
      }
      touchOriginRef.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      pullDistanceRef.current = 0;
      scheduleVisualUpdate(0);
    };

    const handleTouchMove = (event: TouchEvent) => {
      const origin = touchOriginRef.current;
      if (!origin || event.touches.length !== 1) return;
      if (window.scrollY > 1 || document.documentElement.scrollTop > 1) {
        resetPull();
        return;
      }

      const touch = event.touches[0];
      const deltaY = touch.clientY - origin.y;
      const deltaX = touch.clientX - origin.x;
      if (deltaY <= 0) return;
      if (Math.abs(deltaX) > Math.abs(deltaY) * 1.15) {
        resetPull();
        return;
      }
      if (deltaY > 8 && event.cancelable) event.preventDefault();

      const distance = Math.min(MAX_PULL_DISTANCE, deltaY * 0.75);
      pullDistanceRef.current = distance;
      scheduleVisualUpdate(distance);
    };

    const handleTouchEnd = () => {
      if (!touchOriginRef.current) return;
      touchOriginRef.current = null;
      if (pullDistanceRef.current >= PULL_TRIGGER) {
        refreshingRef.current = true;
        pullDistanceRef.current = PULL_TRIGGER;
        scheduleVisualUpdate(PULL_TRIGGER);
        reloadTimerRef.current = window.setTimeout(() => window.location.reload(), 240);
      } else {
        pullDistanceRef.current = 0;
        scheduleVisualUpdate(0);
      }
    };

    const handleTouchCancel = () => resetPull();
    const passive = { passive: true } as AddEventListenerOptions;
    const active = { passive: false } as AddEventListenerOptions;

    document.addEventListener('touchstart', handleTouchStart, passive);
    document.addEventListener('touchmove', handleTouchMove, active);
    document.addEventListener('touchend', handleTouchEnd, passive);
    document.addEventListener('touchcancel', handleTouchCancel, passive);

    return () => {
      document.removeEventListener('touchstart', handleTouchStart, passive);
      document.removeEventListener('touchmove', handleTouchMove, active);
      document.removeEventListener('touchend', handleTouchEnd, passive);
      document.removeEventListener('touchcancel', handleTouchCancel, passive);
      if (visualFrameRef.current !== null) window.cancelAnimationFrame(visualFrameRef.current);
      if (reloadTimerRef.current !== null) window.clearTimeout(reloadTimerRef.current);
    };
  }, []);

  return (
    <div
      ref={indicatorRef}
      className="pull-refresh-indicator fixed left-1/2 top-0 z-[100] pointer-events-none"
      style={{ opacity: 0, transform: 'translate(-50%, -56px) scale(0.84)' }}
      role="status"
      aria-live="polite"
      aria-hidden="true"
    >
      <span className="glass flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-red-400 shadow-2xl">
        <ArrowDown data-pull-arrow="true" className="h-5 w-5 transition-transform duration-150" />
      </span>
      <span data-pull-status="true" className="sr-only">
        Puxe para atualizar
      </span>
    </div>
  );
}

function ProfileAwareApp() {
  const { activeProfile, returnToProfileSelection } = useProfile();
  const { historyStatus, historyLoadError, syncError, retryHistoryLoad } = useWatchHistory();
  const navigate = useNavigate();
  const location = useLocation();

  if (!activeProfile) return <ProfileSelection />;

  if (historyStatus === 'loading') {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 text-center">
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-red-600 border-t-transparent" />
        <p className="text-sm text-zinc-300">Carregando o histórico de {activeProfile.name}…</p>
      </div>
    );
  }

  if (historyStatus === 'error') {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center px-5">
        <section className="glass-strong w-full max-w-md rounded-3xl p-7 text-center">
          <h1 className="text-xl font-bold">Não foi possível sincronizar</h1>
          <p className="mt-3 text-sm leading-relaxed text-zinc-300">{historyLoadError || 'O histórico global deste perfil está temporariamente indisponível.'} Nenhum dado foi salvo localmente.</p>
          <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
            <button type="button" onClick={retryHistoryLoad} className="rounded-full bg-red-600 px-5 py-2.5 text-sm font-semibold hover:bg-red-500">Tentar novamente</button>
            <button type="button" onClick={() => { returnToProfileSelection(); navigate('/', { replace: true }); }} className="glass-btn rounded-full px-5 py-2.5 text-sm text-zinc-200 hover:text-white">Trocar de Perfil</button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="min-h-screen text-white font-sans selection:bg-red-600/30">
      <Navbar />
      <PullToRefresh />
      {syncError && (
        <div role="status" className="fixed left-1/2 top-[4.75rem] z-40 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 rounded-2xl border border-amber-400/20 bg-[#17130d]/95 px-4 py-3 text-center text-xs text-amber-100 shadow-xl backdrop-blur-xl">
          Histórico local: {syncError}
        </div>
      )}
      <main>
        <div key={location.pathname} className={location.pathname.startsWith('/details/') ? undefined : 'site-page-enter'}>
          <Routes location={location}>
            <Route path="/" element={<Home />} />
            <Route path="/details/:type/:id" element={<Details />} />
            <Route path="/search" element={<Search />} />
            <Route path="/category/:id" element={<Category />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </div>
      </main>
      <footer className="mt-12 border-t border-white/5 py-8">
        <div className="mx-auto max-w-7xl px-4 text-center text-sm text-zinc-500">
          <p>CINEFLIX · Filmes, Séries, Animes e Desenhos</p>
        </div>
      </footer>
    </div>
  );
}

function App() {
  useEffect(() => {
    // A validação de serviços externos é diagnóstica e não deve bloquear a interface.
    void runApiHealthCheck().catch((error: unknown) => {
      console.warn('[CineFlix] Não foi possível validar o catálogo externo.', error);
    });
  }, []);

  return (
    <Router>
      <ProfileProvider>
        <WatchHistoryProvider>
          <ProfileAwareApp />
        </WatchHistoryProvider>
      </ProfileProvider>
    </Router>
  );
}

export default App;
