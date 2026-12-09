import React, { createContext, useCallback, useContext, useState } from 'react';
import { Eye, EyeOff, Lock, X } from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';

export interface ProtectedActionRequest {
  title?: string;
  description: string;
  confirmLabel?: string;
  variant: 'edit' | 'delete';
  onConfirm: () => void | Promise<void>;
}

interface ActionGuardContextValue {
  requirePassword: (request: ProtectedActionRequest) => void;
}

const ActionGuardContext = createContext<ActionGuardContextValue | null>(null);

interface ActionGuardProviderProps {
  sessionToken: string;
  onSessionExpired?: () => void;
  children: React.ReactNode;
}

export function ActionGuardProvider({
  sessionToken,
  onSessionExpired,
  children,
}: ActionGuardProviderProps) {
  const { t } = useI18n();
  const [pending, setPending] = useState<ProtectedActionRequest | null>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requirePassword = useCallback((request: ProtectedActionRequest) => {
    setPending(request);
    setPassword('');
    setShowPassword(false);
    setError(null);
  }, []);

  function closeModal() {
    if (checking) return;
    setPending(null);
    setPassword('');
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pending) return;
    setError(null);
    setChecking(true);

    try {
      let res: Response | null = null;
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          res = await fetch('/api/auth/verify-action', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${sessionToken}`,
            },
            body: JSON.stringify({ password: password.trim() }),
          });
          if (res.status !== 502 && res.status !== 503 && res.status !== 504) {
            break;
          }
        } catch (err) {
          lastErr = err;
          res = null;
        }
        if (attempt === 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 1000));
        }
      }

      if (!res) {
        throw lastErr ?? new Error(t('guard.errVerify'));
      }

      const data = (await res.json().catch(() => ({}))) as { verified?: boolean; error?: string };
      if (res.status === 401) {
        setPending(null);
        setPassword('');
        setError(null);
        onSessionExpired?.();
        return;
      }
      if (!res.ok || !data.verified) {
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          setError(t('login.serverUnreachable'));
        } else {
          setError(data.error || t('guard.errWrong'));
        }
        return;
      }

      const callback = pending.onConfirm;
      await callback();
      setPending(null);
      setPassword('');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('guard.errVerify'));
    } finally {
      setChecking(false);
    }
  }

  return (
    <ActionGuardContext.Provider value={{ requirePassword }}>
      {children}

      {pending && (
        <div className="fixed inset-0 z-[60] bg-[#08225A]/55 flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-[#2B59B0]/40 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-6 py-4 border-b border-[#D6E2F0] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    pending.variant === 'delete'
                      ? 'bg-red-50 text-[#C81425] border border-red-200'
                      : 'bg-[#EBF2FC] text-[#1547A8] border border-[#BFDBFE]'
                  }`}
                >
                  <Lock className="w-4 h-4" />
                </div>
                <h3 className="font-display text-base font-semibold text-[#0B2559] truncate">
                  {pending.title ||
                    (pending.variant === 'delete' ? t('guard.titleDelete') : t('guard.titleEdit'))}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={checking}
                className="p-1 text-[#6C809E] hover:text-[#0B2559] disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <p className="text-sm text-[#475B7A] leading-relaxed">{pending.description}</p>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="action-guard-password"
                  className="block text-xs font-semibold text-[#1E3A6E]"
                >
                  {t('guard.passwordLabel')}
                </label>
                <div className="relative">
                  <input
                    id="action-guard-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoFocus
                    autoComplete="off"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('guard.passwordPlaceholder')}
                    className="w-full ps-3.5 pe-10 py-2.5 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={t('login.togglePassword')}
                    className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6C809E] hover:text-[#0B2559]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={checking}
                  className="px-4 py-2 text-sm font-medium text-[#1E3A6E] bg-white border border-[#D6E2F0] hover:bg-[#F1F5FB] disabled:opacity-50 rounded-lg"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={checking}
                  className={`px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-60 ${
                    pending.variant === 'delete'
                      ? 'bg-[#E11D2E] hover:bg-[#C81425]'
                      : 'bg-[#1547A8] hover:bg-[#103888]'
                  }`}
                >
                  {checking
                    ? t('login.verifying')
                    : pending.confirmLabel ||
                      (pending.variant === 'delete'
                        ? t('guard.confirmDelete')
                        : t('guard.confirmEdit'))}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ActionGuardContext.Provider>
  );
}

export function useActionGuard(): ActionGuardContextValue {
  const ctx = useContext(ActionGuardContext);
  if (!ctx) {
    throw new Error('useActionGuard must be used within ActionGuardProvider');
  }
  return ctx;
}
