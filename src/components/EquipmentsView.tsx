import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import {
  checkoutEquipment,
  createEquipment,
  deleteEquipment,
  deleteEquipmentLoan,
  getTodayIso,
  returnEquipmentLoan,
  updateEquipment,
} from '../services/stockService';
import {
  DEFAULT_EQUIPMENT_CATEGORIES,
  FIELD_LIMITS,
  type Equipment,
  type EquipmentCondition,
  type EquipmentLoan,
  type Technician,
  type TechnicianInvoice,
} from '../types';
import { downloadCsv, formatDateFr, formatQty, getNextSequenceNumber } from '../utils/format';
import { useActionGuard } from './ActionGuardContext';

const NEW_TECHNICIAN_VALUE = '__NEW_TECHNICIAN__';

interface EquipmentsViewProps {
  workspaceId: string;
  uid: string;
  equipments: Equipment[];
  equipmentLoans: EquipmentLoan[];
  technicians: Technician[];
  technicianInvoices?: TechnicianInvoice[];
}

type SubTab = 'active-loans' | 'catalog' | 'history';

export function EquipmentsView({
  workspaceId,
  uid,
  equipments,
  equipmentLoans,
  technicians,
  technicianInvoices = [],
}: EquipmentsViewProps) {
  const { lang, t, tCat } = useI18n();
  const { requirePassword } = useActionGuard();
  const [subTab, setSubTab] = useState<SubTab>('catalog');
  const [search, setSearch] = useState('');
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  // Add / Edit equipment modal
  const [showEqModal, setShowEqModal] = useState(false);
  const [editingEq, setEditingEq] = useState<Equipment | null>(null);
  const [eqCode, setEqCode] = useState('');
  const [eqName, setEqName] = useState('');
  const [eqCategory, setEqCategory] = useState(DEFAULT_EQUIPMENT_CATEGORIES[0]);
  const [eqSerial, setEqSerial] = useState('');
  const [eqLocation, setEqLocation] = useState('');
  const [eqTotalQty, setEqTotalQty] = useState(1);
  const [eqCondition, setEqCondition] = useState<EquipmentCondition>('GOOD');
  const [eqNotes, setEqNotes] = useState('');
  const [savingEq, setSavingEq] = useState(false);
  const [eqError, setEqError] = useState<string | null>(null);

  // Checkout modal ("Pointer au technicien")
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutEqId, setCheckoutEqId] = useState('');
  const [checkoutTechName, setCheckoutTechName] = useState('');
  const [manualTechMode, setManualTechMode] = useState(false);
  const [checkoutTechCode, setCheckoutTechCode] = useState('');
  const [checkoutQty, setCheckoutQty] = useState(1);
  const [checkoutTask, setCheckoutTask] = useState('');
  const [checkoutDate, setCheckoutDate] = useState(getTodayIso());
  const [checkoutNotes, setCheckoutNotes] = useState('');
  const [submittingCheckout, setSubmittingCheckout] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Deduplicated, sorted list of all technician names already entered across the system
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
    for (const inv of technicianInvoices) addName(inv.technicianName);
    for (const loan of equipmentLoans) addName(loan.technicianName);
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b));
  }, [technicians, technicianInvoices, equipmentLoans]);

  // Return modal ("Retour au stock")
  const [returningLoan, setReturningLoan] = useState<EquipmentLoan | null>(null);
  const [returnDate, setReturnDate] = useState(getTodayIso());
  const [returnCondition, setReturnCondition] = useState<EquipmentCondition>('GOOD');
  const [returnNotes, setReturnNotes] = useState('');
  const [submittingReturn, setSubmittingReturn] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);

  const activeLoans = useMemo(
    () => equipmentLoans.filter((l) => l.status === 'OUT'),
    [equipmentLoans]
  );

  const activeLoansByEquipment = useMemo(() => {
    const map = new Map<string, EquipmentLoan[]>();
    for (const loan of activeLoans) {
      const list = map.get(loan.equipmentId) ?? [];
      list.push(loan);
      map.set(loan.equipmentId, list);
    }
    return map;
  }, [activeLoans]);

  const availableEquipments = useMemo(
    () => equipments.filter((eq) => eq.availableQuantity > 0),
    [equipments]
  );

  const kpis = useMemo(() => {
    let totalUnits = 0;
    let availableUnits = 0;
    let checkedOutUnits = 0;
    let maintenanceCount = 0;

    for (const eq of equipments) {
      totalUnits += eq.totalQuantity;
      availableUnits += eq.availableQuantity;
      checkedOutUnits += Math.max(0, eq.totalQuantity - eq.availableQuantity);
      if (eq.condition !== 'GOOD') maintenanceCount += 1;
    }

    return { totalUnits, availableUnits, checkedOutUnits, maintenanceCount };
  }, [equipments]);

  const q = search.trim().toLowerCase();

  const filteredEquipments = useMemo(() => {
    if (!q) return equipments;
    return equipments.filter((eq) => {
      const holders = (activeLoansByEquipment.get(eq.id) ?? [])
        .map((l) => `${l.technicianName} ${l.taskOrVehicle}`)
        .join(' ')
        .toLowerCase();
      return (
        eq.name.toLowerCase().includes(q) ||
        eq.code.toLowerCase().includes(q) ||
        eq.serialNumber.toLowerCase().includes(q) ||
        eq.location.toLowerCase().includes(q) ||
        eq.category.toLowerCase().includes(q) ||
        holders.includes(q)
      );
    });
  }, [equipments, activeLoansByEquipment, q]);

  const filteredActiveLoans = useMemo(() => {
    if (!q) return activeLoans;
    return activeLoans.filter(
      (l) =>
        l.equipmentName.toLowerCase().includes(q) ||
        l.equipmentCode.toLowerCase().includes(q) ||
        l.technicianName.toLowerCase().includes(q) ||
        l.technicianCode.toLowerCase().includes(q) ||
        l.taskOrVehicle.toLowerCase().includes(q)
    );
  }, [activeLoans, q]);

  const filteredHistory = useMemo(() => {
    if (!q) return equipmentLoans;
    return equipmentLoans.filter(
      (l) =>
        l.equipmentName.toLowerCase().includes(q) ||
        l.equipmentCode.toLowerCase().includes(q) ||
        l.technicianName.toLowerCase().includes(q) ||
        l.technicianCode.toLowerCase().includes(q) ||
        l.taskOrVehicle.toLowerCase().includes(q)
    );
  }, [equipmentLoans, q]);

  function getConditionLabel(cond: EquipmentCondition | ''): string {
    if (cond === 'MAINTENANCE') return t('eq.condMaintenance');
    if (cond === 'DAMAGED') return t('eq.condDamaged');
    return t('eq.condGood');
  }

  function getConditionBadgeClass(cond: EquipmentCondition | ''): string {
    if (cond === 'DAMAGED') return 'bg-red-50 text-red-700 border-red-200';
    if (cond === 'MAINTENANCE') return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }

  function openAddEquipment() {
    setEditingEq(null);
    const nextNum = String(
      getNextSequenceNumber(
        equipments.map((e) => e.code),
        'EQ-'
      )
    ).padStart(2, '0');
    setEqCode(`EQ-${nextNum}`);
    setEqName('');
    setEqCategory(DEFAULT_EQUIPMENT_CATEGORIES[0]);
    setEqSerial('');
    setEqLocation('');
    setEqTotalQty(1);
    setEqCondition('GOOD');
    setEqNotes('');
    setEqError(null);
    setShowEqModal(true);
  }

  function openEditEquipment(eq: Equipment) {
    setEditingEq(eq);
    setEqCode(eq.code);
    setEqName(eq.name);
    setEqCategory(eq.category);
    setEqSerial(eq.serialNumber);
    setEqLocation(eq.location);
    setEqTotalQty(eq.totalQuantity);
    setEqCondition(eq.condition);
    setEqNotes(eq.notes);
    setEqError(null);
    setShowEqModal(true);
  }

  async function handleSaveEquipment(e: React.FormEvent) {
    e.preventDefault();
    if (!eqName.trim()) {
      setEqError(t('stock.nameRequired'));
      return;
    }
    setSavingEq(true);
    setEqError(null);
    try {
      if (editingEq) {
        await updateEquipment(workspaceId, editingEq, {
          code: eqCode,
          name: eqName,
          category: eqCategory,
          serialNumber: eqSerial,
          location: eqLocation,
          condition: eqCondition,
          totalQuantity: Number(eqTotalQty) || 1,
          notes: eqNotes,
        });
      } else {
        await createEquipment(workspaceId, uid, {
          code: eqCode,
          name: eqName,
          category: eqCategory,
          serialNumber: eqSerial,
          location: eqLocation,
          condition: eqCondition,
          totalQuantity: Number(eqTotalQty) || 1,
          notes: eqNotes,
        });
      }
      setShowEqModal(false);
    } catch (err) {
      setEqError(err instanceof Error ? err.message : t('eq.errSave'));
    } finally {
      setSavingEq(false);
    }
  }

  function findKnownTechnicianCode(nameVal: string): string | null {
    const lower = nameVal.trim().toLowerCase();
    if (!lower) return null;
    const fromDir = technicians.find((tech) => tech.name.trim().toLowerCase() === lower);
    if (fromDir?.code) return fromDir.code;
    const fromInv = technicianInvoices.find(
      (inv) => inv.technicianName.trim().toLowerCase() === lower && inv.technicianCode
    );
    if (fromInv?.technicianCode) return fromInv.technicianCode;
    const fromLoan = equipmentLoans.find(
      (l) => l.technicianName.trim().toLowerCase() === lower && l.technicianCode
    );
    if (fromLoan?.technicianCode) return fromLoan.technicianCode;
    return null;
  }

  function openCheckoutModal(preselectedEquipment?: Equipment) {
    const target = preselectedEquipment ?? availableEquipments[0];
    setCheckoutEqId(target?.id ?? '');
    const defaultName = knownTechnicianNames[0] ?? '';
    setCheckoutTechName(defaultName);
    setManualTechMode(knownTechnicianNames.length === 0);
    setCheckoutTechCode(defaultName ? findKnownTechnicianCode(defaultName) ?? '' : '');
    setCheckoutQty(1);
    setCheckoutTask('');
    setCheckoutDate(getTodayIso());
    setCheckoutNotes('');
    setCheckoutError(null);
    setShowCheckoutModal(true);
  }

  function handleCheckoutTechChange(nameVal: string) {
    setCheckoutTechName(nameVal);
    const code = findKnownTechnicianCode(nameVal);
    if (code !== null) {
      setCheckoutTechCode(code);
    }
  }

  function handleCheckoutTechSelect(selectedValue: string) {
    if (selectedValue === NEW_TECHNICIAN_VALUE) {
      setManualTechMode(true);
      setCheckoutTechName('');
      setCheckoutTechCode('');
      return;
    }
    setManualTechMode(false);
    handleCheckoutTechChange(selectedValue);
  }

  async function handleSubmitCheckout(e: React.FormEvent) {
    e.preventDefault();
    setCheckoutError(null);
    const eq = equipments.find((item) => item.id === checkoutEqId);
    if (!eq || eq.availableQuantity <= 0) {
      setCheckoutError(t('eq.errNoEquipment'));
      return;
    }
    if (!checkoutTechName.trim()) {
      setCheckoutError(t('eq.errTechRequired'));
      return;
    }
    const qty = Math.max(1, Math.round(Number(checkoutQty) || 1));
    if (qty > eq.availableQuantity) {
      setCheckoutError(t('eq.errQtyExceeds', { avail: formatQty(eq.availableQuantity, lang) }));
      return;
    }

    setSubmittingCheckout(true);
    try {
      await checkoutEquipment(workspaceId, uid, eq, {
        technicianName: checkoutTechName,
        technicianCode: checkoutTechCode,
        quantity: qty,
        taskOrVehicle: checkoutTask,
        checkoutDate,
        notes: checkoutNotes,
      });
      setShowCheckoutModal(false);
      setSubTab('active-loans');
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : t('eq.errSave'));
    } finally {
      setSubmittingCheckout(false);
    }
  }

  function openReturnModal(loan: EquipmentLoan) {
    setReturningLoan(loan);
    setReturnDate(getTodayIso());
    setReturnCondition(loan.checkoutCondition || 'GOOD');
    setReturnNotes('');
    setReturnError(null);
  }

  async function handleSubmitReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!returningLoan) return;
    setSubmittingReturn(true);
    setReturnError(null);
    try {
      const eq = equipments.find((item) => item.id === returningLoan.equipmentId);
      await returnEquipmentLoan(workspaceId, returningLoan, eq, {
        returnDate,
        returnCondition,
        notes: returnNotes,
      });
      setReturningLoan(null);
    } catch (err) {
      setReturnError(err instanceof Error ? err.message : t('eq.errSave'));
    } finally {
      setSubmittingReturn(false);
    }
  }

  function requestEditEquipment(eq: Equipment) {
    requirePassword({
      variant: 'edit',
      description: t('guard.descEditEquipment', { name: eq.name, code: eq.code }),
      onConfirm: () => openEditEquipment(eq),
    });
  }

  function requestDeleteEquipment(eq: Equipment) {
    setFeedbackError(null);
    const loansOut = activeLoansByEquipment.get(eq.id) ?? [];
    if (loansOut.length > 0 || eq.availableQuantity < eq.totalQuantity) {
      setFeedbackError(t('eq.errDeleteActiveLoan'));
      return;
    }
    requirePassword({
      variant: 'delete',
      description: t('guard.descDeleteEquipment', { name: eq.name, code: eq.code }),
      onConfirm: async () => {
        await deleteEquipment(workspaceId, eq.id);
      },
    });
  }

  function requestDeleteLoan(loanId: string) {
    requirePassword({
      variant: 'delete',
      description: t('guard.descDeleteLoan'),
      onConfirm: async () => {
        await deleteEquipmentLoan(workspaceId, loanId);
      },
    });
  }

  function handleExportCsv() {
    if (subTab === 'catalog') {
      downloadCsv(
        `equipements-${getTodayIso()}.csv`,
        [
          t('eq.fieldCode'),
          t('eq.fieldName'),
          t('eq.fieldCategory'),
          t('eq.fieldSerial'),
          t('eq.fieldLocation'),
          t('eq.fieldTotalQty'),
          t('eq.kpiAvailable'),
          t('eq.colCondition'),
        ],
        filteredEquipments.map((eq) => [
          eq.code,
          eq.name,
          tCat(eq.category),
          eq.serialNumber,
          eq.location,
          eq.totalQuantity,
          eq.availableQuantity,
          getConditionLabel(eq.condition),
        ])
      );
      return;
    }

    const rows = subTab === 'active-loans' ? filteredActiveLoans : filteredHistory;
    downloadCsv(
      `prets-equipements-${getTodayIso()}.csv`,
      [
        t('eq.fieldCode'),
        t('eq.colEquipment'),
        t('eq.colTechnician'),
        t('eq.fieldTechCode'),
        t('common.qtyShort'),
        t('eq.colTask'),
        t('common.status'),
        t('eq.colCheckoutDate'),
        t('eq.colReturnDate'),
        t('eq.fieldReturnCondition'),
        t('common.notes'),
      ],
      rows.map((l) => [
        l.equipmentCode,
        l.equipmentName,
        l.technicianName,
        l.technicianCode,
        l.quantity,
        l.taskOrVehicle,
        l.status === 'OUT' ? t('eq.loanStatusOut') : t('eq.loanStatusReturned'),
        l.checkoutDate,
        l.returnDate,
        l.returnCondition ? getConditionLabel(l.returnCondition) : '',
        l.notes,
      ])
    );
  }

  const selectedCheckoutEq = equipments.find((item) => item.id === checkoutEqId);

  return (
    <div className="space-y-5">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#D6E2F0] rounded-xl p-4">
          <p className="text-xs font-medium text-[#475B7A]">{t('eq.kpiTotal')}</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-[#0B2559] tabular-nums">
            {formatQty(kpis.totalUnits, lang)}
          </p>
        </div>
        <div className="bg-white border border-[#D6E2F0] rounded-xl p-4">
          <p className="text-xs font-medium text-[#475B7A]">{t('eq.kpiAvailable')}</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {formatQty(kpis.availableUnits, lang)}
          </p>
        </div>
        <div
          className={`bg-white border rounded-xl p-4 ${
            kpis.checkedOutUnits > 0 ? 'border-amber-400' : 'border-[#D6E2F0]'
          }`}
        >
          <p className="text-xs font-medium text-[#475B7A]">{t('eq.kpiCheckedOut')}</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              kpis.checkedOutUnits > 0 ? 'text-amber-700' : 'text-[#0B2559]'
            }`}
          >
            {formatQty(kpis.checkedOutUnits, lang)}
          </p>
        </div>
        <div className="bg-white border border-[#D6E2F0] rounded-xl p-4">
          <p className="text-xs font-medium text-[#475B7A]">{t('eq.kpiMaintenance')}</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              kpis.maintenanceCount > 0 ? 'text-[#C81425]' : 'text-[#0B2559]'
            }`}
          >
            {formatQty(kpis.maintenanceCount, lang)}
          </p>
        </div>
      </div>

      {feedbackError && (
        <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#C81425] flex items-center justify-between gap-3">
          <span>{feedbackError}</span>
          <button
            type="button"
            onClick={() => setFeedbackError(null)}
            className="text-[#E11D2E] hover:text-[#991B1B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-navigation tabs & primary actions */}
      <div className="bg-white border border-[#D6E2F0] rounded-xl p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#EDF2FA] rounded-lg border border-[#D6E2F0] self-start">
          <button
            type="button"
            onClick={() => setSubTab('active-loans')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'active-loans'
                ? 'bg-white text-[#0B2559] shadow-xs'
                : 'text-[#475B7A] hover:text-[#0B2559]'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5 text-amber-700" />
            <span>{t('eq.tabActiveLoans', { n: activeLoans.length })}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'catalog'
                ? 'bg-white text-[#0B2559] shadow-xs'
                : 'text-[#475B7A] hover:text-[#0B2559]'
            }`}
          >
            <Wrench className="w-3.5 h-3.5 text-[#1547A8]" />
            <span>{t('eq.tabCatalog', { n: equipments.length })}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'history'
                ? 'bg-white text-[#0B2559] shadow-xs'
                : 'text-[#475B7A] hover:text-[#0B2559]'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#5A6E8C]" />
            <span>{t('eq.tabHistory', { n: equipmentLoans.length })}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-64 sm:flex-initial">
            <Search className="w-4 h-4 text-[#7A8EA8] absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('eq.searchPlaceholder')}
              className="w-full ps-9 pe-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('common.exportCsv')}</span>
          </button>

          <button
            type="button"
            onClick={() => openCheckoutModal()}
            disabled={availableEquipments.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1547A8] hover:bg-[#103888] disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <ArrowUpRight className="w-4 h-4" />
            <span>{t('eq.btnQuickCheckout')}</span>
          </button>

          <button
            type="button"
            onClick={openAddEquipment}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t('eq.btnNewEquipment')}</span>
          </button>
        </div>
      </div>

      {/* TAB 1: Active Loans (Who currently has what tool -> 1-click Return) */}
      {subTab === 'active-loans' && (
        <div className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
          {filteredActiveLoans.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-700 mx-auto" />
              <p className="text-sm font-medium text-[#0B2559]">{t('eq.emptyActiveLoansTitle')}</p>
              <p className="text-xs text-[#5A6E8C] max-w-md mx-auto">
                {t('eq.emptyActiveLoansSub')}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-[#D6E2F0] bg-[#F1F5FB] text-xs font-medium text-[#35507D]">
                    <th className="py-3 px-4 text-start">{t('eq.colEquipment')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colTechnician')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colTask')}</th>
                    <th className="py-3 px-4 text-end">{t('common.qtyShort')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colCheckoutDate')}</th>
                    <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1F8] text-sm">
                  {filteredActiveLoans.map((loan) => (
                    <tr key={loan.id} className="hover:bg-[#F4F7FC] transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#0B2559]">{loan.equipmentName}</p>
                        <p className="font-mono text-xs text-[#5A6E8C]">{loan.equipmentCode}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#0B2559]">{loan.technicianName}</p>
                        {loan.technicianCode && (
                          <p className="font-mono text-xs text-[#5A6E8C]">{loan.technicianCode}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#475B7A]">
                        {loan.taskOrVehicle || '—'}
                        {loan.notes && (
                          <p className="text-[11px] text-[#5A6E8C] mt-0.5">{loan.notes}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-end font-mono text-xs font-semibold text-amber-700 tabular-nums">
                        {formatQty(loan.quantity, lang)}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#475B7A] whitespace-nowrap tabular-nums">
                        {formatDateFr(loan.checkoutDate, lang)}
                      </td>
                      <td className="py-3 px-4 text-end whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openReturnModal(loan)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1547A8] hover:bg-[#103888] rounded-lg transition-colors"
                        >
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                          <span>{t('eq.returnBtn')}</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Equipment Catalog (Reusable Tools Stock) */}
      {subTab === 'catalog' && (
        <div className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
          {filteredEquipments.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <Wrench className="w-8 h-8 text-[#7A8EA8] mx-auto" />
              <p className="text-sm font-medium text-[#0B2559]">{t('eq.emptyCatalogTitle')}</p>
              <p className="text-xs text-[#5A6E8C] max-w-md mx-auto">{t('eq.emptyCatalogSub')}</p>
              <button
                type="button"
                onClick={openAddEquipment}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg"
              >
                <Plus className="w-4 h-4" />
                <span>{t('eq.btnNewEquipment')}</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-[#D6E2F0] bg-[#F1F5FB] text-xs font-medium text-[#35507D]">
                    <th className="py-3 px-4 text-start">{t('eq.colEquipment')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colCategoryLoc')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colAvailability')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colHolder')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colCondition')}</th>
                    <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1F8] text-sm">
                  {filteredEquipments.map((eq) => {
                    const eqActiveLoans = activeLoansByEquipment.get(eq.id) ?? [];
                    const allAvailable = eq.availableQuantity >= eq.totalQuantity;
                    const noneAvailable = eq.availableQuantity <= 0;
                    const holderNames = Array.from(
                      new Set(eqActiveLoans.map((l) => l.technicianName))
                    ).join(', ');

                    return (
                      <tr key={eq.id} className="hover:bg-[#F4F7FC] transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-medium text-[#0B2559]">{eq.name}</p>
                          <p className="font-mono text-xs text-[#5A6E8C]">
                            {eq.code}
                            {eq.serialNumber ? ` · S/N: ${eq.serialNumber}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#475B7A]">
                          <p className="font-medium text-[#0B2559]">{tCat(eq.category)}</p>
                          {eq.location && <p className="text-[#5A6E8C]">{eq.location}</p>}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {noneAvailable ? (
                            <span className="inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md bg-amber-50 text-amber-800 border border-amber-300">
                              {t('eq.statusCheckedOut')} (0/{formatQty(eq.totalQuantity, lang)})
                            </span>
                          ) : allAvailable ? (
                            <span className="inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {t('eq.statusAvailable')} ({formatQty(eq.availableQuantity, lang)}/
                              {formatQty(eq.totalQuantity, lang)})
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md bg-[#EBF2FC] text-[#1547A8] border border-[#BFDBFE]">
                              {t('eq.statusPartial', {
                                avail: formatQty(eq.availableQuantity, lang),
                                total: formatQty(eq.totalQuantity, lang),
                              })}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#0B2559]">
                          {holderNames ? (
                            <span className="font-medium text-amber-800">
                              {t('eq.assignedTo', { names: holderNames })}
                            </span>
                          ) : (
                            <span className="text-[#7A8EA8]">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-md border ${getConditionBadgeClass(
                              eq.condition
                            )}`}
                          >
                            {getConditionLabel(eq.condition)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-end whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {eq.availableQuantity > 0 && (
                              <button
                                type="button"
                                onClick={() => openCheckoutModal(eq)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-md"
                              >
                                <ArrowUpRight className="w-3.5 h-3.5" />
                                <span>{t('eq.checkoutBtn')}</span>
                              </button>
                            )}
                            {eqActiveLoans.length === 1 && (
                              <button
                                type="button"
                                onClick={() => openReturnModal(eqActiveLoans[0])}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1547A8] hover:bg-[#103888] rounded-md"
                              >
                                <ArrowDownLeft className="w-3.5 h-3.5" />
                                <span>{t('eq.returnBtn')}</span>
                              </button>
                            )}
                            {eqActiveLoans.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearch(eq.code);
                                  setSubTab('active-loans');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1547A8] hover:bg-[#103888] rounded-md"
                              >
                                <ArrowDownLeft className="w-3.5 h-3.5" />
                                <span>
                                  {t('eq.returnBtn')} ({eqActiveLoans.length})
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => requestEditEquipment(eq)}
                              title={t('common.edit')}
                              className="p-1.5 text-[#5A6E8C] hover:text-[#1547A8] hover:bg-[#EBF2FC] rounded-md"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => requestDeleteEquipment(eq)}
                              title={t('common.delete')}
                              className="p-1.5 text-[#5A6E8C] hover:text-[#C81425] hover:bg-[#FEF2F2] rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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
      )}

      {/* TAB 3: Full Loan & Return History */}
      {subTab === 'history' && (
        <div className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
          {filteredHistory.length === 0 ? (
            <div className="p-12 text-center text-sm text-[#5A6E8C]">
              {t('eq.emptyHistoryTitle')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-[#D6E2F0] bg-[#F1F5FB] text-xs font-medium text-[#35507D]">
                    <th className="py-3 px-4 text-start">{t('eq.colEquipment')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colTechnician')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colTask')}</th>
                    <th className="py-3 px-4 text-start">{t('common.status')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colCheckoutDate')}</th>
                    <th className="py-3 px-4 text-start">{t('eq.colReturnDate')}</th>
                    <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1F8] text-sm">
                  {filteredHistory.map((loan) => (
                    <tr key={loan.id} className="hover:bg-[#F4F7FC] transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#0B2559]">
                          {loan.equipmentName}
                          {loan.quantity > 1 && (
                            <span className="ms-1.5 font-mono text-xs text-[#5A6E8C]">
                              ×{formatQty(loan.quantity, lang)}
                            </span>
                          )}
                        </p>
                        <p className="font-mono text-xs text-[#5A6E8C]">{loan.equipmentCode}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#0B2559]">{loan.technicianName}</p>
                        {loan.technicianCode && (
                          <p className="font-mono text-xs text-[#5A6E8C]">{loan.technicianCode}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#475B7A]">
                        {loan.taskOrVehicle || '—'}
                        {loan.notes && (
                          <p className="text-[11px] text-[#5A6E8C] mt-0.5">{loan.notes}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                        {loan.status === 'OUT' ? (
                          <span className="text-amber-700">{t('eq.loanStatusOut')}</span>
                        ) : (
                          <span className="text-emerald-700">{t('eq.loanStatusReturned')}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#475B7A] whitespace-nowrap tabular-nums">
                        {formatDateFr(loan.checkoutDate, lang)}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#475B7A] whitespace-nowrap tabular-nums">
                        {loan.returnDate ? (
                          <div>
                            <div>{formatDateFr(loan.returnDate, lang)}</div>
                            {loan.returnCondition && (
                              <div className="text-[11px] text-[#5A6E8C]">
                                {getConditionLabel(loan.returnCondition)}
                              </div>
                            )}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-end whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {loan.status === 'OUT' && (
                            <button
                              type="button"
                              onClick={() => openReturnModal(loan)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1547A8] hover:bg-[#103888] rounded-md"
                            >
                              <ArrowDownLeft className="w-3.5 h-3.5" />
                              <span>{t('eq.returnBtn')}</span>
                            </button>
                          )}
                          {loan.status === 'RETURNED' && (
                            <button
                              type="button"
                              onClick={() => requestDeleteLoan(loan.id)}
                              title={t('common.delete')}
                              className="p-1.5 text-[#5A6E8C] hover:text-[#C81425] hover:bg-[#FEF2F2] rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: Add / Edit Equipment */}
      {showEqModal && (
        <div className="fixed inset-0 z-50 bg-[#08225A]/55 flex items-center justify-center p-4">
          <div className="bg-white border border-[#2B59B0]/40 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="px-6 py-4 border-b border-[#D6E2F0] flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B2559]">
                {editingEq ? t('eq.modalEditTitle') : t('eq.modalAddTitle')}
              </h3>
              <button
                type="button"
                onClick={() => setShowEqModal(false)}
                className="p-1 text-[#5A6E8C] hover:text-[#0B2559]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEquipment} className="p-6 space-y-4">
              {eqError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#C81425]">
                  {eqError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldCode')}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.sku}
                    value={eqCode}
                    onChange={(e) => setEqCode(e.target.value)}
                    placeholder="EQ-DIAG-01"
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldName')}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.productName}
                    value={eqName}
                    onChange={(e) => setEqName(e.target.value)}
                    placeholder={t('eq.fieldNamePlaceholder')}
                    className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldCategory')}
                  </label>
                  <select
                    value={eqCategory}
                    onChange={(e) => setEqCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  >
                    {Array.from(
                      new Set([...DEFAULT_EQUIPMENT_CATEGORIES, ...(eqCategory ? [eqCategory] : [])])
                    ).map((c) => (
                      <option key={c} value={c}>
                        {tCat(c)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldSerial')}
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.serialNumber}
                    value={eqSerial}
                    onChange={(e) => setEqSerial(e.target.value)}
                    placeholder={t('eq.fieldSerialPlaceholder')}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldLocation')}
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.location}
                    value={eqLocation}
                    onChange={(e) => setEqLocation(e.target.value)}
                    placeholder={t('eq.fieldLocationPlaceholder')}
                    className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldTotalQty')}
                  </label>
                  <input
                    type="number"
                    min={
                      editingEq
                        ? Math.max(1, editingEq.totalQuantity - editingEq.availableQuantity)
                        : 1
                    }
                    max={10000}
                    step={1}
                    required
                    value={eqTotalQty}
                    onChange={(e) => setEqTotalQty(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4] tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldCondition')}
                  </label>
                  <select
                    value={eqCondition}
                    onChange={(e) => setEqCondition(e.target.value as EquipmentCondition)}
                    className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  >
                    <option value="GOOD">{t('eq.condGood')}</option>
                    <option value="MAINTENANCE">{t('eq.condMaintenance')}</option>
                    <option value="DAMAGED">{t('eq.condDamaged')}</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('eq.fieldNotes')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.notes}
                  value={eqNotes}
                  onChange={(e) => setEqNotes(e.target.value)}
                  placeholder={t('eq.fieldNotesPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowEqModal(false)}
                  className="px-4 py-2 text-sm font-medium text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingEq}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] disabled:opacity-60 rounded-lg"
                >
                  {savingEq ? t('common.saving') : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Checkout Equipment to Technician */}
      {showCheckoutModal && (
        <div className="fixed inset-0 z-50 bg-[#08225A]/55 flex items-center justify-center p-4">
          <div className="bg-white border border-[#2B59B0]/40 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="px-6 py-4 border-b border-[#D6E2F0] flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-[#0B2559]">
                  {t('eq.checkoutModalTitle')}
                </h3>
                <p className="text-xs text-[#5A6E8C] mt-0.5">{t('eq.checkoutModalSub')}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowCheckoutModal(false)}
                className="p-1 text-[#5A6E8C] hover:text-[#0B2559]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitCheckout} className="p-6 space-y-4">
              {checkoutError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#C81425]">
                  {checkoutError}
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('eq.fieldSelectEquipment')}
                </label>
                <select
                  required
                  value={checkoutEqId}
                  onChange={(e) => {
                    setCheckoutEqId(e.target.value);
                    setCheckoutQty(1);
                  }}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                >
                  {availableEquipments.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      [{eq.code}] {eq.name} ({formatQty(eq.availableQuantity, lang)}/
                      {formatQty(eq.totalQuantity, lang)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldTechName')}
                  </label>
                  <select
                    required={!manualTechMode}
                    value={
                      manualTechMode
                        ? NEW_TECHNICIAN_VALUE
                        : knownTechnicianNames.find(
                            (n) => n.toLowerCase() === checkoutTechName.trim().toLowerCase()
                          ) ?? ''
                    }
                    onChange={(e) => handleCheckoutTechSelect(e.target.value)}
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
                      value={checkoutTechName}
                      onChange={(e) => handleCheckoutTechChange(e.target.value)}
                      placeholder={t('quick.techPlaceholder')}
                      className="w-full mt-1.5 px-3 py-2 text-sm bg-white border border-[#1B57C4] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1547A8]"
                    />
                  )}
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldTechCode')}
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.technicianCode}
                    value={checkoutTechCode}
                    onChange={(e) => setCheckoutTechCode(e.target.value)}
                    placeholder="TECH-01"
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldTask')}
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.taskOrVehicle}
                    value={checkoutTask}
                    onChange={(e) => setCheckoutTask(e.target.value)}
                    placeholder={t('eq.fieldTaskPlaceholder')}
                    className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldQtyToLoan')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={selectedCheckoutEq?.availableQuantity ?? 1}
                    step={1}
                    required
                    value={checkoutQty}
                    onChange={(e) => setCheckoutQty(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4] tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldCheckoutDate')}
                  </label>
                  <input
                    type="date"
                    required
                    value={checkoutDate}
                    onChange={(e) => setCheckoutDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldNotes')}
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.notes}
                    value={checkoutNotes}
                    onChange={(e) => setCheckoutNotes(e.target.value)}
                    placeholder={t('eq.fieldNotesPlaceholder')}
                    className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCheckoutModal(false)}
                  className="px-4 py-2 text-sm font-medium text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submittingCheckout}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#1547A8] hover:bg-[#103888] disabled:opacity-60 rounded-lg"
                >
                  {submittingCheckout ? t('common.saving') : t('eq.checkoutSubmitBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Return Equipment to Stock */}
      {returningLoan && (
        <div className="fixed inset-0 z-50 bg-[#08225A]/55 flex items-center justify-center p-4">
          <div className="bg-white border border-[#2B59B0]/40 rounded-xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-[#D6E2F0] flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B2559]">
                {t('eq.returnModalTitle')}
              </h3>
              <button
                type="button"
                onClick={() => setReturningLoan(null)}
                className="p-1 text-[#5A6E8C] hover:text-[#0B2559]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitReturn} className="p-6 space-y-4">
              <p className="text-sm text-[#475B7A] leading-relaxed">
                {t('eq.returnModalSub', {
                  name: `${returningLoan.equipmentName} (${returningLoan.equipmentCode})`,
                  qty: formatQty(returningLoan.quantity, lang),
                  tech: returningLoan.technicianName,
                })}
              </p>

              {returnError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#C81425]">
                  {returnError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldReturnDate')}
                  </label>
                  <input
                    type="date"
                    required
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E3A6E]">
                    {t('eq.fieldReturnCondition')}
                  </label>
                  <select
                    value={returnCondition}
                    onChange={(e) => setReturnCondition(e.target.value as EquipmentCondition)}
                    className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                  >
                    <option value="GOOD">{t('eq.condGood')}</option>
                    <option value="MAINTENANCE">{t('eq.condMaintenance')}</option>
                    <option value="DAMAGED">{t('eq.condDamaged')}</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E3A6E]">
                  {t('eq.fieldNotes')}
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.notes}
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  placeholder={t('eq.fieldReturnNotesPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] placeholder:text-[#7A8EA8] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReturningLoan(null)}
                  className="px-4 py-2 text-sm font-medium text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submittingReturn}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#1547A8] hover:bg-[#103888] disabled:opacity-60 rounded-lg"
                >
                  {submittingReturn ? t('common.saving') : t('eq.returnSubmitBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
