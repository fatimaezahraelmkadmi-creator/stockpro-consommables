import {
  FIELD_LIMITS,
  type AppTimestamp,
  type CurrencyCode,
  type Equipment,
  type EquipmentCondition,
  type EquipmentLoan,
  type InvoiceLineItem,
  type MovementSource,
  type MovementType,
  type Product,
  type StockMovement,
  type Supplier,
  type SupplierInvoice,
  type Technician,
  type TechnicianInvoice,
  type Workspace,
} from '../types';

type Unsubscribe = () => void;

interface StoredTimestamp {
  _ms: number;
}

interface WorkspaceStoreData {
  workspace: Workspace;
  products: Product[];
  movements: StockMovement[];
  supplierInvoices: SupplierInvoice[];
  technicianInvoices: TechnicianInvoice[];
  technicians: Technician[];
  suppliers: Supplier[];
  equipments: Equipment[];
  equipmentLoans: EquipmentLoan[];
}

const STORAGE_PREFIX = 'stockpro_workspace_v1_';
const memoryCache = new Map<string, WorkspaceStoreData>();
const listenersByWorkspace = new Map<string, Set<WorkspaceListeners>>();
let storageEventBound = false;
let activeApiToken: string | null = null;
let activeWriteCount = 0;
let unauthorizedHandler: (() => void) | null = null;
const remoteVersionByWorkspace = new Map<string, number>();
const mutationQueueByWorkspace = new Map<string, Promise<unknown>>();

export function setUnauthorizedSessionHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function setApiSessionToken(token: string | null): void {
  activeApiToken = token;
  if (!token) {
    memoryCache.clear();
    remoteVersionByWorkspace.clear();
    mutationQueueByWorkspace.clear();
  }
}

function enqueueWorkspaceMutation<T>(workspaceId: string, task: () => Promise<T>): Promise<T> {
  const prev = mutationQueueByWorkspace.get(workspaceId) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      activeWriteCount += 1;
      try {
        return await task();
      } finally {
        activeWriteCount = Math.max(0, activeWriteCount - 1);
      }
    });
  const tail = next.finally(() => {
    if (mutationQueueByWorkspace.get(workspaceId) === tail) {
      mutationQueueByWorkspace.delete(workspaceId);
    }
  });
  mutationQueueByWorkspace.set(workspaceId, tail);
  return next;
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  attempts = 2
): Promise<Response> {
  let lastError: unknown = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url, init);
      if (res.status !== 502 && res.status !== 503 && res.status !== 504) {
        return res;
      }
      if (i === attempts - 1) return res;
    } catch (err) {
      lastError = err;
      if (i === attempts - 1) {
        throw err;
      }
    }
    await new Promise((resolve) => window.setTimeout(resolve, 700));
  }
  throw lastError instanceof Error ? lastError : new Error('Erreur réseau serveur.');
}

async function fetchRemoteWorkspace(): Promise<{
  exists: boolean;
  data: WorkspaceStoreData | null;
  version: number;
}> {
  if (!activeApiToken) {
    throw new Error('Session non authentifiée. Veuillez saisir vos identifiants.');
  }
  const res = await fetchWithRetry('/api/workspace', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${activeApiToken}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
  });
  const payload = (await res.json().catch(() => ({}))) as {
    exists?: boolean;
    data?: WorkspaceStoreData | null;
    version?: number;
    error?: string;
  };
  if (res.status === 401) {
    unauthorizedHandler?.();
    throw new Error(payload.error || 'Session expirée. Veuillez vous reconnecter.');
  }
  if (!res.ok) {
    throw new Error(
      payload.error || 'Impossible de charger les données synchronisées de votre compte.'
    );
  }
  return {
    exists: Boolean(payload.exists && payload.data),
    data: payload.data ?? null,
    version: typeof payload.version === 'number' ? payload.version : 0,
  };
}

async function pushRemoteWorkspace(data: WorkspaceStoreData): Promise<number> {
  if (!activeApiToken) {
    throw new Error('Session expirée. Veuillez vous reconnecter.');
  }
  const res = await fetchWithRetry('/api/workspace', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${activeApiToken}`,
    },
    body: JSON.stringify({ data }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    version?: number;
    error?: string;
  };
  if (res.status === 401) {
    unauthorizedHandler?.();
    throw new Error(payload.error || 'Session expirée. Veuillez vous reconnecter.');
  }
  if (!res.ok) {
    throw new Error(
      payload.error || 'Impossible d’enregistrer les modifications sur le serveur.'
    );
  }
  return typeof payload.version === 'number' ? payload.version : Date.now();
}

function hasAnyWorkspaceRecords(store: WorkspaceStoreData): boolean {
  return (
    store.products.length > 0 ||
    store.movements.length > 0 ||
    store.supplierInvoices.length > 0 ||
    store.technicianInvoices.length > 0 ||
    store.technicians.length > 0 ||
    store.suppliers.length > 0 ||
    store.equipments.length > 0 ||
    store.equipmentLoans.length > 0
  );
}

function cleanStr(value: string, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

function cleanNum(value: number, min = 0): number {
  const n = Number.isFinite(value) ? value : 0;
  return Math.max(min, Math.round(n * 100) / 100);
}

function cleanPrice(value: number, min = 0): number {
  const n = Number.isFinite(value) ? value : 0;
  return Math.max(min, Math.round(n * 10000) / 10000);
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function makeTimestamp(ms = Date.now()): AppTimestamp {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return {
    seconds: Math.floor(safeMs / 1000),
    nanoseconds: (safeMs % 1000) * 1_000_000,
    toMillis: () => safeMs,
    toDate: () => new Date(safeMs),
    toJSON: () => ({ _ms: safeMs }),
  };
}

function reviveTimestamp(val: unknown): AppTimestamp | null {
  if (!val) return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return makeTimestamp(val);
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? makeTimestamp(parsed) : null;
  }
  if (typeof val === 'object') {
    const obj = val as Partial<StoredTimestamp> & { seconds?: number; toMillis?: () => number };
    if (typeof obj.toMillis === 'function') {
      return makeTimestamp(obj.toMillis());
    }
    if (typeof obj._ms === 'number' && Number.isFinite(obj._ms)) {
      return makeTimestamp(obj._ms);
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return makeTimestamp(obj.seconds * 1000);
    }
  }
  return null;
}

function reviveRecordTimestamps<T extends Record<string, unknown>>(item: T): T {
  const copy: Record<string, unknown> = { ...item };
  if ('createdAt' in copy) copy.createdAt = reviveTimestamp(copy.createdAt);
  if ('updatedAt' in copy) copy.updatedAt = reviveTimestamp(copy.updatedAt);
  return copy as T;
}

function safeStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function safeNum(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function reviveStore(raw: WorkspaceStoreData): WorkspaceStoreData {
  const wsRaw = (raw.workspace && typeof raw.workspace === 'object' ? raw.workspace : {}) as unknown as Record<string, unknown>;
  const revivedWs = reviveRecordTimestamps(wsRaw) as unknown as Workspace;
  const wsId = safeStr(revivedWs.workspaceId || revivedWs.id, 'ws_default');
  const workspace: Workspace = {
    ...revivedWs,
    id: safeStr(revivedWs.id, wsId),
    workspaceId: wsId,
    accountLabel: safeStr(revivedWs.accountLabel, 'RAJA'),
    ownerUid: safeStr(revivedWs.ownerUid, 'local_user'),
    vaultProofHash: safeStr(revivedWs.vaultProofHash, ''),
    currency:
      revivedWs.currency === 'EUR' || revivedWs.currency === 'USD' ? revivedWs.currency : 'MAD',
    companyName: safeStr(revivedWs.companyName, 'TOYOTA DU MAROC AGADIR'),
  };

  const products: Product[] = (Array.isArray(raw.products) ? raw.products : [])
    .filter((p): p is Product => Boolean(p && typeof p === 'object'))
    .map((p) => {
      const r = reviveRecordTimestamps(p as unknown as Record<string, unknown>) as unknown as Product;
      const unitsPerPack = Math.min(100000, Math.max(1, Math.round(safeNum(r.unitsPerPack, 1))));
      return {
        ...r,
        id: safeStr(r.id, makeDocId('prod')),
        workspaceId: safeStr(r.workspaceId, wsId),
        sku: safeStr(r.sku, 'REF'),
        name: safeStr(r.name, 'Article'),
        category: safeStr(r.category, 'Autre'),
        unit: safeStr(r.unit, 'Pièce'),
        unitsPerPack,
        packUnit: unitsPerPack > 1 ? safeStr(r.packUnit, 'Boîte') : safeStr(r.packUnit, ''),
        currentStock: Math.max(0, safeNum(r.currentStock, 0)),
        minThreshold: Math.max(0, safeNum(r.minThreshold, 0)),
        purchasePrice: Math.max(0, safeNum(r.purchasePrice, 0)),
        sellingPrice: Math.max(0, safeNum(r.sellingPrice, 0)),
        supplierName: safeStr(r.supplierName, ''),
        location: safeStr(r.location, ''),
        createdBy: safeStr(r.createdBy, ''),
      };
    });

  const movements: StockMovement[] = (Array.isArray(raw.movements) ? raw.movements : [])
    .filter((m): m is StockMovement => Boolean(m && typeof m === 'object'))
    .map((m) => {
      const r = reviveRecordTimestamps(m as unknown as Record<string, unknown>) as unknown as StockMovement;
      const movementDate = safeStr(r.movementDate, getTodayIso());
      return {
        ...r,
        id: safeStr(r.id, makeDocId('mov')),
        workspaceId: safeStr(r.workspaceId, wsId),
        productId: safeStr(r.productId, ''),
        productName: safeStr(r.productName, 'Article'),
        productSku: safeStr(r.productSku, 'REF'),
        productUnit: safeStr(r.productUnit, 'Pièce'),
        type: r.type === 'OUT' ? 'OUT' : 'IN',
        source: r.source || (r.type === 'OUT' ? 'QUICK_EXIT' : 'QUICK_ENTRY'),
        quantity: Math.max(0, safeNum(r.quantity, 0)),
        stockBefore: Math.max(0, safeNum(r.stockBefore, 0)),
        stockAfter: Math.max(0, safeNum(r.stockAfter, 0)),
        unitPrice: Math.max(0, safeNum(r.unitPrice, 0)),
        totalAmount: Math.max(0, safeNum(r.totalAmount, 0)),
        referenceId: safeStr(r.referenceId, ''),
        referenceLabel: safeStr(r.referenceLabel, ''),
        actorName: safeStr(r.actorName, ''),
        notes: safeStr(r.notes, ''),
        movementDate,
        monthKey: safeStr(r.monthKey, getMonthKey(movementDate)),
        createdBy: safeStr(r.createdBy, ''),
      };
    });

  const normalizeItems = (items: unknown): InvoiceLineItem[] =>
    (Array.isArray(items) ? items : [])
      .filter((it): it is InvoiceLineItem => Boolean(it && typeof it === 'object'))
      .map((it) => ({
        productId: safeStr(it.productId, ''),
        productName: safeStr(it.productName, 'Article'),
        sku: safeStr(it.sku, 'REF'),
        unit: safeStr(it.unit, 'Pièce'),
        quantity: Math.max(0, safeNum(it.quantity, 0)),
        unitPrice: Math.max(0, safeNum(it.unitPrice, 0)),
        lineTotal: Math.max(0, safeNum(it.lineTotal, 0)),
      }));

  const supplierInvoices: SupplierInvoice[] = (Array.isArray(raw.supplierInvoices) ? raw.supplierInvoices : [])
    .filter((i): i is SupplierInvoice => Boolean(i && typeof i === 'object'))
    .map((i) => {
      const r = reviveRecordTimestamps(i as unknown as Record<string, unknown>) as unknown as SupplierInvoice;
      const invoiceDate = safeStr(r.invoiceDate, getTodayIso());
      const items = normalizeItems(r.items);
      return {
        ...r,
        id: safeStr(r.id, makeDocId('finv')),
        workspaceId: safeStr(r.workspaceId, wsId),
        invoiceNumber: safeStr(r.invoiceNumber, 'FA'),
        supplierName: safeStr(r.supplierName, ''),
        ...(typeof r.technicianName === 'string' && r.technicianName.trim()
          ? { technicianName: r.technicianName }
          : {}),
        invoiceDate,
        monthKey: safeStr(r.monthKey, getMonthKey(invoiceDate)),
        status: r.status === 'PAID' ? 'PAID' : 'VALIDATED',
        itemsCount: items.length,
        totalQuantity: Math.max(0, safeNum(r.totalQuantity, 0)),
        totalAmount: Math.max(0, safeNum(r.totalAmount, 0)),
        items,
        notes: safeStr(r.notes, ''),
        createdBy: safeStr(r.createdBy, ''),
      };
    });

  const technicianInvoices: TechnicianInvoice[] = (Array.isArray(raw.technicianInvoices) ? raw.technicianInvoices : [])
    .filter((i): i is TechnicianInvoice => Boolean(i && typeof i === 'object'))
    .map((i) => {
      const r = reviveRecordTimestamps(i as unknown as Record<string, unknown>) as unknown as TechnicianInvoice;
      const invoiceDate = safeStr(r.invoiceDate, getTodayIso());
      const items = normalizeItems(r.items);
      return {
        ...r,
        id: safeStr(r.id, makeDocId('tinv')),
        workspaceId: safeStr(r.workspaceId, wsId),
        invoiceNumber: safeStr(r.invoiceNumber, 'FT'),
        technicianName: safeStr(r.technicianName, ''),
        technicianCode: safeStr(r.technicianCode, ''),
        srCode: safeStr(r.srCode, ''),
        siteOrProject: safeStr(r.siteOrProject, ''),
        invoiceDate,
        monthKey: safeStr(r.monthKey, getMonthKey(invoiceDate)),
        status: r.status === 'PAID' ? 'PAID' : 'BILLED',
        itemsCount: items.length,
        totalQuantity: Math.max(0, safeNum(r.totalQuantity, 0)),
        totalAmount: Math.max(0, safeNum(r.totalAmount, 0)),
        items,
        notes: safeStr(r.notes, ''),
        createdBy: safeStr(r.createdBy, ''),
      };
    });

  const technicians: Technician[] = (Array.isArray(raw.technicians) ? raw.technicians : [])
    .filter((t): t is Technician => Boolean(t && typeof t === 'object'))
    .map((t) => {
      const r = reviveRecordTimestamps(t as unknown as Record<string, unknown>) as unknown as Technician;
      return {
        ...r,
        id: safeStr(r.id, makeDocId('tech')),
        workspaceId: safeStr(r.workspaceId, wsId),
        name: safeStr(r.name, ''),
        code: safeStr(r.code, ''),
        specialty: safeStr(r.specialty, ''),
        active: r.active !== false,
        createdBy: safeStr(r.createdBy, ''),
      };
    });

  const suppliers: Supplier[] = (Array.isArray(raw.suppliers) ? raw.suppliers : [])
    .filter((s): s is Supplier => Boolean(s && typeof s === 'object'))
    .map((s) => {
      const r = reviveRecordTimestamps(s as unknown as Record<string, unknown>) as unknown as Supplier;
      return {
        ...r,
        id: safeStr(r.id, makeDocId('sup')),
        workspaceId: safeStr(r.workspaceId, wsId),
        name: safeStr(r.name, ''),
        category: safeStr(r.category, 'Autre'),
        city: safeStr(r.city, ''),
        active: r.active !== false,
        createdBy: safeStr(r.createdBy, ''),
      };
    });

  const equipments: Equipment[] = (Array.isArray(raw.equipments) ? raw.equipments : [])
    .filter((e): e is Equipment => Boolean(e && typeof e === 'object'))
    .map((e) => {
      const r = reviveRecordTimestamps(e as unknown as Record<string, unknown>) as unknown as Equipment;
      const totalQuantity = Math.max(1, Math.round(safeNum(r.totalQuantity, 1)));
      const availableQuantity = Math.min(totalQuantity, Math.max(0, Math.round(safeNum(r.availableQuantity, totalQuantity))));
      return {
        ...r,
        id: safeStr(r.id, makeDocId('eq')),
        workspaceId: safeStr(r.workspaceId, wsId),
        code: safeStr(r.code, 'EQ'),
        name: safeStr(r.name, 'Équipement'),
        category: safeStr(r.category, 'Autre'),
        serialNumber: safeStr(r.serialNumber, ''),
        location: safeStr(r.location, ''),
        condition: r.condition === 'DAMAGED' || r.condition === 'MAINTENANCE' ? r.condition : 'GOOD',
        totalQuantity,
        availableQuantity,
        notes: safeStr(r.notes, ''),
        createdBy: safeStr(r.createdBy, ''),
      };
    });

  const equipmentLoans: EquipmentLoan[] = (Array.isArray(raw.equipmentLoans) ? raw.equipmentLoans : [])
    .filter((l): l is EquipmentLoan => Boolean(l && typeof l === 'object'))
    .map((l) => {
      const r = reviveRecordTimestamps(l as unknown as Record<string, unknown>) as unknown as EquipmentLoan;
      return {
        ...r,
        id: safeStr(r.id, makeDocId('loan')),
        workspaceId: safeStr(r.workspaceId, wsId),
        equipmentId: safeStr(r.equipmentId, ''),
        equipmentCode: safeStr(r.equipmentCode, 'EQ'),
        equipmentName: safeStr(r.equipmentName, 'Équipement'),
        technicianName: safeStr(r.technicianName, ''),
        technicianCode: safeStr(r.technicianCode, ''),
        quantity: Math.max(1, Math.round(safeNum(r.quantity, 1))),
        taskOrVehicle: safeStr(r.taskOrVehicle, ''),
        status: r.status === 'RETURNED' ? 'RETURNED' : 'OUT',
        checkoutDate: safeStr(r.checkoutDate, getTodayIso()),
        checkoutCondition: r.checkoutCondition === 'DAMAGED' || r.checkoutCondition === 'MAINTENANCE' ? r.checkoutCondition : 'GOOD',
        returnDate: safeStr(r.returnDate, ''),
        returnCondition:
          r.returnCondition === 'GOOD' || r.returnCondition === 'DAMAGED' || r.returnCondition === 'MAINTENANCE'
            ? r.returnCondition
            : '',
        notes: safeStr(r.notes, ''),
        createdBy: safeStr(r.createdBy, ''),
      };
    });

  return {
    workspace,
    products,
    movements,
    supplierInvoices,
    technicianInvoices,
    technicians,
    suppliers,
    equipments,
    equipmentLoans,
  };
}

function storageKey(workspaceId: string): string {
  return `${STORAGE_PREFIX}${workspaceId}`;
}

function createDefaultStore(
  workspaceId: string,
  accountLabel: string,
  vaultProof: string,
  uid: string
): WorkspaceStoreData {
  const nowTs = makeTimestamp();
  const label = cleanStr(accountLabel, 80) || 'RAJA';
  return {
    workspace: {
      id: workspaceId,
      workspaceId,
      accountLabel: label,
      ownerUid: uid,
      vaultProofHash: vaultProof,
      currency: 'MAD',
      companyName: 'TOYOTA DU MAROC AGADIR',
      createdAt: nowTs,
      updatedAt: nowTs,
    },
    products: [],
    movements: [],
    supplierInvoices: [],
    technicianInvoices: [],
    technicians: [],
    suppliers: [],
    equipments: [],
    equipmentLoans: [],
  };
}

function readLocalMirror(workspaceId: string): WorkspaceStoreData | null {
  try {
    const raw = window.localStorage.getItem(storageKey(workspaceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkspaceStoreData;
    if (!parsed || typeof parsed !== 'object' || !parsed.workspace) return null;
    return reviveStore(parsed);
  } catch {
    return null;
  }
}

function saveLocalMirror(workspaceId: string, data: WorkspaceStoreData): void {
  try {
    window.localStorage.setItem(storageKey(workspaceId), JSON.stringify(data));
  } catch {
    // Cloud storage is primary; ignore localStorage quota limits
  }
}

function readStore(workspaceId: string): WorkspaceStoreData | null {
  const cached = memoryCache.get(workspaceId);
  if (cached) return cached;
  const local = readLocalMirror(workspaceId);
  if (local) {
    memoryCache.set(workspaceId, local);
    return local;
  }
  return null;
}

function getOrCreateStore(workspaceId: string): WorkspaceStoreData {
  const existing = readStore(workspaceId);
  if (existing) return existing;
  const fresh = createDefaultStore(workspaceId, 'RAJA', '', 'local_user');
  memoryCache.set(workspaceId, fresh);
  return fresh;
}

function emitWorkspace(workspaceId: string, data: WorkspaceStoreData): void {
  const subs = listenersByWorkspace.get(workspaceId);
  if (!subs || subs.size === 0) return;

  const sortedProducts = [...data.products].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const sortedMovements = [...data.movements].sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    const tb = b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    if (tb !== ta) return tb - ta;
    return b.movementDate.localeCompare(a.movementDate);
  });
  const sortedSupInv = [...data.supplierInvoices].sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    const tb = b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    if (tb !== ta) return tb - ta;
    return b.invoiceDate.localeCompare(a.invoiceDate);
  });
  const sortedTechInv = [...data.technicianInvoices].sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    const tb = b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    if (tb !== ta) return tb - ta;
    return b.invoiceDate.localeCompare(a.invoiceDate);
  });
  const sortedTechs = [...data.technicians].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const sortedSups = [...data.suppliers].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const sortedEq = [...data.equipments].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const sortedLoans = [...data.equipmentLoans].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'OUT' ? -1 : 1;
    const ta = a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    const tb = b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
    if (tb !== ta) return tb - ta;
    return b.checkoutDate.localeCompare(a.checkoutDate);
  });

  for (const cb of subs) {
    cb.onWorkspace({ ...data.workspace });
    cb.onProducts(sortedProducts);
    cb.onMovements(sortedMovements);
    cb.onSupplierInvoices(sortedSupInv);
    cb.onTechnicianInvoices(sortedTechInv);
    cb.onTechnicians(sortedTechs);
    cb.onSuppliers(sortedSups);
    cb.onEquipments(sortedEq);
    cb.onEquipmentLoans(sortedLoans);
  }
}

async function writeStore(workspaceId: string, next: WorkspaceStoreData): Promise<void> {
  activeWriteCount += 1;
  try {
    const version = await pushRemoteWorkspace(next);
    remoteVersionByWorkspace.set(workspaceId, version);
    memoryCache.set(workspaceId, next);
    saveLocalMirror(workspaceId, next);
    emitWorkspace(workspaceId, next);
  } finally {
    activeWriteCount = Math.max(0, activeWriteCount - 1);
  }
}

function ensureStorageSyncListener(): void {
  if (storageEventBound || typeof window === 'undefined') return;
  storageEventBound = true;
  window.addEventListener('storage', (ev) => {
    if (!ev.key || !ev.key.startsWith(STORAGE_PREFIX)) return;
    const workspaceId = ev.key.slice(STORAGE_PREFIX.length);
    if (!listenersByWorkspace.has(workspaceId)) return;
    const reloaded = readLocalMirror(workspaceId);
    if (reloaded) {
      memoryCache.set(workspaceId, reloaded);
      emitWorkspace(workspaceId, reloaded);
    }
  });
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getMonthKey(dateStr: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr.slice(0, 7) : getTodayIso().slice(0, 7);
}

export async function ensureWorkspaceAccess(
  workspaceId: string,
  accountLabel: string,
  vaultProof: string,
  uid: string
): Promise<Workspace> {
  const remote = await fetchRemoteWorkspace();
  if (remote.exists && remote.data) {
    const revived = reviveStore(remote.data);
    remoteVersionByWorkspace.set(workspaceId, remote.version);
    memoryCache.set(workspaceId, revived);
    saveLocalMirror(workspaceId, revived);
    emitWorkspace(workspaceId, revived);
    return { ...revived.workspace };
  }

  // First cloud sync: seamlessly upload any existing local data if present, otherwise initialize fresh workspace
  const existingLocal = readLocalMirror(workspaceId);
  const initialStore =
    existingLocal && hasAnyWorkspaceRecords(existingLocal)
      ? {
          ...existingLocal,
          workspace: {
            ...existingLocal.workspace,
            id: workspaceId,
            workspaceId,
            accountLabel: cleanStr(accountLabel, 80) || existingLocal.workspace.accountLabel || 'RAJA',
            ownerUid: uid,
            vaultProofHash: vaultProof,
            updatedAt: makeTimestamp(),
          },
        }
      : createDefaultStore(workspaceId, accountLabel, vaultProof, uid);

  await writeStore(workspaceId, initialStore);
  return { ...initialStore.workspace };
}

export async function updateWorkspaceSettings(
  workspaceId: string,
  updates: { companyName: string; currency: CurrencyCode }
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
    const store = getOrCreateStore(workspaceId);
    await writeStore(workspaceId, {
      ...store,
      workspace: {
        ...store.workspace,
        companyName: cleanStr(updates.companyName, FIELD_LIMITS.companyName) || 'StockPro',
        currency: updates.currency,
        updatedAt: makeTimestamp(),
      },
    });
  });
}

export function exportWorkspaceBackup(workspaceId: string): string {
  const store = getOrCreateStore(workspaceId);
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      workspaceId,
      data: store,
    },
    null,
    2
  );
}

export async function importWorkspaceBackup(
  workspaceId: string,
  rawJson: string
): Promise<{ productsCount: number; invoicesCount: number }> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Fichier de sauvegarde JSON invalide.');
  }
  const container = parsed as { data?: Partial<WorkspaceStoreData> } & Partial<WorkspaceStoreData>;
  const candidate = (container.data && typeof container.data === 'object' ? container.data : container) as Partial<WorkspaceStoreData>;

  if (!candidate || typeof candidate !== 'object' || !candidate.workspace) {
    throw new Error('Format de sauvegarde non reconnu.');
  }

  const current = getOrCreateStore(workspaceId);
  const mergedRaw: WorkspaceStoreData = {
    workspace: {
      ...current.workspace,
      companyName:
        cleanStr(candidate.workspace.companyName || current.workspace.companyName, FIELD_LIMITS.companyName) ||
        current.workspace.companyName,
      currency:
        candidate.workspace.currency === 'EUR' || candidate.workspace.currency === 'USD'
          ? candidate.workspace.currency
          : 'MAD',
      updatedAt: makeTimestamp(),
    },
    products: Array.isArray(candidate.products)
      ? candidate.products.map((p) => ({ ...p, workspaceId }))
      : [],
    movements: Array.isArray(candidate.movements)
      ? candidate.movements.map((m) => ({ ...m, workspaceId }))
      : [],
    supplierInvoices: Array.isArray(candidate.supplierInvoices)
      ? candidate.supplierInvoices.map((i) => ({ ...i, workspaceId }))
      : [],
    technicianInvoices: Array.isArray(candidate.technicianInvoices)
      ? candidate.technicianInvoices.map((i) => ({ ...i, workspaceId }))
      : [],
    technicians: Array.isArray(candidate.technicians)
      ? candidate.technicians.map((t) => ({ ...t, workspaceId }))
      : [],
    suppliers: Array.isArray(candidate.suppliers)
      ? candidate.suppliers.map((s) => ({ ...s, workspaceId }))
      : [],
    equipments: Array.isArray(candidate.equipments)
      ? candidate.equipments.map((e) => ({ ...e, workspaceId }))
      : [],
    equipmentLoans: Array.isArray(candidate.equipmentLoans)
      ? candidate.equipmentLoans.map((l) => ({ ...l, workspaceId }))
      : [],
  };

  const revived = reviveStore(mergedRaw);
  await writeStore(workspaceId, revived);

  return {
    productsCount: revived.products.length,
    invoicesCount: revived.supplierInvoices.length + revived.technicianInvoices.length,
  };
  });
}

export interface WorkspaceListeners {
  onWorkspace: (ws: Workspace) => void;
  onProducts: (items: Product[]) => void;
  onMovements: (items: StockMovement[]) => void;
  onSupplierInvoices: (items: SupplierInvoice[]) => void;
  onTechnicianInvoices: (items: TechnicianInvoice[]) => void;
  onTechnicians: (items: Technician[]) => void;
  onSuppliers: (items: Supplier[]) => void;
  onEquipments: (items: Equipment[]) => void;
  onEquipmentLoans: (items: EquipmentLoan[]) => void;
  onError: (err: Error) => void;
}

export function subscribeWorkspaceData(
  workspaceId: string,
  callbacks: WorkspaceListeners
): Unsubscribe {
  ensureStorageSyncListener();
  let set = listenersByWorkspace.get(workspaceId);
  if (!set) {
    set = new Set();
    listenersByWorkspace.set(workspaceId, set);
  }
  set.add(callbacks);

  const data = getOrCreateStore(workspaceId);
  emitWorkspace(workspaceId, data);

  let disposed = false;
  let refreshing = false;

  const refreshFromCloud = async () => {
    if (disposed || refreshing || activeWriteCount > 0 || !activeApiToken) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    refreshing = true;
    try {
      const remote = await fetchRemoteWorkspace();
      if (disposed || activeWriteCount > 0) return;
      const knownVersion = remoteVersionByWorkspace.get(workspaceId) ?? 0;
      if (remote.exists && remote.data && remote.version > knownVersion) {
        const revived = reviveStore(remote.data);
        remoteVersionByWorkspace.set(workspaceId, remote.version);
        memoryCache.set(workspaceId, revived);
        saveLocalMirror(workspaceId, revived);
        emitWorkspace(workspaceId, revived);
      }
    } catch {
      // Transient background polling failure is silently ignored
    } finally {
      refreshing = false;
    }
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void refreshFromCloud();
    }
  };
  const handleFocus = () => {
    void refreshFromCloud();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
  }
  const pollId =
    typeof window !== 'undefined'
      ? window.setInterval(() => {
          void refreshFromCloud();
        }, 25_000)
      : null;

  return () => {
    disposed = true;
    if (pollId !== null) window.clearInterval(pollId);
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    }
    const currentSet = listenersByWorkspace.get(workspaceId);
    if (currentSet) {
      currentSet.delete(callbacks);
      if (currentSet.size === 0) {
        listenersByWorkspace.delete(workspaceId);
      }
    }
  };
}

export interface ProductInput {
  sku: string;
  name: string;
  category: string;
  unit: string;
  unitsPerPack?: number;
  packUnit?: string;
  currentStock: number;
  minThreshold: number;
  purchasePrice: number;
  sellingPrice: number;
  supplierName: string;
  location: string;
}

export async function createProduct(
  workspaceId: string,
  uid: string,
  input: ProductInput
): Promise<string> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const productId = makeDocId('prod');
  const nowTs = makeTimestamp();
  const sku = cleanStr(input.sku, FIELD_LIMITS.sku) || `REF-${Date.now().toString().slice(-5)}`;
  const name = cleanStr(input.name, FIELD_LIMITS.productName) || 'Article';
  const category = cleanStr(input.category, FIELD_LIMITS.category) || 'Autre';
  const unit = cleanStr(input.unit, FIELD_LIMITS.unit) || 'Pièce';
  const unitsPerPack = Math.min(100000, Math.max(1, Math.round(cleanNum(input.unitsPerPack ?? 1, 1))));
  const packUnit = unitsPerPack > 1 ? cleanStr(input.packUnit || 'Boîte', FIELD_LIMITS.unit) : '';
  const currentStock = cleanNum(input.currentStock, 0);
  const minThreshold = cleanNum(input.minThreshold, 0);
  const purchasePrice = cleanPrice(input.purchasePrice, 0);
  const sellingPrice = cleanPrice(input.sellingPrice, 0);
  const supplierName = cleanStr(input.supplierName, FIELD_LIMITS.supplierName);
  const location = cleanStr(input.location, FIELD_LIMITS.location);

  const newProduct: Product = {
    id: productId,
    workspaceId,
    sku,
    name,
    category,
    unit,
    unitsPerPack,
    packUnit,
    currentStock,
    minThreshold,
    purchasePrice,
    sellingPrice,
    supplierName,
    location,
    createdBy: uid,
    createdAt: nowTs,
    updatedAt: nowTs,
  };

  const nextMovements = [...store.movements];
  if (currentStock > 0) {
    const today = getTodayIso();
    nextMovements.push({
      id: makeDocId('mov'),
      workspaceId,
      productId,
      productName: name,
      productSku: sku,
      productUnit: unit,
      type: 'IN',
      source: 'QUICK_ENTRY',
      quantity: currentStock,
      stockBefore: 0,
      stockAfter: currentStock,
      unitPrice: purchasePrice,
      totalAmount: cleanNum(currentStock * purchasePrice, 0),
      referenceId: '',
      referenceLabel: 'Stock initial',
      actorName: supplierName || 'Inventaire initial',
      notes: 'Création fiche article avec stock de départ',
      movementDate: today,
      monthKey: getMonthKey(today),
      createdBy: uid,
      createdAt: nowTs,
    });
  }

  await writeStore(workspaceId, {
    ...store,
    products: [...store.products, newProduct],
    movements: nextMovements,
  });

  return productId;
  });
}

export async function updateProduct(
  workspaceId: string,
  productId: string,
  input: ProductInput,
  uid = ''
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const existing = store.products.find((p) => p.id === productId);
  if (!existing) return;

  const unitsPerPack = Math.min(100000, Math.max(1, Math.round(cleanNum(input.unitsPerPack ?? 1, 1))));
  const packUnit = unitsPerPack > 1 ? cleanStr(input.packUnit || 'Boîte', FIELD_LIMITS.unit) : '';
  const nowTs = makeTimestamp();
  const nextSku = cleanStr(input.sku, FIELD_LIMITS.sku) || existing.sku || `REF-${Date.now().toString().slice(-5)}`;
  const nextName = cleanStr(input.name, FIELD_LIMITS.productName) || existing.name || 'Article';
  const nextUnit = cleanStr(input.unit, FIELD_LIMITS.unit) || 'Pièce';
  const nextStock = cleanNum(input.currentStock, 0);
  const nextPurchasePrice = cleanPrice(input.purchasePrice, 0);
  const delta = Math.round((nextStock - existing.currentStock) * 100) / 100;

  const nextMovements = [...store.movements];
  if (delta !== 0 && nextUnit === existing.unit) {
    const today = getTodayIso();
    const absQty = cleanNum(Math.abs(delta), 0);
    nextMovements.push({
      id: makeDocId('mov'),
      workspaceId,
      productId: existing.id,
      productName: nextName,
      productSku: nextSku,
      productUnit: nextUnit,
      type: delta > 0 ? 'IN' : 'OUT',
      source: 'INVENTORY_ADJUSTMENT',
      quantity: absQty,
      stockBefore: cleanNum(existing.currentStock, 0),
      stockAfter: nextStock,
      unitPrice: nextPurchasePrice,
      totalAmount: cleanNum(absQty * nextPurchasePrice, 0),
      referenceId: '',
      referenceLabel: 'Ajustement inventaire',
      actorName: 'Inventaire',
      notes: 'Correction manuelle du stock sur la fiche article',
      movementDate: today,
      monthKey: getMonthKey(today),
      createdBy: uid || existing.createdBy || '',
      createdAt: nowTs,
    });
  }

  await writeStore(workspaceId, {
    ...store,
    products: store.products.map((p) =>
      p.id === productId
        ? {
            ...p,
            sku: nextSku,
            name: nextName,
            category: cleanStr(input.category, FIELD_LIMITS.category) || 'Autre',
            unit: nextUnit,
            unitsPerPack,
            packUnit,
            currentStock: nextStock,
            minThreshold: cleanNum(input.minThreshold, 0),
            purchasePrice: nextPurchasePrice,
            sellingPrice: cleanPrice(input.sellingPrice, 0),
            supplierName: cleanStr(input.supplierName, FIELD_LIMITS.supplierName),
            location: cleanStr(input.location, FIELD_LIMITS.location),
            updatedAt: nowTs,
          }
        : p
    ),
    movements: nextMovements,
  });
  });
}

export async function deleteProduct(workspaceId: string, productId: string): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
    const store = getOrCreateStore(workspaceId);
    await writeStore(workspaceId, {
      ...store,
      products: store.products.filter((p) => p.id !== productId),
    });
  });
}

export interface QuickMovementInput {
  product: Product;
  type: 'IN' | 'OUT';
  quantity: number;
  actorName: string;
  referenceLabel: string;
  notes: string;
  movementDate: string;
}

export async function recordQuickMovement(
  workspaceId: string,
  uid: string,
  input: QuickMovementInput
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const qty = cleanNum(input.quantity, 0);
  if (qty <= 0) {
    throw new Error('La quantité doit être strictement supérieure à 0.');
  }

  const store = getOrCreateStore(workspaceId);
  const liveProd = store.products.find((p) => p.id === input.product.id) ?? input.product;
  const stockBefore = cleanNum(liveProd.currentStock, 0);
  const rawAfter =
    input.type === 'IN'
      ? Math.round((stockBefore + qty) * 100) / 100
      : Math.round((stockBefore - qty) * 100) / 100;

  if (rawAfter < 0) {
    throw new Error(
      `Stock insuffisant pour ${liveProd.name} (disponible : ${stockBefore} ${liveProd.unit}).`
    );
  }

  const stockAfter = cleanNum(rawAfter, 0);
  const unitPrice = cleanPrice(
    input.type === 'IN' ? liveProd.purchasePrice : liveProd.sellingPrice,
    0
  );
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.movementDate)
    ? input.movementDate
    : getTodayIso();
  const nowTs = makeTimestamp();

  const newMovement: StockMovement = {
    id: makeDocId('mov'),
    workspaceId,
    productId: liveProd.id,
    productName: cleanStr(liveProd.name, FIELD_LIMITS.productName) || 'Article',
    productSku: cleanStr(liveProd.sku, FIELD_LIMITS.sku) || 'REF',
    productUnit: cleanStr(liveProd.unit, FIELD_LIMITS.unit) || 'Pièce',
    type: input.type,
    source: input.type === 'IN' ? 'QUICK_ENTRY' : 'QUICK_EXIT',
    quantity: qty,
    stockBefore,
    stockAfter,
    unitPrice,
    totalAmount: cleanNum(qty * unitPrice, 0),
    referenceId: '',
    referenceLabel:
      cleanStr(input.referenceLabel, FIELD_LIMITS.referenceLabel) ||
      (input.type === 'IN' ? 'Entrée rapide' : 'Sortie rapide'),
    actorName: cleanStr(input.actorName, FIELD_LIMITS.actorName),
    notes: cleanStr(input.notes, FIELD_LIMITS.notes),
    movementDate: dateStr,
    monthKey: getMonthKey(dateStr),
    createdBy: uid,
    createdAt: nowTs,
  };

  await writeStore(workspaceId, {
    ...store,
    products: store.products.map((p) =>
      p.id === liveProd.id ? { ...p, currentStock: stockAfter, updatedAt: nowTs } : p
    ),
    movements: [...store.movements, newMovement],
  });
  });
}

export interface SupplierInvoiceDraftLineInput {
  existingProduct: Product | null;
  productName: string;
  sku?: string;
  category?: string;
  unit?: string;
  unitsPerPack?: number;
  packUnit?: string;
  minThreshold?: number;
  quantity: number;
  unitPrice: number;
}

export interface CreateSupplierInvoiceInput {
  invoiceNumber: string;
  supplierName: string;
  technicianName?: string;
  invoiceDate: string;
  status: 'VALIDATED' | 'PAID';
  notes: string;
  lines: SupplierInvoiceDraftLineInput[];
}

export async function createSupplierInvoice(
  workspaceId: string,
  uid: string,
  input: CreateSupplierInvoiceInput
): Promise<string> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  if (input.lines.length === 0 || input.lines.length > FIELD_LIMITS.maxInvoiceItems) {
    throw new Error('La facture doit contenir entre 1 et 50 lignes de produits.');
  }

  const store = getOrCreateStore(workspaceId);
  const invoiceId = makeDocId('finv');
  const invoiceNumber =
    cleanStr(input.invoiceNumber, FIELD_LIMITS.invoiceNumber) ||
    `FA-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
  const supplierName = cleanStr(input.supplierName, FIELD_LIMITS.supplierName);
  if (!supplierName) {
    throw new Error('Le nom du fournisseur est obligatoire.');
  }
  const technicianName = cleanStr(input.technicianName || '', FIELD_LIMITS.technicianName);
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate)
    ? input.invoiceDate
    : getTodayIso();
  const monthKey = getMonthKey(dateStr);

  const existingStockUpdates = new Map<
    string,
    { product: Product; addedQty: number; latestPrice: number }
  >();
  const newProductsByNameKey = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      category: string;
      unit: string;
      unitsPerPack: number;
      packUnit: string;
      minThreshold: number;
      addedQty: number;
      latestPrice: number;
    }
  >();

  const items: InvoiceLineItem[] = [];
  let totalQuantity = 0;
  let totalAmount = 0;

  for (let idx = 0; idx < input.lines.length; idx += 1) {
    const line = input.lines[idx];
    const qty = cleanNum(line.quantity, 0);
    const price = cleanPrice(line.unitPrice, 0);
    const rawName = cleanStr(line.productName, FIELD_LIMITS.productName);

    if (!rawName) {
      throw new Error(`Veuillez saisir le nom de l’article à la ligne ${idx + 1}.`);
    }
    if (qty <= 0) {
      throw new Error(`Quantité invalide pour "${rawName}".`);
    }

    const lineTotal = cleanNum(qty * price, 0);
    totalQuantity = cleanNum(totalQuantity + qty, 0);
    totalAmount = cleanNum(totalAmount + lineTotal, 0);

    if (line.existingProduct) {
      const prod =
        store.products.find((p) => p.id === line.existingProduct?.id) ?? line.existingProduct;
      items.push({
        productId: prod.id,
        productName: cleanStr(prod.name, FIELD_LIMITS.productName) || 'Article',
        sku: cleanStr(prod.sku, FIELD_LIMITS.sku) || 'REF',
        unit: cleanStr(prod.unit, FIELD_LIMITS.unit) || 'Pièce',
        quantity: qty,
        unitPrice: price,
        lineTotal,
      });

      const prev = existingStockUpdates.get(prod.id);
      if (prev) {
        prev.addedQty = cleanNum(prev.addedQty + qty, 0);
        prev.latestPrice = price;
      } else {
        existingStockUpdates.set(prod.id, {
          product: prod,
          addedQty: qty,
          latestPrice: price,
        });
      }
    } else {
      const nameKey = rawName.toLowerCase();
      let created = newProductsByNameKey.get(nameKey);
      if (created) {
        created.addedQty = cleanNum(created.addedQty + qty, 0);
        created.latestPrice = price;
      } else {
        const productId = makeDocId('prod');
        const usedSkus = new Set([
          ...store.products.map((p) => p.sku.toLowerCase()),
          ...Array.from(newProductsByNameKey.values()).map((p) => p.sku.toLowerCase()),
        ]);
        let generatedSku =
          cleanStr(line.sku || '', FIELD_LIMITS.sku) ||
          `ART-${Date.now().toString().slice(-4)}${idx + 1}`;
        let suffix = 1;
        while (usedSkus.has(generatedSku.toLowerCase())) {
          generatedSku = `ART-${Date.now().toString().slice(-4)}${idx + 1}-${suffix}`;
          suffix += 1;
        }
        const packSize = Math.min(100000, Math.max(1, Math.round(cleanNum(line.unitsPerPack ?? 1, 1))));
        created = {
          productId,
          sku: generatedSku,
          name: rawName,
          category: cleanStr(line.category || 'Autre', FIELD_LIMITS.category) || 'Autre',
          unit: cleanStr(line.unit || 'Pièce', FIELD_LIMITS.unit) || 'Pièce',
          unitsPerPack: packSize,
          packUnit: packSize > 1 ? cleanStr(line.packUnit || 'Boîte', FIELD_LIMITS.unit) : '',
          minThreshold: cleanNum(line.minThreshold ?? 5, 0),
          addedQty: qty,
          latestPrice: price,
        };
        newProductsByNameKey.set(nameKey, created);
      }

      items.push({
        productId: created.productId,
        productName: created.name,
        sku: created.sku,
        unit: created.unit,
        quantity: qty,
        unitPrice: price,
        lineTotal,
      });
    }
  }

  const nowTs = makeTimestamp();
  const runningStock = new Map<string, number>();

  const nextProducts = store.products.map((p) => {
    const agg = existingStockUpdates.get(p.id);
    if (!agg) return p;
    runningStock.set(p.id, p.currentStock);
    return {
      ...p,
      currentStock: cleanNum(p.currentStock + agg.addedQty, 0),
      purchasePrice: agg.latestPrice,
      updatedAt: nowTs,
    };
  });

  for (const created of newProductsByNameKey.values()) {
    nextProducts.push({
      id: created.productId,
      workspaceId,
      sku: created.sku,
      name: created.name,
      category: created.category,
      unit: created.unit,
      unitsPerPack: created.unitsPerPack,
      packUnit: created.packUnit,
      currentStock: created.addedQty,
      minThreshold: created.minThreshold,
      purchasePrice: created.latestPrice,
      sellingPrice: created.latestPrice,
      supplierName,
      location: '',
      createdBy: uid,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
    runningStock.set(created.productId, 0);
  }

  const movementNotes = cleanStr(
    [technicianName ? `Technicien : ${technicianName}` : '', cleanStr(input.notes, FIELD_LIMITS.notes)]
      .filter(Boolean)
      .join(' · '),
    FIELD_LIMITS.notes
  );

  const addedMovements: StockMovement[] = items.map((item) => {
    const before = runningStock.get(item.productId) ?? 0;
    const after = cleanNum(before + item.quantity, 0);
    runningStock.set(item.productId, after);
    return {
      id: makeDocId('mov'),
      workspaceId,
      productId: item.productId,
      productName: item.productName,
      productSku: item.sku,
      productUnit: item.unit,
      type: 'IN' as MovementType,
      source: 'SUPPLIER_INVOICE' as MovementSource,
      quantity: item.quantity,
      stockBefore: before,
      stockAfter: after,
      unitPrice: item.unitPrice,
      totalAmount: item.lineTotal,
      referenceId: invoiceId,
      referenceLabel: cleanStr(`Facture achat ${invoiceNumber}`, FIELD_LIMITS.referenceLabel),
      actorName: supplierName,
      notes: movementNotes,
      movementDate: dateStr,
      monthKey,
      createdBy: uid,
      createdAt: nowTs,
    };
  });

  const newInvoice: SupplierInvoice = {
    id: invoiceId,
    workspaceId,
    invoiceNumber,
    supplierName,
    ...(technicianName ? { technicianName } : {}),
    invoiceDate: dateStr,
    monthKey,
    status: input.status,
    itemsCount: items.length,
    totalQuantity,
    totalAmount,
    items,
    notes: cleanStr(input.notes, FIELD_LIMITS.notes),
    createdBy: uid,
    createdAt: nowTs,
    updatedAt: nowTs,
  };

  await writeStore(workspaceId, {
    ...store,
    products: nextProducts,
    movements: [...store.movements, ...addedMovements],
    supplierInvoices: [...store.supplierInvoices, newInvoice],
  });

  return invoiceId;
  });
}

export async function markSupplierInvoicePaid(
  workspaceId: string,
  invoiceId: string
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const nowTs = makeTimestamp();
  await writeStore(workspaceId, {
    ...store,
    supplierInvoices: store.supplierInvoices.map((inv) =>
      inv.id === invoiceId ? { ...inv, status: 'PAID', updatedAt: nowTs } : inv
    ),
  });
  });
}

export async function updateSupplierInvoice(
  workspaceId: string,
  uid: string,
  existingInvoice: SupplierInvoice,
  _products: Product[],
  linkedMovementIds: string[],
  input: CreateSupplierInvoiceInput
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  if (input.lines.length === 0 || input.lines.length > FIELD_LIMITS.maxInvoiceItems) {
    throw new Error('La facture doit contenir entre 1 et 50 lignes de produits.');
  }

  const store = getOrCreateStore(workspaceId);
  const liveInvoice =
    store.supplierInvoices.find((inv) => inv.id === existingInvoice.id) ?? existingInvoice;
  const invoiceNumber =
    cleanStr(input.invoiceNumber, FIELD_LIMITS.invoiceNumber) || liveInvoice.invoiceNumber;
  const supplierName = cleanStr(input.supplierName, FIELD_LIMITS.supplierName);
  if (!supplierName) {
    throw new Error('Le nom du fournisseur est obligatoire.');
  }
  const technicianName = cleanStr(input.technicianName || '', FIELD_LIMITS.technicianName);
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate)
    ? input.invoiceDate
    : liveInvoice.invoiceDate;
  const monthKey = getMonthKey(dateStr);

  const oldQtyByProduct = new Map<string, number>();
  for (const oldItem of liveInvoice.items) {
    oldQtyByProduct.set(
      oldItem.productId,
      cleanNum((oldQtyByProduct.get(oldItem.productId) ?? 0) + oldItem.quantity, 0)
    );
  }

  const existingStockUpdates = new Map<
    string,
    { product: Product; addedQty: number; latestPrice: number }
  >();
  const newProductsByNameKey = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      category: string;
      unit: string;
      unitsPerPack: number;
      packUnit: string;
      minThreshold: number;
      addedQty: number;
      latestPrice: number;
    }
  >();

  const items: InvoiceLineItem[] = [];
  let totalQuantity = 0;
  let totalAmount = 0;

  for (let idx = 0; idx < input.lines.length; idx += 1) {
    const line = input.lines[idx];
    const qty = cleanNum(line.quantity, 0);
    const price = cleanPrice(line.unitPrice, 0);
    const rawName = cleanStr(line.productName, FIELD_LIMITS.productName);

    if (!rawName) {
      throw new Error(`Veuillez saisir le nom de l’article à la ligne ${idx + 1}.`);
    }
    if (qty <= 0) {
      throw new Error(`Quantité invalide pour "${rawName}".`);
    }

    const lineTotal = cleanNum(qty * price, 0);
    totalQuantity = cleanNum(totalQuantity + qty, 0);
    totalAmount = cleanNum(totalAmount + lineTotal, 0);

    if (line.existingProduct) {
      const prod =
        store.products.find((p) => p.id === line.existingProduct?.id) ?? line.existingProduct;
      items.push({
        productId: prod.id,
        productName: cleanStr(prod.name, FIELD_LIMITS.productName) || 'Article',
        sku: cleanStr(prod.sku, FIELD_LIMITS.sku) || 'REF',
        unit: cleanStr(prod.unit, FIELD_LIMITS.unit) || 'Pièce',
        quantity: qty,
        unitPrice: price,
        lineTotal,
      });

      const prev = existingStockUpdates.get(prod.id);
      if (prev) {
        prev.addedQty = cleanNum(prev.addedQty + qty, 0);
        prev.latestPrice = price;
      } else {
        existingStockUpdates.set(prod.id, {
          product: prod,
          addedQty: qty,
          latestPrice: price,
        });
      }
    } else {
      const nameKey = rawName.toLowerCase();
      let created = newProductsByNameKey.get(nameKey);
      if (created) {
        created.addedQty = cleanNum(created.addedQty + qty, 0);
        created.latestPrice = price;
      } else {
        const productId = makeDocId('prod');
        const usedSkus = new Set([
          ...store.products.map((p) => p.sku.toLowerCase()),
          ...Array.from(newProductsByNameKey.values()).map((p) => p.sku.toLowerCase()),
        ]);
        let generatedSku =
          cleanStr(line.sku || '', FIELD_LIMITS.sku) ||
          `ART-${Date.now().toString().slice(-4)}${idx + 1}`;
        let suffix = 1;
        while (usedSkus.has(generatedSku.toLowerCase())) {
          generatedSku = `ART-${Date.now().toString().slice(-4)}${idx + 1}-${suffix}`;
          suffix += 1;
        }
        const packSize = Math.min(100000, Math.max(1, Math.round(cleanNum(line.unitsPerPack ?? 1, 1))));
        created = {
          productId,
          sku: generatedSku,
          name: rawName,
          category: cleanStr(line.category || 'Autre', FIELD_LIMITS.category) || 'Autre',
          unit: cleanStr(line.unit || 'Pièce', FIELD_LIMITS.unit) || 'Pièce',
          unitsPerPack: packSize,
          packUnit: packSize > 1 ? cleanStr(line.packUnit || 'Boîte', FIELD_LIMITS.unit) : '',
          minThreshold: cleanNum(line.minThreshold ?? 5, 0),
          addedQty: qty,
          latestPrice: price,
        };
        newProductsByNameKey.set(nameKey, created);
      }

      items.push({
        productId: created.productId,
        productName: created.name,
        sku: created.sku,
        unit: created.unit,
        quantity: qty,
        unitPrice: price,
        lineTotal,
      });
    }
  }

  const nowTs = makeTimestamp();
  const runningStock = new Map<string, number>();

  const nextProducts = store.products.map((prod) => {
    const agg = existingStockUpdates.get(prod.id);
    const oldQty = oldQtyByProduct.get(prod.id) ?? 0;
    if (!agg && oldQty === 0) return prod;
    const newQty = agg?.addedQty ?? 0;
    const baseBeforeInvoice = cleanNum(Math.max(0, prod.currentStock - oldQty), 0);
    const reconciledStock = cleanNum(Math.max(0, prod.currentStock - oldQty + newQty), 0);
    runningStock.set(prod.id, baseBeforeInvoice);
    return {
      ...prod,
      currentStock: reconciledStock,
      ...(agg ? { purchasePrice: agg.latestPrice } : {}),
      updatedAt: nowTs,
    };
  });

  for (const created of newProductsByNameKey.values()) {
    nextProducts.push({
      id: created.productId,
      workspaceId,
      sku: created.sku,
      name: created.name,
      category: created.category,
      unit: created.unit,
      unitsPerPack: created.unitsPerPack,
      packUnit: created.packUnit,
      currentStock: created.addedQty,
      minThreshold: created.minThreshold,
      purchasePrice: created.latestPrice,
      sellingPrice: created.latestPrice,
      supplierName,
      location: '',
      createdBy: uid,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
    runningStock.set(created.productId, 0);
  }

  const removeSet = new Set(linkedMovementIds);
  const keptMovements = store.movements.filter(
    (m) => !removeSet.has(m.id) && m.referenceId !== existingInvoice.id
  );

  const movementNotes = cleanStr(
    [technicianName ? `Technicien : ${technicianName}` : '', cleanStr(input.notes, FIELD_LIMITS.notes)]
      .filter(Boolean)
      .join(' · '),
    FIELD_LIMITS.notes
  );

  const freshMovements: StockMovement[] = items.map((item) => {
    const before = runningStock.get(item.productId) ?? 0;
    const after = cleanNum(before + item.quantity, 0);
    runningStock.set(item.productId, after);
    return {
      id: makeDocId('mov'),
      workspaceId,
      productId: item.productId,
      productName: item.productName,
      productSku: item.sku,
      productUnit: item.unit,
      type: 'IN' as MovementType,
      source: 'SUPPLIER_INVOICE' as MovementSource,
      quantity: item.quantity,
      stockBefore: before,
      stockAfter: after,
      unitPrice: item.unitPrice,
      totalAmount: item.lineTotal,
      referenceId: existingInvoice.id,
      referenceLabel: cleanStr(`Facture achat ${invoiceNumber}`, FIELD_LIMITS.referenceLabel),
      actorName: supplierName,
      notes: movementNotes,
      movementDate: dateStr,
      monthKey,
      createdBy: uid,
      createdAt: nowTs,
    };
  });

  await writeStore(workspaceId, {
    ...store,
    products: nextProducts,
    movements: [...keptMovements, ...freshMovements],
    supplierInvoices: store.supplierInvoices.map((inv) =>
      inv.id === liveInvoice.id
        ? {
            ...inv,
            invoiceNumber,
            supplierName,
            ...(technicianName ? { technicianName } : { technicianName: undefined }),
            invoiceDate: dateStr,
            monthKey,
            status: input.status,
            itemsCount: items.length,
            totalQuantity,
            totalAmount,
            items,
            notes: cleanStr(input.notes, FIELD_LIMITS.notes),
            updatedAt: nowTs,
          }
        : inv
    ),
  });
  });
}

export async function deleteSupplierInvoice(
  workspaceId: string,
  invoice: SupplierInvoice,
  _products: Product[],
  linkedMovementIds: string[]
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const liveInvoice = store.supplierInvoices.find((inv) => inv.id === invoice.id);
  if (!liveInvoice) return;

  const qtyToDeduct = new Map<string, number>();

  for (const item of liveInvoice.items) {
    qtyToDeduct.set(
      item.productId,
      cleanNum((qtyToDeduct.get(item.productId) ?? 0) + item.quantity, 0)
    );
  }

  const nowTs = makeTimestamp();
  const removeSet = new Set(linkedMovementIds);

  await writeStore(workspaceId, {
    ...store,
    products: store.products.map((prod) => {
      const qty = qtyToDeduct.get(prod.id);
      if (!qty) return prod;
      return {
        ...prod,
        currentStock: cleanNum(Math.max(0, prod.currentStock - qty), 0),
        updatedAt: nowTs,
      };
    }),
    movements: store.movements.filter(
      (m) => !removeSet.has(m.id) && m.referenceId !== liveInvoice.id
    ),
    supplierInvoices: store.supplierInvoices.filter((inv) => inv.id !== liveInvoice.id),
  });
  });
}

export interface CreateTechnicianInvoiceInput {
  invoiceNumber: string;
  technicianName: string;
  technicianCode: string;
  srCode?: string;
  siteOrProject: string;
  invoiceDate: string;
  status: 'BILLED' | 'PAID';
  notes: string;
  lines: {
    product: Product;
    quantity: number;
    unitPrice: number;
  }[];
}

export async function createTechnicianInvoice(
  workspaceId: string,
  uid: string,
  input: CreateTechnicianInvoiceInput
): Promise<string> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  if (input.lines.length === 0 || input.lines.length > FIELD_LIMITS.maxInvoiceItems) {
    throw new Error('La facture technicien doit contenir entre 1 et 50 lignes.');
  }

  const store = getOrCreateStore(workspaceId);
  const invoiceId = makeDocId('tinv');
  const invoiceNumber =
    cleanStr(input.invoiceNumber, FIELD_LIMITS.invoiceNumber) ||
    `FT-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
  const technicianName = cleanStr(input.technicianName, FIELD_LIMITS.technicianName);
  if (!technicianName) {
    throw new Error('Le nom du technicien est obligatoire.');
  }
  const technicianCode = cleanStr(input.technicianCode, FIELD_LIMITS.technicianCode);
  const srCode = cleanStr(input.srCode || '', FIELD_LIMITS.srCode);
  const siteOrProject = cleanStr(input.siteOrProject, FIELD_LIMITS.siteOrProject);
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate)
    ? input.invoiceDate
    : getTodayIso();
  const monthKey = getMonthKey(dateStr);

  const stockDeductions = new Map<string, { product: Product; deductQty: number }>();
  const items: InvoiceLineItem[] = [];
  let totalQuantity = 0;
  let totalAmount = 0;

  for (const line of input.lines) {
    const prod = store.products.find((p) => p.id === line.product.id) ?? line.product;
    const qty = cleanNum(line.quantity, 0);
    const price = cleanPrice(line.unitPrice, 0);
    if (qty <= 0) {
      throw new Error(`Quantité invalide pour ${prod.name}.`);
    }
    const prev = stockDeductions.get(prod.id);
    const nextDeduct = cleanNum((prev?.deductQty ?? 0) + qty, 0);
    const availableStock = cleanNum(prod.currentStock, 0);
    if (nextDeduct > availableStock) {
      throw new Error(
        `Stock insuffisant pour "${prod.name}" : demandé ${nextDeduct} ${prod.unit}, disponible ${availableStock} ${prod.unit}.`
      );
    }
    stockDeductions.set(prod.id, { product: prod, deductQty: nextDeduct });

    const lineTotal = cleanNum(qty * price, 0);
    totalQuantity = cleanNum(totalQuantity + qty, 0);
    totalAmount = cleanNum(totalAmount + lineTotal, 0);

    items.push({
      productId: prod.id,
      productName: cleanStr(prod.name, FIELD_LIMITS.productName) || 'Article',
      sku: cleanStr(prod.sku, FIELD_LIMITS.sku) || 'REF',
      unit: cleanStr(prod.unit, FIELD_LIMITS.unit) || 'Pièce',
      quantity: qty,
      unitPrice: price,
      lineTotal,
    });
  }

  const nowTs = makeTimestamp();
  const runningStock = new Map<string, number>();

  const nextProducts = store.products.map((prod) => {
    const agg = stockDeductions.get(prod.id);
    if (!agg) return prod;
    runningStock.set(prod.id, prod.currentStock);
    return {
      ...prod,
      currentStock: cleanNum(Math.max(0, prod.currentStock - agg.deductQty), 0),
      updatedAt: nowTs,
    };
  });

  const movNotes = cleanStr(
    [
      srCode ? `SR : ${srCode}` : '',
      siteOrProject ? `Chantier : ${siteOrProject}` : '',
      input.notes,
    ]
      .filter(Boolean)
      .join(' — '),
    FIELD_LIMITS.notes
  );

  const addedMovements: StockMovement[] = items.map((item) => {
    const before = runningStock.get(item.productId) ?? 0;
    const after = cleanNum(Math.max(0, before - item.quantity), 0);
    runningStock.set(item.productId, after);
    return {
      id: makeDocId('mov'),
      workspaceId,
      productId: item.productId,
      productName: item.productName,
      productSku: item.sku,
      productUnit: item.unit,
      type: 'OUT' as MovementType,
      source: 'TECHNICIAN_INVOICE' as MovementSource,
      quantity: item.quantity,
      stockBefore: before,
      stockAfter: after,
      unitPrice: item.unitPrice,
      totalAmount: item.lineTotal,
      referenceId: invoiceId,
      referenceLabel: cleanStr(`Facture tech. ${invoiceNumber}`, FIELD_LIMITS.referenceLabel),
      actorName: technicianName,
      notes: movNotes,
      movementDate: dateStr,
      monthKey,
      createdBy: uid,
      createdAt: nowTs,
    };
  });

  const newInvoice: TechnicianInvoice = {
    id: invoiceId,
    workspaceId,
    invoiceNumber,
    technicianName,
    technicianCode,
    srCode,
    siteOrProject,
    invoiceDate: dateStr,
    monthKey,
    status: input.status,
    itemsCount: items.length,
    totalQuantity,
    totalAmount,
    items,
    notes: cleanStr(input.notes, FIELD_LIMITS.notes),
    createdBy: uid,
    createdAt: nowTs,
    updatedAt: nowTs,
  };

  await writeStore(workspaceId, {
    ...store,
    products: nextProducts,
    movements: [...store.movements, ...addedMovements],
    technicianInvoices: [...store.technicianInvoices, newInvoice],
  });

  return invoiceId;
  });
}

export async function markTechnicianInvoicePaid(
  workspaceId: string,
  invoiceId: string
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const nowTs = makeTimestamp();
  await writeStore(workspaceId, {
    ...store,
    technicianInvoices: store.technicianInvoices.map((inv) =>
      inv.id === invoiceId ? { ...inv, status: 'PAID', updatedAt: nowTs } : inv
    ),
  });
  });
}

export async function updateTechnicianInvoice(
  workspaceId: string,
  uid: string,
  existingInvoice: TechnicianInvoice,
  _products: Product[],
  linkedMovementIds: string[],
  input: CreateTechnicianInvoiceInput
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  if (input.lines.length === 0 || input.lines.length > FIELD_LIMITS.maxInvoiceItems) {
    throw new Error('La facture technicien doit contenir entre 1 et 50 lignes.');
  }

  const store = getOrCreateStore(workspaceId);
  const liveInvoice =
    store.technicianInvoices.find((inv) => inv.id === existingInvoice.id) ?? existingInvoice;
  const invoiceNumber =
    cleanStr(input.invoiceNumber, FIELD_LIMITS.invoiceNumber) || liveInvoice.invoiceNumber;
  const technicianName = cleanStr(input.technicianName, FIELD_LIMITS.technicianName);
  if (!technicianName) {
    throw new Error('Le nom du technicien est obligatoire.');
  }
  const technicianCode = cleanStr(input.technicianCode, FIELD_LIMITS.technicianCode);
  const srCode = cleanStr(input.srCode || '', FIELD_LIMITS.srCode);
  const siteOrProject = cleanStr(input.siteOrProject, FIELD_LIMITS.siteOrProject);
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate)
    ? input.invoiceDate
    : liveInvoice.invoiceDate;
  const monthKey = getMonthKey(dateStr);

  const oldQtyByProduct = new Map<string, number>();
  for (const oldItem of liveInvoice.items) {
    oldQtyByProduct.set(
      oldItem.productId,
      cleanNum((oldQtyByProduct.get(oldItem.productId) ?? 0) + oldItem.quantity, 0)
    );
  }

  const newQtyByProduct = new Map<string, { product: Product; qty: number }>();
  const items: InvoiceLineItem[] = [];
  let totalQuantity = 0;
  let totalAmount = 0;

  for (const line of input.lines) {
    const prod = store.products.find((p) => p.id === line.product.id) ?? line.product;
    const qty = cleanNum(line.quantity, 0);
    const price = cleanPrice(line.unitPrice, 0);
    if (qty <= 0) {
      throw new Error(`Quantité invalide pour ${prod.name}.`);
    }

    const prev = newQtyByProduct.get(prod.id);
    const nextQty = cleanNum((prev?.qty ?? 0) + qty, 0);
    const effectiveAvailable = cleanNum(
      prod.currentStock + (oldQtyByProduct.get(prod.id) ?? 0),
      0
    );

    if (nextQty > effectiveAvailable) {
      throw new Error(
        `Stock insuffisant pour "${prod.name}" : demandé ${nextQty} ${prod.unit}, disponible ${effectiveAvailable} ${prod.unit}.`
      );
    }

    newQtyByProduct.set(prod.id, { product: prod, qty: nextQty });

    const lineTotal = cleanNum(qty * price, 0);
    totalQuantity = cleanNum(totalQuantity + qty, 0);
    totalAmount = cleanNum(totalAmount + lineTotal, 0);

    items.push({
      productId: prod.id,
      productName: cleanStr(prod.name, FIELD_LIMITS.productName) || 'Article',
      sku: cleanStr(prod.sku, FIELD_LIMITS.sku) || 'REF',
      unit: cleanStr(prod.unit, FIELD_LIMITS.unit) || 'Pièce',
      quantity: qty,
      unitPrice: price,
      lineTotal,
    });
  }

  const nowTs = makeTimestamp();
  const runningStock = new Map<string, number>();

  const nextProducts = store.products.map((prod) => {
    const oldQty = oldQtyByProduct.get(prod.id) ?? 0;
    const newQty = newQtyByProduct.get(prod.id)?.qty ?? 0;
    if (oldQty === 0 && newQty === 0) return prod;
    const restoredBase = cleanNum(prod.currentStock + oldQty, 0);
    const reconciledStock = cleanNum(Math.max(0, restoredBase - newQty), 0);
    runningStock.set(prod.id, restoredBase);
    return {
      ...prod,
      currentStock: reconciledStock,
      updatedAt: nowTs,
    };
  });

  const removeSet = new Set(linkedMovementIds);
  const keptMovements = store.movements.filter(
    (m) => !removeSet.has(m.id) && m.referenceId !== existingInvoice.id
  );

  const movNotes = cleanStr(
    [
      srCode ? `SR : ${srCode}` : '',
      siteOrProject ? `Chantier : ${siteOrProject}` : '',
      input.notes,
    ]
      .filter(Boolean)
      .join(' — '),
    FIELD_LIMITS.notes
  );

  const freshMovements: StockMovement[] = items.map((item) => {
    const before = runningStock.get(item.productId) ?? 0;
    const after = cleanNum(Math.max(0, before - item.quantity), 0);
    runningStock.set(item.productId, after);
    return {
      id: makeDocId('mov'),
      workspaceId,
      productId: item.productId,
      productName: item.productName,
      productSku: item.sku,
      productUnit: item.unit,
      type: 'OUT' as MovementType,
      source: 'TECHNICIAN_INVOICE' as MovementSource,
      quantity: item.quantity,
      stockBefore: before,
      stockAfter: after,
      unitPrice: item.unitPrice,
      totalAmount: item.lineTotal,
      referenceId: existingInvoice.id,
      referenceLabel: cleanStr(`Facture tech. ${invoiceNumber}`, FIELD_LIMITS.referenceLabel),
      actorName: technicianName,
      notes: movNotes,
      movementDate: dateStr,
      monthKey,
      createdBy: uid,
      createdAt: nowTs,
    };
  });

  await writeStore(workspaceId, {
    ...store,
    products: nextProducts,
    movements: [...keptMovements, ...freshMovements],
    technicianInvoices: store.technicianInvoices.map((inv) =>
      inv.id === existingInvoice.id
        ? {
            ...inv,
            invoiceNumber,
            technicianName,
            technicianCode,
            srCode,
            siteOrProject,
            invoiceDate: dateStr,
            monthKey,
            status: input.status,
            itemsCount: items.length,
            totalQuantity,
            totalAmount,
            items,
            notes: cleanStr(input.notes, FIELD_LIMITS.notes),
            updatedAt: nowTs,
          }
        : inv
    ),
  });
  });
}

export async function deleteTechnicianInvoice(
  workspaceId: string,
  invoice: TechnicianInvoice,
  _products: Product[],
  linkedMovementIds: string[]
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const liveInvoice = store.technicianInvoices.find((inv) => inv.id === invoice.id);
  if (!liveInvoice) return;

  const qtyToRestore = new Map<string, number>();

  for (const item of liveInvoice.items) {
    qtyToRestore.set(
      item.productId,
      cleanNum((qtyToRestore.get(item.productId) ?? 0) + item.quantity, 0)
    );
  }

  const nowTs = makeTimestamp();
  const removeSet = new Set(linkedMovementIds);

  await writeStore(workspaceId, {
    ...store,
    products: store.products.map((prod) => {
      const qty = qtyToRestore.get(prod.id);
      if (!qty) return prod;
      return {
        ...prod,
        currentStock: cleanNum(prod.currentStock + qty, 0),
        updatedAt: nowTs,
      };
    }),
    movements: store.movements.filter(
      (m) => !removeSet.has(m.id) && m.referenceId !== liveInvoice.id
    ),
    technicianInvoices: store.technicianInvoices.filter((inv) => inv.id !== liveInvoice.id),
  });
  });
}

export async function createTechnician(
  workspaceId: string,
  uid: string,
  input: { name: string; code: string; specialty: string }
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const cleanName = cleanStr(input.name, FIELD_LIMITS.technicianName);
  if (!cleanName) {
    throw new Error('Le nom du technicien est obligatoire.');
  }
  const store = getOrCreateStore(workspaceId);
  const nowTs = makeTimestamp();

  await writeStore(workspaceId, {
    ...store,
    technicians: [
      ...store.technicians,
      {
        id: makeDocId('tech'),
        workspaceId,
        name: cleanName,
        code: cleanStr(input.code, FIELD_LIMITS.technicianCode),
        specialty: cleanStr(input.specialty, FIELD_LIMITS.specialty),
        active: true,
        createdBy: uid,
        createdAt: nowTs,
        updatedAt: nowTs,
      },
    ],
  });
  });
}

export async function deleteTechnician(workspaceId: string, id: string): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  await writeStore(workspaceId, {
    ...store,
    technicians: store.technicians.filter((t) => t.id !== id),
  });
  });
}

export async function createSupplier(
  workspaceId: string,
  uid: string,
  input: { name: string; category: string; city: string }
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const cleanName = cleanStr(input.name, FIELD_LIMITS.supplierName);
  if (!cleanName) {
    throw new Error('Le nom du fournisseur est obligatoire.');
  }
  const store = getOrCreateStore(workspaceId);
  const nowTs = makeTimestamp();

  await writeStore(workspaceId, {
    ...store,
    suppliers: [
      ...store.suppliers,
      {
        id: makeDocId('sup'),
        workspaceId,
        name: cleanName,
        category: cleanStr(input.category, FIELD_LIMITS.category) || 'Autre',
        city: cleanStr(input.city, FIELD_LIMITS.city),
        active: true,
        createdBy: uid,
        createdAt: nowTs,
        updatedAt: nowTs,
      },
    ],
  });
  });
}

export async function deleteSupplier(workspaceId: string, id: string): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  await writeStore(workspaceId, {
    ...store,
    suppliers: store.suppliers.filter((s) => s.id !== id),
  });
  });
}

export async function deleteMovement(workspaceId: string, movementId: string): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  await writeStore(workspaceId, {
    ...store,
    movements: store.movements.filter((m) => m.id !== movementId),
  });
  });
}

export async function deleteMovementsBatch(
  workspaceId: string,
  movementIds: string[]
): Promise<void> {
  if (movementIds.length === 0) return;
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const removeSet = new Set(movementIds);
  await writeStore(workspaceId, {
    ...store,
    movements: store.movements.filter((m) => !removeSet.has(m.id)),
  });
  });
}

export function isDemoMovement(m: StockMovement): boolean {
  return m.referenceLabel === 'Initialisation catalogue' && m.notes === 'Stock de départ';
}

export async function createEquipment(
  workspaceId: string,
  uid: string,
  input: {
    code: string;
    name: string;
    category: string;
    serialNumber: string;
    location: string;
    condition: EquipmentCondition;
    totalQuantity: number;
    notes: string;
  }
): Promise<string> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const equipmentId = makeDocId('eq');
  const nowTs = makeTimestamp();
  const totalQty = Math.min(10000, Math.max(1, Math.round(cleanNum(input.totalQuantity, 1))));
  const cleanCode =
    cleanStr(input.code, FIELD_LIMITS.sku).toUpperCase() ||
    `EQ-${Date.now().toString(36).slice(-4).toUpperCase()}`;

  await writeStore(workspaceId, {
    ...store,
    equipments: [
      ...store.equipments,
      {
        id: equipmentId,
        workspaceId,
        code: cleanCode,
        name: cleanStr(input.name, FIELD_LIMITS.productName) || 'Équipement',
        category: cleanStr(input.category, FIELD_LIMITS.category) || 'Autre',
        serialNumber: cleanStr(input.serialNumber, FIELD_LIMITS.serialNumber),
        location: cleanStr(input.location, FIELD_LIMITS.location),
        condition: input.condition,
        totalQuantity: totalQty,
        availableQuantity: totalQty,
        notes: cleanStr(input.notes, FIELD_LIMITS.notes),
        createdBy: uid,
        createdAt: nowTs,
        updatedAt: nowTs,
      },
    ],
  });

  return equipmentId;
  });
}

export async function updateEquipment(
  workspaceId: string,
  existingEq: Equipment,
  input: {
    code: string;
    name: string;
    category: string;
    serialNumber: string;
    location: string;
    condition: EquipmentCondition;
    totalQuantity: number;
    notes: string;
  }
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const liveEq = store.equipments.find((e) => e.id === existingEq.id) ?? existingEq;
  const checkedOutCount = Math.max(0, liveEq.totalQuantity - liveEq.availableQuantity);
  const nextTotal = Math.min(
    10000,
    Math.max(Math.max(1, checkedOutCount), Math.round(cleanNum(input.totalQuantity, 1)))
  );
  const nextAvailable = Math.max(0, Math.min(nextTotal, nextTotal - checkedOutCount));
  const nowTs = makeTimestamp();

  await writeStore(workspaceId, {
    ...store,
    equipments: store.equipments.map((e) =>
      e.id === liveEq.id
        ? {
            ...e,
            code: cleanStr(input.code, FIELD_LIMITS.sku).toUpperCase() || liveEq.code,
            name: cleanStr(input.name, FIELD_LIMITS.productName) || liveEq.name,
            category: cleanStr(input.category, FIELD_LIMITS.category) || liveEq.category,
            serialNumber: cleanStr(input.serialNumber, FIELD_LIMITS.serialNumber),
            location: cleanStr(input.location, FIELD_LIMITS.location),
            condition: input.condition,
            totalQuantity: nextTotal,
            availableQuantity: nextAvailable,
            notes: cleanStr(input.notes, FIELD_LIMITS.notes),
            updatedAt: nowTs,
          }
        : e
    ),
  });
  });
}

export async function deleteEquipment(
  workspaceId: string,
  equipmentId: string
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const hasActiveLoan = store.equipmentLoans.some(
    (l) => l.equipmentId === equipmentId && l.status === 'OUT'
  );
  if (hasActiveLoan) {
    throw new Error('Impossible de supprimer cet équipement tant qu’un prêt est encore en cours.');
  }
  await writeStore(workspaceId, {
    ...store,
    equipments: store.equipments.filter((e) => e.id !== equipmentId),
  });
  });
}

export async function checkoutEquipment(
  workspaceId: string,
  uid: string,
  equipment: Equipment,
  input: {
    technicianName: string;
    technicianCode: string;
    quantity: number;
    taskOrVehicle: string;
    checkoutDate: string;
    notes: string;
  }
): Promise<string> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const liveEq = store.equipments.find((e) => e.id === equipment.id) ?? equipment;
  const qty = Math.max(1, Math.round(cleanNum(input.quantity, 1)));
  if (qty > liveEq.availableQuantity) {
    throw new Error('Quantité indisponible pour cet équipement.');
  }

  const loanId = makeDocId('loan');
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.checkoutDate)
    ? input.checkoutDate
    : getTodayIso();
  const nextAvailable = Math.max(0, liveEq.availableQuantity - qty);
  const nowTs = makeTimestamp();

  await writeStore(workspaceId, {
    ...store,
    equipments: store.equipments.map((e) =>
      e.id === liveEq.id ? { ...e, availableQuantity: nextAvailable, updatedAt: nowTs } : e
    ),
    equipmentLoans: [
      ...store.equipmentLoans,
      {
        id: loanId,
        workspaceId,
        equipmentId: liveEq.id,
        equipmentCode: cleanStr(liveEq.code, FIELD_LIMITS.sku) || 'EQ',
        equipmentName: cleanStr(liveEq.name, FIELD_LIMITS.productName) || 'Équipement',
        technicianName: cleanStr(input.technicianName, FIELD_LIMITS.technicianName) || 'Technicien',
        technicianCode: cleanStr(input.technicianCode, FIELD_LIMITS.technicianCode),
        quantity: qty,
        taskOrVehicle: cleanStr(input.taskOrVehicle, FIELD_LIMITS.taskOrVehicle),
        status: 'OUT',
        checkoutDate: dateStr,
        checkoutCondition: liveEq.condition,
        returnDate: '',
        returnCondition: '',
        notes: cleanStr(input.notes, FIELD_LIMITS.notes),
        createdBy: uid,
        createdAt: nowTs,
        updatedAt: nowTs,
      },
    ],
  });

  return loanId;
  });
}

export async function returnEquipmentLoan(
  workspaceId: string,
  loan: EquipmentLoan,
  equipment: Equipment | undefined,
  input: {
    returnDate: string;
    returnCondition: EquipmentCondition;
    notes: string;
  }
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const liveLoan = store.equipmentLoans.find((l) => l.id === loan.id);
  if (!liveLoan || liveLoan.status === 'RETURNED') return;

  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.returnDate)
    ? input.returnDate
    : getTodayIso();
  const nowTs = makeTimestamp();

  const liveEq = equipment
    ? store.equipments.find((e) => e.id === equipment.id) ?? equipment
    : store.equipments.find((e) => e.id === liveLoan.equipmentId);

  await writeStore(workspaceId, {
    ...store,
    equipmentLoans: store.equipmentLoans.map((l) =>
      l.id === liveLoan.id
        ? {
            ...l,
            status: 'RETURNED',
            returnDate: dateStr,
            returnCondition: input.returnCondition,
            notes: cleanStr(input.notes || liveLoan.notes, FIELD_LIMITS.notes),
            updatedAt: nowTs,
          }
        : l
    ),
    equipments: liveEq
      ? store.equipments.map((e) =>
          e.id === liveEq.id
            ? {
                ...e,
                availableQuantity: Math.min(liveEq.totalQuantity, liveEq.availableQuantity + liveLoan.quantity),
                condition: input.returnCondition,
                updatedAt: nowTs,
              }
            : e
        )
      : store.equipments,
  });
  });
}

export async function deleteEquipmentLoan(
  workspaceId: string,
  loanId: string
): Promise<void> {
  return enqueueWorkspaceMutation(workspaceId, async () => {
  const store = getOrCreateStore(workspaceId);
  const targetLoan = store.equipmentLoans.find((l) => l.id === loanId);
  if (!targetLoan) return;

  const nowTs = makeTimestamp();
  const nextEquipments =
    targetLoan.status === 'OUT'
      ? store.equipments.map((e) =>
          e.id === targetLoan.equipmentId
            ? {
                ...e,
                availableQuantity: Math.min(e.totalQuantity, e.availableQuantity + targetLoan.quantity),
                updatedAt: nowTs,
              }
            : e
        )
      : store.equipments;

  await writeStore(workspaceId, {
    ...store,
    equipments: nextEquipments,
    equipmentLoans: store.equipmentLoans.filter((l) => l.id !== loanId),
  });
  });
}
