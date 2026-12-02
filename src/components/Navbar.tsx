import { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Search, Menu, X, PlaySquare, ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import { ProfileAvatar } from './ProfileAvatar';
import { useProfile } from '../context/ProfileContext';

export const Navbar = () => {
  const [isScrolled, setIsScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [q, setQ] = useState('');
  const location = useLocation();
  const navigate = useNavigate();
  const { activeProfile, returnToProfileSelection } = useProfile();

  useEffect(() => {
    const onScroll = () => setIsScrolled(window.scrollY > 10);
    window.addEventListener('scroll', onScroll);
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => setProfileOpen(false), [location.pathname]);

  // Busca em tempo real com debounce
  useEffect(() => {
    if (!q.trim()) return;
    const t = setTimeout(() => navigate(`/search?q=${encodeURIComponent(q.trim())}`, { replace: location.pathname === '/search' }), 450);
    return () => clearTimeout(t);
  }, [q]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim()) { navigate(`/search?q=${encodeURIComponent(q.trim())}`); setOpen(false); }
  };

  const links = [
    { name: 'Início', path: '/' },
    { name: 'Filmes', path: '/category/movies' },
    { name: 'Séries', path: '/category/series' },
    { name: 'Animes', path: '/category/animes' },
    { name: 'Desenhos', path: '/category/cartoons' },
  ];

  const input = (cls: string) => (
    <form onSubmit={submit} className={clsx('relative', cls)}>
      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Buscar filmes, séries, animes..."
        className="w-full glass rounded-full pl-10 pr-4 py-2 text-sm text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600/50"
      />
    </form>
  );

  return (
    <nav className="fixed top-0 inset-x-0 z-50 px-3 sm:px-6 pt-3">
      <div className={clsx(
        'max-w-7xl mx-auto rounded-2xl transition-all duration-300 px-4 sm:px-6',
        isScrolled || open ? 'glass-strong' : 'bg-transparent border border-transparent'
      )}>
        <div className="flex items-center justify-between h-14 gap-4">
          <div className="flex items-center gap-8">
            <Link to="/" className="flex items-center gap-2 text-red-600">
              <PlaySquare className="w-7 h-7" />
              <span className="font-black text-xl tracking-wider">CINEFLIX</span>
            </Link>
            <div className="hidden lg:flex items-center gap-1">
              {links.map((l) => (
                <Link key={l.path} to={l.path}
                  className={clsx('px-3 py-1.5 rounded-full text-sm transition-all',
                    location.pathname === l.path ? 'glass text-white font-semibold' : 'text-zinc-300 hover:text-white')}>
                  {l.name}
                </Link>
              ))}
            </div>
          </div>
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {input('hidden sm:block w-72')}
            {activeProfile && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setProfileOpen((value) => !value)}
                  aria-expanded={profileOpen}
                  aria-haspopup="menu"
                  aria-label={`Perfil atual: ${activeProfile.name}`}
                  className="flex max-w-[148px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] py-1 pl-1 pr-2 text-left transition hover:border-red-500/40 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 sm:max-w-[190px] sm:gap-2.5 sm:pl-1.5 sm:pr-3"
                >
                  <ProfileAvatar avatarId={activeProfile.avatarId} size="small" locked={activeProfile.id === 'brayan-mods'} />
                  <span className="max-w-[72px] truncate text-xs font-semibold text-zinc-100 sm:max-w-[110px] sm:text-sm">{activeProfile.name}</span>
                  <ChevronDown className={clsx('h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform', profileOpen && 'rotate-180')} />
                </button>
                {profileOpen && (
                  <div role="menu" className="glass-strong absolute right-0 top-full z-[70] mt-2 w-52 rounded-2xl p-2 shadow-2xl animate-fade-in">
                    <div className="flex items-center gap-3 border-b border-white/10 px-3 py-2.5">
                      <ProfileAvatar avatarId={activeProfile.avatarId} size="small" locked={activeProfile.id === 'brayan-mods'} />
                      <span className="min-w-0 truncate text-sm font-semibold">{activeProfile.name}</span>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false);
                        setOpen(false);
                        returnToProfileSelection();
                        navigate('/', { replace: true });
                      }}
                      className="mt-2 flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm text-zinc-200 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                    >
                      Trocar de Perfil
                    </button>
                  </div>
                )}
              </div>
            )}
            <button type="button" aria-label={open ? 'Fechar menu' : 'Abrir menu'} className="lg:hidden glass-btn rounded-full p-2" onClick={() => setOpen(!open)}>
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
        {open && (
          <div className="lg:hidden pb-4 space-y-3 animate-fade-in">
            {input('sm:hidden')}
            <div className="grid grid-cols-2 gap-2">
              {links.map((l) => (
                <Link key={l.path} to={l.path} onClick={() => setOpen(false)}
                  className={clsx('px-4 py-2.5 rounded-xl text-sm text-center',
                    location.pathname === l.path ? 'bg-red-600 text-white' : 'glass text-zinc-200')}>
                  {l.name}
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </nav>
  );
};
