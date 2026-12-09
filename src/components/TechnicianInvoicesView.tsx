import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Eye,
  FileDown,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import {
  createTechnicianInvoice,
  deleteTechnicianInvoice,
  getTodayIso,
  markTechnicianInvoicePaid,
  updateTechnicianInvoice,
} from '../services/stockService';
import {
  FIELD_LIMITS,
  type CurrencyCode,
  type EquipmentLoan,
  type Product,
  type StockMovement,
  type Technician,
  type TechnicianInvoice,
} from '../types';
import {
  formatDateFr,
  formatMoney,
  formatPackBreakdown,
  formatQty,
  getNextSequenceNumber,
} from '../utils/format';
import { downloadTechnicianInvoicePdf } from '../utils/invoicePdf';
import { useActionGuard } from './ActionGuardContext';

const NEW_TECHNICIAN_VALUE = '__NEW_TECHNICIAN__';

interface TechnicianInvoicesViewProps {
  workspaceId: string;
  uid: string;
  sessionToken: string;
  companyName: string;
  products: Product[];
  movements: StockMovement[];
  technicians: Technician[];
  equipmentLoans?: EquipmentLoan[];
  invoices: TechnicianInvoice[];
  currency: CurrencyCode;
}

interface DraftLine {
  key: string;
  productId: string;
  quantity: number;
  inputMode: 'UNIT' | 'PACK';
  unitPrice: number;
}

export function TechnicianInvoicesView({
  workspaceId,
  uid,
  companyName,
  products,
  movements,
  technicians,
  equipmentLoans = [],
  invoices,
  currency,
}: TechnicianInvoicesViewProps) {
  const { lang, t, tUnit } = useI18n();
  const { requirePassword } = useActionGuard();
  const [search, setSearch] = useState('');
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<TechnicianInvoice | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<TechnicianInvoice | null>(null);

  // Builder state
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [technicianName, setTechnicianName] = useState('');
  const [manualTechMode, setManualTechMode] = useState(false);
  const [technicianCode, setTechnicianCode] = useState('');
  const [srCode, setSrCode] = useState('');
  const [siteOrProject, setSiteOrProject] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(getTodayIso());
  const [status, setStatus] = useState<'BILLED' | 'PAID'>('BILLED');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Deduplicated, sorted list of all technician names already entered in the system
  const knownTechnicianNames = useMemo(() => {
    const byLower = new Map<string, string>();
    const addName = (raw?: string | null) => {
      const cleaned = (raw || '').trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (!byLower.has(key)) {
        byLower.set(key, cleaned);
      }
    };
    for (const tech of technicians) addName(tech.name);
    for (const inv of invoices) addName(inv.technicianName);
    for (const loan of equipmentLoans) addName(loan.technicianName);
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b));
  }, [technicians, invoices, equipmentLoans]);

  const availableProducts = useMemo(
    () => products.filter((p) => p.currentStock > 0),
    [products]
  );

  // Old quantities on the currently edited invoice (restored virtually for live availability check)
  const editingOldQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!editingInvoice) return map;
    for (const item of editingInvoice.items) {
      map.set(item.productId, (map.get(item.productId) ?? 0) + item.quantity);
    }
    return map;
  }, [editingInvoice]);

  function findKnownTechnicianCode(nameVal: string): string | null {
    const lower = nameVal.trim().toLowerCase();
    if (!lower) return null;
    const fromDir = technicians.find((tech) => tech.name.toLowerCase() === lower);
    if (fromDir?.code) return fromDir.code;
    const fromInv = invoices.find((inv) => inv.technicianName.toLowerCase() === lower && inv.technicianCode);
    if (fromInv?.technicianCode) return fromInv.technicianCode;
    const fromLoan = equipmentLoans.find((l) => l.technicianName.toLowerCase() === lower && l.technicianCode);
    if (fromLoan?.technicianCode) return fromLoan.technicianCode;
    return null;
  }

  function openNewBuilder() {
    setEditingInvoice(null);
    const year = new Date().getFullYear();
    const prefix = `FT-${year}-`;
    const seq = String(
      getNextSequenceNumber(
        invoices.map((i) => i.invoiceNumber),
        prefix
      )
    ).padStart(4, '0');
    setInvoiceNumber(`${prefix}${seq}`);
    const defaultName = knownTechnicianNames[0] ?? '';
    setTechnicianName(defaultName);
    setManualTechMode(knownTechnicianNames.length === 0);
    setTechnicianCode(defaultName ? findKnownTechnicianCode(defaultName) ?? '' : '');
    setSrCode('');
    setSiteOrProject('');
    setInvoiceDate(getTodayIso());
    setStatus('BILLED');
    setNotes('');
    const first = availableProducts[0] ?? products[0];
    setLines(
      first
        ? [
            {
              key: `tl_${Date.now()}`,
              productId: first.id,
              quantity: 1,
              inputMode: 'UNIT',
              unitPrice: first.sellingPrice,
            },
          ]
        : []
    );
    setError(null);
    setShowBuilder(true);
  }

  function openEditBuilder(inv: TechnicianInvoice) {
    setEditingInvoice(inv);
    setInvoiceNumber(inv.invoiceNumber);
    setTechnicianName(inv.technicianName);
    setManualTechMode(false);
    setTechnicianCode(inv.technicianCode);
    setSrCode(inv.srCode || '');
    setSiteOrProject(inv.siteOrProject);
    setInvoiceDate(inv.invoiceDate);
    setStatus(inv.status);
    setNotes(inv.notes);
    setLines(
      inv.items.map((item, idx) => ({
        key: `edit_${inv.id}_${idx}`,
        productId: item.productId,
        quantity: item.quantity,
        inputMode: 'UNIT',
        unitPrice: item.unitPrice,
      }))
    );
    setError(null);
    setPreviewInvoice(null);
    setShowBuilder(true);
  }

  function requestProtectedAction(type: 'edit' | 'delete', invoice: TechnicianInvoice) {
    if (type === 'edit') {
      requirePassword({
        variant: 'edit',
        title: t('techInv.guardEditTitle'),
        description: t('techInv.guardEditDesc', {
          no: invoice.invoiceNumber,
          tech: invoice.technicianName,
        }),
        confirmLabel: t('techInv.guardEditSubmit'),
        onConfirm: () => openEditBuilder(invoice),
      });
    } else {
      requirePassword({
        variant: 'delete',
        title: t('techInv.guardDeleteTitle'),
        description: t('techInv.guardDeleteDesc', {
          no: invoice.invoiceNumber,
          tech: invoice.technicianName,
        }),
        confirmLabel: t('techInv.guardDeleteSubmit'),
        onConfirm: async () => {
          const linkedIds = movements
            .filter((m) => m.referenceId === invoice.id)
            .map((m) => m.id);
          await deleteTechnicianInvoice(workspaceId, invoice, products, linkedIds);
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

  function handleTechnicianChange(nameVal: string) {
    setTechnicianName(nameVal);
    const code = findKnownTechnicianCode(nameVal);
    if (code !== null) {
      setTechnicianCode(code);
    }
  }

  function handleTechnicianSelect(selectedValue: string) {
    if (selectedValue === NEW_TECHNICIAN_VALUE) {
      setManualTechMode(true);
      setTechnicianName('');
      setTechnicianCode('');
      return;
    }
    setManualTechMode(false);
    handleTechnicianChange(selectedValue);
  }

  function addLine() {
    if (products.length === 0 || lines.length >= FIELD_LIMITS.maxInvoiceItems) return;
    const first = availableProducts[0] ?? products[0];
    setLines((prev) => [
      ...prev,
      {
        key: `tl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        productId: first.id,
        quantity: 1,
        inputMode: 'UNIT',
        unitPrice: first.sellingPrice,
      },
    ]);
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) =>
      prev.map((line) => {
        if (line.key !== key) return line;
        const next = { ...line, ...patch };
        if (patch.productId) {
          const prod = products.find((p) => p.id === patch.productId);
          if (prod) {
            next.unitPrice = prod.sellingPrice;
            next.inputMode = 'UNIT';
          }
        }
        return next;
      })
    );
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }

  function getEffectiveLineQty(line: DraftLine): number {
    const num = Number(line.quantity);
    const raw = Number.isFinite(num) && num > 0 ? num : 0;
    if (line.inputMode !== 'PACK') return raw;
    const prod = products.find((p) => p.id === line.productId);
    const packSize = Math.round(prod?.unitsPerPack ?? 1);
    return packSize > 1 ? raw * packSize : raw;
  }

  const requestedByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of lines) {
      const eff = getEffectiveLineQty(l);
      map.set(l.productId, (map.get(l.productId) ?? 0) + eff);
    }
    return map;
  }, [lines, products]);

  const hasStockConflict = useMemo(() => {
    for (const [pid, reqQty] of requestedByProduct.entries()) {
      const prod = products.find((p) => p.id === pid);
      const maxAvail = (prod?.currentStock ?? 0) + (editingOldQtyMap.get(pid) ?? 0);
      if (!prod || reqQty > maxAvail) return true;
    }
    return false;
  }, [requestedByProduct, products, editingOldQtyMap]);

  const draftTotal = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const eff = getEffectiveLineQty(l);
        const priceNum = Number(l.unitPrice);
        const safePrice = Number.isFinite(priceNum) && priceNum > 0 ? priceNum : 0;
        return sum + eff * safePrice;
      }, 0),
    [lines, products]
  );

  const draftQty = useMemo(
    () => lines.reduce((sum, l) => sum + getEffectiveLineQty(l), 0),
    [lines, products]
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!technicianName.trim()) {
      setError(t('techInv.errTechName'));
      return;
    }
    if (lines.length === 0) {
      setError(t('techInv.errNoLines'));
      return;
    }
    const resolvedLines: { product: Product; quantity: number; unitPrice: number }[] = [];
    for (const line of lines) {
      const product = products.find((p) => p.id === line.productId);
      if (!product) {
        setError(t('techInv.errNotFound'));
        return;
      }
      const effectiveQty = getEffectiveLineQty(line);
      if (effectiveQty <= 0) {
        setError(t('techInv.errInvalidQty', { name: product.name }));
        return;
      }
      const parsedUnitPrice = Number(line.unitPrice);
      resolvedLines.push({
        product,
        quantity: effectiveQty,
        unitPrice: Number.isFinite(parsedUnitPrice) && parsedUnitPrice > 0 ? parsedUnitPrice : 0,
      });
    }
    if (hasStockConflict) {
      setError(t('techInv.errStockConflict'));
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        invoiceNumber,
        technicianName,
        technicianCode,
        srCode,
        siteOrProject,
        invoiceDate,
        status,
        notes,
        lines: resolvedLines,
      };

      if (editingInvoice) {
        const linkedIds = movements
          .filter((m) => m.referenceId === editingInvoice.id)
          .map((m) => m.id);
        await updateTechnicianInvoice(
          workspaceId,
          uid,
          editingInvoice,
          products,
          linkedIds,
          payload
        );
      } else {
        await createTechnicianInvoice(workspaceId, uid, payload);
      }
      setShowBuilder(false);
      setEditingInvoice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('techInv.errSave'));
    } finally {
      setSubmitting(false);
    }
  }

  function handleMarkPaid(inv: TechnicianInvoice) {
    requirePassword({
      variant: 'edit',
      description: t('guard.descConfirmTechInv', { no: inv.invoiceNumber }),
      onConfirm: async () => {
        await markTechnicianInvoicePaid(workspaceId, inv.id);
        if (previewInvoice?.id === inv.id) {
          setPreviewInvoice({ ...inv, status: 'PAID' });
        }
      },
    });
  }

  function handleDownloadPdf(inv: TechnicianInvoice) {
    downloadTechnicianInvoicePdf({
      invoice: inv,
      companyName,
      currency,
      lang,
      translateUnit: tUnit,
    });
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (inv) =>
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.technicianName.toLowerCase().includes(q) ||
        (inv.srCode || '').toLowerCase().includes(q) ||
        inv.siteOrProject.toLowerCase().includes(q) ||
        inv.invoiceDate.includes(q)
    );
  }, [invoices, search]);

  const totalBilled = useMemo(
    () => filtered.reduce((sum, i) => sum + i.totalAmount, 0),
    [filtered]
  );

  return (
    <div className="space-y-5">
      <div className={previewInvoice ? 'space-y-5 no-print' : 'space-y-5'}>
      {/* Toolbar */}
      <div className="bg-white border border-[#D6E2F0] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-[#7A8EA8] absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('techInv.searchPlaceholder')}
              className="w-full ps-9 pe-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
            />
          </div>
          <div className="hidden md:block text-xs text-[#475B7A] tabular-nums">
            {t('common.invoicesCount', { n: filtered.length })} · {t('common.total')}{' '}
            <span className="font-mono font-semibold text-[#0B2559]">
              {formatMoney(totalBilled, currency, lang)}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={openNewBuilder}
          disabled={products.length === 0}
          className="flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{t('techInv.newBtn')}</span>
        </button>
      </div>

      {/* Technician Invoice Builder (Create or Edit) */}
      {showBuilder && (
        <section className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#D6E2F0] flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B2559]">
                {editingInvoice
                  ? t('techInv.editTitle', { no: editingInvoice.invoiceNumber })
                  : t('techInv.createTitle')}
              </h2>
              <p className="text-xs text-[#5A6E8C] mt-0.5">
                {editingInvoice ? t('techInv.editSub') : t('techInv.createSub')}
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('techInv.fieldInvoiceNo')}
                </label>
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
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('techInv.fieldTechName')}
                </label>
                <select
                  required={!manualTechMode}
                  value={
                    manualTechMode
                      ? NEW_TECHNICIAN_VALUE
                      : knownTechnicianNames.find(
                          (n) => n.toLowerCase() === technicianName.trim().toLowerCase()
                        ) ?? ''
                  }
                  onChange={(e) => handleTechnicianSelect(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                >
                  <option value="">{t('techInv.selectTechOpt')}</option>
                  {knownTechnicianNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                  <option value={NEW_TECHNICIAN_VALUE}>{t('techInv.newTechOpt')}</option>
                </select>
                {manualTechMode && (
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.technicianName}
                    value={technicianName}
                    onChange={(e) => handleTechnicianChange(e.target.value)}
                    placeholder={t('quick.techPlaceholder')}
                    className="w-full mt-1.5 px-3 py-2 text-sm bg-white border border-[#1B57C4] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1547A8]"
                  />
                )}
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('techInv.fieldTechCode')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.technicianCode}
                  value={technicianCode}
                  onChange={(e) => setTechnicianCode(e.target.value)}
                  placeholder="TECH-01"
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('techInv.fieldSrCode')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.srCode}
                  value={srCode}
                  onChange={(e) => setSrCode(e.target.value)}
                  placeholder={t('techInv.fieldSrPlaceholder')}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('techInv.fieldSite')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.siteOrProject}
                  value={siteOrProject}
                  onChange={(e) => setSiteOrProject(e.target.value)}
                  placeholder={t('techInv.fieldSitePlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('common.date')}
                </label>
                <input
                  type="date"
                  required
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
            </div>

            {/* Line items */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[#0B2559]">
                  {editingInvoice ? t('techInv.linesHeaderEdit') : t('techInv.linesHeaderCreate')}
                </label>
                <button
                  type="button"
                  onClick={addLine}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1547A8] hover:text-[#0B2559]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('techInv.addProduct')}</span>
                </button>
              </div>

              <div className="bg-[#F4F7FC] border border-[#D6E2F0] rounded-lg overflow-x-auto">
                <table className="w-full text-start border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#D6E2F0] bg-[#F1F5FB] text-xs font-medium text-[#35507D]">
                      <th className="py-2.5 px-3 text-start">{t('techInv.colProduct')}</th>
                      <th className="py-2.5 px-3 text-end w-48">{t('techInv.colQtyMinus')}</th>
                      <th className="py-2.5 px-3 text-end w-36">
                        {t('supInv.unitPrice', { currency })}
                      </th>
                      <th className="py-2.5 px-3 text-end w-40">{t('techInv.colTotalBalance')}</th>
                      <th className="py-2.5 px-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF1F8]">
                    {lines.map((line) => {
                      const prod = products.find((p) => p.id === line.productId);
                      const isMissingProduct = !prod;
                      const packSize = Math.round(prod?.unitsPerPack ?? 1);
                      const hasPack = packSize > 1;
                      const effectiveQty = getEffectiveLineQty(line);
                      const totalReqForProd = requestedByProduct.get(line.productId) ?? 0;
                      const maxAvail = prod
                        ? prod.currentStock + (editingOldQtyMap.get(line.productId) ?? 0)
                        : 0;
                      const remaining = prod ? maxAvail - totalReqForProd : 0;
                      const exceeds = isMissingProduct || remaining < 0;
                      const hitsAlert = prod ? !exceeds && remaining <= prod.minThreshold : false;
                      const rawUnitPrice = Number(line.unitPrice);
                      const subTotal = effectiveQty * (Number.isFinite(rawUnitPrice) && rawUnitPrice > 0 ? rawUnitPrice : 0);
                      const missingItemName = editingInvoice?.items.find(
                        (it) => it.productId === line.productId
                      )?.productName;

                      return (
                        <tr key={line.key} className={exceeds ? 'bg-[#FEF2F2]/70' : ''}>
                          <td className="py-2 px-3">
                            <select
                              value={line.productId}
                              onChange={(e) => updateLine(line.key, { productId: e.target.value })}
                              className={`w-full px-2.5 py-1.5 text-sm bg-white border rounded-md focus:outline-none ${
                                isMissingProduct
                                  ? 'border-[#E11D2E] text-[#C81425]'
                                  : 'border-[#CBD8EA] text-[#0B2559] focus:border-[#1B57C4]'
                              }`}
                            >
                              {isMissingProduct && (
                                <option value={line.productId} disabled>
                                  ⚠ {missingItemName || line.productId} ({t('techInv.errNotFound')})
                                </option>
                              )}
                              {products.map((p) => {
                                const availForOpt =
                                  p.currentStock + (editingOldQtyMap.get(p.id) ?? 0);
                                const packInfo = formatPackBreakdown(
                                  availForOpt,
                                  p.unitsPerPack,
                                  tUnit(p.packUnit || 'Boîte'),
                                  lang
                                );
                                return (
                                  <option key={p.id} value={p.id}>
                                    [{p.sku}] {p.name} (
                                    {t('techInv.availOption', {
                                      qty: formatQty(availForOpt, lang),
                                      unit: tUnit(p.unit),
                                    })}
                                    {packInfo ? ` · ${packInfo}` : ''})
                                  </option>
                                );
                              })}
                            </select>
                          </td>
                          <td className="py-2 px-3">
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
                                className={`w-full px-2.5 py-1.5 text-end font-mono text-sm bg-white border rounded-md focus:outline-none tabular-nums ${
                                  exceeds
                                    ? 'border-[#E11D2E] text-[#C81425]'
                                    : 'border-[#CBD8EA] text-[#0B2559] focus:border-[#1B57C4]'
                                }`}
                              />
                              {hasPack && prod && (
                                <select
                                  value={line.inputMode}
                                  onChange={(e) =>
                                    updateLine(line.key, {
                                      inputMode: e.target.value as 'UNIT' | 'PACK',
                                    })
                                  }
                                  className="px-2 py-1.5 text-xs bg-white border border-[#CBD8EA] rounded-md text-[#0B2559] focus:outline-none focus:border-[#1B57C4] whitespace-nowrap"
                                >
                                  <option value="UNIT">
                                    {t('pack.modeUnit', { unit: tUnit(prod.unit) })}
                                  </option>
                                  <option value="PACK">
                                    {t('pack.modePack', {
                                      pack: tUnit(prod.packUnit || 'Boîte'),
                                      n: packSize,
                                    })}
                                  </option>
                                </select>
                              )}
                            </div>
                            {hasPack && prod && line.inputMode === 'PACK' && (
                              <p className="text-[11px] font-mono text-[#1547A8] text-end mt-0.5 tabular-nums">
                                {t('pack.convertedPreview', {
                                  qty: formatQty(effectiveQty, lang),
                                  unit: tUnit(prod.unit),
                                })}
                              </p>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              required
                              value={line.unitPrice}
                              onChange={(e) =>
                                updateLine(line.key, { unitPrice: Number(e.target.value) })
                              }
                              className="w-full px-2.5 py-1.5 text-end font-mono text-sm bg-white border border-[#CBD8EA] rounded-md text-[#0B2559] focus:outline-none focus:border-[#1B57C4] tabular-nums"
                            />
                          </td>
                          <td className="py-2 px-3 text-end font-mono text-xs tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-[#0B2559]">
                              {formatMoney(subTotal, currency, lang)}
                            </div>
                            {isMissingProduct ? (
                              <div className="text-[11px] flex items-center justify-end gap-1 text-[#C81425] font-semibold">
                                <AlertTriangle className="w-3 h-3" />
                                {t('techInv.errNotFound')}
                              </div>
                            ) : (
                              <div
                                className={`text-[11px] flex items-center justify-end gap-1 ${
                                  exceeds
                                    ? 'text-[#C81425] font-semibold'
                                    : hitsAlert
                                      ? 'text-amber-700 font-medium'
                                      : 'text-[#5A6E8C]'
                                }`}
                              >
                                {(exceeds || hitsAlert) && <AlertTriangle className="w-3 h-3" />}
                                {exceeds
                                  ? t('techInv.insufficient', { max: formatQty(maxAvail, lang) })
                                  : t('techInv.remaining', { qty: formatQty(remaining, lang) })}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-end">
                            <button
                              type="button"
                              onClick={() => removeLine(line.key)}
                              disabled={lines.length === 1}
                              className="p-1 text-[#7A8EA8] hover:text-[#C81425] disabled:opacity-30"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-4 space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('common.status')}
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'BILLED' | 'PAID')}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                >
                  <option value="BILLED">{t('techInv.statusBilledOpt')}</option>
                  <option value="PAID">{t('techInv.statusPaidOpt')}</option>
                </select>
              </div>
              <div className="md:col-span-4 space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('techInv.observationsField')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.notes}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('techInv.observationsPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
              <div className="md:col-span-4 bg-[#F4F7FC] border border-[#D6E2F0] rounded-lg p-3.5 flex items-center justify-between">
                <div className="text-xs text-[#475B7A]">
                  <p>{t('common.linesCount', { n: lines.length })}</p>
                  <p className="font-mono tabular-nums">
                    {t('techInv.unitsFromStock', { qty: formatQty(draftQty, lang) })}
                  </p>
                </div>
                <div className="text-end">
                  <p className="text-xs text-[#5A6E8C]">{t('techInv.totalToBill')}</p>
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
                disabled={submitting || hasStockConflict}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] disabled:opacity-50 rounded-lg"
              >
                {submitting
                  ? t('common.saving')
                  : editingInvoice
                    ? t('techInv.saveEditBtn')
                    : t('techInv.submitCreateBtn')}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Technician Invoices Table */}
      <div className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <p className="text-sm font-medium text-[#0B2559]">{t('techInv.emptyTitle')}</p>
            <p className="text-xs text-[#5A6E8C]">{t('techInv.emptySub')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-[#D6E2F0] bg-[#F1F5FB] text-xs font-medium text-[#35507D]">
                  <th className="py-3 px-4 text-start">{t('supInv.fieldInvoiceNo')}</th>
                  <th className="py-3 px-4 text-start">{t('common.date')}</th>
                  <th className="py-3 px-4 text-start">{t('techInv.colTechSite')}</th>
                  <th className="py-3 px-4 text-end">{t('techInv.colConsumables')}</th>
                  <th className="py-3 px-4 text-end">{t('techInv.colAmount')}</th>
                  <th className="py-3 px-4 text-start">{t('common.status')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF1F8] text-sm">
                {filtered.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#F4F7FC] transition-colors">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#0B2559] whitespace-nowrap">
                      <div>{inv.invoiceNumber}</div>
                      {inv.srCode && (
                        <div className="text-[11px] font-medium text-[#1547A8] mt-0.5">
                          {t('techInv.srPrefix', { code: inv.srCode })}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#475B7A] whitespace-nowrap tabular-nums">
                      {formatDateFr(inv.invoiceDate, lang)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-[#0B2559]">
                        {inv.technicianName}
                        {inv.technicianCode && (
                          <span className="ms-1.5 font-mono text-xs font-normal text-[#5A6E8C]">
                            · {inv.technicianCode}
                          </span>
                        )}
                      </p>
                      {inv.siteOrProject && (
                        <p className="text-xs text-[#5A6E8C]">{inv.siteOrProject}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-xs text-[#475B7A] tabular-nums whitespace-nowrap">
                      {t('common.linesCount', { n: inv.itemsCount })} · -
                      {formatQty(inv.totalQuantity, lang)} {t('common.unitShort')}
                    </td>
                    <td className="py-3 px-4 text-end font-mono text-sm font-semibold text-[#0B2559] tabular-nums whitespace-nowrap">
                      {formatMoney(inv.totalAmount, currency, lang)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-xs font-medium">
                      {inv.status === 'PAID' ? (
                        <span className="text-emerald-700">{t('techInv.statusPaid')}</span>
                      ) : (
                        <span className="text-amber-700">{t('techInv.statusBilled')}</span>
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
                            <span>{t('techInv.statusPaid')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPreviewInvoice(inv)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0B2559] bg-white hover:bg-[#F1F5FB] border border-[#CBD8EA] rounded-md"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{t('techInv.invoiceBtn')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(inv)}
                          title={t('common.downloadPdf')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1547A8] hover:bg-[#103888] rounded-md"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => requestProtectedAction('edit', inv)}
                          title={t('techInv.editProtectedTitle')}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#1547A8] bg-[#EBF2FC] hover:bg-[#DCE9FB] border border-[#BFDBFE] rounded-md"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>{t('common.edit')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => requestProtectedAction('delete', inv)}
                          title={t('techInv.deleteProtectedTitle')}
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

      {/* Printable Technician Invoice Modal */}
      {previewInvoice && (
        <div className="fixed inset-0 z-50 bg-[#08225A]/55 flex items-center justify-center p-4 print-modal-backdrop">
          <div className="bg-white border border-[#2B59B0]/40 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl print-modal-card">
            <div className="px-6 py-4 bg-white border-b border-[#D6E2F0] flex items-center justify-between no-print">
              <h3 className="font-display text-base font-semibold text-[#0B2559]">
                {t('techInv.modalTitle', { no: previewInvoice.invoiceNumber })}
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
                  onClick={() => handleDownloadPdf(previewInvoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>{t('common.downloadPdf')}</span>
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
                  <p className="text-xs text-[#5A6E8C] mt-1">{t('techInv.modalSubtitle')}</p>
                </div>
                <div className="text-end">
                  <p className="font-mono text-sm font-semibold text-[#0B2559]">
                    {previewInvoice.invoiceNumber}
                  </p>
                  {previewInvoice.srCode && (
                    <p className="font-mono text-xs font-semibold text-[#1547A8] mt-0.5">
                      {t('techInv.srPrefix', { code: previewInvoice.srCode })}
                    </p>
                  )}
                  <p className="text-xs text-[#475B7A] mt-0.5">
                    {t('common.date')} : {formatDateFr(previewInvoice.invoiceDate, lang)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 bg-[#F4F7FC] border border-[#D6E2F0] rounded-lg p-4 text-xs">
                <div>
                  <p className="text-[#5A6E8C]">{t('techInv.billedToTech')}</p>
                  <p className="font-semibold text-[#0B2559] text-sm mt-0.5">
                    {previewInvoice.technicianName}
                  </p>
                  {previewInvoice.technicianCode && (
                    <p className="font-mono text-[#475B7A] mt-0.5">
                      {t('techInv.codePrefix', { code: previewInvoice.technicianCode })}
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-[#5A6E8C]">{t('techInv.siteHeader')}</p>
                  <p className="font-medium text-[#0B2559] text-sm mt-0.5">
                    {previewInvoice.siteOrProject || t('techInv.notSpecified')}
                  </p>
                  <p className="text-[#475B7A] mt-0.5">
                    {t('techInv.statusPrefix', {
                      status:
                        previewInvoice.status === 'PAID'
                          ? t('techInv.statusPaid')
                          : t('techInv.statusBilled'),
                    })}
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
                <div className="text-xs text-[#5A6E8C] max-w-xs">
                  {previewInvoice.notes || t('techInv.defaultNote')}
                </div>
                <div className="text-end">
                  <p className="text-xs text-[#5A6E8C]">{t('techInv.netToBill')}</p>
                  <p className="font-mono text-xl font-semibold text-[#0B2559] tabular-nums">
                    {formatMoney(previewInvoice.totalAmount, currency, lang)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-8 pt-6 border-t border-dashed border-[#CBD8EA] text-xs text-[#5A6E8C]">
                <div>
                  <p className="font-medium text-[#1E3A6E]">{t('techInv.sigStorekeeper')}</p>
                  <div className="h-12 mt-2 border-b border-[#CBD8EA]" />
                </div>
                <div>
                  <p className="font-medium text-[#1E3A6E]">
                    {t('techInv.sigTechnician', { name: previewInvoice.technicianName })}
                  </p>
                  <div className="h-12 mt-2 border-b border-[#CBD8EA]" />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
