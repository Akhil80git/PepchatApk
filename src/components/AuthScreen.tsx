import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Moon,
  Sun,
  XCircle,
  Eye,
  EyeOff,
  Download,
  MessageSquare,
  Users,
  Radio,
} from 'lucide-react';
import {
  AVATAR_PALETTE,
  type AuthSession,
  isValidUsername,
  normalizeUsername,
} from '../types';
import {
  checkUsernameOnGun,
  p2pCheckUsernameLocal,
  p2pLoginAccount,
  p2pRegisterAccount,
} from '../lib/p2p';
import { usePWAInstall } from '../lib/usePWAInstall';

interface AuthScreenProps {
  apiBase: string;
  isDark: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthSession) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  apiBase,
  isDark,
  onToggleTheme,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [avatarColor, setAvatarColor] = useState(AVATAR_PALETTE[0]);
  const [showPassword, setShowPassword] = useState(false);

  const [checkingName, setCheckingName] = useState(false);
  const [nameStatus, setNameStatus] = useState<{
    state: 'idle' | 'available' | 'taken' | 'invalid';
    message: string;
  }>({ state: 'idle', message: '' });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const { isInstallable, isInstalled, install } = usePWAInstall();

  // Live duplicate username check (authoritative server + local registry + Gun.js P2P graph)
  useEffect(() => {
    if (mode !== 'register') {
      setNameStatus({ state: 'idle', message: '' });
      setCheckingName(false);
      return;
    }

    const clean = normalizeUsername(username);
    if (!clean) {
      setNameStatus({ state: 'idle', message: '' });
      setCheckingName(false);
      return;
    }

    const syntax = isValidUsername(clean);
    if (!syntax.valid) {
      setNameStatus({ state: 'invalid', message: syntax.reason || 'Invalid username' });
      setCheckingName(false);
      return;
    }

    if (p2pCheckUsernameLocal(clean)) {
      setNameStatus({
        state: 'taken',
        message: 'Username already registered — choose another',
      });
      setCheckingName(false);
      return;
    }

    let cancelled = false;
    setCheckingName(true);

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `${apiBase}/api/check-username?username=${encodeURIComponent(clean)}`
        );
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as {
            available: boolean;
            reason?: string;
          };
          if (cancelled) return;
          if (!data.available) {
            setNameStatus({
              state: 'taken',
              message: data.reason || 'Username already registered — choose another',
            });
            setCheckingName(false);
            return;
          }
        }
      } catch {
        // Standalone APK / offline — continue with Gun.js decentralized check
      }

      const takenOnGun = await checkUsernameOnGun(clean, 700);
      if (cancelled) return;
      if (takenOnGun) {
        setNameStatus({
          state: 'taken',
          message: 'Already registered on P2P network — choose another',
        });
      } else {
        setNameStatus({
          state: 'available',
          message: `@${clean} is available`,
        });
      }
      setCheckingName(false);
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [username, mode, apiBase]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const clean = normalizeUsername(username);
    if (mode === 'register') {
      const syntax = isValidUsername(clean);
      if (!syntax.valid) {
        setError(syntax.reason || 'Enter a valid username.');
        return;
      }
      if (nameStatus.state === 'taken') {
        setError('This username is already registered. Please choose another.');
        return;
      }
    }

    if (password.length < 4) {
      setError('Password must be at least 4 characters.');
      return;
    }

    setSubmitting(true);

    // 1. Try authoritative HTTP relay server first (when hosted with server.ts or RELAY_URL set)
    try {
      const endpoint = mode === 'register' ? '/api/register' : '/api/login';
      const payload =
        mode === 'register'
          ? {
              username: clean,
              displayName: displayName.trim() || clean,
              password,
              avatarColor,
            }
          : { username: clean, password };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${apiBase}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Could not authenticate. Please try again.');
          setSubmitting(false);
          return;
        }
        onAuthenticated({ token: data.token, user: data.user });
        return;
      }
    } catch {
      // No HTTP server reachable (e.g. standalone Android APK / GitHub Pages) -> fall back seamlessly to P2P mode
    }

    // 2. Seamless Serverless P2P Mode (Gun.js + local salted SHA-256 account store)
    const fallbackResult =
      mode === 'register'
        ? await p2pRegisterAccount({
            username: clean,
            displayName: displayName.trim() || clean,
            password,
            avatarColor,
          })
        : await p2pLoginAccount({
            username: clean,
            password,
          });

    if (!fallbackResult.ok) {
      setError(fallbackResult.error);
      setSubmitting(false);
      return;
    }

    onAuthenticated(fallbackResult.session);
  };

  return (
    <div className="min-h-dvh w-full bg-white lg:bg-slate-50 dark:bg-[#0B1117] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Compact native-feeling top bar with safe-area padding */}
      <header className="pt-safe shrink-0 bg-white dark:bg-[#0B1117] lg:bg-white/80 lg:dark:bg-[#0B1117]/80 lg:border-b lg:border-slate-200/80 lg:dark:border-slate-800/80">
        <div className="flex items-center justify-between gap-4 px-5 sm:px-8 h-14">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <img
              src="/icon.svg"
              alt="PingMesh"
              className="h-8 w-8 rounded-lg"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-xl font-bold tracking-tight">
              PingMesh
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Install App
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              className="h-10 w-10 flex items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main layout: native single-screen app form on mobile, clean split layout on desktop */}
      <main className="flex-1 flex flex-col lg:items-center lg:justify-center px-5 pt-4 pb-8 sm:p-8 lg:p-12 pb-safe">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-16 items-center my-auto lg:my-0">
          {/* Desktop-only editorial column (hidden on mobile APK so app opens straight into Sign Up!) */}
          <div className="hidden lg:block lg:col-span-6 space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-teal-700 dark:text-teal-400 tracking-wide">
                WebRTC · Gun.js P2P · Free Forever
              </p>
              <h1 className="font-display text-5xl font-bold tracking-tight leading-[1.08] text-slate-900 dark:text-white [text-wrap:balance]">
                Instant messaging built to run at zero cost.
              </h1>
              <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-lg">
                Message anyone directly, create public or private groups, see who is online in real time, and ship the exact same app to GitHub Pages or Android APK.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-6 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="space-y-1.5">
                <MessageSquare className="h-5 w-5 text-teal-700 dark:text-teal-400" strokeWidth={1.8} />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Direct & Instant
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Real-time delivery with sound chimes, typing indicators, and replies.
                </p>
              </div>
              <div className="space-y-1.5">
                <Users className="h-5 w-5 text-teal-700 dark:text-teal-400" strokeWidth={1.8} />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Unlimited Groups
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Create open communities or private rooms and add anyone by username.
                </p>
              </div>
              <div className="space-y-1.5">
                <Radio className="h-5 w-5 text-teal-700 dark:text-teal-400" strokeWidth={1.8} />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  P2P Mesh Sync
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Connects through WebRTC DataChannels, Gun.js relays, and local fallback.
                </p>
              </div>
            </div>
          </div>

          {/* Auth surface: full-bleed native form on mobile, elevated card on desktop */}
          <div className="lg:col-span-6 w-full max-w-md lg:ml-auto mx-auto">
            {/* Compact mobile hero greeting */}
            <div className="lg:hidden mb-6 space-y-1">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {mode === 'register' ? 'Create your account' : 'Welcome back'}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {mode === 'register'
                  ? 'Pick a unique username to start chatting.'
                  : 'Sign in to continue your conversations.'}
              </p>
            </div>

            <div className="bg-transparent lg:bg-white lg:dark:bg-[#121922] lg:border lg:border-slate-200 lg:dark:border-slate-800 lg:rounded-2xl lg:p-8 lg:shadow-sm">
              {/* Segmented mode switch */}
              <div
                className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-2xl mb-6"
                role="tablist"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  onClick={() => {
                    setMode('register');
                    setError('');
                  }}
                  className={`h-10 text-sm font-semibold rounded-xl transition-colors whitespace-nowrap ${
                    mode === 'register'
                      ? 'bg-white dark:bg-[#1C2530] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Create Account
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setError('');
                  }}
                  className={`h-10 text-sm font-semibold rounded-xl transition-colors whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-white dark:bg-[#1C2530] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Sign In
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="auth-username"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Username
                  </label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-sm select-none">
                      @
                    </span>
                    <input
                      id="auth-username"
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="rahul_sharma"
                      className="w-full h-12 pl-9 pr-11 rounded-2xl bg-slate-100/90 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 text-[15px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600 transition-colors"
                      required
                    />
                    {mode === 'register' && username.trim().length > 0 && (
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2">
                        {checkingName ? (
                          <Loader2 className="h-4.5 w-4.5 text-slate-400 animate-spin" />
                        ) : nameStatus.state === 'available' ? (
                          <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
                        ) : nameStatus.state === 'taken' || nameStatus.state === 'invalid' ? (
                          <XCircle className="h-4.5 w-4.5 text-rose-600 dark:text-rose-400" />
                        ) : null}
                      </span>
                    )}
                  </div>
                  {mode === 'register' && nameStatus.state !== 'idle' && (
                    <p
                      className={`mt-1.5 text-xs font-medium ${
                        nameStatus.state === 'available'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {checkingName ? 'Checking availability...' : nameStatus.message}
                    </p>
                  )}
                </div>

                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="auth-displayname"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Display name
                    </label>
                    <input
                      id="auth-displayname"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Rahul Sharma"
                      maxLength={36}
                      className="w-full h-12 px-4 rounded-2xl bg-slate-100/90 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 text-[15px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600 transition-colors"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 4 characters"
                      className="w-full h-12 pl-4 pr-12 rounded-2xl bg-slate-100/90 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 text-[15px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600 transition-colors"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 h-9 w-9 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
                    </button>
                  </div>
                </div>

                {mode === 'register' && (
                  <div className="pt-0.5">
                    <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                      Profile color
                    </span>
                    <div className="flex items-center justify-between gap-2">
                      {AVATAR_PALETTE.slice(0, 8).map((color) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setAvatarColor(color)}
                          className={`h-8 w-8 rounded-full transition-transform shrink-0 ${
                            avatarColor === color
                              ? 'scale-110 ring-2 ring-offset-2 ring-teal-600 dark:ring-offset-[#0B1117] lg:dark:ring-offset-[#121922]'
                              : 'active:scale-95'
                          }`}
                          style={{ backgroundColor: color }}
                          aria-label={`Select avatar color ${color}`}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {error && (
                  <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
                    {error}
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={submitting || (mode === 'register' && nameStatus.state === 'taken')}
                    className="w-full h-13 rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-[0.98] disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white text-[15px] font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed shadow-sm"
                  >
                    {submitting && <Loader2 className="h-4.5 w-4.5 animate-spin" />}
                    {mode === 'register' ? 'Continue' : 'Sign In'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
