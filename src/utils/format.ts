import type { CurrencyCode } from '../types';
import type { LanguageCode } from '../i18n/translations';

const LOCALE_MAP: Record<LanguageCode, string> = {
  fr: 'fr-FR',
  en: 'en-US',
  ja: 'ja-JP',
  ar: 'ar-MA',
};

export function formatMoney(
  amount: number,
  currency: CurrencyCode = 'MAD',
  lang: LanguageCode = 'fr'
): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat(lang === 'ar' ? 'fr-FR' : LOCALE_MAP[lang], {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);

  if (currency === 'MAD') return `${formatted} DH`;
  if (currency === 'EUR') return `${formatted} €`;
  return `${formatted} $`;
}

export function formatQty(qty: number, lang: LanguageCode = 'fr'): string {
  const safe = Number.isFinite(qty) ? qty : 0;
  return new Intl.NumberFormat(lang === 'ar' ? 'fr-FR' : LOCALE_MAP[lang], {
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatPackBreakdown(
  totalUnits: number,
  unitsPerPack: number | undefined,
  packUnitLabel: string,
  lang: LanguageCode = 'fr'
): string | null {
  const packSize = Math.round(unitsPerPack ?? 1);
  if (packSize <= 1 || !Number.isFinite(totalUnits) || totalUnits <= 0) return null;
  const fullPacks = Math.floor(totalUnits / packSize);
  const remainder = Math.round((totalUnits - fullPacks * packSize) * 100) / 100;
  if (fullPacks === 0) return null;
  if (remainder <= 0) {
    return `${formatQty(fullPacks, lang)} ${packUnitLabel}`;
  }
  return `${formatQty(fullPacks, lang)} ${packUnitLabel} + ${formatQty(remainder, lang)}`;
}

export function formatDateFr(isoDate: string, lang: LanguageCode = 'fr'): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  if (lang === 'ja') return `${y}/${m}/${d}`;
  if (lang === 'en') return `${m}/${d}/${y}`;
  return `${d}/${m}/${y}`;
}

const MONTHS_BY_LANG: Record<LanguageCode, string[]> = {
  fr: [
    'Janvier',
    'Février',
    'Mars',
    'Avril',
    'Mai',
    'Juin',
    'Juillet',
    'Août',
    'Septembre',
    'Octobre',
    'Novembre',
    'Décembre',
  ],
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  ja: [
    '1月',
    '2月',
    '3月',
    '4月',
    '5月',
    '6月',
    '7月',
    '8月',
    '9月',
    '10月',
    '11月',
    '12月',
  ],
  ar: [
    'يناير',
    'فبراير',
    'مارس',
    'أبريل',
    'ماي',
    'يونيو',
    'يوليوز',
    'غشت',
    'شتنبر',
    'أكتوبر',
    'نونبر',
    'دجنبر',
  ],
};

export function formatMonthLabel(monthKey: string, lang: LanguageCode = 'fr'): string {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return monthKey;
  const [y, m] = monthKey.split('-');
  const idx = Number(m) - 1;
  if (idx < 0 || idx > 11) return monthKey;
  if (lang === 'ja') return `${y}年${MONTHS_BY_LANG.ja[idx]}`;
  return `${MONTHS_BY_LANG[lang][idx]} ${y}`;
}

export function getRecentMonthKeys(count = 12): string[] {
  const result: string[] = [];
  const now = new Date();
  for (let i = 0; i < count; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    result.push(`${y}-${m}`);
  }
  return result;
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (val: string | number): string => {
    let str = String(val ?? '');
    if (typeof val === 'string' && /^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[;"\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCell).join(';'),
    ...rows.map((r) => r.map(escapeCell).join(';')),
  ];

  // UTF-8 BOM for proper French accent handling in Excel
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function getNextSequenceNumber(existingCodes: string[], prefix: string): number {
  const upperPrefix = prefix.toUpperCase();
  let maxNum = 0;
  for (const raw of existingCodes) {
    const code = String(raw ?? '').trim().toUpperCase();
    if (!code.startsWith(upperPrefix)) continue;
    const tail = code.slice(upperPrefix.length);
    if (/^\d+$/.test(tail)) {
      const n = parseInt(tail, 10);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return Math.max(maxNum + 1, 1);
}
