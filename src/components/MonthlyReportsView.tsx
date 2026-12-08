import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Calendar, Download, Printer } from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import type {
  CurrencyCode,
  Product,
  StockMovement,
  SupplierInvoice,
  TechnicianInvoice,
} from '../types';
import {
  downloadCsv,
  formatMoney,
  formatMonthLabel,
  formatQty,
  getRecentMonthKeys,
} from '../utils/format';

interface MonthlyReportsViewProps {
  companyName: string;
  products: Product[];
  movements: StockMovement[];
  supplierInvoices: SupplierInvoice[];
  technicianInvoices: TechnicianInvoice[];
  currency: CurrencyCode;
}

export function MonthlyReportsView({
  companyName,
  products,
  movements,
  supplierInvoices,
  technicianInvoices,
  currency,
}: MonthlyReportsViewProps) {
  const { lang, t, tUnit } = useI18n();

  const monthOptions = useMemo(() => {
    const set = new Set<string>(getRecentMonthKeys(12));
    movements.forEach((m) => set.add(m.monthKey));
    supplierInvoices.forEach((i) => set.add(i.monthKey));
    technicianInvoices.forEach((i) => set.add(i.monthKey));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [movements, supplierInvoices, technicianInvoices]);

  const [selectedMonth, setSelectedMonth] = useState<string>(() => monthOptions[0]);

  useEffect(() => {
    if (monthOptions.length > 0 && !monthOptions.includes(selectedMonth)) {
      setSelectedMonth(monthOptions[0]);
    }
  }, [monthOptions, selectedMonth]);

  // Monthly filtered datasets
  const monthMovements = useMemo(
    () => movements.filter((m) => m.monthKey === selectedMonth),
    [movements, selectedMonth]
  );

  const monthSupplierInvoices = useMemo(
    () => supplierInvoices.filter((i) => i.monthKey === selectedMonth),
    [supplierInvoices, selectedMonth]
  );

  const monthTechInvoices = useMemo(
    () => technicianInvoices.filter((i) => i.monthKey === selectedMonth),
    [technicianInvoices, selectedMonth]
  );

  // KPI metrics for selected month
  const kpis = useMemo(() => {
    const purchasesTotal = monthSupplierInvoices.reduce((s, i) => s + i.totalAmount, 0);
    const purchasesQty = monthSupplierInvoices.reduce((s, i) => s + i.totalQuantity, 0);
    const techTotal = monthTechInvoices.reduce((s, i) => s + i.totalAmount, 0);
    const techQty = monthTechInvoices.reduce((s, i) => s + i.totalQuantity, 0);
    const totalInQty = monthMovements
      .filter((m) => m.type === 'IN')
      .reduce((s, m) => s + m.quantity, 0);
    const totalOutQty = monthMovements
      .filter((m) => m.type === 'OUT')
      .reduce((s, m) => s + m.quantity, 0);
    const totalStockValue = products.reduce(
      (s, p) => s + p.currentStock * p.purchasePrice,
      0
    );

    return {
      purchasesTotal,
      purchasesQty,
      techTotal,
      techQty,
      totalInQty,
      totalOutQty,
      totalStockValue,
      balance: techTotal - purchasesTotal,
    };
  }, [monthSupplierInvoices, monthTechInvoices, monthMovements, products]);

  // 6-month comparative chart data
  const sixMonthTrend = useMemo(() => {
    const recent6 = getRecentMonthKeys(6).reverse();
    return recent6.map((mk) => {
      const achats = supplierInvoices
        .filter((i) => i.monthKey === mk)
        .reduce((s, i) => s + i.totalAmount, 0);
      const facturationTech = technicianInvoices
        .filter((i) => i.monthKey === mk)
        .reduce((s, i) => s + i.totalAmount, 0);
      const fullLabel = formatMonthLabel(mk, lang);
      const shortMonth =
        lang === 'ja'
          ? fullLabel
          : lang === 'ar'
            ? `${fullLabel.split(' ')[0]} ${mk.slice(2, 4)}`
            : `${fullLabel.split(' ')[0].slice(0, 4)} ${mk.slice(2, 4)}`;
      return {
        month: shortMonth,
        Achats: Math.round(achats * 100) / 100,
        Facturation: Math.round(facturationTech * 100) / 100,
      };
    });
  }, [supplierInvoices, technicianInvoices, lang]);

  // Technician breakdown for selected month
  const technicianBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { name: string; code: string; invoicesCount: number; qty: number; total: number }
    >();
    for (const inv of monthTechInvoices) {
      const prev = map.get(inv.technicianName) ?? {
        name: inv.technicianName,
        code: inv.technicianCode,
        invoicesCount: 0,
        qty: 0,
        total: 0,
      };
      prev.invoicesCount += 1;
      prev.qty += inv.totalQuantity;
      prev.total += inv.totalAmount;
      map.set(inv.technicianName, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [monthTechInvoices]);

  // Supplier breakdown for selected month
  const supplierBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { name: string; invoicesCount: number; qty: number; total: number }
    >();
    for (const inv of monthSupplierInvoices) {
      const prev = map.get(inv.supplierName) ?? {
        name: inv.supplierName,
        invoicesCount: 0,
        qty: 0,
        total: 0,
      };
      prev.invoicesCount += 1;
      prev.qty += inv.totalQuantity;
      prev.total += inv.totalAmount;
      map.set(inv.supplierName, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [monthSupplierInvoices]);

  // Product-level activity breakdown for selected month
  const productBreakdown = useMemo(() => {
    const map = new Map<
      string,
      {
        productId: string;
        sku: string;
        name: string;
        unit: string;
        inQty: number;
        outQty: number;
        inVal: number;
        outVal: number;
      }
    >();

    for (const m of monthMovements) {
      const prev = map.get(m.productId) ?? {
        productId: m.productId,
        sku: m.productSku,
        name: m.productName,
        unit: m.productUnit,
        inQty: 0,
        outQty: 0,
        inVal: 0,
        outVal: 0,
      };
      if (m.type === 'IN') {
        prev.inQty += m.quantity;
        prev.inVal += m.totalAmount;
      } else {
        prev.outQty += m.quantity;
        prev.outVal += m.totalAmount;
      }
      map.set(m.productId, prev);
    }

    return Array.from(map.values())
      .map((row) => {
        const prod = products.find((p) => p.id === row.productId);
        return {
          ...row,
          currentStock: prod?.currentStock ?? 0,
          minThreshold: prod?.minThreshold ?? 0,
        };
      })
      .sort((a, b) => b.outQty + b.inQty - (a.outQty + a.inQty));
  }, [monthMovements, products]);

  const monthLabel = formatMonthLabel(selectedMonth, lang);

  function handleExportMonthlyCsv() {
    downloadCsv(
      `rapport-mensuel-${selectedMonth}.csv`,
      [
        t('rep.periodLabel').replace(':', '').trim(),
        t('common.sku'),
        t('stock.fieldName'),
        t('stock.fieldUnit'),
        t('rep.colIn'),
        t('quick.colValue'),
        t('rep.colOut'),
        t('rep.colOutValue'),
        t('rep.colVariation'),
        t('stock.colCurrentStock'),
        t('stock.colAlertThreshold'),
      ],
      productBreakdown.map((r) => [
        monthLabel,
        r.sku,
        r.name,
        tUnit(r.unit),
        r.inQty,
        Math.round(r.inVal * 100) / 100,
        r.outQty,
        Math.round(r.outVal * 100) / 100,
        r.inQty - r.outQty,
        r.currentStock,
        r.minThreshold,
      ])
    );
  }

  return (
    <div className="space-y-6">
      {/* Month selector & export bar */}
      <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-3">
          <Calendar className="w-4 h-4 text-emerald-800" />
          <label htmlFor="report-month" className="text-xs font-medium text-emerald-950">
            {t('rep.periodLabel')}
          </label>
          <select
            id="report-month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-1.5 text-sm font-medium bg-white border border-emerald-300 rounded-lg text-slate-900 focus:outline-none focus:border-emerald-600"
          >
            {monthOptions.map((mk) => (
              <option key={mk} value={mk}>
                {formatMonthLabel(mk, lang)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportMonthlyCsv}
            disabled={productBreakdown.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-950 bg-white border border-emerald-300 hover:bg-emerald-50 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('common.exportCsv')}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#064E3B] hover:bg-emerald-900 rounded-lg whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t('common.printPdf')}</span>
          </button>
        </div>
      </div>

      {/* Printable Header */}
      <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl p-5 flex items-center justify-between gap-4">
        <div>
          <p className="text-xs text-emerald-900/75">{t('rep.subtitle')}</p>
          <h2 className="font-display text-xl font-semibold text-emerald-950 mt-0.5">
            {companyName} — {monthLabel}
          </h2>
        </div>
        <div className="text-end text-xs text-emerald-900/75 font-mono tabular-nums shrink-0">
          <p>{t('rep.currentStockVal')}</p>
          <p className="text-sm font-semibold text-emerald-950 mt-0.5">
            {formatMoney(kpis.totalStockValue, currency, lang)}
          </p>
        </div>
      </div>

      {/* Monthly KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl p-5">
          <p className="text-xs font-medium text-emerald-900/80">{t('rep.purchasesTitle')}</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-950 tabular-nums">
            {formatMoney(kpis.purchasesTotal, currency, lang)}
          </p>
          <p className="mt-1.5 text-xs text-emerald-900/75 tabular-nums">
            {t('common.invoicesCount', { n: monthSupplierInvoices.length })} · +{formatQty(kpis.purchasesQty, lang)}{' '}
            {t('common.unitShort')}
          </p>
        </div>

        <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl p-5">
          <p className="text-xs font-medium text-emerald-900/80">{t('rep.techBillingTitle')}</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-900 tabular-nums">
            {formatMoney(kpis.techTotal, currency, lang)}
          </p>
          <p className="mt-1.5 text-xs text-emerald-900/75 tabular-nums">
            {t('common.invoicesCount', { n: monthTechInvoices.length })} · -{formatQty(kpis.techQty, lang)}{' '}
            {t('common.unitShort')}
          </p>
        </div>

        <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl p-5">
          <p className="text-xs font-medium text-emerald-900/80">{t('rep.physicalFlow')}</p>
          <p className="mt-2 font-mono text-xl font-semibold text-emerald-950 tabular-nums" dir="ltr">
            <span className="text-emerald-800">+{formatQty(kpis.totalInQty, lang)}</span>
            <span className="text-emerald-400 mx-1.5">/</span>
            <span className="text-red-700">-{formatQty(kpis.totalOutQty, lang)}</span>
          </p>
          <p className="mt-1.5 text-xs text-emerald-900/75 tabular-nums">
            {t('rep.recordedMovements', { n: monthMovements.length })}
          </p>
        </div>

        <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl p-5">
          <p className="text-xs font-medium text-emerald-900/80">{t('rep.balanceTitle')}</p>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              kpis.balance >= 0 ? 'text-emerald-800' : 'text-emerald-950'
            }`}
          >
            {kpis.balance >= 0 ? '+' : ''}
            {formatMoney(kpis.balance, currency, lang)}
          </p>
          <p className="mt-1.5 text-xs text-emerald-900/75">{t('rep.netMonthlyDiff')}</p>
        </div>
      </div>

      {/* 6-month trend chart */}
      <section className="bg-[#D1FAE5] border border-emerald-300 rounded-xl p-5 no-print">
        <div className="mb-4">
          <h3 className="font-display text-sm font-semibold text-emerald-950">
            {t('rep.chartTitle')}
          </h3>
          <p className="text-xs text-emerald-900/75 mt-0.5">
            {t('rep.chartSub', { currency })}
          </p>
        </div>
        <div className="h-64 w-full bg-white rounded-lg p-3 border border-emerald-200" dir="ltr">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
            <BarChart data={sixMonthTrend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#334155' }} />
              <YAxis tick={{ fontSize: 12, fill: '#334155' }} />
              <Tooltip
                formatter={(value: unknown) => formatMoney(Number(value) || 0, currency, lang)}
                contentStyle={{
                  borderRadius: '8px',
                  border: '1px solid #A7F3D0',
                  fontSize: '12px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="Achats" name={t('rep.purchasesTitle')} fill="#064E3B" radius={[4, 4, 0, 0]} />
              <Bar
                dataKey="Facturation"
                name={t('rep.techBillingTitle')}
                fill="#10B981"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Split breakdowns: Technicians & Suppliers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#D1FAE5] border border-emerald-300 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-emerald-300/80">
            <h3 className="font-display text-sm font-semibold text-emerald-950">
              {t('rep.byTechTitle', { month: monthLabel })}
            </h3>
          </div>
          {technicianBreakdown.length === 0 ? (
            <div className="p-8 text-center text-xs text-emerald-900/75">
              {t('rep.noTechMonth')}
            </div>
          ) : (
            <table className="w-full text-start border-collapse text-sm">
              <thead>
                <tr className="border-b border-emerald-300/80 bg-emerald-200/60 text-xs font-medium text-emerald-900">
                  <th className="py-2.5 px-4 text-start">{t('rep.colTechnician')}</th>
                  <th className="py-2.5 px-4 text-end">{t('rep.colInvoices')}</th>
                  <th className="py-2.5 px-4 text-end">{t('rep.colUnits')}</th>
                  <th className="py-2.5 px-4 text-end">{t('techInv.colAmount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-200/90">
                {technicianBreakdown.map((tech) => (
                  <tr key={tech.name}>
                    <td className="py-2.5 px-4 font-medium text-emerald-950">
                      {tech.name}
                      {tech.code && (
                        <span className="ms-1.5 font-mono text-xs text-emerald-900/70">· {tech.code}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs text-emerald-900/80 tabular-nums">
                      {tech.invoicesCount}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs text-emerald-900/80 tabular-nums">
                      {formatQty(tech.qty, lang)}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs font-semibold text-emerald-950 tabular-nums">
                      {formatMoney(tech.total, currency, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="bg-[#D1FAE5] border border-emerald-300 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-emerald-300/80">
            <h3 className="font-display text-sm font-semibold text-emerald-950">
              {t('rep.bySupplierTitle', { month: monthLabel })}
            </h3>
          </div>
          {supplierBreakdown.length === 0 ? (
            <div className="p-8 text-center text-xs text-emerald-900/75">
              {t('rep.noSupplierMonth')}
            </div>
          ) : (
            <table className="w-full text-start border-collapse text-sm">
              <thead>
                <tr className="border-b border-emerald-300/80 bg-emerald-200/60 text-xs font-medium text-emerald-900">
                  <th className="py-2.5 px-4 text-start">{t('rep.colSupplier')}</th>
                  <th className="py-2.5 px-4 text-end">{t('rep.colInvoices')}</th>
                  <th className="py-2.5 px-4 text-end">{t('rep.colUnits')}</th>
                  <th className="py-2.5 px-4 text-end">{t('techInv.colAmount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-200/90">
                {supplierBreakdown.map((s) => (
                  <tr key={s.name}>
                    <td className="py-2.5 px-4 font-medium text-emerald-950">{s.name}</td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs text-emerald-900/80 tabular-nums">
                      {s.invoicesCount}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs text-emerald-900/80 tabular-nums">
                      {formatQty(s.qty, lang)}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs font-semibold text-emerald-950 tabular-nums">
                      {formatMoney(s.total, currency, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      {/* Product-level monthly movement ledger */}
      <section className="bg-[#D1FAE5] border border-emerald-300 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-emerald-300/80">
          <h3 className="font-display text-sm font-semibold text-emerald-950">
            {t('rep.ledgerTitle', { month: monthLabel })}
          </h3>
        </div>
        {productBreakdown.length === 0 ? (
          <div className="p-10 text-center text-xs text-emerald-900/75">
            {t('rep.noMonthMovements', { month: monthLabel })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-sm">
              <thead>
                <tr className="border-b border-emerald-300/80 bg-emerald-200/60 text-xs font-medium text-emerald-900">
                  <th className="py-2.5 px-4 text-start">{t('rep.colSkuProduct')}</th>
                  <th className="py-2.5 px-4 text-end">{t('rep.colIn')}</th>
                  <th className="py-2.5 px-4 text-end">{t('rep.colOut')}</th>
                  <th className="py-2.5 px-4 text-end">{t('rep.colVariation')}</th>
                  <th className="py-2.5 px-4 text-end">{t('rep.colOutValue')}</th>
                  <th className="py-2.5 px-4 text-end">{t('stock.colCurrentStock')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-200/90">
                {productBreakdown.map((r) => {
                  const net = r.inQty - r.outQty;
                  const low = r.currentStock <= r.minThreshold;
                  return (
                    <tr key={r.productId}>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-emerald-950">{r.name}</p>
                        <p className="font-mono text-xs text-emerald-900/75">{r.sku}</p>
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono text-xs text-emerald-800 tabular-nums">
                        +{formatQty(r.inQty, lang)} {tUnit(r.unit)}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono text-xs text-red-700 tabular-nums">
                        -{formatQty(r.outQty, lang)} {tUnit(r.unit)}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono text-xs font-semibold text-emerald-950 tabular-nums">
                        {net >= 0 ? '+' : ''}
                        {formatQty(net, lang)}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono text-xs text-emerald-900 tabular-nums">
                        {formatMoney(r.outVal, currency, lang)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-end font-mono text-xs font-semibold tabular-nums ${
                          low ? 'text-amber-700' : 'text-emerald-950'
                        }`}
                      >
                        {formatQty(r.currentStock, lang)} {tUnit(r.unit)}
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
  );
}

