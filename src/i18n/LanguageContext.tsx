import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  getLanguageMeta,
  isValidLanguage,
  LANGUAGES,
  translate,
  translateCategory,
  translateUnit,
  type LanguageCode,
  type LanguageOption,
  type TranslationKey,
} from './translations';

const STORAGE_KEY = 'stockpro_lang';

interface LanguageContextValue {
  lang: LanguageCode;
  meta: LanguageOption;
  isRtl: boolean;
  setLang: (next: LanguageCode) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  tCat: (cat: string) => string;
  tUnit: (unit: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function loadInitialLanguage(): LanguageCode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isValidLanguage(saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'fr';
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<LanguageCode>(loadInitialLanguage);
  const meta = useMemo(() => getLanguageMeta(lang), [lang]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = meta.dir;
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // Ignore storage access errors
    }
  }, [lang, meta.dir]);

  const setLang = useCallback((next: LanguageCode) => {
    if (isValidLanguage(next)) {
      setLangState(next);
    }
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) =>
      translate(lang, key, params),
    [lang]
  );

  const tCat = useCallback((cat: string) => translateCategory(cat, lang), [lang]);
  const tUnit = useCallback((unit: string) => translateUnit(unit, lang), [lang]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      meta,
      isRtl: meta.dir === 'rtl',
      setLang,
      t,
      tCat,
      tUnit,
    }),
    [lang, meta, setLang, t, tCat, tUnit]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside LanguageProvider');
  }
  return ctx;
}

export function LanguageSwitcher({
  variant = 'light',
}: {
  variant?: 'light' | 'dark';
}) {
  const { lang, setLang, t } = useI18n();

  return (
    <div
      className={`inline-flex items-center rounded-lg border p-0.5 text-xs ${
        variant === 'dark'
          ? 'bg-emerald-950/70 border-emerald-700'
          : 'bg-[#D1FAE5] border-emerald-300'
      }`}
      role="group"
      aria-label={t('common.language')}
    >
      {LANGUAGES.map((opt) => {
        const active = opt.code === lang;
        return (
          <button
            key={opt.code}
            type="button"
            onClick={() => setLang(opt.code)}
            title={opt.label}
            className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              active
                ? variant === 'dark'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white text-emerald-950 shadow-xs'
                : variant === 'dark'
                  ? 'text-emerald-200 hover:text-white'
                  : 'text-emerald-900/80 hover:text-emerald-950'
            }`}
          >
            {opt.shortLabel}
          </button>
        );
      })}
    </div>
  );
}
