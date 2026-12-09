import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, Search, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import { deleteMovement, deleteMovementsBatch } from '../services/stockService';
import type { CurrencyCode, MovementSource, StockMovement } from '../types';
import {
  downloadCsv,
  formatDateFr,
  formatMoney,
  formatMonthLabel,
  formatQty,
} from '../utils/format';
import { useActionGuard } from './ActionGuardContext';

interface HistoryViewProps {
  workspaceId: string;
  movements: StockMovement[];
  currency: CurrencyCode;
}

export function HistoryView({ workspaceId, movements, currency }: HistoryViewProps) {
  const { lang, t, tUnit } = useI18n();
  const { requirePassword } = useActionGuard();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | MovementSource>('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [clearing, setClearing] = useState(false);

  const sourceLabels: Record<MovementSource, string> = useMemo(
    () => ({
      QUICK_ENTRY: t('hist.srcQuickInOne'),
      QUICK_EXIT: t('hist.srcQuickOutOne'),
      SUPPLIER_INVOICE: t('hist.srcSupplierOne'),
      TECHNICIAN_INVOICE: t('hist.srcTechOne'),
      INVENTORY_ADJUSTMENT: t('hist.srcAdjust'),
    }),
    [t]
  );

  const availableMonths = useMemo(() => {
    const s = new Set(movements.map((m) => m.monthKey));
    return Array.from(s).sort((a, b) => b.localeCompare(a));
  }, [movements]);

  useEffect(() => {
    if (monthFilter !== 'ALL' && !availableMonths.includes(monthFilter)) {
      setMonthFilter('ALL');
    }
  }, [availableMonths, monthFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return movements.filter((m) => {
      if (typeFilter !== 'ALL' && m.type !== typeFilter) return false;
      if (sourceFilter !== 'ALL' && m.source !== sourceFilter) return false;
      if (monthFilter !== 'ALL' && m.monthKey !== monthFilter) return false;
      if (!q) return true;
      return (
        m.productName.toLowerCase().includes(q) ||
        m.productSku.toLowerCase().includes(q) ||
        m.actorName.toLowerCase().includes(q) ||
        m.referenceLabel.toLowerCase().includes(q) ||
        m.notes.toLowerCase().includes(q)
      );
    });
  }, [movements, search, typeFilter, sourceFilter, monthFilter]);

  const summary = useMemo(() => {
    let inQty = 0;
    let inVal = 0;
    let outQty = 0;
    let outVal = 0;
    for (const m of filtered) {
      if (m.type === 'IN') {
        inQty += m.quantity;
        inVal += m.totalAmount;
      } else {
        outQty += m.quantity;
        outVal += m.totalAmount;
      }
    }
    return { inQty, inVal, outQty, outVal };
  }, [filtered]);

  function requestClearFiltered() {
    if (filtered.length === 0) return;
    const ids = filtered.map((m) => m.id);
    requirePassword({
      variant: 'delete',
      description: t('guard.descClearHistory', { n: ids.length }),
      onConfirm: async () => {
        setClearing(true);
        try {
          await deleteMovementsBatch(workspaceId, ids);
        } finally {
          setClearing(false);
        }
      },
    });
  }

  function requestDeleteOne(m: StockMovement) {
    requirePassword({
      variant: 'delete',
      description: t('guard.descDeleteMovement', { name: m.productName }),
      onConfirm: async () => {
        await deleteMovement(workspaceId, m.id);
      },
    });
  }

  function handleExport() {
    downloadCsv(
      `historique-stock-${monthFilter === 'ALL' ? 'all' : monthFilter}.csv`,
      [
        t('common.date'),
        t('quick.colMovement'),
        t('hist.colOriginRef'),
        t('common.sku'),
        t('quick.colArticle'),
        t('dash.colQuantity'),
        t('stock.fieldUnit'),
        t('quick.colBeforeAfter'),
        t('dash.colStockAfter'),
        t('common.unitPriceShort'),
        t('techInv.colAmount'),
        t('hist.colActor'),
        t('common.detail'),
        t('common.notes'),
      ],
      filtered.map((m) => [
        m.movementDate,
        m.type === 'IN' ? t('quick.entry') : t('quick.exit'),
        sourceLabels[m.source] || m.source,
        m.productSku,
        m.productName,
        m.type === 'IN' ? m.quantity : -m.quantity,
        tUnit(m.productUnit),
        m.stockBefore,
        m.stockAfter,
        m.unitPrice,
        m.totalAmount,
        m.actorName,
        m.referenceLabel,
        m.notes,
      ])
    );
  }

  return (
    <div className="space-y-5">
      {/* Filter toolbar */}
      <div className="bg-white border border-[#D6E2F0] rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-[#6C809E] absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('hist.searchPlaceholder')}
                className="w-full ps-9 pe-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] text-[#0B2559] placeholder:text-[#7A8DA8] rounded-lg focus:bg-white focus:outline-none focus:border-[#1B57C4]"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#EDF2FA] rounded-lg">
              {(
                [
                  ['ALL', t('common.all')],
                  ['IN', t('hist.entries')],
                  ['OUT', t('hist.exits')],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setTypeFilter(val)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    typeFilter === val
                      ? 'bg-white text-[#0B2559] shadow-xs'
                      : 'text-[#5A6E8C] hover:text-[#0B2559]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as 'ALL' | MovementSource)}
              className="px-3 py-2 text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
            >
              <option value="ALL">{t('common.allSources')}</option>
              <option value="SUPPLIER_INVOICE">{t('hist.srcSupplier')}</option>
              <option value="TECHNICIAN_INVOICE">{t('hist.srcTech')}</option>
              <option value="QUICK_ENTRY">{t('hist.srcQuickIn')}</option>
              <option value="QUICK_EXIT">{t('hist.srcQuickOut')}</option>
              <option value="INVENTORY_ADJUSTMENT">{t('hist.srcAdjust')}</option>
            </select>

            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
            >
              <option value="ALL">{t('common.allPeriods')}</option>
              {availableMonths.map((mk) => (
                <option key={mk} value={mk}>
                  {formatMonthLabel(mk, lang)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExport}
              disabled={filtered.length === 0}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0B2559] bg-white border border-[#D6E2F0] hover:bg-[#F1F5FB] disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('common.exportCsv')}</span>
            </button>

            {filtered.length > 0 && (
              <button
                type="button"
                onClick={requestClearFiltered}
                disabled={clearing}
                className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#C81425] bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-60 rounded-lg whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{clearing ? t('hist.clearing') : t('hist.clearBtn')}</span>
              </button>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-[#D6E2F0] flex flex-wrap items-center gap-6 text-xs text-[#475B7A] tabular-nums">
          <span className="font-semibold text-[#0B2559]">
            {t('common.movementsCount', { n: filtered.length })}
          </span>
          <span>
            {t('hist.entriesSummary')}{' '}
            <strong className="text-emerald-700 font-mono">+{formatQty(summary.inQty, lang)}</strong> (
            {formatMoney(summary.inVal, currency, lang)})
          </span>
          <span>
            {t('hist.exitsSummary')}{' '}
            <strong className="text-[#C81425] font-mono">-{formatQty(summary.outQty, lang)}</strong> (
            {formatMoney(summary.outVal, currency, lang)})
          </span>
        </div>
      </div>

      {/* Movements Table */}
      <div className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-[#5A6E8C]">
            {t('hist.empty')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-[#D6E2F0] bg-[#F1F5FB] text-xs font-medium text-[#35507D]">
                  <th className="py-3 px-4 text-start">{t('common.date')}</th>
                  <th className="py-3 px-4 text-start">{t('quick.colArticle')}</th>
                  <th className="py-3 px-4 text-start">{t('hist.colOriginRef')}</th>
                  <th className="py-3 px-4 text-start">{t('hist.colActor')}</th>
                  <th className="py-3 px-4 text-end">{t('dash.colQuantity')}</th>
                  <th className="py-3 px-4 text-end">{t('quick.colBeforeAfter')}</th>
                  <th className="py-3 px-4 text-end">{t('techInv.colAmount')}</th>
                  <th className="py-3 px-3 text-end w-20"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF1F8] text-sm">
                {filtered.map((m) => {
                  const isIn = m.type === 'IN';
                  return (
                    <tr key={m.id} className="hover:bg-[#F4F7FC] transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-[#475B7A] whitespace-nowrap tabular-nums">
                        {formatDateFr(m.movementDate, lang)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#0B2559]">{m.productName}</p>
                        <p className="font-mono text-xs text-[#5A6E8C]">{m.productSku}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-xs font-medium text-[#0B2559]">{m.referenceLabel}</p>
                        <p className="text-xs text-[#5A6E8C]">
                          {sourceLabels[m.source] || m.source}
                          {m.notes ? ` · ${m.notes}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#0B2559] whitespace-nowrap">
                        {m.actorName || '—'}
                      </td>
                      <td className="py-3 px-4 text-end whitespace-nowrap font-mono text-xs font-semibold tabular-nums">
                        <span
                          className={`inline-flex items-center gap-1 ${
                            isIn ? 'text-emerald-700' : 'text-[#C81425]'
                          }`}
                        >
                          {isIn ? (
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                          {isIn ? '+' : '-'}
                          {formatQty(m.quantity, lang)} {tUnit(m.productUnit)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-end font-mono text-xs text-[#475B7A] whitespace-nowrap tabular-nums" dir="ltr">
                        {formatQty(m.stockBefore, lang)} → {formatQty(m.stockAfter, lang)}
                      </td>
                      <td className="py-3 px-4 text-end font-mono text-xs font-medium text-[#0B2559] whitespace-nowrap tabular-nums">
                        {formatMoney(m.totalAmount, currency, lang)}
                      </td>
                      <td className="py-3 px-3 text-end whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => requestDeleteOne(m)}
                          title={t('hist.deleteLineTitle')}
                          className="p-1.5 text-[#6C809E] hover:text-[#C81425] hover:bg-red-50 rounded-md transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

