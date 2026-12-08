import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  Plus,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import {
  createProduct,
  deleteProduct,
  updateProduct,
  type ProductInput,
} from '../services/stockService';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_UNITS,
  FIELD_LIMITS,
  type CurrencyCode,
  type Product,
  type Supplier,
} from '../types';
import { downloadCsv, formatMoney, formatPackBreakdown, formatQty } from '../utils/format';
import { useActionGuard } from './ActionGuardContext';

interface StockCatalogViewProps {
  workspaceId: string;
  uid: string;
  products: Product[];
  suppliers: Supplier[];
  currency: CurrencyCode;
  onQuickRestock: (productId: string) => void;
}

const EMPTY_FORM: ProductInput = {
  sku: '',
  name: '',
  category: 'Électricité',
  unit: 'Pièce',
  unitsPerPack: 1,
  packUnit: 'Boîte',
  currentStock: 0,
  minThreshold: 5,
  purchasePrice: 0,
  sellingPrice: 0,
  supplierName: '',
  location: '',
};

const PACK_UNIT_PRESETS = ['Boîte', 'Carton', 'Lot', 'Pack', 'Rouleau'];

export function StockCatalogView({
  workspaceId,
  uid,
  products,
  suppliers,
  currency,
  onQuickRestock,
}: StockCatalogViewProps) {
  const { lang, t, tCat, tUnit } = useI18n();
  const { requirePassword } = useActionGuard();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'LOW' | 'OUT' | 'OK'>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductInput>(EMPTY_FORM);
  const [unitsPerPackText, setUnitsPerPackText] = useState('1');
  const [convertedStock, setConvertedStock] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const parsedUnitsPerPack = Math.min(100000, Math.max(1, parseInt(unitsPerPackText, 10) || 1));

  const categories = useMemo(() => {
    const s = new Set([...DEFAULT_CATEGORIES, ...products.map((p) => p.category)]);
    return Array.from(s);
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (statusFilter === 'OUT' && p.currentStock !== 0) return false;
      if (statusFilter === 'LOW' && (p.currentStock === 0 || p.currentStock > p.minThreshold))
        return false;
      if (statusFilter === 'OK' && p.currentStock <= p.minThreshold) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.location.toLowerCase().includes(q) ||
        tCat(p.category).toLowerCase().includes(q)
      );
    });
  }, [products, search, categoryFilter, statusFilter, tCat]);

  function openCreate() {
    setEditingProduct(null);
    setForm({
      ...EMPTY_FORM,
      sku: `CONS-${String(products.length + 1).padStart(3, '0')}`,
    });
    setUnitsPerPackText('1');
    setConvertedStock(false);
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(p: Product) {
    setEditingProduct(p);
    const packVal = Math.max(1, Math.round(p.unitsPerPack ?? 1));
    setForm({
      sku: p.sku,
      name: p.name,
      category: p.category,
      unit: p.unit,
      unitsPerPack: packVal,
      packUnit: p.packUnit || 'Boîte',
      currentStock: p.currentStock,
      minThreshold: p.minThreshold,
      purchasePrice: p.purchasePrice,
      sellingPrice: p.sellingPrice,
      supplierName: p.supplierName,
      location: p.location,
    });
    setUnitsPerPackText(String(packVal));
    setConvertedStock(false);
    setFormError(null);
    setModalOpen(true);
  }

  function handleConvertStockToUnits() {
    const size = parsedUnitsPerPack;
    if (size <= 1) return;
    setForm((prev) => {
      const nextUnit = prev.unit === (prev.packUnit || 'Boîte') ? 'Pièce' : prev.unit;
      return {
        ...prev,
        unit: nextUnit,
        unitsPerPack: size,
        currentStock: Math.round(prev.currentStock * size * 100) / 100,
        minThreshold: Math.round(prev.minThreshold * size * 100) / 100,
        purchasePrice: Math.round((prev.purchasePrice / size) * 100) / 100,
        sellingPrice: Math.round((prev.sellingPrice / size) * 100) / 100,
      };
    });
    setConvertedStock(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      setFormError(t('stock.nameRequired'));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload: ProductInput = {
        ...form,
        sku: form.sku.trim() || `CONS-${String(products.length + 1).padStart(3, '0')}`,
        currentStock: Number.isFinite(form.currentStock) ? Math.max(0, form.currentStock) : 0,
        minThreshold: Number.isFinite(form.minThreshold) ? Math.max(0, form.minThreshold) : 0,
        purchasePrice: Number.isFinite(form.purchasePrice) ? Math.max(0, form.purchasePrice) : 0,
        sellingPrice: Number.isFinite(form.sellingPrice) ? Math.max(0, form.sellingPrice) : 0,
        unitsPerPack: parsedUnitsPerPack,
      };
      if (editingProduct) {
        await updateProduct(workspaceId, editingProduct.id, payload);
      } else {
        await createProduct(workspaceId, uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('stock.saveError'));
    } finally {
      setSaving(false);
    }
  }

  function requestEditProduct(p: Product) {
    requirePassword({
      variant: 'edit',
      description: t('guard.descEditProduct', { name: p.name, sku: p.sku }),
      onConfirm: () => openEdit(p),
    });
  }

  function requestDeleteProduct(p: Product) {
    requirePassword({
      variant: 'delete',
      description: t('guard.descDeleteProduct', { name: p.name, sku: p.sku }),
      onConfirm: async () => {
        await deleteProduct(workspaceId, p.id);
      },
    });
  }

  function handleExportCsv() {
    downloadCsv(
      `stock-consommables-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        t('common.sku'),
        t('stock.fieldName'),
        t('stock.fieldCategory'),
        t('stock.fieldUnit'),
        t('stock.colCurrentStock'),
        t('stock.colAlertThreshold'),
        t('common.status'),
        t('stock.colPurchasePrice'),
        t('stock.colTechPrice'),
        t('dash.kpiStockValue'),
        t('rep.colSupplier'),
        t('stock.fieldLocation'),
      ],
      filtered.map((p) => [
        p.sku,
        p.name,
        tCat(p.category),
        tUnit(p.unit),
        p.currentStock,
        p.minThreshold,
        p.currentStock === 0
          ? t('stock.statusOut')
          : p.currentStock <= p.minThreshold
            ? t('stock.statusLow')
            : t('stock.statusOk'),
        p.purchasePrice,
        p.sellingPrice,
        Math.round(p.currentStock * p.purchasePrice * 100) / 100,
        p.supplierName,
        p.location,
      ])
    );
  }

  const lowCount = products.filter((p) => p.currentStock > 0 && p.currentStock <= p.minThreshold).length;
  const outCount = products.filter((p) => p.currentStock === 0).length;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-emerald-700/70 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('stock.searchPlaceholder')}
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

          <div className="flex items-center gap-1 p-1 bg-emerald-200/70 rounded-lg">
            {(
              [
                ['ALL', t('stock.filterAll', { n: products.length })],
                ['LOW', t('stock.filterLow', { n: lowCount })],
                ['OUT', t('stock.filterOut', { n: outCount })],
                ['OK', t('stock.filterOk')],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setStatusFilter(val)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === val
                    ? 'bg-white text-emerald-950 shadow-xs'
                    : 'text-emerald-900 hover:text-emerald-950'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-950 bg-white border border-emerald-300 hover:bg-emerald-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('common.exportCsv')}</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#064E3B] hover:bg-emerald-900 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t('stock.newConsumable')}</span>
          </button>
        </div>
      </div>

      {/* Data table */}
      <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-medium text-emerald-950">{t('stock.noProductFound')}</p>
            <p className="text-xs text-emerald-900/75">
              {t('stock.noProductSub')}
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#064E3B] hover:bg-emerald-900 rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>{t('stock.addConsumable')}</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-emerald-300/80 bg-emerald-200/60 text-xs font-medium text-emerald-900">
                  <th className="py-3 px-4 text-start">{t('stock.colRefArticle')}</th>
                  <th className="py-3 px-4 text-start">{t('stock.colStockStatus')}</th>
                  <th className="py-3 px-4 text-end">{t('stock.colCurrentStock')}</th>
                  <th className="py-3 px-4 text-end">{t('stock.colAlertThreshold')}</th>
                  <th className="py-3 px-4 text-end">{t('stock.colPurchasePrice')}</th>
                  <th className="py-3 px-4 text-end">{t('stock.colTechPrice')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-200/90 text-sm">
                {filtered.map((p) => {
                  const isOut = p.currentStock === 0;
                  const isLow = !isOut && p.currentStock <= p.minThreshold;
                  const packSize = Math.round(p.unitsPerPack ?? 1);
                  const packBreakdown = formatPackBreakdown(
                    p.currentStock,
                    p.unitsPerPack,
                    tUnit(p.packUnit || 'Boîte'),
                    lang
                  );
                  return (
                    <tr key={p.id} className="hover:bg-emerald-200/40 transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-medium text-emerald-950">{p.name}</p>
                        <p className="text-xs text-emerald-900/75 mt-0.5 flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono">{p.sku}</span>
                          <span>·</span>
                          <span>{tCat(p.category)}</span>
                          {packSize > 1 && (
                            <>
                              <span>·</span>
                              <span className="font-mono text-emerald-900 font-medium">
                                {t('pack.perPackShort', {
                                  pack: tUnit(p.packUnit || 'Boîte'),
                                  n: packSize,
                                  unit: tUnit(p.unit),
                                })}
                              </span>
                            </>
                          )}
                          {p.location && (
                            <>
                              <span>·</span>
                              <span>{p.location}</span>
                            </>
                          )}
                          {p.supplierName && (
                            <>
                              <span>·</span>
                              <span>{p.supplierName}</span>
                            </>
                          )}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isOut ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {t('stock.statusOut')}
                          </span>
                        ) : isLow ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {t('stock.statusLow')}
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-emerald-800">{t('stock.statusOk')}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-end whitespace-nowrap font-mono font-semibold tabular-nums">
                        <div>
                          <span
                            className={
                              isOut ? 'text-red-700' : isLow ? 'text-amber-700' : 'text-emerald-950'
                            }
                          >
                            {formatQty(p.currentStock, lang)}
                          </span>{' '}
                          <span className="text-xs font-normal text-emerald-900/75">{tUnit(p.unit)}</span>
                        </div>
                        {packBreakdown && (
                          <div className="text-[11px] font-normal text-emerald-900 mt-0.5">
                            {packBreakdown}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-end whitespace-nowrap font-mono text-xs text-emerald-900/80 tabular-nums">
                        {formatQty(p.minThreshold, lang)} {tUnit(p.unit)}
                      </td>
                      <td className="py-3 px-4 text-end whitespace-nowrap font-mono text-xs text-emerald-900 tabular-nums">
                        {formatMoney(p.purchasePrice, currency, lang)}
                      </td>
                      <td className="py-3 px-4 text-end whitespace-nowrap font-mono text-xs text-emerald-950 tabular-nums">
                        {formatMoney(p.sellingPrice, currency, lang)}
                      </td>
                      <td className="py-3 px-4 text-end whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onQuickRestock(p.id)}
                            title={t('stock.quickMoveTitle')}
                            className="p-1.5 text-emerald-900/70 hover:text-emerald-950 hover:bg-white rounded-md transition-colors"
                          >
                            <Zap className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => requestEditProduct(p)}
                            title={t('common.edit')}
                            className="p-1.5 text-emerald-900/70 hover:text-emerald-950 hover:bg-white rounded-md transition-colors"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDeleteProduct(p)}
                            title={t('common.delete')}
                            className="p-1.5 text-emerald-900/60 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-[#D1FAE5] border border-emerald-300 rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-emerald-300/80 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-emerald-950">
                {editingProduct ? t('stock.modalEditTitle') : t('stock.modalCreateTitle')}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-emerald-900/70 hover:text-emerald-950 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">{t('stock.fieldSku')}</label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.sku}
                    value={form.sku}
                    onChange={(e) => setForm({ ...form, sku: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">{t('stock.fieldName')}</label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.productName}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={t('stock.fieldNamePlaceholder')}
                    className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">{t('stock.fieldCategory')}</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  >
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {tCat(c)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">{t('stock.fieldUnit')}</label>
                  <select
                    value={form.unit}
                    onChange={(e) => setForm({ ...form, unit: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  >
                    {Array.from(new Set([...DEFAULT_UNITS, ...(form.unit ? [form.unit] : [])])).map((u) => (
                      <option key={u} value={u}>
                        {tUnit(u)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Box-to-unit packaging settings */}
              <div className="p-3.5 rounded-lg bg-emerald-50/90 border border-emerald-300 space-y-2.5">
                <p className="text-xs font-semibold text-emerald-950">{t('pack.sectionTitle')}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-emerald-950">
                      {t('pack.unitsPerPack')}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={unitsPerPackText}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 6);
                        setUnitsPerPackText(digits);
                        const parsed = parseInt(digits, 10);
                        setForm((prev) => ({
                          ...prev,
                          unitsPerPack: Number.isFinite(parsed) && parsed >= 1 ? Math.min(100000, parsed) : 1,
                        }));
                      }}
                      onBlur={() => {
                        if (!unitsPerPackText.trim() || parseInt(unitsPerPackText, 10) < 1) {
                          setUnitsPerPackText('1');
                        }
                      }}
                      placeholder="1"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600 tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-emerald-950">
                      {t('pack.packUnit')}
                    </label>
                    <input
                      type="text"
                      list="pack-unit-presets"
                      maxLength={24}
                      value={form.packUnit ?? 'Boîte'}
                      onChange={(e) => setForm({ ...form, packUnit: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                    <datalist id="pack-unit-presets">
                      {PACK_UNIT_PRESETS.map((preset) => (
                        <option key={preset} value={preset} />
                      ))}
                    </datalist>
                  </div>
                </div>
                <p className="text-[11px] text-emerald-900/75 leading-relaxed">{t('pack.hint')}</p>
                {!convertedStock &&
                  parsedUnitsPerPack > 1 &&
                  form.currentStock > 0 && (
                    <button
                      type="button"
                      onClick={handleConvertStockToUnits}
                      className="w-full py-2 px-3 text-xs font-semibold text-emerald-950 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-lg transition-colors"
                    >
                      {t('pack.convertBtn', {
                        cur: formatQty(form.currentStock, lang),
                        pack: tUnit(form.packUnit || 'Boîte'),
                        next: formatQty(
                          form.currentStock * parsedUnitsPerPack,
                          lang
                        ),
                        unit: tUnit(
                          form.unit === (form.packUnit || 'Boîte') ? 'Pièce' : form.unit
                        ),
                      })}
                    </button>
                  )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">
                    {editingProduct ? t('stock.fieldCurrentStock') : t('stock.fieldInitialStock')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={form.currentStock}
                    onChange={(e) => setForm({ ...form, currentStock: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600 tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">{t('stock.fieldThreshold')}</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={form.minThreshold}
                    onChange={(e) => setForm({ ...form, minThreshold: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600 tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">
                    {t('stock.fieldPurchasePrice', { currency })}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={form.purchasePrice}
                    onChange={(e) => setForm({ ...form, purchasePrice: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600 tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">
                    {t('stock.fieldTechPrice', { currency })}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={form.sellingPrice}
                    onChange={(e) => setForm({ ...form, sellingPrice: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">
                    {t('stock.fieldSupplier')}
                  </label>
                  <input
                    type="text"
                    list="catalog-supplier-list"
                    maxLength={FIELD_LIMITS.supplierName}
                    value={form.supplierName}
                    onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
                    placeholder={t('quick.supplierPlaceholder')}
                    className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                  <datalist id="catalog-supplier-list">
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.name} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-950">
                    {t('stock.fieldLocation')}
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.location}
                    value={form.location}
                    onChange={(e) => setForm({ ...form, location: e.target.value })}
                    placeholder={t('stock.fieldLocationPlaceholder')}
                    className="w-full px-3 py-2 text-sm bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-emerald-300/80 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-emerald-950 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-lg"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#064E3B] hover:bg-emerald-900 disabled:opacity-60 rounded-lg"
                >
                  {saving
                    ? t('common.saving')
                    : editingProduct
                      ? t('stock.saveChanges')
                      : t('stock.createBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

