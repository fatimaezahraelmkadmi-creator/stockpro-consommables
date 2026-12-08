import React, { useState } from 'react';
import {
  ArrowRight,
  Clock,
  Cloud,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { AuthSession } from '../types';
import { LanguageSwitcher, useI18n } from '../i18n/LanguageContext';
import { ToyotaBrandMark } from './ToyotaBrandMark';

interface LoginScreenProps {
  firebaseUser: User | null;
  pendingSession: AuthSession | null;
  onSessionVerified: (session: AuthSession) => void;
  onGoogleConnect: () => Promise<void>;
  onResetPending: () => void;
  syncingWorkspace: boolean;
  syncError: string | null;
  infoNotice?: string | null;
}

export function LoginScreen({
  firebaseUser,
  pendingSession,
  onSessionVerified,
  onGoogleConnect,
  onResetPending,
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
  const [connectingCloud, setConnectingCloud] = useState(false);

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

  async function handleCloudButton() {
    setError(null);
    setConnectingCloud(true);
    try {
      await onGoogleConnect();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-blocked') {
        setError(
          'Votre navigateur a bloqué la fenêtre Google. Autorisez les pop-ups pour ce site puis réessayez.'
        );
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('La fenêtre de connexion Google a été fermée avant la fin. Cliquez à nouveau pour réessayer.');
      } else if (code === 'auth/unauthorized-domain') {
        setError(
          `Domaine non autorisé dans Firebase (${window.location.hostname}). Ajoutez-le dans Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else if (code === 'auth/network-request-failed') {
        setError('Connexion réseau impossible vers Firebase. Vérifiez votre accès internet et réessayez.');
      } else {
        setError(err instanceof Error ? err.message : t('login.popupError'));
      }
    } finally {
      setConnectingCloud(false);
    }
  }

  const awaitingCloudAuth = Boolean(pendingSession && !firebaseUser);

  return (
    <div className="min-h-screen bg-[#ECFDF5] grid grid-cols-1 lg:grid-cols-12">
      {/* Left architectural brand panel */}
      <div className="lg:col-span-5 bg-[#064E3B] text-white p-8 lg:p-14 flex flex-col justify-between">
        <div>
          <div className="relative flex flex-col items-center">
            <div className="lg:hidden self-end mb-2">
              <LanguageSwitcher variant="dark" />
            </div>
            <ToyotaBrandMark size="lg" />
          </div>

          <div className="mt-10 space-y-6 max-w-md">
            <h1 className="font-display text-3xl lg:text-4xl font-semibold leading-tight tracking-tight text-balance">
              {t('login.heroTitle')}
            </h1>
            <p className="text-emerald-100/90 text-base leading-relaxed">{t('login.heroDesc')}</p>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-emerald-800 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
            <div>
              <p className="font-medium text-white">{t('login.syncTitle')}</p>
              <p className="text-emerald-200/80 mt-1 text-xs leading-relaxed">{t('login.syncDesc')}</p>
            </div>
            <div>
              <p className="font-medium text-white">{t('login.traceTitle')}</p>
              <p className="text-emerald-200/80 mt-1 text-xs leading-relaxed">{t('login.traceDesc')}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Right authentication panel */}
      <div className="lg:col-span-7 bg-[#ECFDF5] flex flex-col items-center justify-center p-6 sm:p-12 relative">
        <div className="hidden lg:block absolute top-6 end-8">
          <LanguageSwitcher variant="light" />
        </div>

        <div className="w-full max-w-md bg-[#D1FAE5] border border-emerald-300 rounded-xl p-8 shadow-xs">
          {awaitingCloudAuth ? (
            <div className="space-y-6">
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-lg bg-emerald-200/80 text-emerald-800 flex items-center justify-center">
                  <Cloud className="w-5 h-5" />
                </div>
                <h2 className="font-display text-2xl font-semibold text-emerald-950">
                  {t('login.cloudReqTitle')}
                </h2>
                <p className="text-sm text-emerald-900/80 leading-relaxed">
                  {t('login.cloudReqDesc', { username: pendingSession?.username ?? '' })}
                </p>
              </div>

              {(error || syncError) && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  {error || syncError}
                </div>
              )}

              <button
                type="button"
                onClick={handleCloudButton}
                disabled={connectingCloud || syncingWorkspace}
                className="w-full flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {connectingCloud || syncingWorkspace ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>{t('login.cloudConnecting')}</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>{t('login.cloudOpen')}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  onResetPending();
                }}
                className="w-full text-center text-xs font-medium text-emerald-800 hover:text-emerald-950 py-1 transition-colors"
              >
                {t('login.backToLogin')}
              </button>
            </div>
          ) : syncingWorkspace ? (
            <div className="py-12 text-center space-y-4">
              <RefreshCw className="w-7 h-7 text-emerald-700 animate-spin mx-auto" />
              <div className="space-y-1">
                <p className="font-display text-base font-semibold text-emerald-950">
                  {t('login.loadingWorkspace', { username: pendingSession?.username ?? '' })}
                </p>
                <p className="text-sm text-emerald-900/75">{t('login.loadingSub')}</p>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-semibold text-emerald-950">
                  {t('login.accessTitle')}
                </h2>
                <p className="text-sm text-emerald-900/80 mt-1">{t('login.accessSub')}</p>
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
                    className="block text-xs font-medium text-emerald-950"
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
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-emerald-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-emerald-950"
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
                      className="w-full ps-3.5 pe-10 py-2.5 text-sm bg-white border border-emerald-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      aria-label={t('login.togglePassword')}
                      className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-2 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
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
