import React from 'react';
import { isValidLanguage, translate, type LanguageCode } from '../i18n/translations';

interface State {
  hasError: boolean;
  message: string;
}

function getCurrentLang(): LanguageCode {
  try {
    const saved = window.localStorage.getItem('stockpro_lang');
    if (isValidLanguage(saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'fr';
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || '',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      const lang = getCurrentLang();
      let friendly = translate(lang, 'error.generic');
      if (this.state.message.includes('Missing or insufficient permissions')) {
        friendly = translate(lang, 'error.permissions');
      } else if (this.state.message.includes('Quota exceeded')) {
        friendly = translate(lang, 'error.quota');
      }

      return (
        <div className="min-h-screen bg-white flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#D1FAE5] border border-emerald-300 rounded-xl p-6 space-y-4">
            <h1 className="text-lg font-semibold text-emerald-950">
              {translate(lang, 'error.title')}
            </h1>
            <p className="text-sm text-emerald-900/85 leading-relaxed">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#064E3B] rounded-lg hover:bg-emerald-900 transition-colors"
            >
              {translate(lang, 'error.reload')}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
