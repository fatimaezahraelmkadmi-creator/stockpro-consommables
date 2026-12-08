import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  PlayCircle,
  Receipt,
  Users,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { auth, googleProvider } from './firebase';
import {
  deleteMovementsBatch,
  ensureWorkspaceAccess,
  isDemoMovement,
  subscribeWorkspaceData,
} from './services/stockService';
import type {
  ActiveTab,
  AuthSession,
  Equipment,
  EquipmentLoan,
  Product,
  StockMovement,
  Supplier,
  SupplierInvoice,
  Technician,
  TechnicianInvoice,
  Workspace,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { DashboardView } from './components/DashboardView';
import { QuickMovementView } from './components/QuickMovementView';
import { StockCatalogView } from './components/StockCatalogView';
import { EquipmentsView } from './components/EquipmentsView';
import { SupplierInvoicesView } from './components/SupplierInvoicesView';
import { TechnicianInvoicesView } from './components/TechnicianInvoicesView';
import { HistoryView } from './components/HistoryView';
import { MonthlyReportsView } from './components/MonthlyReportsView';
import { DirectorySettingsView } from './components/DirectorySettingsView';
import { InteractiveTutorial } from './components/InteractiveTutorial';
import { ToyotaBrandMark } from './components/ToyotaBrandMark';
import { ActionGuardProvider } from './components/ActionGuardContext';
import { LanguageProvider, LanguageSwitcher, useI18n } from './i18n/LanguageContext';
import type { TranslationKey } from './i18n/translations';
import { formatQty } from './utils/format';

const NAV_ITEMS: {
  id: ActiveTab;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
  { id: 'quick-move', labelKey: 'nav.quickMove', icon: Zap },
  { id: 'stock', labelKey: 'nav.stock', icon: Boxes },
  { id: 'equipments', labelKey: 'nav.equipments', icon: Wrench },
  { id: 'supplier-invoices', labelKey: 'nav.supplierInvoices', icon: FileSpreadsheet },
  { id: 'technician-invoices', labelKey: 'nav.technicianInvoices', icon: Receipt },
  { id: 'history', labelKey: 'nav.history', icon: History },
  { id: 'reports', labelKey: 'nav.reports', icon: BarChart3 },
  { id: 'directory', labelKey: 'nav.directory', icon: Users },
];

function StockProApp() {
  const { lang, isRtl, t, tUnit } = useI18n();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  // Server-verified credential session held strictly in memory (never localStorage)
  const [session, setSession] = useState<AuthSession | null>(null);
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [syncingWorkspace, setSyncingWorkspace] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Live synced Firestore collections
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [supplierInvoices, setSupplierInvoices] = useState<SupplierInvoice[]>([]);
  const [technicianInvoices, setTechnicianInvoices] = useState<TechnicianInvoice[]>([]);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [equipments, setEquipments] = useState<Equipment[]>([]);
  const [equipmentLoans, setEquipmentLoans] = useState<EquipmentLoan[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [runtimeError, setRuntimeError] = useState<Error | null>(null);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [preselectedProductId, setPreselectedProductId] = useState<string | null>(null);
  const demoPurgedRef = useRef(false);
  const [bannerExpanded, setBannerExpanded] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);

  // Automatic 5-minute inactivity timeout tracker
  const lastActivityRef = useRef<number>(Date.now());
  const lastPingRef = useRef<number>(Date.now());
  const logoutHandlerRef = useRef<(reason?: 'manual' | 'inactivity') => Promise<void>>(async () => {});

  if (runtimeError) {
    throw runtimeError;
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    void getRedirectResult(auth).catch((err) => {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/unauthorized-domain') {
        setSyncError(
          `Domaine non autorisé dans Firebase (${window.location.hostname}). Ajoutez-le dans Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else if (err instanceof Error) {
        setSyncError(err.message);
      }
    });
    return unsub;
  }, []);

  // Once both server credentials and Firebase Auth are verified, join/load workspace
  useEffect(() => {
    if (!authReady || !session || !firebaseUser) {
      setWorkspace(null);
      return;
    }

    let cancelled = false;
    setSyncingWorkspace(true);
    setSyncError(null);

    ensureWorkspaceAccess(
      session.workspaceId,
      session.username,
      session.vaultProof,
      firebaseUser.uid
    )
      .then((ws) => {
        if (!cancelled) {
          setWorkspace(ws);
          setSyncingWorkspace(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSyncingWorkspace(false);
          setSyncError(err instanceof Error ? err.message : t('shell.syncError'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, session, firebaseUser]);

  // Attach real-time Firestore listeners once workspace membership is confirmed
  useEffect(() => {
    if (!workspace || !firebaseUser) return;
    setDataLoading(true);
    let productsLoaded = false;

    const unsubscribe = subscribeWorkspaceData(workspace.workspaceId, {
      onWorkspace: (ws) => setWorkspace(ws),
      onProducts: (items) => {
        setProducts(items);
        if (!productsLoaded) {
          productsLoaded = true;
          setDataLoading(false);
        }
      },
      onMovements: setMovements,
      onSupplierInvoices: setSupplierInvoices,
      onTechnicianInvoices: setTechnicianInvoices,
      onTechnicians: setTechnicians,
      onSuppliers: setSuppliers,
      onEquipments: setEquipments,
      onEquipmentLoans: setEquipmentLoans,
      onError: (err) => setRuntimeError(err),
    });

    return unsubscribe;
  }, [workspace?.workspaceId, firebaseUser?.uid]);

  // One-time automatic cleanup of any previously seeded demo history entries
  useEffect(() => {
    if (!workspace || demoPurgedRef.current || movements.length === 0) return;
    const demoIds = movements.filter(isDemoMovement).map((m) => m.id);
    demoPurgedRef.current = true;
    if (demoIds.length > 0) {
      void deleteMovementsBatch(workspace.workspaceId, demoIds);
    }
  }, [workspace?.workspaceId, movements]);

  async function handleGoogleConnect() {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const isTopLevelWindow = (() => {
        try {
          return window.self === window.top;
        } catch {
          return false;
        }
      })();
      if (
        isTopLevelWindow &&
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
      ) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      if (code === 'auth/unauthorized-domain') {
        throw new Error(
          `Domaine non autorisé dans Firebase (${window.location.hostname}). Ajoutez-le dans Firebase Console → Authentication → Settings → Authorized domains.`
        );
      }
      throw err;
    }
  }

  async function handleLogout(reason: 'manual' | 'inactivity' = 'manual') {
    const tokenToRevoke = session?.token;
    if (reason === 'inactivity') {
      setLogoutNotice(t('login.inactivityLogout'));
    } else {
      setLogoutNotice(null);
    }
    setSession(null);
    setWorkspace(null);
    setProducts([]);
    setMovements([]);
    setSupplierInvoices([]);
    setTechnicianInvoices([]);
    setTechnicians([]);
    setSuppliers([]);
    setEquipments([]);
    setEquipmentLoans([]);
    setTutorialOpen(false);
    setActiveTab('dashboard');

    if (tokenToRevoke) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokenToRevoke}` },
        });
      } catch {
        // Ignore network failure on logout
      }
    }
  }

  logoutHandlerRef.current = handleLogout;

  // Enforce automatic sign-out after 5 minutes of inactivity + keep-alive ping while active
  useEffect(() => {
    if (!session?.token) return;

    const INACTIVITY_LIMIT_MS = 5 * 60 * 1000;
    const KEEPALIVE_INTERVAL_MS = 2 * 60 * 1000;
    const token = session.token;
    let loggedOut = false;

    lastActivityRef.current = Date.now();
    lastPingRef.current = Date.now();

    const triggerInactivityLogout = () => {
      if (loggedOut) return;
      loggedOut = true;
      void logoutHandlerRef.current('inactivity');
    };

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastActivityRef.current >= 1000) {
        lastActivityRef.current = now;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastActivityRef.current >= INACTIVITY_LIMIT_MS) {
          triggerInactivityLogout();
        }
      }
    };

    const events: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
      'click',
      'pointerdown',
    ];

    events.forEach((ev) => window.addEventListener(ev, recordActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const intervalId = window.setInterval(() => {
      const now = Date.now();
      if (now - lastActivityRef.current >= INACTIVITY_LIMIT_MS) {
        triggerInactivityLogout();
        return;
      }
      if (
        lastActivityRef.current > lastPingRef.current &&
        now - lastPingRef.current >= KEEPALIVE_INTERVAL_MS
      ) {
        lastPingRef.current = now;
        void fetch('/api/auth/ping', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        })
          .then((res) => {
            if (res.status === 401) {
              triggerInactivityLogout();
            }
          })
          .catch(() => {
            // Transient network error: do not force logout while user is active
          });
      }
    }, 5000);

    return () => {
      window.clearInterval(intervalId);
      events.forEach((ev) => window.removeEventListener(ev, recordActivity));
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [session?.token]);

  async function handleFullCloudSignOut() {
    await handleLogout('manual');
    await signOut(auth);
  }

  function handleQuickRestock(productId: string) {
    setPreselectedProductId(productId);
    setActiveTab('quick-move');
  }

  const lowOrOutProducts = useMemo(
    () =>
      products
        .filter((p) => p.currentStock <= p.minThreshold)
        .sort((a, b) => a.currentStock - b.currentStock || a.name.localeCompare(b.name)),
    [products]
  );

  const lowStockCount = lowOrOutProducts.length;
  const outOfStockCount = useMemo(
    () => lowOrOutProducts.filter((p) => p.currentStock <= 0).length,
    [lowOrOutProducts]
  );

  const activeEquipmentLoansCount = useMemo(
    () => equipmentLoans.filter((l) => l.status === 'OUT').length,
    [equipmentLoans]
  );

  const activeNavKey = NAV_ITEMS.find((n) => n.id === activeTab)?.labelKey ?? 'nav.dashboard';
  const activeNavLabel = t(activeNavKey);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-sm text-slate-500">
        {t('shell.initSession')}
      </div>
    );
  }

  if (!session || !firebaseUser || !workspace) {
    return (
      <LoginScreen
        firebaseUser={firebaseUser}
        pendingSession={session}
        onSessionVerified={(nextSession) => {
          setSyncError(null);
          setLogoutNotice(null);
          setSession(nextSession);
        }}
        onGoogleConnect={handleGoogleConnect}
        onResetPending={() => {
          setSession(null);
          setSyncError(null);
        }}
        syncingWorkspace={syncingWorkspace}
        syncError={syncError}
        infoNotice={logoutNotice}
      />
    );
  }

  const currency = workspace.currency || 'MAD';

  return (
    <ActionGuardProvider sessionToken={session.token}>
      <div className="min-h-screen bg-white flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left / Start Sidebar (256px desktop) */}
      <aside
        className={`fixed inset-y-0 start-0 z-50 w-64 bg-[#064E3B] text-emerald-100 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : isRtl ? 'translate-x-full' : '-translate-x-full'
        }`}
      >
        <div className="relative py-4 px-4 border-b border-emerald-800 flex items-center justify-center">
          <ToyotaBrandMark size="sm" />
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden absolute top-3 end-3 p-1 text-emerald-200 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const showLowBadge = item.id === 'stock' && lowStockCount > 0;
            const showLoansBadge = item.id === 'equipments' && activeEquipmentLoansCount > 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'text-emerald-100/90 hover:bg-emerald-900/70 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{t(item.labelKey)}</span>
                </span>
                {showLowBadge && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      active ? 'text-white' : 'text-amber-300'
                    }`}
                  >
                    {lowStockCount}
                  </span>
                )}
                {showLoansBadge && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      active ? 'text-white' : 'text-amber-300'
                    }`}
                  >
                    {activeEquipmentLoansCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={() => {
              setTutorialOpen(true);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              tutorialOpen
                ? 'bg-[#D1FAE5] text-emerald-950'
                : 'bg-emerald-800/80 text-white hover:bg-emerald-700 border border-emerald-600/60'
            }`}
          >
            <PlayCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">Guide / Tutoriel</span>
          </button>
        </div>

        <div className="p-4 border-t border-emerald-800 space-y-3">
          <div className="text-xs">
            <p className="font-medium text-white truncate">{workspace.companyName}</p>
            <p className="text-emerald-200/80 mt-0.5 truncate">
              {t('shell.account')} : <span className="font-mono text-emerald-50">{session.username}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleLogout('manual')}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-50 bg-emerald-900/80 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('shell.lock')}</span>
            </button>
            <button
              type="button"
              onClick={handleFullCloudSignOut}
              title={t('shell.quitTitle')}
              className="px-2.5 py-2 text-xs text-emerald-200 hover:text-white hover:bg-emerald-900/70 rounded-lg transition-colors whitespace-nowrap"
            >
              {t('shell.quit')}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Top Container: Persistent Red Stockout Alert Banner + Top Bar */}
        <div className="sticky top-0 z-30 no-print">
          {/* Persistent Non-Dismissible Red Stockout Notification Banner */}
          {lowOrOutProducts.length > 0 && (
            <div
              role="alert"
              aria-live="assertive"
              className="bg-red-600 text-white border-b border-red-800 px-4 sm:px-6 py-2.5 shadow-sm"
            >
              <div className="max-w-[1440px] mx-auto space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-red-800/80 shrink-0">
                      <AlertTriangle className="w-4 h-4 text-white animate-pulse" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold tracking-tight leading-snug">
                        {outOfStockCount > 0
                          ? t('shell.ruptureBannerTitle', { n: lowStockCount })
                          : t('shell.lowBannerTitle', { n: lowStockCount })}
                      </p>
                      <p className="text-[11px] text-red-100 leading-tight">
                        {t('shell.ruptureBannerPersist')}
                      </p>
                    </div>
                  </div>
                  {lowOrOutProducts.length > 3 && (
                    <button
                      type="button"
                      onClick={() => setBannerExpanded((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 border border-red-500/70 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>
                        {bannerExpanded
                          ? t('shell.ruptureShowLess')
                          : t('shell.ruptureShowAll', { n: lowOrOutProducts.length })}
                      </span>
                      {bannerExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>

                <div
                  className={`flex flex-wrap items-center gap-2 ${
                    bannerExpanded ? 'max-h-44 overflow-y-auto pe-1' : ''
                  }`}
                >
                  {(bannerExpanded ? lowOrOutProducts : lowOrOutProducts.slice(0, 3)).map((p) => (
                    <div
                      key={p.id}
                      className="inline-flex items-center gap-2 bg-red-700/90 border border-red-500/60 rounded-lg px-2.5 py-1 text-xs"
                    >
                      <span className="font-semibold text-white truncate max-w-[180px] sm:max-w-[240px]">
                        {p.name}
                      </span>
                      <span className="font-mono text-[11px] text-red-100 tabular-nums whitespace-nowrap">
                        {formatQty(p.currentStock, lang)} / {formatQty(p.minThreshold, lang)}{' '}
                        {tUnit(p.unit)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleQuickRestock(p.id)}
                        className="px-2 py-0.5 text-[11px] font-semibold text-red-700 bg-white hover:bg-red-50 rounded transition-colors whitespace-nowrap"
                      >
                        {t('shell.ruptureRestockBtn')}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Top Bar Contract */}
          <header className="h-16 bg-white/95 backdrop-blur-xs border-b border-emerald-200 px-4 sm:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label={t('shell.openMenu')}
                className="lg:hidden p-2 -ms-2 text-slate-600 hover:text-slate-900 rounded-lg"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                  {workspace.accountLabel}
                </span>
                <span className="text-slate-300 hidden sm:inline">/</span>
                <h1 className="font-display font-semibold text-slate-900 truncate">
                  {activeNavLabel}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <LanguageSwitcher variant="light" />
              {lowStockCount > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('stock')}
                  className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                  <span className="tabular-nums">
                    {t('shell.lowStockAlerts', { n: lowStockCount })}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab('quick-move')}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#064E3B] hover:bg-emerald-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{t('nav.quickMove')}</span>
              </button>
            </div>
          </header>
        </div>

        {/* Active View Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              products={products}
              movements={movements}
              supplierInvoices={supplierInvoices}
              technicianInvoices={technicianInvoices}
              currency={currency}
              loading={dataLoading}
              onNavigate={setActiveTab}
              onQuickRestock={handleQuickRestock}
            />
          )}

          {activeTab === 'quick-move' && (
            <QuickMovementView
              workspaceId={workspace.workspaceId}
              uid={firebaseUser.uid}
              products={products}
              movements={movements}
              technicians={technicians}
              suppliers={suppliers}
              currency={currency}
              preselectedProductId={preselectedProductId}
              onClearPreselect={() => setPreselectedProductId(null)}
            />
          )}

          {activeTab === 'stock' && (
            <StockCatalogView
              workspaceId={workspace.workspaceId}
              uid={firebaseUser.uid}
              products={products}
              suppliers={suppliers}
              currency={currency}
              onQuickRestock={handleQuickRestock}
            />
          )}

          {activeTab === 'equipments' && (
            <EquipmentsView
              workspaceId={workspace.workspaceId}
              uid={firebaseUser.uid}
              equipments={equipments}
              equipmentLoans={equipmentLoans}
              technicians={technicians}
              technicianInvoices={technicianInvoices}
            />
          )}

          {activeTab === 'supplier-invoices' && (
            <SupplierInvoicesView
              workspaceId={workspace.workspaceId}
              uid={firebaseUser.uid}
              companyName={workspace.companyName}
              products={products}
              movements={movements}
              suppliers={suppliers}
              invoices={supplierInvoices}
              currency={currency}
            />
          )}

          {activeTab === 'technician-invoices' && (
            <TechnicianInvoicesView
              workspaceId={workspace.workspaceId}
              uid={firebaseUser.uid}
              sessionToken={session.token}
              companyName={workspace.companyName}
              products={products}
              movements={movements}
              technicians={technicians}
              equipmentLoans={equipmentLoans}
              invoices={technicianInvoices}
              currency={currency}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              workspaceId={workspace.workspaceId}
              movements={movements}
              currency={currency}
            />
          )}

          {activeTab === 'reports' && (
            <MonthlyReportsView
              companyName={workspace.companyName}
              products={products}
              movements={movements}
              supplierInvoices={supplierInvoices}
              technicianInvoices={technicianInvoices}
              currency={currency}
            />
          )}

          {activeTab === 'directory' && (
            <DirectorySettingsView
              workspace={workspace}
              uid={firebaseUser.uid}
              sessionToken={session.token}
              technicians={technicians}
              suppliers={suppliers}
            />
          )}
        </main>
      </div>
      </div>

      <InteractiveTutorial
        open={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        onNavigate={setActiveTab}
      />
    </ActionGuardProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <StockProApp />
      </LanguageProvider>
    </ErrorBoundary>
  );
}
