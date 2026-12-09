import React from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  FilePlus2,
  PackagePlus,
  Zap,
} from 'lucide-react';
import type {
  ActiveTab,
  CurrencyCode,
  Product,
  StockMovement,
  SupplierInvoice,
  TechnicianInvoice,
} from '../types';
import { formatDateFr, formatMoney, formatMonthLabel, formatQty } from '../utils/format';
import { getTodayIso } from '../services/stockService';
import { useI18n } from '../i18n/LanguageContext';

interface DashboardViewProps {
  products: Product[];
  movements: StockMovement[];
  supplierInvoices: SupplierInvoice[];
  technicianInvoices: TechnicianInvoice[];
  currency: CurrencyCode;
  loading: boolean;
  onNavigate: (tab: ActiveTab) => void;
  onQuickRestock: (productId: string) => void;
}

export function DashboardView({
  products,
  movements,
  supplierInvoices,
  technicianInvoices,
  currency,
  loading,
  onNavigate,
  onQuickRestock,
}: DashboardViewProps) {
  const { lang, t, tCat, tUnit } = useI18n();

  const currentMonthKey = getTodayIso().slice(0, 7);
  const monthLabel = formatMonthLabel(currentMonthKey, lang);

  const lowStockProducts = products
    .filter((p) => p.currentStock <= p.minThreshold)
    .sort((a, b) => {
      if (a.currentStock === 0 && b.currentStock > 0) return -1;
      if (b.currentStock === 0 && a.currentStock > 0) return 1;
      const ratioA = a.minThreshold > 0 ? a.currentStock / a.minThreshold : 1;
      const ratioB = b.minThreshold > 0 ? b.currentStock / b.minThreshold : 1;
      return ratioA - ratioB;
    });

  const outOfStockCount = lowStockProducts.filter((p) => p.currentStock === 0).length;

  const totalStockValue = products.reduce(
    (sum, p) => sum + p.currentStock * p.purchasePrice,
    0
  );

  const monthPurchases = supplierInvoices
    .filter((inv) => inv.monthKey === currentMonthKey)
    .reduce((sum, inv) => sum + inv.totalAmount, 0);

  const monthPurchasesCount = supplierInvoices.filter(
    (inv) => inv.monthKey === currentMonthKey
  ).length;

  const monthTechBilling = technicianInvoices
    .filter((inv) => inv.monthKey === currentMonthKey)
    .reduce((sum, inv) => sum + inv.totalAmount, 0);

  const monthTechCount = technicianInvoices.filter(
    (inv) => inv.monthKey === currentMonthKey
  ).length;

  const recentMovements = movements.slice(0, 8);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white border border-[#D6E2F0] rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-[#D6E2F0] rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Empty workspace prompt */}
      {products.length === 0 && (
        <div className="bg-white border border-[#D6E2F0] rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-[#0B2559]">
              {t('dash.emptyTitle')}
            </h2>
            <p className="text-sm text-[#475B7A]">{t('dash.emptyDesc')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('supplier-invoices')}
              className="flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg transition-colors whitespace-nowrap"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>{t('dash.newPurchaseInvoice')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('stock')}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#0B2559] bg-white hover:bg-[#F1F5FB] border border-[#D6E2F0] rounded-lg transition-colors whitespace-nowrap"
            >
              <PackagePlus className="w-4 h-4" />
              <span>{t('dash.addProduct')}</span>
            </button>
          </div>
        </div>
      )}

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-[#D6E2F0] rounded-xl p-5">
          <p className="text-xs font-medium text-[#475B7A]">{t('dash.kpiStockValue')}</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#0B2559] tabular-nums">
            {formatMoney(totalStockValue, currency, lang)}
          </p>
          <p className="mt-2 text-xs text-[#5A6E8C] tabular-nums">
            {t('dash.kpiRefsTracked', { n: products.length })}
          </p>
        </div>

        <div className="bg-white border border-[#D6E2F0] rounded-xl p-5">
          <p className="text-xs font-medium text-[#475B7A]">{t('dash.kpiLowAlerts')}</p>
          <div className="mt-2 flex items-baseline gap-2.5">
            <p
              className={`font-mono text-2xl font-semibold tabular-nums ${
                lowStockProducts.length > 0 ? 'text-amber-700' : 'text-emerald-800'
              }`}
            >
              {lowStockProducts.length}
            </p>
            <span className="text-xs font-medium text-[#475B7A]">
              {outOfStockCount > 0
                ? t('dash.kpiOutOfStock', { n: outOfStockCount })
                : lowStockProducts.length > 0
                  ? t('dash.kpiToRestock')
                  : t('dash.kpiHealthy')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('stock')}
            className="mt-2 text-xs font-semibold text-[#1547A8] underline underline-offset-2 hover:text-[#0B2559] transition-colors"
          >
            {t('dash.viewCatalog')}
          </button>
        </div>

        <div className="bg-white border border-[#D6E2F0] rounded-xl p-5">
          <p className="text-xs font-medium text-[#475B7A]">
            {t('dash.kpiSupplierPurchases', { month: monthLabel })}
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#0B2559] tabular-nums">
            {formatMoney(monthPurchases, currency, lang)}
          </p>
          <p className="mt-2 text-xs text-[#5A6E8C] tabular-nums">
            {t('dash.kpiRecordedInvoices', { n: monthPurchasesCount })}
          </p>
        </div>

        <div className="bg-white border border-[#D6E2F0] rounded-xl p-5">
          <p className="text-xs font-medium text-[#475B7A]">
            {t('dash.kpiTechBilling', { month: monthLabel })}
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#1547A8] tabular-nums">
            {formatMoney(monthTechBilling, currency, lang)}
          </p>
          <p className="mt-2 text-xs text-[#5A6E8C] tabular-nums">
            {t('dash.kpiIssuedInvoices', { n: monthTechCount })}
          </p>
        </div>
      </div>

      {/* Main 2-column operational grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Low stock alerts panel */}
        <section className="xl:col-span-6 bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#D6E2F0] flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B2559]">
                {t('dash.alertsPanelTitle')}
              </h2>
              <p className="text-xs text-[#5A6E8C] mt-0.5">{t('dash.alertsPanelSub')}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('supplier-invoices')}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B2559] bg-white hover:bg-[#F1F5FB] border border-[#D6E2F0] rounded-lg transition-colors whitespace-nowrap"
              >
                <FilePlus2 className="w-3.5 h-3.5 text-[#1547A8]" />
                <span>{t('dash.purchaseInvoiceBtn')}</span>
              </button>
            </div>
          </div>

          {lowStockProducts.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-[#0B2559]">{t('dash.noLowStockTitle')}</p>
              <p className="text-xs text-[#5A6E8C] mt-1">{t('dash.noLowStockSub')}</p>
            </div>
          ) : (
            <div className="divide-y divide-[#EBF1F8]">
              {lowStockProducts.map((p) => {
                const isRupture = p.currentStock === 0;
                const deficit = Math.max(0, p.minThreshold - p.currentStock);
                return (
                  <div
                    key={p.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F4F7FC] transition-colors flex-wrap sm:flex-nowrap"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 ${
                            isRupture ? 'text-[#E11D2E]' : 'text-amber-700'
                          }`}
                        />
                        <p className="text-sm font-medium text-[#0B2559] truncate">{p.name}</p>
                      </div>
                      <p className="text-xs text-[#5A6E8C] mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono">{p.sku}</span>
                        <span>·</span>
                        <span>{tCat(p.category)}</span>
                        {p.supplierName && (
                          <>
                            <span>·</span>
                            <span>{t('dash.supplierPrefix', { name: p.supplierName })}</span>
                          </>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="text-end me-1">
                        <p
                          className={`font-mono text-sm font-semibold tabular-nums ${
                            isRupture ? 'text-[#C81425]' : 'text-amber-700'
                          }`}
                        >
                          {formatQty(p.currentStock, lang)} / {formatQty(p.minThreshold, lang)}{' '}
                          {tUnit(p.unit)}
                        </p>
                        <p className="text-xs text-[#5A6E8C] tabular-nums">
                          {isRupture
                            ? t('dash.totalStockout')
                            : deficit > 0
                              ? t('dash.missingQty', { qty: formatQty(deficit, lang) })
                              : t('dash.thresholdReached')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onQuickRestock(p.id)}
                        className="px-3 py-1.5 text-xs font-semibold text-[#1547A8] bg-[#EBF2FC] hover:bg-[#DCE9FB] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
                      >
                        {t('dash.stockEntryBtn')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent movements panel */}
        <section className="xl:col-span-6 bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#D6E2F0] flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B2559]">
                {t('dash.recentMovementsTitle')}
              </h2>
              <p className="text-xs text-[#5A6E8C] mt-0.5">{t('dash.recentMovementsSub')}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('quick-move')}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg transition-colors whitespace-nowrap"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{t('nav.quickMove')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="px-2.5 py-1.5 text-xs font-semibold text-[#1547A8] hover:text-[#0B2559] transition-colors whitespace-nowrap"
              >
                {t('dash.viewAll')}
              </button>
            </div>
          </div>

          {recentMovements.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-[#0B2559]">{t('dash.noMovementsTitle')}</p>
              <p className="text-xs text-[#5A6E8C] mt-1">{t('dash.noMovementsSub')}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-[#D6E2F0] text-xs font-medium text-[#35507D] bg-[#F1F5FB]">
                    <th className="py-2.5 px-4 text-start">{t('common.date')}</th>
                    <th className="py-2.5 px-4 text-start">{t('dash.colArticleOrigin')}</th>
                    <th className="py-2.5 px-4 text-end">{t('dash.colQuantity')}</th>
                    <th className="py-2.5 px-4 text-end">{t('dash.colStockAfter')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1F8] text-sm">
                  {recentMovements.map((m) => {
                    const isIn = m.type === 'IN';
                    return (
                      <tr key={m.id} className="hover:bg-[#F4F7FC] transition-colors">
                        <td className="py-2.5 px-4 font-mono text-xs text-[#475B7A] whitespace-nowrap tabular-nums">
                          {formatDateFr(m.movementDate, lang)}
                        </td>
                        <td className="py-2.5 px-4 min-w-[180px]">
                          <p className="font-medium text-[#0B2559] truncate max-w-[230px]">
                            {m.productName}
                          </p>
                          <p className="text-xs text-[#5A6E8C] truncate max-w-[230px]">
                            {m.referenceLabel}
                            {m.actorName ? ` · ${m.actorName}` : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-4 text-end whitespace-nowrap font-mono text-xs font-semibold tabular-nums">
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
                        <td className="py-2.5 px-4 text-end whitespace-nowrap font-mono text-xs text-[#0B2559] tabular-nums">
                          {formatQty(m.stockAfter, lang)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
