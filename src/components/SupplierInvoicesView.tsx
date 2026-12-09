import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Edit3,
  Eye,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import {
  createSupplierInvoice,
  deleteSupplierInvoice,
  getTodayIso,
  markSupplierInvoicePaid,
  updateSupplierInvoice,
  type SupplierInvoiceDraftLineInput,
} from '../services/stockService';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_UNITS,
  FIELD_LIMITS,
  type CurrencyCode,
  type Product,
  type StockMovement,
  type Supplier,
  type SupplierInvoice,
} from '../types';
import {
  formatDateFr,
  formatMoney,
  formatPackBreakdown,
  formatQty,
  getNextSequenceNumber,
} from '../utils/format';
import { useActionGuard } from './ActionGuardContext';

interface SupplierInvoicesViewProps {
  workspaceId: string;
  uid: string;
  companyName: string;
  products: Product[];
  movements: StockMovement[];
  suppliers: Supplier[];
  invoices: SupplierInvoice[];
  currency: CurrencyCode;
}

interface DraftLine {
  key: string;
  productId: string | null;
  productName: string;
  unit: string;
  category: string;
  minThreshold: number;
  unitsPerPack: string;
  packUnit: string;
  inputMode: 'UNIT' | 'PACK';
  quantity: number;
  unitPrice: number;
}

function createEmptyLine(): DraftLine {
  return {
    key: `l_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    productId: null,
    productName: '',
    unit: 'Pièce',
    category: DEFAULT_CATEGORIES[0],
    minThreshold: 5,
    unitsPerPack: '1',
    packUnit: 'Boîte',
    inputMode: 'UNIT',
    quantity: 1,
    unitPrice: 0,
  };
}

function getLinePackSize(line: DraftLine): number {
  return Math.min(100000, Math.max(1, parseInt(line.unitsPerPack, 10) || 1));
}

function getLineBaseQty(line: DraftLine): number {
  const num = Number(line.quantity);
  const raw = Number.isFinite(num) && num > 0 ? num : 0;
  const packSize = getLinePackSize(line);
  return line.inputMode === 'PACK' && packSize > 1 ? raw * packSize : raw;
}

function getLineBaseUnitPrice(line: DraftLine): number {
  const num = Number(line.unitPrice);
  const rawPrice = Number.isFinite(num) && num > 0 ? num : 0;
  const packSize = getLinePackSize(line);
  return line.inputMode === 'PACK' && packSize > 1
    ? Math.round((rawPrice / packSize) * 10000) / 10000
    : rawPrice;
}

export function SupplierInvoicesView({
  workspaceId,
  uid,
  companyName,
  products,
  movements,
  suppliers,
  invoices,
  currency,
}: SupplierInvoicesViewProps) {
  const { lang, t, tCat, tUnit } = useI18n();
  const { requirePassword } = useActionGuard();
  const [search, setSearch] = useState('');
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<SupplierInvoice | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<SupplierInvoice | null>(null);

  // Builder form state
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(getTodayIso());
  const [status, setStatus] = useState<'VALIDATED' | 'PAID'>('VALIDATED');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [openDropdownKey, setOpenDropdownKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editingOldQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!editingInvoice) return map;
    for (const item of editingInvoice.items) {
      map.set(item.productId, (map.get(item.productId) ?? 0) + item.quantity);
    }
    return map;
  }, [editingInvoice]);

  function openNewBuilder() {
    setEditingInvoice(null);
    const year = new Date().getFullYear();
    const prefix = `FA-${year}-`;
    const seq = String(
      getNextSequenceNumber(
        invoices.map((i) => i.invoiceNumber),
        prefix
      )
    ).padStart(4, '0');
    setInvoiceNumber(`${prefix}${seq}`);
    setSupplierName(suppliers[0]?.name ?? '');
    setInvoiceDate(getTodayIso());
    setStatus('VALIDATED');
    setNotes('');
    setLines([createEmptyLine()]);
    setOpenDropdownKey(null);
    setError(null);
    setShowBuilder(true);
  }

  function openEditBuilder(inv: SupplierInvoice) {
    setEditingInvoice(inv);
    setInvoiceNumber(inv.invoiceNumber);
    setSupplierName(inv.supplierName);
    setInvoiceDate(inv.invoiceDate);
    setStatus(inv.status);
    setNotes(inv.notes);
    setLines(
      inv.items.map((item, idx) => {
        const matched =
          products.find((p) => p.id === item.productId) ??
          products.find((p) => p.name.toLowerCase() === item.productName.toLowerCase()) ??
          null;
        const packSize = Math.max(1, Math.round(matched?.unitsPerPack ?? 1));
        return {
          key: `edit_${inv.id}_${idx}`,
          productId: matched?.id ?? null,
          productName: matched?.name ?? item.productName,
          unit: matched?.unit ?? item.unit,
          category: matched?.category ?? DEFAULT_CATEGORIES[0],
          minThreshold: matched?.minThreshold ?? 5,
          unitsPerPack: String(packSize),
          packUnit: matched?.packUnit || 'Boîte',
          inputMode: 'UNIT',
          quantity: item.quantity,
          unitPrice: item.unitPrice,
        };
      })
    );
    setOpenDropdownKey(null);
    setError(null);
    setPreviewInvoice(null);
    setShowBuilder(true);
  }

  function requestProtectedAction(type: 'edit' | 'delete', invoice: SupplierInvoice) {
    if (type === 'edit') {
      requirePassword({
        variant: 'edit',
        title: t('supInv.guardEditTitle'),
        description: t('supInv.guardEditDesc', {
          no: invoice.invoiceNumber,
          supplier: invoice.supplierName,
        }),
        confirmLabel: t('supInv.guardEditSubmit'),
        onConfirm: () => openEditBuilder(invoice),
      });
    } else {
      requirePassword({
        variant: 'delete',
        title: t('supInv.guardDeleteTitle'),
        description: t('supInv.guardDeleteDesc', {
          no: invoice.invoiceNumber,
          supplier: invoice.supplierName,
        }),
        confirmLabel: t('supInv.guardDeleteSubmit'),
        onConfirm: async () => {
          const linkedIds = movements
            .filter((m) => m.referenceId === invoice.id)
            .map((m) => m.id);
          await deleteSupplierInvoice(workspaceId, invoice, products, linkedIds);
          if (previewInvoice?.id === invoice.id) {
            setPreviewInvoice(null);
          }
          if (editingInvoice?.id === invoice.id) {
            setShowBuilder(false);
            setEditingInvoice(null);
          }
        },
      });
    }
  }

  function addLine() {
    if (lines.length >= FIELD_LIMITS.maxInvoiceItems) return;
    setLines((prev) => [...prev, createEmptyLine()]);
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) =>
      prev.map((line) => (line.key === key ? { ...line, ...patch } : line))
    );
  }

  function handleNameInputChange(key: string, rawText: string) {
    const trimmedLower = rawText.trim().toLowerCase();
    const exactMatch = trimmedLower
      ? products.find(
          (p) =>
            p.name.toLowerCase() === trimmedLower ||
            p.sku.toLowerCase() === trimmedLower
        )
      : undefined;

    if (exactMatch) {
      const packSize = Math.max(1, Math.round(exactMatch.unitsPerPack ?? 1));
      const usePack = packSize > 1;
      updateLine(key, {
        productId: exactMatch.id,
        productName: exactMatch.name,
        unit: exactMatch.unit,
        category: exactMatch.category,
        minThreshold: exactMatch.minThreshold,
        unitsPerPack: String(packSize),
        packUnit: exactMatch.packUnit || 'Boîte',
        inputMode: usePack ? 'PACK' : 'UNIT',
        unitPrice: usePack
          ? Math.round(exactMatch.purchasePrice * packSize * 100) / 100
          : exactMatch.purchasePrice,
      });
    } else {
      updateLine(key, {
        productId: null,
        productName: rawText,
      });
    }
  }

  function handleSelectExistingProduct(key: string, prod: Product) {
    const packSize = Math.max(1, Math.round(prod.unitsPerPack ?? 1));
    const usePack = packSize > 1;
    updateLine(key, {
      productId: prod.id,
      productName: prod.name,
      unit: prod.unit,
      category: prod.category,
      minThreshold: prod.minThreshold,
      unitsPerPack: String(packSize),
      packUnit: prod.packUnit || 'Boîte',
      inputMode: usePack ? 'PACK' : 'UNIT',
      unitPrice: usePack
        ? Math.round(prod.purchasePrice * packSize * 100) / 100
        : prod.purchasePrice,
    });
    setOpenDropdownKey(null);
  }

  function handleToggleLineMode(line: DraftLine, nextMode: 'UNIT' | 'PACK') {
    if (line.inputMode === nextMode) return;
    const packSize = getLinePackSize(line);
    if (packSize <= 1) {
      updateLine(line.key, { inputMode: 'UNIT' });
      return;
    }
    const nextPrice =
      nextMode === 'PACK'
        ? Math.round((Number(line.unitPrice) || 0) * packSize * 100) / 100
        : Math.round(((Number(line.unitPrice) || 0) / packSize) * 10000) / 10000;
    updateLine(line.key, { inputMode: nextMode, unitPrice: nextPrice });
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }

  const draftTotal = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const q = Number(l.quantity);
        const p = Number(l.unitPrice);
        const safeQ = Number.isFinite(q) && q > 0 ? q : 0;
        const safeP = Number.isFinite(p) && p > 0 ? p : 0;
        return sum + safeQ * safeP;
      }, 0),
    [lines]
  );

  const draftQty = useMemo(
    () => lines.reduce((sum, l) => sum + getLineBaseQty(l), 0),
    [lines]
  );

  const newArticlesCount = useMemo(() => {
    const seen = new Set<string>();
    for (const l of lines) {
      const clean = l.productName.trim().toLowerCase();
      if (!l.productId && clean) {
        seen.add(clean);
      }
    }
    return seen.size;
  }, [lines]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!supplierName.trim()) {
      setError(t('supInv.errSupplier'));
      return;
    }
    if (lines.length === 0) {
      setError(t('supInv.errEmptyLines'));
      return;
    }

    const resolvedLines: SupplierInvoiceDraftLineInput[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const name = line.productName.trim();
      if (!name) {
        setError(t('supInv.errLineName', { n: i + 1 }));
        return;
      }
      const baseQty = getLineBaseQty(line);
      if (baseQty <= 0) {
        setError(t('supInv.errLineQty', { name }));
        return;
      }
      const existingProduct =
        (line.productId ? products.find((p) => p.id === line.productId) : null) ??
        products.find((p) => p.name.toLowerCase() === name.toLowerCase()) ??
        null;

      resolvedLines.push({
        existingProduct,
        productName: name,
        unit: line.unit,
        category: line.category,
        minThreshold: line.minThreshold,
        unitsPerPack: getLinePackSize(line),
        packUnit: line.packUnit || 'Boîte',
        quantity: baseQty,
        unitPrice: getLineBaseUnitPrice(line),
      });
    }

    setSubmitting(true);
    try {
      const payload = {
        invoiceNumber,
        supplierName,
        invoiceDate,
        status,
        notes,
        lines: resolvedLines,
      };
      if (editingInvoice) {
        const linkedIds = movements
          .filter((m) => m.referenceId === editingInvoice.id)
          .map((m) => m.id);
        await updateSupplierInvoice(
          workspaceId,
          uid,
          editingInvoice,
          products,
          linkedIds,
          payload
        );
      } else {
        await createSupplierInvoice(workspaceId, uid, payload);
      }
      setShowBuilder(false);
      setEditingInvoice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('supInv.errCreate'));
    } finally {
      setSubmitting(false);
    }
  }

  function handleMarkPaid(inv: SupplierInvoice) {
    requirePassword({
      variant: 'edit',
      description: t('guard.descMarkPaid', { no: inv.invoiceNumber }),
      onConfirm: async () => {
        await markSupplierInvoicePaid(workspaceId, inv.id);
        if (previewInvoice?.id === inv.id) {
          setPreviewInvoice({ ...inv, status: 'PAID' });
        }
      },
    });
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (inv) =>
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.supplierName.toLowerCase().includes(q) ||
        inv.invoiceDate.includes(q)
    );
  }, [invoices, search]);

  const totalSpent = useMemo(
    () => filtered.reduce((sum, i) => sum + i.totalAmount, 0),
    [filtered]
  );

  return (
    <div className="space-y-5">
      <div className={previewInvoice ? 'space-y-5 no-print' : 'space-y-5'}>
      {/* Header toolbar */}
      <div className="bg-white border border-[#D6E2F0] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-[#7A8EA8] absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('supInv.searchPlaceholder')}
              className="w-full ps-9 pe-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
            />
          </div>
          <div className="hidden md:block text-xs text-[#475B7A] tabular-nums">
            {t('common.invoicesCount', { n: filtered.length })} · {t('common.total')}{' '}
            <span className="font-mono font-semibold text-[#0B2559]">
              {formatMoney(totalSpent, currency, lang)}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={openNewBuilder}
          className="flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{t('supInv.newBtn')}</span>
        </button>
      </div>

      {/* New Supplier Invoice Builder */}
      {showBuilder && (
        <section className="bg-white border border-[#D6E2F0] rounded-xl">
          <div className="px-6 py-4 border-b border-[#D6E2F0] flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B2559]">
                {editingInvoice
                  ? t('supInv.editTitle', { no: editingInvoice.invoiceNumber })
                  : t('supInv.builderTitle')}
              </h2>
              <p className="text-xs text-[#5A6E8C] mt-0.5">
                {editingInvoice ? t('supInv.editSub') : t('supInv.builderSub')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowBuilder(false);
                setEditingInvoice(null);
              }}
              className="p-1 text-[#5A6E8C] hover:text-[#0B2559]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-5">
            {error && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#C81425]">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">{t('supInv.fieldInvoiceNo')}</label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.invoiceNumber}
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">{t('supInv.fieldSupplier')}</label>
                <input
                  type="text"
                  required
                  list="sup-inv-suppliers"
                  maxLength={FIELD_LIMITS.supplierName}
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder={t('supInv.fieldSupplierPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
                <datalist id="sup-inv-suppliers">
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">{t('supInv.fieldInvoiceDate')}</label>
                <input
                  type="date"
                  required
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">{t('supInv.fieldPaymentStatus')}</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'VALIDATED' | 'PAID')}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                >
                  <option value="VALIDATED">{t('supInv.statusValidatedOpt')}</option>
                  <option value="PAID">{t('supInv.statusPaidOpt')}</option>
                </select>
              </div>
            </div>

            {/* Line items with manual typing + interactive selection list */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[#0B2559]">
                  {t('supInv.linesHeader', { n: products.length })}
                </label>
                <button
                  type="button"
                  onClick={addLine}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1547A8] hover:text-[#0B2559]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('supInv.addLine')}</span>
                </button>
              </div>

              <div className="space-y-3">
                {lines.map((line, index) => {
                  const matchedProduct = line.productId
                    ? products.find((p) => p.id === line.productId) ?? null
                    : null;
                  const isNewManual = Boolean(line.productName.trim() && !matchedProduct);
                  const packSize = getLinePackSize(line);
                  const hasPack = packSize > 1;
                  const baseQty = getLineBaseQty(line);
                  const baseUnitPrice = getLineBaseUnitPrice(line);
                  const lineQtyNum = Number(line.quantity);
                  const linePriceNum = Number(line.unitPrice);
                  const subTotal =
                    (Number.isFinite(lineQtyNum) && lineQtyNum > 0 ? lineQtyNum : 0) *
                    (Number.isFinite(linePriceNum) && linePriceNum > 0 ? linePriceNum : 0);
                  const queryText = line.productName.trim().toLowerCase();
                  const suggestions = products.filter(
                    (p) =>
                      !queryText ||
                      p.name.toLowerCase().includes(queryText) ||
                      p.sku.toLowerCase().includes(queryText)
                  );
                  const dropdownOpen = openDropdownKey === line.key;

                  return (
                    <div
                      key={line.key}
                      className="p-3.5 rounded-lg border border-[#D6E2F0] bg-[#F4F7FC] space-y-3"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                        {/* Manual input + selection list combobox */}
                        <div className="md:col-span-4 relative space-y-1">
                          <label className="block text-[11px] font-medium text-[#475B7A]">
                            {t('supInv.articleLabel', { n: index + 1 })}
                          </label>
                          <div className="relative">
                            <input
                              type="text"
                              required
                              maxLength={FIELD_LIMITS.productName}
                              value={line.productName}
                              onFocus={() => setOpenDropdownKey(line.key)}
                              onBlur={() => {
                                setTimeout(() => {
                                  setOpenDropdownKey((curr) =>
                                    curr === line.key ? null : curr
                                  );
                                }, 150);
                              }}
                              onChange={(e) => {
                                handleNameInputChange(line.key, e.target.value);
                                setOpenDropdownKey(line.key);
                              }}
                              placeholder={t('supInv.articlePlaceholder')}
                              className="w-full ps-3 pe-9 py-2 text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:outline-none focus:border-[#1B57C4]"
                            />
                            <button
                              type="button"
                              tabIndex={-1}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setOpenDropdownKey(dropdownOpen ? null : line.key);
                              }}
                              aria-label={t('supInv.showListAria')}
                              className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-[#7A8EA8] hover:text-[#0B2559]"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Selection list dropdown */}
                          {dropdownOpen && products.length > 0 && (
                            <div className="absolute inset-x-0 top-full mt-1 z-30 bg-white border border-[#CBD8EA] rounded-lg shadow-lg max-h-52 overflow-y-auto divide-y divide-[#EBF1F8]">
                              {suggestions.length > 0 ? (
                                suggestions.map((p) => {
                                  const pPack = formatPackBreakdown(
                                    p.currentStock,
                                    p.unitsPerPack,
                                    tUnit(p.packUnit || 'Boîte'),
                                    lang
                                  );
                                  return (
                                    <button
                                      key={p.id}
                                      type="button"
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        handleSelectExistingProduct(line.key, p);
                                      }}
                                      className="w-full text-start px-3 py-2 hover:bg-[#EBF2FC] transition-colors flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <p className="text-sm font-medium text-[#0B2559] truncate">
                                          {p.name}
                                        </p>
                                        <p className="text-[11px] text-[#5A6E8C] font-mono">
                                          {p.sku} · {tCat(p.category)}
                                          {(p.unitsPerPack ?? 1) > 1
                                            ? ` · 1 ${tUnit(p.packUnit || 'Boîte')} = ${Math.round(p.unitsPerPack ?? 1)}`
                                            : ''}
                                        </p>
                                      </div>
                                      <div className="text-end shrink-0">
                                        <span className="text-xs font-mono text-[#475B7A] tabular-nums">
                                          {formatQty(p.currentStock, lang)} {tUnit(p.unit)}
                                        </span>
                                        {pPack && (
                                          <p className="text-[10px] font-mono text-[#1547A8]">
                                            {pPack}
                                          </p>
                                        )}
                                      </div>
                                    </button>
                                  );
                                })
                              ) : (
                                <div className="px-3 py-2.5 text-xs text-[#5A6E8C]">
                                  {t('supInv.noMatchCreate', { name: line.productName.trim() })}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Status line under article input */}
                          {matchedProduct ? (
                            <p className="text-[11px] text-[#1547A8] tabular-nums">
                              {t('supInv.existingStatus', {
                                sku: matchedProduct.sku,
                                cur: formatQty(matchedProduct.currentStock, lang),
                                next: formatQty(
                                  Math.max(
                                    0,
                                    matchedProduct.currentStock -
                                      (editingOldQtyMap.get(matchedProduct.id) ?? 0)
                                  ) + baseQty,
                                  lang
                                ),
                                unit: tUnit(matchedProduct.unit),
                              })}
                            </p>
                          ) : isNewManual ? (
                            <p className="text-[11px] text-[#1547A8]">
                              {t('supInv.newManualStatus')}
                            </p>
                          ) : null}
                        </div>

                        {/* Quantity + Unit/Pack selector */}
                        <div className="md:col-span-3 space-y-1">
                          <label className="block text-[11px] font-medium text-[#475B7A]">
                            {t('supInv.qtyPlus')}
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              required
                              value={line.quantity}
                              onChange={(e) =>
                                updateLine(line.key, { quantity: Number(e.target.value) })
                              }
                              className="w-full px-3 py-2 text-end font-mono text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4] tabular-nums"
                            />
                            {hasPack && (
                              <select
                                value={line.inputMode}
                                onChange={(e) =>
                                  handleToggleLineMode(line, e.target.value as 'UNIT' | 'PACK')
                                }
                                className="px-2 py-2 text-xs bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4] whitespace-nowrap"
                              >
                                <option value="PACK">
                                  {t('pack.modePack', {
                                    pack: tUnit(line.packUnit || 'Boîte'),
                                    n: packSize,
                                  })}
                                </option>
                                <option value="UNIT">
                                  {t('pack.modeUnit', { unit: tUnit(line.unit) })}
                                </option>
                              </select>
                            )}
                          </div>
                          {hasPack && line.inputMode === 'PACK' && (
                            <p className="text-[11px] font-mono text-[#1547A8] tabular-nums">
                              {t('pack.convertedPreview', {
                                qty: formatQty(baseQty, lang),
                                unit: tUnit(line.unit),
                              })}
                            </p>
                          )}
                        </div>

                        {/* Unit / Pack price */}
                        <div className="md:col-span-2 space-y-1">
                          <label className="block text-[11px] font-medium text-[#475B7A]">
                            {hasPack && line.inputMode === 'PACK'
                              ? `${tUnit(line.packUnit || 'Boîte')} (${currency})`
                              : t('supInv.unitPrice', { currency })}
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            required
                            value={line.unitPrice}
                            onChange={(e) =>
                              updateLine(line.key, { unitPrice: Number(e.target.value) })
                            }
                            className="w-full px-3 py-2 text-end font-mono text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4] tabular-nums"
                          />
                          {hasPack && line.inputMode === 'PACK' && line.unitPrice > 0 && (
                            <p className="text-[11px] font-mono text-[#5A6E8C] text-end tabular-nums">
                              {t('pack.unitPriceAuto', {
                                price: formatMoney(baseUnitPrice, currency, lang),
                              })}
                            </p>
                          )}
                        </div>

                        {/* Subtotal + Delete */}
                        <div className="md:col-span-3 flex items-end justify-between gap-2 md:pt-5">
                          <div className="text-start md:text-end flex-1">
                            <p className="text-[11px] text-[#5A6E8C]">{t('supInv.subtotal')}</p>
                            <p className="font-mono text-sm font-semibold text-[#0B2559] tabular-nums">
                              {formatMoney(subTotal, currency, lang)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeLine(line.key)}
                            disabled={lines.length === 1}
                            title={t('supInv.removeLineTitle')}
                            className="p-2 text-[#7A8EA8] hover:text-[#C81425] disabled:opacity-30 rounded-md"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Optional catalog fields shown cleanly when creating a brand-new article */}
                      {isNewManual && (
                        <div className="pt-2.5 border-t border-[#D6E2F0] grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-[#475B7A]">
                              {t('stock.fieldUnit')}
                            </label>
                            <select
                              value={line.unit}
                              onChange={(e) => updateLine(line.key, { unit: e.target.value })}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#CBD8EA] rounded-md text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
                            >
                              {Array.from(
                                new Set([...DEFAULT_UNITS, ...(line.unit ? [line.unit] : [])])
                              ).map((u) => (
                                <option key={u} value={u}>
                                  {tUnit(u)}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-[#475B7A]">
                              {t('stock.fieldCategory')}
                            </label>
                            <select
                              value={line.category}
                              onChange={(e) => updateLine(line.key, { category: e.target.value })}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#CBD8EA] rounded-md text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
                            >
                              {Array.from(
                                new Set([
                                  ...DEFAULT_CATEGORIES,
                                  ...(line.category ? [line.category] : []),
                                ])
                              ).map((c) => (
                                <option key={c} value={c}>
                                  {tCat(c)}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-[#475B7A]">
                              {t('supInv.lowThresholdField')}
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={line.minThreshold}
                              onChange={(e) =>
                                updateLine(line.key, { minThreshold: Number(e.target.value) })
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-[#CBD8EA] rounded-md text-[#0B2559] focus:outline-none focus:border-[#1B57C4] tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-[#475B7A]">
                              {t('pack.unitsPerPack')}
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={line.unitsPerPack}
                              onChange={(e) => {
                                const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 6);
                                const parsed = parseInt(digits, 10);
                                const nextSize = Number.isFinite(parsed) && parsed >= 1 ? Math.min(100000, parsed) : 1;
                                updateLine(line.key, {
                                  unitsPerPack: digits,
                                  inputMode: nextSize > 1 ? 'PACK' : 'UNIT',
                                });
                              }}
                              onBlur={() => {
                                if (!line.unitsPerPack.trim() || parseInt(line.unitsPerPack, 10) < 1) {
                                  updateLine(line.key, { unitsPerPack: '1', inputMode: 'UNIT' });
                                }
                              }}
                              placeholder="1"
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-[#CBD8EA] rounded-md text-[#0B2559] focus:outline-none focus:border-[#1B57C4] tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-[#475B7A]">
                              {t('pack.packUnit')}
                            </label>
                            <input
                              type="text"
                              maxLength={24}
                              value={line.packUnit}
                              onChange={(e) => updateLine(line.key, { packUnit: e.target.value })}
                              placeholder="Boîte"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#CBD8EA] rounded-md text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-7 space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('supInv.notesField')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.notes}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('supInv.notesPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
              <div className="md:col-span-5 bg-[#F4F7FC] border border-[#D6E2F0] rounded-lg p-3.5 flex items-center justify-between">
                <div className="text-xs text-[#475B7A]">
                  <p>
                    {t('common.linesCount', { n: lines.length })}
                    {newArticlesCount > 0
                      ? t('supInv.newArticlesCount', { n: newArticlesCount })
                      : ''}
                  </p>
                  <p className="font-mono tabular-nums">
                    {t('supInv.unitsToStock', { qty: formatQty(draftQty, lang) })}
                  </p>
                </div>
                <div className="text-end">
                  <p className="text-xs text-[#5A6E8C]">{t('supInv.invoiceTotal')}</p>
                  <p className="font-mono text-lg font-semibold text-[#0B2559] tabular-nums">
                    {formatMoney(draftTotal, currency, lang)}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#D6E2F0]">
              <button
                type="button"
                onClick={() => {
                  setShowBuilder(false);
                  setEditingInvoice(null);
                }}
                className="px-4 py-2 text-sm font-medium text-[#0B2559] bg-white hover:bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] disabled:opacity-60 rounded-lg"
              >
                {submitting
                  ? t('supInv.submitting')
                  : editingInvoice
                    ? t('supInv.saveEditBtn')
                    : t('supInv.submitBtn')}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Invoices List */}
      <div className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <p className="text-sm font-medium text-[#0B2559]">
              {t('supInv.emptyTitle')}
            </p>
            <p className="text-xs text-[#5A6E8C]">
              {t('supInv.emptySub')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-[#D6E2F0] bg-[#F1F5FB] text-xs font-medium text-[#35507D]">
                  <th className="py-3 px-4 text-start">{t('supInv.fieldInvoiceNo')}</th>
                  <th className="py-3 px-4 text-start">{t('common.date')}</th>
                  <th className="py-3 px-4 text-start">{t('supInv.fieldSupplier')}</th>
                  <th className="py-3 px-4 text-end">{t('supInv.colArticles')}</th>
                  <th className="py-3 px-4 text-end">{t('supInv.colTotalAmount')}</th>
                  <th className="py-3 px-4 text-start">{t('common.status')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF1F8] text-sm">
                {filtered.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#F4F7FC] transition-colors">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#0B2559] whitespace-nowrap">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#475B7A] whitespace-nowrap tabular-nums">
                      {formatDateFr(inv.invoiceDate, lang)}
                    </td>
                    <td className="py-3 px-4 font-medium text-[#0B2559]">{inv.supplierName}</td>
                    <td className="py-3 px-4 text-end font-mono text-xs text-[#475B7A] tabular-nums whitespace-nowrap">
                      {t('common.linesCount', { n: inv.itemsCount })} · +
                      {formatQty(inv.totalQuantity, lang)} {t('common.unitShort')}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-sm font-semibold text-[#0B2559] tabular-nums whitespace-nowrap">
                      {formatMoney(inv.totalAmount, currency, lang)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-xs font-medium">
                      {inv.status === 'PAID' ? (
                        <span className="text-emerald-700">{t('supInv.statusPaid')}</span>
                      ) : (
                        <span className="text-amber-700">{t('supInv.statusValidated')}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-end whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {inv.status !== 'PAID' && (
                          <button
                            type="button"
                            onClick={() => handleMarkPaid(inv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1E3A6E] bg-white hover:bg-[#F1F5FB] border border-[#CBD8EA] rounded-md"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{t('supInv.statusPaid')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPreviewInvoice(inv)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0B2559] bg-white hover:bg-[#F1F5FB] border border-[#CBD8EA] rounded-md"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{t('common.detail')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => requestProtectedAction('edit', inv)}
                          title={t('supInv.editProtectedTitle')}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#1547A8] bg-[#EBF2FC] hover:bg-[#DCE9FB] border border-[#BFDBFE] rounded-md"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>{t('common.edit')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => requestProtectedAction('delete', inv)}
                          title={t('supInv.deleteProtectedTitle')}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#C81425] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t('common.delete')}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </div>

      {/* Printable Invoice Detail Modal */}
      {previewInvoice && (
        <div className="fixed inset-0 z-50 bg-[#08225A]/55 flex items-center justify-center p-4 print-modal-backdrop">
          <div className="bg-white border border-[#2B59B0]/40 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl print-modal-card">
            <div className="px-6 py-4 bg-white border-b border-[#D6E2F0] flex items-center justify-between no-print">
              <h3 className="font-display text-base font-semibold text-[#0B2559]">
                {t('supInv.modalTitle', { no: previewInvoice.invoiceNumber })}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => requestProtectedAction('edit', previewInvoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1547A8] bg-[#EBF2FC] hover:bg-[#DCE9FB] rounded-lg"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{t('common.edit')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => requestProtectedAction('delete', previewInvoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#C81425] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('common.delete')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t('common.print')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(null)}
                  className="p-1 text-[#5A6E8C] hover:text-[#0B2559]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6">
              <div className="flex items-start justify-between gap-4 border-b border-[#D6E2F0] pb-4">
                <div>
                  <p className="font-display text-lg font-semibold text-[#0B2559]">{companyName}</p>
                  <p className="text-xs text-[#5A6E8C] mt-1">
                    {t('supInv.modalSubtitle')}
                  </p>
                </div>
                <div className="text-end">
                  <p className="font-mono text-sm font-semibold text-[#0B2559]">
                    {previewInvoice.invoiceNumber}
                  </p>
                  <p className="text-xs text-[#475B7A] mt-0.5">
                    {t('common.date')} : {formatDateFr(previewInvoice.invoiceDate, lang)}
                  </p>
                  <p className="text-xs font-medium mt-0.5 text-[#1E3A6E]">
                    {t('dash.supplierPrefix', { name: previewInvoice.supplierName })}
                  </p>
                </div>
              </div>

              <table className="w-full text-start border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#D6E2F0] text-xs font-medium text-[#35507D]">
                    <th className="py-2 text-start">{t('common.sku')}</th>
                    <th className="py-2 text-start">{t('common.designation')}</th>
                    <th className="py-2 text-end">{t('common.qtyShort')}</th>
                    <th className="py-2 text-end">{t('common.unitPriceShort')}</th>
                    <th className="py-2 text-end">{t('common.total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1F8]">
                  {previewInvoice.items.map((item, idx) => (
                    <tr key={`${item.productId}_${idx}`}>
                      <td className="py-2.5 font-mono text-xs text-[#5A6E8C]">{item.sku}</td>
                      <td className="py-2.5 font-medium text-[#0B2559]">{item.productName}</td>
                      <td className="py-2.5 text-end font-mono text-xs text-[#0B2559] tabular-nums">
                        {formatQty(item.quantity, lang)} {tUnit(item.unit)}
                      </td>
                      <td className="py-2.5 text-end font-mono text-xs text-[#475B7A] tabular-nums">
                        {formatMoney(item.unitPrice, currency, lang)}
                      </td>
                      <td className="py-2.5 text-end font-mono text-xs font-semibold text-[#0B2559] tabular-nums">
                        {formatMoney(item.lineTotal, currency, lang)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex items-center justify-between pt-4 border-t border-[#D6E2F0]">
                <div className="text-xs text-[#5A6E8C]">
                  {previewInvoice.notes || t('supInv.defaultNote')}
                </div>
                <div className="text-end">
                  <p className="text-xs text-[#5A6E8C]">{t('supInv.colTotalAmount')}</p>
                  <p className="font-mono text-xl font-semibold text-[#0B2559] tabular-nums">
                    {formatMoney(previewInvoice.totalAmount, currency, lang)}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

