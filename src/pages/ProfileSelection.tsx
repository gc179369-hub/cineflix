import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, LockKeyhole, PlaySquare, X } from 'lucide-react';
import { ProfileAvatar } from '../components/ProfileAvatar';
import {
  BRAYAN_PROFILE,
  GUEST_PROFILE,
  useProfile,
  type CineflixProfile,
} from '../context/ProfileContext';
import { useScrollReveal } from '../hooks/useScrollReveal';

const BRAYAN_PROFILE_PIN = '5060';
const profiles = [BRAYAN_PROFILE, GUEST_PROFILE];

export function ProfileSelection() {
  const { activateProfile } = useProfile();
  const navigate = useNavigate();
  const { ref: headerRef, isVisible: headerVisible } = useScrollReveal<HTMLElement>();
  const { ref: profilesRef, isVisible: profilesVisible } = useScrollReveal<HTMLDivElement>();
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');

  const chooseProfile = (profile: CineflixProfile) => {
    if (profile.id === BRAYAN_PROFILE.id) {
      setPin('');
      setPinError('');
      setPinOpen(true);
      return;
    }
    activateProfile(profile);
    navigate('/', { replace: true });
  };

  const submitPin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pin.length !== 4) return;
    if (pin !== BRAYAN_PROFILE_PIN) {
      setPinError('PIN incorreto. Confira os quatro dígitos e tente novamente.');
      setPin('');
      return;
    }
    activateProfile(BRAYAN_PROFILE);
    navigate('/', { replace: true });
    setPinOpen(false);
    setPin('');
  };

  const closePin = () => {
    setPinOpen(false);
    setPinError('');
    setPin('');
  };

  return (
    <main className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden px-4 py-12 text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(229,9,20,0.18),transparent_48%)]" />
      <div aria-hidden="true" className="pointer-events-none absolute -left-32 top-1/3 h-72 w-72 rounded-full bg-red-600/10 blur-[100px]" />

      <section className="relative z-10 w-full max-w-5xl animate-fade-in">
        <header ref={headerRef} className={`mb-10 text-center sm:mb-14 scroll-reveal ${headerVisible ? 'is-visible' : ''}`}>
          <div className="mb-8 inline-flex items-center gap-2 text-red-600">
            <PlaySquare className="h-9 w-9" strokeWidth={2.2} />
            <span className="text-3xl font-black tracking-[0.16em]">CINEFLIX</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Quem está assistindo?</h1>
          <p className="mt-3 text-sm text-zinc-400 sm:text-base">Escolha um perfil para continuar.</p>
        </header>

        <div ref={profilesRef} className={`flex flex-wrap items-stretch justify-center gap-4 sm:gap-6 scroll-reveal ${profilesVisible ? 'is-visible' : ''}`} aria-label="Perfis disponíveis">
          {profiles.map((profile) => {
            const isBrayan = profile.id === BRAYAN_PROFILE.id;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => chooseProfile(profile)}
                className="group flex w-[calc(50%-0.5rem)] max-w-[168px] flex-col items-center rounded-3xl border border-white/10 bg-white/[0.035] px-3 py-5 text-center transition duration-200 hover:-translate-y-1 hover:border-red-500/50 hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 sm:w-40 sm:max-w-none sm:px-5 sm:py-6"
                aria-label={`${profile.name}${isBrayan ? ', protegido por PIN' : ''}`}
              >
                <span className="transition-transform duration-200 group-hover:scale-105">
                  <ProfileAvatar avatarId={profile.avatarId} size="large" locked={isBrayan} />
                </span>
                <span className="mt-4 max-w-full truncate text-sm font-semibold text-zinc-100 sm:text-base">{profile.name}</span>
                <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-zinc-500">
                  {isBrayan ? <><LockKeyhole className="h-3 w-3" /> PIN · Local neste dispositivo</> : 'Local neste dispositivo'}
                </span>
              </button>
            );
          })}
        </div>

        <p className="mt-10 text-center text-xs text-zinc-600">Brayan Mods e Convidado mantêm históricos separados neste dispositivo.</p>
      </section>

      {pinOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md" onMouseDown={(event) => { if (event.target === event.currentTarget) closePin(); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="pin-title" className="glass-strong relative w-full max-w-sm rounded-3xl p-6 sm:p-8 motion-blur-in">
            <button type="button" onClick={closePin} aria-label="Fechar" className="absolute right-4 top-4 rounded-full p-2 text-zinc-400 hover:bg-white/10 hover:text-white">
              <X className="h-4 w-4" />
            </button>
            <div className="mb-5 flex justify-center"><ProfileAvatar avatarId="dog" size="medium" locked /></div>
            <h2 id="pin-title" className="text-center text-xl font-bold">Brayan Mods</h2>
            <p className="mt-2 text-center text-sm text-zinc-400">Digite o PIN de 4 dígitos para abrir o perfil neste dispositivo.</p>
            <form onSubmit={submitPin} className="mt-6 space-y-4">
              <label htmlFor="profile-pin" className="sr-only">PIN de quatro dígitos</label>
              <input
                id="profile-pin"
                autoFocus
                type="password"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]{4}"
                maxLength={4}
                value={pin}
                onChange={(event) => { setPin(event.target.value.replace(/\D/g, '').slice(0, 4)); setPinError(''); }}
                placeholder="••••"
                className="w-full rounded-2xl border border-white/15 bg-black/30 px-4 py-3 text-center text-2xl tracking-[0.65em] text-white outline-none transition placeholder:text-zinc-600 focus:border-red-500/70 focus:ring-2 focus:ring-red-600/20"
              />
              {pinError && <p role="alert" className="text-center text-sm text-red-300">{pinError}</p>}
              <button type="submit" disabled={pin.length !== 4} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-4 py-3 font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-45">
                Continuar <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
