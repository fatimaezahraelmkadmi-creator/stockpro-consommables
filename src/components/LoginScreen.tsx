import React, { useState } from 'react';
import {
  ArrowRight,
  Clock,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
} from 'lucide-react';
import type { AuthSession } from '../types';
import { LanguageSwitcher, useI18n } from '../i18n/LanguageContext';
import { ToyotaBrandMark } from './ToyotaBrandMark';

interface LoginScreenProps {
  pendingSession: AuthSession | null;
  onSessionVerified: (session: AuthSession) => void;
  syncingWorkspace: boolean;
  syncError: string | null;
  infoNotice?: string | null;
}

export function LoginScreen({
  pendingSession,
  onSessionVerified,
  syncingWorkspace,
  syncError,
  infoNotice,
}: LoginScreenProps) {
  const { t, isRtl } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const payload = JSON.stringify({
      username: username.trim(),
      password: password.trim(),
    });

    try {
      let res: Response | null = null;
      let lastErr: unknown = null;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          res = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          });
          if (res.status !== 502 && res.status !== 503 && res.status !== 504) {
            break;
          }
        } catch (err) {
          lastErr = err;
          res = null;
        }
        if (attempt === 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 1200));
        }
      }

      if (!res) {
        throw lastErr ?? new Error('Network error');
      }

      const data = (await res.json().catch(() => ({}))) as Partial<AuthSession> & {
        error?: string;
      };
      if (!res.ok) {
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          setError(t('login.serverUnreachable'));
        } else {
          setError(data.error || t('login.authFailed'));
        }
        return;
      }
      if (!data.token || !data.workspaceId || !data.username || !data.vaultProof) {
        setError(t('login.serverUnreachable'));
        return;
      }
      onSessionVerified(data as AuthSession);
    } catch {
      setError(t('login.serverUnreachable'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F7FC] grid grid-cols-1 lg:grid-cols-12">
      {/* Left architectural brand panel */}
      <div className="lg:col-span-5 relative overflow-hidden bg-brand-royal text-white p-8 lg:p-14 flex flex-col justify-between">
        {/* Subtle topographic cyan-blue wave lines matching reference mockup */}
        <svg
          aria-hidden="true"
          viewBox="0 0 600 800"
          fill="none"
          preserveAspectRatio="none"
          className="pointer-events-none select-none absolute inset-0 w-full h-full opacity-25"
        >
          <path d="M-40 260 C 60 180, 120 80, 175 -30" stroke="#60A5FA" strokeWidth="1.2" />
          <path d="M-40 285 C 72 200, 138 92, 198 -30" stroke="#38BDF8" strokeWidth="1.1" />
          <path d="M-40 310 C 84 220, 156 105, 222 -30" stroke="#38BDF8" strokeWidth="1" />
          <path d="M-40 335 C 96 240, 174 118, 246 -30" stroke="#7DD3FC" strokeWidth="0.9" />
          <path d="M-40 360 C 108 260, 192 132, 270 -30" stroke="#60A5FA" strokeWidth="0.8" />

          <path d="M160 830 C 260 690, 420 620, 640 530" stroke="#38BDF8" strokeWidth="1.2" />
          <path d="M195 830 C 290 700, 445 636, 640 555" stroke="#38BDF8" strokeWidth="1.1" />
          <path d="M230 830 C 320 712, 470 652, 640 580" stroke="#7DD3FC" strokeWidth="1" />
          <path d="M265 830 C 350 724, 495 668, 640 605" stroke="#60A5FA" strokeWidth="0.9" />
          <path d="M300 830 C 380 738, 520 684, 640 630" stroke="#38BDF8" strokeWidth="0.8" />
          <path d="M335 830 C 410 752, 545 700, 640 655" stroke="#7DD3FC" strokeWidth="0.7" />
        </svg>

        <div className="relative z-10">
          <div className="relative flex flex-col items-center">
            <div className="lg:hidden self-end mb-2">
              <LanguageSwitcher variant="dark" />
            </div>
            <ToyotaBrandMark size="lg" />
          </div>

          <div className="mt-10 space-y-5 max-w-md">
            <div className="space-y-4">
              <h1 className="font-display text-3xl lg:text-4xl font-semibold leading-tight tracking-tight text-balance text-white">
                {t('login.heroTitle')}
              </h1>
              <div className="h-[3px] w-56 rounded-full bg-gradient-to-r from-[#38BDF8] via-[#60A5FA]/70 to-transparent" />
            </div>
            <p className="text-blue-100/90 text-base leading-relaxed">{t('login.heroDesc')}</p>
          </div>
        </div>

        <div className="relative z-10 mt-12 pt-8 border-t border-white/15 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
            <div>
              <p className="font-semibold text-white">{t('login.syncTitle')}</p>
              <p className="text-blue-200/80 mt-1 text-xs leading-relaxed">{t('login.syncDesc')}</p>
            </div>
            <div>
              <p className="font-semibold text-white">{t('login.traceTitle')}</p>
              <p className="text-blue-200/80 mt-1 text-xs leading-relaxed">{t('login.traceDesc')}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Right authentication panel */}
      <div className="lg:col-span-7 bg-[#F4F7FC] flex flex-col items-center justify-center p-6 sm:p-12 relative">
        <div className="hidden lg:block absolute top-6 end-8">
          <LanguageSwitcher variant="light" />
        </div>

        <div className="w-full max-w-md bg-white border border-[#2B59B0]/45 rounded-2xl p-8 shadow-[0_14px_36px_rgba(12,42,108,0.10)]">
          {syncingWorkspace ? (
            <div className="py-12 text-center space-y-4">
              <RefreshCw className="w-7 h-7 text-[#1B57C4] animate-spin mx-auto" />
              <div className="space-y-1">
                <p className="font-display text-base font-semibold text-[#0B2559]">
                  {t('login.loadingWorkspace', { username: pendingSession?.username ?? '' })}
                </p>
                <p className="text-sm text-[#5A6E8C]">{t('login.loadingSub')}</p>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#0B2559]">
                  {t('login.accessTitle')}
                </h2>
                <p className="text-sm text-[#5A6E8C] mt-1">{t('login.accessSub')}</p>
              </div>

              {infoNotice && !error && !syncError && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800 flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{infoNotice}</span>
                </div>
              )}

              {(error || syncError) && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  {error || syncError}
                </div>
              )}

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-username"
                    className="block text-xs font-semibold text-[#1E3A6E]"
                  >
                    {t('login.usernameLabel')}
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t('login.usernamePlaceholder')}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8DA8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1B57C4]/20 focus:border-[#1B57C4] transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-[#1E3A6E]"
                  >
                    {t('login.passwordLabel')}
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showSecret ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t('login.passwordPlaceholder')}
                      className="w-full ps-3.5 pe-10 py-2.5 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8DA8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1B57C4]/20 focus:border-[#1B57C4] font-mono transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      aria-label={t('login.togglePassword')}
                      className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6C809E] hover:text-[#0B2559]"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-2 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] disabled:opacity-60 rounded-lg shadow-[0_4px_14px_rgba(225,29,46,0.28)] transition-colors whitespace-nowrap"
                >
                  <Lock className="w-4 h-4" />
                  <span>{submitting ? t('login.verifying') : t('login.signIn')}</span>
                  <ArrowRight className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} />
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
