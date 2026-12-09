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
        <div className="min-h-screen bg-[#F4F7FC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#D6E2F0] rounded-xl p-6 space-y-4 shadow-xs">
            <h1 className="text-lg font-semibold text-[#0B2559]">
              {translate(lang, 'error.title')}
            </h1>
            <p className="text-sm text-[#475B7A] leading-relaxed">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#E11D2E] rounded-lg hover:bg-[#C81425] transition-colors"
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
