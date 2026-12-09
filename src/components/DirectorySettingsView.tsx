import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import { LANGUAGES, type LanguageCode } from '../i18n/translations';
import {
  createSupplier,
  createTechnician,
  deleteSupplier,
  deleteTechnician,
  exportWorkspaceBackup,
  getTodayIso,
  importWorkspaceBackup,
  updateWorkspaceSettings,
} from '../services/stockService';
import {
  DEFAULT_CATEGORIES,
  FIELD_LIMITS,
  type CurrencyCode,
  type Supplier,
  type Technician,
  type Workspace,
} from '../types';
import { getNextSequenceNumber } from '../utils/format';
import { useActionGuard } from './ActionGuardContext';

interface DirectorySettingsViewProps {
  workspace: Workspace;
  uid: string;
  sessionToken: string;
  technicians: Technician[];
  suppliers: Supplier[];
  onSessionExpired?: () => void;
}

export function DirectorySettingsView({
  workspace,
  uid,
  sessionToken,
  technicians,
  suppliers,
  onSessionExpired,
}: DirectorySettingsViewProps) {
  const { lang, setLang, t, tCat } = useI18n();
  const { requirePassword } = useActionGuard();

  // Technician form
  const [techName, setTechName] = useState('');
  const [techCode, setTechCode] = useState('');
  const [techSpecialty, setTechSpecialty] = useState('');
  const [savingTech, setSavingTech] = useState(false);
  const [techError, setTechError] = useState<string | null>(null);

  // Supplier form
  const [supName, setSupName] = useState('');
  const [supCategory, setSupCategory] = useState(DEFAULT_CATEGORIES[0]);
  const [supCity, setSupCity] = useState('');
  const [savingSup, setSavingSup] = useState(false);
  const [supError, setSupError] = useState<string | null>(null);

  // Workspace settings
  const [companyName, setCompanyName] = useState(workspace.companyName);
  const [currency, setCurrency] = useState<CurrencyCode>(workspace.currency);
  const [savingWs, setSavingWs] = useState(false);
  const [wsSaved, setWsSaved] = useState(false);

  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  // Local backup / restore state
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [importingBackup, setImportingBackup] = useState(false);
  const [backupSuccess, setBackupSuccess] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  useEffect(() => {
    setCompanyName(workspace.companyName);
    setCurrency(workspace.currency);
  }, [workspace.companyName, workspace.currency]);

  async function handleAddTech(e: React.FormEvent) {
    e.preventDefault();
    if (!techName.trim()) return;
    setSavingTech(true);
    setTechError(null);
    try {
      const nextTechSeq = getNextSequenceNumber(
        technicians.map((tech) => tech.code),
        'TECH-'
      );
      await createTechnician(workspace.workspaceId, uid, {
        name: techName,
        code: techCode || `TECH-${String(nextTechSeq).padStart(2, '0')}`,
        specialty: techSpecialty || 'Maintenance générale',
      });
      setTechName('');
      setTechCode('');
      setTechSpecialty('');
    } catch (err) {
      setTechError(err instanceof Error ? err.message : t('stock.saveError'));
    } finally {
      setSavingTech(false);
    }
  }

  async function handleAddSupplier(e: React.FormEvent) {
    e.preventDefault();
    if (!supName.trim()) return;
    setSavingSup(true);
    setSupError(null);
    try {
      await createSupplier(workspace.workspaceId, uid, {
        name: supName,
        category: supCategory,
        city: supCity,
      });
      setSupName('');
      setSupCity('');
    } catch (err) {
      setSupError(err instanceof Error ? err.message : t('stock.saveError'));
    } finally {
      setSavingSup(false);
    }
  }

  function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    requirePassword({
      variant: 'edit',
      description: t('guard.descSaveWorkspace'),
      onConfirm: async () => {
        setSavingWs(true);
        setWsSaved(false);
        try {
          await updateWorkspaceSettings(workspace.workspaceId, { companyName, currency });
          setWsSaved(true);
        } finally {
          setSavingWs(false);
        }
      },
    });
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (!currentPassword.trim()) {
      setPasswordError(t('set.pwErrCurrent'));
      return;
    }
    if (newPassword.trim().length < 6) {
      setPasswordError(t('set.pwErrLength'));
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      setPasswordError(t('set.pwErrMismatch'));
      return;
    }

    setChangingPassword(true);
    try {
      let res: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          res = await fetch('/api/auth/change-password', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${sessionToken}`,
            },
            body: JSON.stringify({
              currentPassword: currentPassword.trim(),
              newPassword: newPassword.trim(),
            }),
          });
          if (res.status !== 502 && res.status !== 503 && res.status !== 504) {
            break;
          }
        } catch {
          res = null;
        }
        if (attempt === 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 1000));
        }
      }
      if (!res) {
        setPasswordError(t('set.pwErrNetwork'));
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (!res.ok) {
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          setPasswordError(t('set.pwErrNetwork'));
        } else {
          setPasswordError(data.error || t('set.pwErrGeneric'));
        }
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess(t('set.pwSuccess'));
    } catch {
      setPasswordError(t('set.pwErrNetwork'));
    } finally {
      setChangingPassword(false);
    }
  }

  function handleExportBackup() {
    setBackupError(null);
    setBackupSuccess(null);
    try {
      const json = exportWorkspaceBackup(workspace.workspaceId);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `stockpro-sauvegarde-${getTodayIso()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupSuccess(
        'Sauvegarde téléchargée. Conservez ce fichier pour transférer ou restaurer vos données.'
      );
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'Impossible d’exporter la sauvegarde.'
      );
    }
  }

  function handleImportBackupChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBackupError(null);
    setBackupSuccess(null);

    const reader = new FileReader();
    reader.onload = () => {
      const rawText = typeof reader.result === 'string' ? reader.result : '';
      if (!rawText.trim()) {
        setBackupError('Le fichier sélectionné est vide.');
        return;
      }

      requirePassword({
        variant: 'edit',
        description: `Restaurer la sauvegarde « ${file.name} » (remplace les données actuelles de votre compte).`,
        onConfirm: async () => {
          setImportingBackup(true);
          try {
            const result = await importWorkspaceBackup(workspace.workspaceId, rawText);
            setBackupSuccess(
              `Sauvegarde restaurée : ${result.productsCount} article(s) et ${result.invoicesCount} facture(s) chargés.`
            );
          } catch (err) {
            setBackupError(
              err instanceof Error ? err.message : 'Échec de la restauration de la sauvegarde.'
            );
          } finally {
            setImportingBackup(false);
          }
        },
      });
    };
    reader.onerror = () => {
      setBackupError('Impossible de lire le fichier sélectionné.');
    };
    reader.readAsText(file, 'utf-8');
  }

  return (
    <div className="space-y-6">
      {/* Row 1: Workspace Settings + Password Change */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Workspace Settings */}
        <section className="xl:col-span-7 bg-white border border-[#D6E2F0] rounded-xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0B2559]">
              {t('set.wsTitle')}
            </h2>
            <p className="text-xs text-[#5A6E8C] mt-0.5">
              {t('set.wsSub', { account: workspace.accountLabel })}
            </p>
          </div>

          <form
            onSubmit={handleSaveSettings}
            className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
          >
            <div className="md:col-span-6 space-y-1">
              <label className="block text-xs font-semibold text-[#1E3A6E]">
                {t('set.companyName')}
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.companyName}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
              />
            </div>

            <div className="md:col-span-3 space-y-1">
              <label className="block text-xs font-semibold text-[#1E3A6E]">
                {t('set.currency')}
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full px-3 py-2 text-sm bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
              >
                <option value="MAD">{t('set.currencyMAD')}</option>
                <option value="EUR">{t('set.currencyEUR')}</option>
                <option value="USD">{t('set.currencyUSD')}</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={savingWs}
                className="w-full px-4 py-2 text-sm font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] disabled:opacity-60 rounded-lg whitespace-nowrap"
              >
                {savingWs ? t('set.savingWs') : t('common.save')}
              </button>
            </div>
          </form>

          {wsSaved && (
            <p className="text-xs text-emerald-700 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
              {t('set.wsSaved')}
            </p>
          )}

          {/* Interface Language Selector */}
          <div className="pt-4 border-t border-[#D6E2F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#475B7A]">
              <Globe className="w-4 h-4 text-[#1547A8] shrink-0" />
              <span className="font-semibold text-[#0B2559]">{t('common.language')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {LANGUAGES.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => setLang(item.code as LanguageCode)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                    lang === item.code
                      ? 'bg-[#E11D2E] text-white border-[#E11D2E]'
                      : 'bg-white text-[#0B2559] border-[#D6E2F0] hover:bg-[#F1F5FB]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Change Password Box */}
        <section className="xl:col-span-5 bg-white border border-[#D6E2F0] rounded-xl p-6">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0B2559] flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#1547A8]" />
                <span>{t('set.pwTitle')}</span>
              </h2>
              <p className="text-xs text-[#5A6E8C] mt-0.5">{t('set.pwSub')}</p>
            </div>
            <button
              type="button"
              onClick={() => setShowPasswords((v) => !v)}
              title={showPasswords ? t('set.pwHide') : t('set.pwShow')}
              className="p-1.5 text-[#5A6E8C] hover:text-[#0B2559] hover:bg-[#F1F5FB] rounded-md shrink-0"
            >
              {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="settings-current-pw"
                className="block text-xs font-semibold text-[#1E3A6E]"
              >
                {t('set.pwCurrent')}
              </label>
              <input
                id="settings-current-pw"
                type={showPasswords ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={t('set.pwCurrentPlaceholder')}
                className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="settings-new-pw"
                  className="block text-xs font-semibold text-[#1E3A6E]"
                >
                  {t('set.pwNew')}
                </label>
                <input
                  id="settings-new-pw"
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={6}
                  maxLength={128}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t('set.pwNewPlaceholder')}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="settings-confirm-pw"
                  className="block text-xs font-semibold text-[#1E3A6E]"
                >
                  {t('set.pwConfirm')}
                </label>
                <input
                  id="settings-confirm-pw"
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={6}
                  maxLength={128}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t('set.pwConfirmPlaceholder')}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                />
              </div>
            </div>

            {passwordError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {passwordError}
              </p>
            )}
            {passwordSuccess && (
              <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-start gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                <span>{passwordSuccess}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={changingPassword}
              className="w-full px-4 py-2 text-sm font-semibold text-white bg-[#1547A8] hover:bg-[#103888] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {changingPassword ? t('set.pwSubmitting') : t('set.pwSubmitBtn')}
            </button>
          </form>
        </section>
      </div>

      {/* Row 2: Technicians & Suppliers side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Technicians */}
        <section className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#D6E2F0]">
            <h3 className="font-display text-base font-semibold text-[#0B2559]">
              {t('set.techDirTitle', { n: technicians.length })}
            </h3>
            <p className="text-xs text-[#5A6E8C] mt-0.5">{t('set.techDirSub')}</p>
          </div>

          <form
            onSubmit={handleAddTech}
            className="p-4 border-b border-[#D6E2F0] bg-[#F4F7FC] space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.technicianName}
                value={techName}
                onChange={(e) => setTechName(e.target.value)}
                placeholder={t('set.techNamePlaceholder')}
                className="px-3 py-1.5 text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
              />
              <input
                type="text"
                maxLength={FIELD_LIMITS.technicianCode}
                value={techCode}
                onChange={(e) => setTechCode(e.target.value)}
                placeholder={t('set.techCodePlaceholder')}
                className="px-3 py-1.5 text-sm font-mono bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
              />
              <input
                type="text"
                maxLength={FIELD_LIMITS.specialty}
                value={techSpecialty}
                onChange={(e) => setTechSpecialty(e.target.value)}
                placeholder={t('set.techSpecPlaceholder')}
                className="px-3 py-1.5 text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
              />
            </div>
            {techError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {techError}
              </p>
            )}
            <button
              type="submit"
              disabled={savingTech}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] disabled:opacity-60 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('set.addTechBtn')}</span>
            </button>
          </form>

          {technicians.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#5A6E8C]">{t('set.noTech')}</div>
          ) : (
            <div className="divide-y divide-[#EBF1F8]">
              {technicians.map((tech) => (
                <div key={tech.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-[#0B2559]">{tech.name}</p>
                    <p className="text-xs text-[#5A6E8C]">
                      <span className="font-mono">{tech.code}</span> · {tech.specialty}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      requirePassword({
                        variant: 'delete',
                        description: t('guard.descDeleteTech', { name: tech.name }),
                        onConfirm: async () => {
                          await deleteTechnician(workspace.workspaceId, tech.id);
                        },
                      })
                    }
                    title={t('set.deleteTechTitle')}
                    className="p-1.5 text-[#6C809E] hover:text-[#C81425] hover:bg-red-50 rounded-md"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Suppliers */}
        <section className="bg-white border border-[#D6E2F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#D6E2F0]">
            <h3 className="font-display text-base font-semibold text-[#0B2559]">
              {t('set.supDirTitle', { n: suppliers.length })}
            </h3>
            <p className="text-xs text-[#5A6E8C] mt-0.5">{t('set.supDirSub')}</p>
          </div>

          <form
            onSubmit={handleAddSupplier}
            className="p-4 border-b border-[#D6E2F0] bg-[#F4F7FC] space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.supplierName}
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                placeholder={t('set.supNamePlaceholder')}
                className="px-3 py-1.5 text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
              />
              <select
                value={supCategory}
                onChange={(e) => setSupCategory(e.target.value)}
                className="px-2.5 py-1.5 text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
              >
                {DEFAULT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {tCat(c)}
                  </option>
                ))}
              </select>
              <input
                type="text"
                maxLength={FIELD_LIMITS.city}
                value={supCity}
                onChange={(e) => setSupCity(e.target.value)}
                placeholder={t('set.supCityPlaceholder')}
                className="px-3 py-1.5 text-sm bg-white border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:outline-none focus:border-[#1B57C4]"
              />
            </div>
            {supError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {supError}
              </p>
            )}
            <button
              type="submit"
              disabled={savingSup}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] disabled:opacity-60 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('set.addSupBtn')}</span>
            </button>
          </form>

          {suppliers.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#5A6E8C]">{t('set.noSup')}</div>
          ) : (
            <div className="divide-y divide-[#EBF1F8]">
              {suppliers.map((s) => (
                <div key={s.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-[#0B2559]">{s.name}</p>
                    <p className="text-xs text-[#5A6E8C]">
                      {tCat(s.category)}
                      {s.city ? ` · ${s.city}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      requirePassword({
                        variant: 'delete',
                        description: t('guard.descDeleteSup', { name: s.name }),
                        onConfirm: async () => {
                          await deleteSupplier(workspace.workspaceId, s.id);
                        },
                      })
                    }
                    title={t('set.deleteSupTitle')}
                    className="p-1.5 text-[#6C809E] hover:text-[#C81425] hover:bg-red-50 rounded-md"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Row 3: Local Data Backup & Restore */}
      <section className="bg-white border border-[#D6E2F0] rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0B2559] flex items-center gap-2">
              <Database className="w-4 h-4 text-[#1547A8] shrink-0" />
              <span>Sauvegarde &amp; Restauration des données (.json)</span>
            </h2>
            <p className="text-xs text-[#5A6E8C] mt-0.5">
              Vos stocks, factures, matériels, techniciens et fournisseurs sont enregistrés automatiquement sur le serveur et liés à vos identifiants sur tous vos appareils. Vous pouvez aussi télécharger une copie archive (.json) ou restaurer un fichier à tout moment.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1547A8] hover:bg-[#103888] rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Télécharger une sauvegarde</span>
            </button>

            <input
              ref={backupInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportBackupChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={importingBackup}
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0B2559] bg-white hover:bg-[#F1F5FB] border border-[#D6E2F0] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{importingBackup ? 'Restauration…' : 'Restaurer un fichier (.json)'}</span>
            </button>
          </div>
        </div>

        {backupError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {backupError}
          </p>
        )}
        {backupSuccess && (
          <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-start gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
            <span>{backupSuccess}</span>
          </p>
        )}
      </section>
    </div>
  );
}
