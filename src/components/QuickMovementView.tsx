import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Search,
} from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import { getTodayIso, recordQuickMovement } from '../services/stockService';
import {
  FIELD_LIMITS,
  type CurrencyCode,
  type Product,
  type StockMovement,
  type Supplier,
  type Technician,
} from '../types';
import { formatMoney, formatPackBreakdown, formatQty } from '../utils/format';

interface QuickMovementViewProps {
  workspaceId: string;
  uid: string;
  products: Product[];
  movements: StockMovement[];
  technicians: Technician[];
  suppliers: Supplier[];
  currency: CurrencyCode;
  preselectedProductId: string | null;
  onClearPreselect: () => void;
}

const QUICK_QTY_PRESETS = [1, 5, 10, 25, 50];

export function QuickMovementView({
  workspaceId,
  uid,
  products,
  movements,
  technicians,
  suppliers,
  currency,
  preselectedProductId,
  onClearPreselect,
}: QuickMovementViewProps) {
  const { lang, t, tCat, tUnit } = useI18n();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState<string>('');
  const [moveType, setMoveType] = useState<'IN' | 'OUT'>('OUT');
  const [qtyMode, setQtyMode] = useState<'UNIT' | 'PACK'>('UNIT');
  const [quantity, setQuantity] = useState<string>('1');
  const [actorName, setActorName] = useState('');
  const [referenceLabel, setReferenceLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [movementDate, setMovementDate] = useState(getTodayIso());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedProductId) {
      setSelectedId(preselectedProductId);
      setMoveType('IN');
      setQtyMode('UNIT');
      onClearPreselect();
    } else if (products.length > 0 && (!selectedId || !products.some((p) => p.id === selectedId))) {
      setSelectedId(products[0].id);
    } else if (products.length === 0 && selectedId) {
      setSelectedId('');
    }
  }, [preselectedProductId, products, selectedId, onClearPreselect]);

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category));
    return Array.from(set).sort();
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        tCat(p.category).toLowerCase().includes(q) ||
        p.location.toLowerCase().includes(q)
      );
    });
  }, [products, search, categoryFilter, tCat]);

  const selectedProduct = products.find((p) => p.id === selectedId) ?? null;
  const packSize = Math.round(selectedProduct?.unitsPerPack ?? 1);
  const hasPack = packSize > 1;
  const parsedQty = Number(quantity) || 0;
  const effectiveQty = hasPack && qtyMode === 'PACK' ? parsedQty * packSize : parsedQty;
  const projectedStock = selectedProduct
    ? moveType === 'IN'
      ? selectedProduct.currentStock + effectiveQty
      : selectedProduct.currentStock - effectiveQty
    : 0;
  const insufficientStock = selectedProduct !== null && moveType === 'OUT' && projectedStock < 0;
  const willTriggerLowAlert =
    selectedProduct !== null &&
    projectedStock >= 0 &&
    projectedStock <= selectedProduct.minThreshold;
  const selectedPackBreakdown = selectedProduct
    ? formatPackBreakdown(
        selectedProduct.currentStock,
        selectedProduct.unitsPerPack,
        tUnit(selectedProduct.packUnit || 'Boîte'),
        lang
      )
    : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedProduct) return;
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      await recordQuickMovement(workspaceId, uid, {
        product: selectedProduct,
        type: moveType,
        quantity: effectiveQty,
        actorName,
        referenceLabel,
        notes,
        movementDate,
      });
      setSuccessMsg(
        t(moveType === 'IN' ? 'quick.successIn' : 'quick.successOut', {
          qty: formatQty(effectiveQty, lang),
          unit: tUnit(selectedProduct.unit),
          name: selectedProduct.name,
        })
      );
      setQuantity('1');
      setReferenceLabel('');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('quick.errorSave'));
    } finally {
      setSubmitting(false);
    }
  }

  const todayMovements = movements.slice(0, 6);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: fast clickable product picker */}
        <section className="lg:col-span-7 bg-[#D1FAE5] border border-emerald-300 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-emerald-300/80 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-emerald-700/70 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('quick.searchPlaceholder')}
                  className="w-full ps-9 pe-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg text-slate-800 focus:outline-none focus:border-emerald-600"
              >
                <option value="ALL">{t('common.allCategories')}</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {tCat(c)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="p-10 text-center text-sm text-emerald-900/75">
              {t('quick.noResults')}
            </div>
          ) : (
            <div className="max-h-[540px] overflow-y-auto divide-y divide-emerald-200/90">
              {filteredProducts.map((p) => {
                const isSelected = p.id === selectedId;
                const isLow = p.currentStock <= p.minThreshold;
                const isZero = p.currentStock === 0;
                const pBreakdown = formatPackBreakdown(
                  p.currentStock,
                  p.unitsPerPack,
                  tUnit(p.packUnit || 'Boîte'),
                  lang
                );
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(p.id);
                      setQtyMode('UNIT');
                      setError(null);
                      setSuccessMsg(null);
                    }}
                    className={`w-full text-start px-4 py-3.5 flex items-center justify-between gap-4 transition-colors ${
                      isSelected ? 'bg-white/90' : 'hover:bg-emerald-200/45'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-emerald-900/75">{p.sku}</span>
                        <span className="text-emerald-400">/</span>
                        <span className="text-xs text-emerald-900/75 truncate">{tCat(p.category)}</span>
                      </div>
                      <p className="text-sm font-medium mt-0.5 truncate text-emerald-950">
                        {p.name}
                      </p>
                    </div>
                    <div className="text-end shrink-0">
                      <p
                        className={`font-mono text-sm font-semibold tabular-nums ${
                          isZero
                            ? 'text-red-700'
                            : isLow
                              ? 'text-amber-700'
                              : 'text-emerald-950'
                        }`}
                      >
                        {formatQty(p.currentStock, lang)} {tUnit(p.unit)}
                      </p>
                      {pBreakdown && (
                        <p className="text-[11px] font-mono text-emerald-800 tabular-nums">
                          {pBreakdown}
                        </p>
                      )}
                      <p className="text-xs text-emerald-900/75 tabular-nums">
                        {t('quick.threshold', { val: formatQty(p.minThreshold, lang) })}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: intuitive fast movement entry form */}
        <section className="lg:col-span-5 bg-[#D1FAE5] border border-emerald-300 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-emerald-950">
              {t('quick.title')}
            </h2>
            <p className="text-xs text-emerald-900/75 mt-0.5">
              {t('quick.subtitle')}
            </p>
          </div>

          {!selectedProduct ? (
            <div className="py-10 text-center text-sm text-emerald-900/75">
              {t('quick.selectPrompt')}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Selected product summary */}
              <div className="p-3.5 rounded-lg bg-white border border-emerald-300 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-mono text-emerald-900/75">{selectedProduct.sku}</p>
                  <p className="text-sm font-semibold text-emerald-950 truncate">
                    {selectedProduct.name}
                  </p>
                </div>
                <div className="text-end shrink-0">
                  <p className="text-xs text-emerald-900/75">{t('quick.available')}</p>
                  <p className="font-mono text-sm font-semibold text-emerald-950 tabular-nums">
                    {formatQty(selectedProduct.currentStock, lang)} {tUnit(selectedProduct.unit)}
                  </p>
                  {selectedPackBreakdown && (
                    <p className="text-[11px] font-mono text-emerald-800 tabular-nums">
                      {selectedPackBreakdown}
                    </p>
                  )}
                </div>
              </div>

              {/* Type toggle */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMoveType('IN')}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg border text-sm font-medium transition-colors whitespace-nowrap ${
                    moveType === 'IN'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-emerald-950 border-emerald-300 hover:bg-emerald-50'
                  }`}
                >
                  <ArrowDownLeft className="w-4 h-4" />
                  <span>{t('quick.entry')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMoveType('OUT')}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg border text-sm font-medium transition-colors whitespace-nowrap ${
                    moveType === 'OUT'
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-white text-emerald-950 border-emerald-300 hover:bg-emerald-50'
                  }`}
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span>{t('quick.exit')}</span>
                </button>
              </div>

              {/* Quantity input + unit/pack toggle + quick buttons */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-emerald-950">
                    {t('quick.quantityUnit', {
                      unit:
                        hasPack && qtyMode === 'PACK'
                          ? tUnit(selectedProduct.packUnit || 'Boîte')
                          : tUnit(selectedProduct.unit),
                    })}
                  </label>
                  {hasPack && (
                    <div className="inline-flex items-center gap-1 p-0.5 bg-emerald-200/70 rounded-md">
                      <button
                        type="button"
                        onClick={() => setQtyMode('UNIT')}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                          qtyMode === 'UNIT'
                            ? 'bg-white text-emerald-950 shadow-xs'
                            : 'text-emerald-900 hover:text-emerald-950'
                        }`}
                      >
                        {t('pack.modeUnit', { unit: tUnit(selectedProduct.unit) })}
                      </button>
                      <button
                        type="button"
                        onClick={() => setQtyMode('PACK')}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                          qtyMode === 'PACK'
                            ? 'bg-white text-emerald-900 shadow-xs'
                            : 'text-emerald-900 hover:text-emerald-950'
                        }`}
                      >
                        {t('pack.modePack', {
                          pack: tUnit(selectedProduct.packUnit || 'Boîte'),
                          n: packSize,
                        })}
                      </button>
                    </div>
                  )}
                </div>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3.5 py-2.5 font-mono text-lg font-semibold text-slate-900 bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600 tabular-nums"
                />
                {hasPack && qtyMode === 'PACK' && parsedQty > 0 && (
                  <p className="text-xs font-mono font-medium text-emerald-900 tabular-nums">
                    {t('pack.convertedPreview', {
                      qty: formatQty(effectiveQty, lang),
                      unit: tUnit(selectedProduct.unit),
                    })}
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_QTY_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQuantity(String(preset))}
                      className="px-2.5 py-1 text-xs font-mono font-medium bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-md transition-colors tabular-nums"
                    >
                      {preset}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setQuantity(String((Number(quantity) || 0) + 1))}
                    className="px-2.5 py-1 text-xs font-mono font-medium bg-[#064E3B] hover:bg-emerald-900 text-white rounded-md transition-colors"
                  >
                    +1
                  </button>
                </div>
              </div>

              {/* Live stock projection */}
              <div
                className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                  insufficientStock
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : willTriggerLowAlert
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-white border-emerald-300 text-emerald-950'
                }`}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  {(insufficientStock || willTriggerLowAlert) && (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  {insufficientStock
                    ? t('quick.insufficientStock')
                    : willTriggerLowAlert
                      ? t('quick.lowAlertWarning')
                      : t('quick.projectedStock')}
                </span>
                <span className="font-mono font-semibold tabular-nums shrink-0" dir="ltr">
                  {formatQty(selectedProduct.currentStock, lang)} → {formatQty(Math.max(0, projectedStock), lang)}{' '}
                  {tUnit(selectedProduct.unit)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">
                    {moveType === 'IN' ? t('quick.supplierSource') : t('quick.techRecipient')}
                  </label>
                  <input
                    type="text"
                    list="quick-actor-suggestions"
                    maxLength={FIELD_LIMITS.actorName}
                    value={actorName}
                    onChange={(e) => setActorName(e.target.value)}
                    placeholder={
                      moveType === 'IN'
                        ? t('quick.supplierPlaceholder')
                        : t('quick.techPlaceholder')
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                  <datalist id="quick-actor-suggestions">
                    {moveType === 'IN'
                      ? suppliers.map((s) => <option key={s.id} value={s.name} />)
                      : technicians.map((tech) => <option key={tech.id} value={tech.name} />)}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">{t('common.date')}</label>
                  <input
                    type="date"
                    required
                    value={movementDate}
                    onChange={(e) => setMovementDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-emerald-950">
                  {t('quick.refLabel')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.referenceLabel}
                  value={referenceLabel}
                  onChange={(e) => setReferenceLabel(e.target.value)}
                  placeholder={
                    moveType === 'IN'
                      ? t('quick.refInPlaceholder')
                      : t('quick.refOutPlaceholder')
                  }
                  className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-emerald-950">
                  {t('quick.notesLabel')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.notes}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('quick.notesPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                />
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {error}
                </div>
              )}

              {successMsg && (
                <div className="p-3 rounded-lg bg-white border border-emerald-400 text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                  <span>{successMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || insufficientStock || effectiveQty <= 0}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#064E3B] hover:bg-emerald-900 disabled:opacity-50 rounded-lg transition-colors"
              >
                {submitting
                  ? t('common.saving')
                  : moveType === 'IN'
                    ? t('quick.validateIn', {
                        qty: formatQty(effectiveQty, lang),
                        unit: tUnit(selectedProduct.unit),
                      })
                    : t('quick.validateOut', {
                        qty: formatQty(effectiveQty, lang),
                        unit: tUnit(selectedProduct.unit),
                      })}
              </button>
            </form>
          )}
        </section>
      </div>

      {/* Recent movements confirmation strip */}
      {todayMovements.length > 0 && (
        <section className="bg-[#D1FAE5] border border-emerald-300 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-emerald-300/80">
            <h3 className="font-display text-sm font-semibold text-emerald-950">
              {t('quick.recentEntriesTitle')}
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-sm">
              <thead>
                <tr className="border-b border-emerald-300/80 bg-emerald-200/60 text-xs font-medium text-emerald-900">
                  <th className="py-2.5 px-4 text-start">{t('quick.colArticle')}</th>
                  <th className="py-2.5 px-4 text-start">{t('quick.colOriginActor')}</th>
                  <th className="py-2.5 px-4 text-end">{t('quick.colMovement')}</th>
                  <th className="py-2.5 px-4 text-end">{t('quick.colBeforeAfter')}</th>
                  <th className="py-2.5 px-4 text-end">{t('quick.colValue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-200/90">
                {todayMovements.map((m) => (
                  <tr key={m.id} className="hover:bg-emerald-200/40">
                    <td className="py-2.5 px-4 font-medium text-emerald-950">
                      {m.productName}{' '}
                      <span className="font-mono text-xs text-emerald-900/70">· {m.productSku}</span>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-emerald-900/80">
                      {m.referenceLabel}
                      {m.actorName ? ` · ${m.actorName}` : ''}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-end font-mono text-xs font-semibold tabular-nums ${
                        m.type === 'IN' ? 'text-emerald-800' : 'text-red-700'
                      }`}
                    >
                      {m.type === 'IN' ? '+' : '-'}
                      {formatQty(m.quantity, lang)} {tUnit(m.productUnit)}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs text-emerald-900/80 tabular-nums" dir="ltr">
                      {formatQty(m.stockBefore, lang)} → {formatQty(m.stockAfter, lang)}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono text-xs text-emerald-950 tabular-nums">
                      {formatMoney(m.totalAmount, currency, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

