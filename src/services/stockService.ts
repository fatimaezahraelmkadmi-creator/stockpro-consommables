import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  FIELD_LIMITS,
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

function cleanStr(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

function cleanNum(value: number, min = 0): number {
  const n = Number.isFinite(value) ? value : 0;
  return Math.max(min, Math.round(n * 100) / 100);
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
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

/**
 * Ensures the authenticated Firebase user is registered as a verified member of the workspace.
 * Works identically on Device 1 (first-time creation) and Device N (cross-device join via vaultProof).
 */
export async function ensureWorkspaceAccess(
  workspaceId: string,
  accountLabel: string,
  vaultProof: string,
  uid: string
): Promise<Workspace> {
  const memberPath = `workspaces/${workspaceId}/members/${uid}`;
  const workspacePath = `workspaces/${workspaceId}`;
  const memberRef = doc(db, 'workspaces', workspaceId, 'members', uid);
  const workspaceRef = doc(db, 'workspaces', workspaceId);

  let isAlreadyMember = false;
  try {
    const memberSnap = await getDoc(memberRef);
    isAlreadyMember = memberSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, memberPath);
  }

  if (!isAlreadyMember) {
    // First try joining an existing workspace (cross-device scenario)
    try {
      await setDoc(memberRef, {
        workspaceId,
        uid,
        role: 'member',
        vaultProof,
        joinedAt: serverTimestamp(),
      });
    } catch {
      // Workspace does not exist yet -> create workspace + owner membership atomically
      try {
        const batch = writeBatch(db);
        batch.set(workspaceRef, {
          workspaceId,
          accountLabel: cleanStr(accountLabel, 80),
          ownerUid: uid,
          vaultProofHash: vaultProof,
          currency: 'MAD',
          companyName: `Espace ${cleanStr(accountLabel, 60)} — Consommables`,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(memberRef, {
          workspaceId,
          uid,
          role: 'owner',
          vaultProof,
          joinedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (batchErr) {
        handleFirestoreError(batchErr, OperationType.CREATE, workspacePath);
      }
    }
  }

  try {
    const wsSnap = await getDoc(workspaceRef);
    if (!wsSnap.exists()) {
      throw new Error('Espace de travail introuvable après synchronisation.');
    }
    return { id: wsSnap.id, ...(wsSnap.data() as Omit<Workspace, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, workspacePath);
  }
}

export async function updateWorkspaceSettings(
  workspaceId: string,
  updates: { companyName: string; currency: CurrencyCode }
): Promise<void> {
  const path = `workspaces/${workspaceId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      companyName: cleanStr(updates.companyName, FIELD_LIMITS.companyName) || 'StockPro',
      currency: updates.currency,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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
  const unsubs: Unsubscribe[] = [];

  const safeError = (op: OperationType, path: string) => (err: unknown) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      callbacks.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  unsubs.push(
    onSnapshot(
      doc(db, 'workspaces', workspaceId),
      (snap) => {
        if (snap.exists()) {
          callbacks.onWorkspace({ id: snap.id, ...(snap.data() as Omit<Workspace, 'id'>) });
        }
      },
      safeError(OperationType.GET, `workspaces/${workspaceId}`)
    )
  );

  const productsPath = `workspaces/${workspaceId}/products`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, productsPath),
        where('workspaceId', '==', workspaceId),
        limit(300)
      ),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        callbacks.onProducts(rows);
      },
      safeError(OperationType.LIST, productsPath)
    )
  );

  const movementsPath = `workspaces/${workspaceId}/movements`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, movementsPath),
        where('workspaceId', '==', workspaceId),
        limit(400)
      ),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StockMovement, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
            const tb = b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
            if (tb !== ta) return tb - ta;
            return b.movementDate.localeCompare(a.movementDate);
          });
        callbacks.onMovements(rows);
      },
      safeError(OperationType.LIST, movementsPath)
    )
  );

  const supplierInvPath = `workspaces/${workspaceId}/supplierInvoices`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, supplierInvPath),
        where('workspaceId', '==', workspaceId),
        limit(200)
      ),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SupplierInvoice, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
            const tb = b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
            if (tb !== ta) return tb - ta;
            return b.invoiceDate.localeCompare(a.invoiceDate);
          });
        callbacks.onSupplierInvoices(rows);
      },
      safeError(OperationType.LIST, supplierInvPath)
    )
  );

  const techInvPath = `workspaces/${workspaceId}/technicianInvoices`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, techInvPath),
        where('workspaceId', '==', workspaceId),
        limit(200)
      ),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TechnicianInvoice, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
            const tb = b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
            if (tb !== ta) return tb - ta;
            return b.invoiceDate.localeCompare(a.invoiceDate);
          });
        callbacks.onTechnicianInvoices(rows);
      },
      safeError(OperationType.LIST, techInvPath)
    )
  );

  const techPath = `workspaces/${workspaceId}/technicians`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, techPath),
        where('workspaceId', '==', workspaceId),
        limit(150)
      ),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Technician, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        callbacks.onTechnicians(rows);
      },
      safeError(OperationType.LIST, techPath)
    )
  );

  const supPath = `workspaces/${workspaceId}/suppliers`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, supPath),
        where('workspaceId', '==', workspaceId),
        limit(150)
      ),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Supplier, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        callbacks.onSuppliers(rows);
      },
      safeError(OperationType.LIST, supPath)
    )
  );

  const equipmentsPath = `workspaces/${workspaceId}/equipments`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, equipmentsPath),
        where('workspaceId', '==', workspaceId),
        limit(300)
      ),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Equipment, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        callbacks.onEquipments(rows);
      },
      safeError(OperationType.LIST, equipmentsPath)
    )
  );

  const loansPath = `workspaces/${workspaceId}/equipmentLoans`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, loansPath),
        where('workspaceId', '==', workspaceId),
        limit(400)
      ),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<EquipmentLoan, 'id'>) }))
          .sort((a, b) => {
            if (a.status !== b.status) return a.status === 'OUT' ? -1 : 1;
            const ta = a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
            const tb = b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
            if (tb !== ta) return tb - ta;
            return b.checkoutDate.localeCompare(a.checkoutDate);
          });
        callbacks.onEquipmentLoans(rows);
      },
      safeError(OperationType.LIST, loansPath)
    )
  );

  return () => {
    unsubs.forEach((u) => u());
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
  const productId = makeDocId('prod');
  const productPath = `workspaces/${workspaceId}/products/${productId}`;
  const sku = cleanStr(input.sku, FIELD_LIMITS.sku) || `REF-${Date.now().toString().slice(-5)}`;
  const name = cleanStr(input.name, FIELD_LIMITS.productName) || 'Article';
  const category = cleanStr(input.category, FIELD_LIMITS.category) || 'Autre';
  const unit = cleanStr(input.unit, FIELD_LIMITS.unit) || 'Pièce';
  const unitsPerPack = Math.min(100000, Math.max(1, Math.round(cleanNum(input.unitsPerPack ?? 1, 1))));
  const packUnit = unitsPerPack > 1 ? cleanStr(input.packUnit || 'Boîte', FIELD_LIMITS.unit) : '';
  const currentStock = cleanNum(input.currentStock, 0);
  const minThreshold = cleanNum(input.minThreshold, 0);
  const purchasePrice = cleanNum(input.purchasePrice, 0);
  const sellingPrice = cleanNum(input.sellingPrice, 0);
  const supplierName = cleanStr(input.supplierName, FIELD_LIMITS.supplierName);
  const location = cleanStr(input.location, FIELD_LIMITS.location);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', workspaceId, 'products', productId), {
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (currentStock > 0) {
      const movId = makeDocId('mov');
      const today = getTodayIso();
      batch.set(doc(db, 'workspaces', workspaceId, 'movements', movId), {
        workspaceId,
        productId,
        productName: name,
        productSku: sku,
        productUnit: unit,
        type: 'IN' as MovementType,
        source: 'QUICK_ENTRY' as MovementSource,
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
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return productId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, productPath);
  }
}

export async function updateProduct(
  workspaceId: string,
  productId: string,
  input: ProductInput
): Promise<void> {
  const path = `workspaces/${workspaceId}/products/${productId}`;
  const unitsPerPack = Math.min(100000, Math.max(1, Math.round(cleanNum(input.unitsPerPack ?? 1, 1))));
  const packUnit = unitsPerPack > 1 ? cleanStr(input.packUnit || 'Boîte', FIELD_LIMITS.unit) : '';
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'products', productId), {
      sku: cleanStr(input.sku, FIELD_LIMITS.sku) || `REF-${Date.now().toString().slice(-5)}`,
      name: cleanStr(input.name, FIELD_LIMITS.productName) || 'Article',
      category: cleanStr(input.category, FIELD_LIMITS.category) || 'Autre',
      unit: cleanStr(input.unit, FIELD_LIMITS.unit) || 'Pièce',
      unitsPerPack,
      packUnit,
      currentStock: cleanNum(input.currentStock, 0),
      minThreshold: cleanNum(input.minThreshold, 0),
      purchasePrice: cleanNum(input.purchasePrice, 0),
      sellingPrice: cleanNum(input.sellingPrice, 0),
      supplierName: cleanStr(input.supplierName, FIELD_LIMITS.supplierName),
      location: cleanStr(input.location, FIELD_LIMITS.location),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProduct(workspaceId: string, productId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/products/${productId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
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
  const qty = cleanNum(input.quantity, 0);
  if (qty <= 0) {
    throw new Error('La quantité doit être strictement supérieure à 0.');
  }

  const stockBefore = cleanNum(input.product.currentStock, 0);
  const rawAfter =
    input.type === 'IN'
      ? Math.round((stockBefore + qty) * 100) / 100
      : Math.round((stockBefore - qty) * 100) / 100;

  if (rawAfter < 0) {
    throw new Error(
      `Stock insuffisant pour ${input.product.name} (disponible : ${stockBefore} ${input.product.unit}).`
    );
  }
  const stockAfter = cleanNum(rawAfter, 0);

  const unitPrice = cleanNum(
    input.type === 'IN' ? input.product.purchasePrice : input.product.sellingPrice,
    0
  );
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.movementDate)
    ? input.movementDate
    : getTodayIso();
  const movId = makeDocId('mov');
  const movPath = `workspaces/${workspaceId}/movements/${movId}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaces', workspaceId, 'products', input.product.id), {
      currentStock: stockAfter,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'workspaces', workspaceId, 'movements', movId), {
      workspaceId,
      productId: input.product.id,
      productName: cleanStr(input.product.name, FIELD_LIMITS.productName) || 'Article',
      productSku: cleanStr(input.product.sku, FIELD_LIMITS.sku) || 'REF',
      productUnit: cleanStr(input.product.unit, FIELD_LIMITS.unit) || 'Pièce',
      type: input.type,
      source: input.type === 'IN' ? 'QUICK_ENTRY' : 'QUICK_EXIT',
      quantity: qty,
      stockBefore,
      stockAfter: cleanNum(stockAfter, 0),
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
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, movPath);
  }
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
  if (input.lines.length === 0 || input.lines.length > FIELD_LIMITS.maxInvoiceItems) {
    throw new Error('La facture doit contenir entre 1 et 50 lignes de produits.');
  }

  const invoiceId = makeDocId('finv');
  const invoicePath = `workspaces/${workspaceId}/supplierInvoices/${invoiceId}`;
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

  // Track existing product updates AND brand-new manually entered products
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
    const price = cleanNum(line.unitPrice, 0);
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
      const prod = line.existingProduct;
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
      // Manual new article -> automatically added to catalog & selection list
      const nameKey = rawName.toLowerCase();
      let created = newProductsByNameKey.get(nameKey);
      if (created) {
        created.addedQty = cleanNum(created.addedQty + qty, 0);
        created.latestPrice = price;
      } else {
        const productId = makeDocId('prod');
        const generatedSku =
          cleanStr(line.sku || '', FIELD_LIMITS.sku) ||
          `ART-${Date.now().toString().slice(-4)}${idx + 1}`;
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

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'workspaces', workspaceId, 'supplierInvoices', invoiceId), {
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const runningStock = new Map<string, number>();

    // Update existing products
    for (const [productId, agg] of existingStockUpdates.entries()) {
      const nextStock = cleanNum(agg.product.currentStock + agg.addedQty, 0);
      batch.update(doc(db, 'workspaces', workspaceId, 'products', productId), {
        currentStock: nextStock,
        purchasePrice: agg.latestPrice,
        updatedAt: serverTimestamp(),
      });
      runningStock.set(productId, agg.product.currentStock);
    }

    // Create brand-new manually entered products automatically in catalog
    for (const created of newProductsByNameKey.values()) {
      batch.set(doc(db, 'workspaces', workspaceId, 'products', created.productId), {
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
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      runningStock.set(created.productId, 0);
    }

    // Log stock entry movement for every line item
    for (const item of items) {
      const before = runningStock.get(item.productId) ?? 0;
      const after = cleanNum(before + item.quantity, 0);
      runningStock.set(item.productId, after);

      const movementNotes = cleanStr(
        [technicianName ? `Technicien : ${technicianName}` : '', cleanStr(input.notes, FIELD_LIMITS.notes)]
          .filter(Boolean)
          .join(' · '),
        FIELD_LIMITS.notes
      );

      const movId = makeDocId('mov');
      batch.set(doc(db, 'workspaces', workspaceId, 'movements', movId), {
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
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return invoiceId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, invoicePath);
  }
}

export async function markSupplierInvoicePaid(
  workspaceId: string,
  invoiceId: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/supplierInvoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'supplierInvoices', invoiceId), {
      status: 'PAID',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateSupplierInvoice(
  workspaceId: string,
  uid: string,
  existingInvoice: SupplierInvoice,
  products: Product[],
  linkedMovementIds: string[],
  input: CreateSupplierInvoiceInput
): Promise<void> {
  if (input.lines.length === 0 || input.lines.length > FIELD_LIMITS.maxInvoiceItems) {
    throw new Error('La facture doit contenir entre 1 et 50 lignes de produits.');
  }

  const invoicePath = `workspaces/${workspaceId}/supplierInvoices/${existingInvoice.id}`;
  const invoiceNumber =
    cleanStr(input.invoiceNumber, FIELD_LIMITS.invoiceNumber) || existingInvoice.invoiceNumber;
  const supplierName = cleanStr(input.supplierName, FIELD_LIMITS.supplierName);
  if (!supplierName) {
    throw new Error('Le nom du fournisseur est obligatoire.');
  }
  const technicianName = cleanStr(input.technicianName || '', FIELD_LIMITS.technicianName);
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate)
    ? input.invoiceDate
    : existingInvoice.invoiceDate;
  const monthKey = getMonthKey(dateStr);

  // Sum old added quantities per productId so we can compute exact net stock deltas
  const oldQtyByProduct = new Map<string, number>();
  for (const oldItem of existingInvoice.items) {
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
    const price = cleanNum(line.unitPrice, 0);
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
      const prod = line.existingProduct;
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
        const generatedSku =
          cleanStr(line.sku || '', FIELD_LIMITS.sku) ||
          `ART-${Date.now().toString().slice(-4)}${idx + 1}`;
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

  try {
    const batch = writeBatch(db);

    batch.update(doc(db, 'workspaces', workspaceId, 'supplierInvoices', existingInvoice.id), {
      invoiceNumber,
      supplierName,
      technicianName,
      invoiceDate: dateStr,
      monthKey,
      status: input.status,
      itemsCount: items.length,
      totalQuantity,
      totalAmount,
      items,
      notes: cleanStr(input.notes, FIELD_LIMITS.notes),
      updatedAt: serverTimestamp(),
    });

    // Reconcile stock across all affected existing products (old and new)
    const affectedProductIds = new Set<string>([
      ...oldQtyByProduct.keys(),
      ...existingStockUpdates.keys(),
    ]);
    const runningStock = new Map<string, number>();

    for (const productId of affectedProductIds) {
      const agg = existingStockUpdates.get(productId);
      const prod = agg?.product ?? products.find((p) => p.id === productId);
      if (!prod) continue;
      const oldQty = oldQtyByProduct.get(productId) ?? 0;
      const newQty = agg?.addedQty ?? 0;
      const baseBeforeInvoice = cleanNum(Math.max(0, prod.currentStock - oldQty), 0);
      const reconciledStock = cleanNum(Math.max(0, prod.currentStock - oldQty + newQty), 0);

      if (agg) {
        batch.update(doc(db, 'workspaces', workspaceId, 'products', productId), {
          currentStock: reconciledStock,
          purchasePrice: agg.latestPrice,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(doc(db, 'workspaces', workspaceId, 'products', productId), {
          currentStock: reconciledStock,
          updatedAt: serverTimestamp(),
        });
      }
      runningStock.set(productId, baseBeforeInvoice);
    }

    // Create any brand-new manually entered products added during edit
    for (const created of newProductsByNameKey.values()) {
      batch.set(doc(db, 'workspaces', workspaceId, 'products', created.productId), {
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
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      runningStock.set(created.productId, 0);
    }

    // Remove previous movements linked to this supplier invoice
    for (const movId of linkedMovementIds) {
      batch.delete(doc(db, 'workspaces', workspaceId, 'movements', movId));
    }

    const movementNotes = cleanStr(
      [technicianName ? `Technicien : ${technicianName}` : '', cleanStr(input.notes, FIELD_LIMITS.notes)]
        .filter(Boolean)
        .join(' · '),
      FIELD_LIMITS.notes
    );

    // Create fresh movements matching updated lines
    for (const item of items) {
      const before = runningStock.get(item.productId) ?? 0;
      const after = cleanNum(before + item.quantity, 0);
      runningStock.set(item.productId, after);

      const movId = makeDocId('mov');
      batch.set(doc(db, 'workspaces', workspaceId, 'movements', movId), {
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
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, invoicePath);
  }
}

export async function deleteSupplierInvoice(
  workspaceId: string,
  invoice: SupplierInvoice,
  products: Product[],
  linkedMovementIds: string[]
): Promise<void> {
  const invoicePath = `workspaces/${workspaceId}/supplierInvoices/${invoice.id}`;
  const qtyToDeduct = new Map<string, number>();

  for (const item of invoice.items) {
    qtyToDeduct.set(
      item.productId,
      cleanNum((qtyToDeduct.get(item.productId) ?? 0) + item.quantity, 0)
    );
  }

  try {
    const batch = writeBatch(db);

    // Reverse added stock on each product still in catalog (clamped safely at >= 0)
    for (const [productId, qty] of qtyToDeduct.entries()) {
      const prod = products.find((p) => p.id === productId);
      if (!prod) continue;
      batch.update(doc(db, 'workspaces', workspaceId, 'products', productId), {
        currentStock: cleanNum(Math.max(0, prod.currentStock - qty), 0),
        updatedAt: serverTimestamp(),
      });
    }

    // Delete linked stock entry movements
    for (const movId of linkedMovementIds) {
      batch.delete(doc(db, 'workspaces', workspaceId, 'movements', movId));
    }

    // Delete supplier invoice document
    batch.delete(doc(db, 'workspaces', workspaceId, 'supplierInvoices', invoice.id));

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, invoicePath);
  }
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
  if (input.lines.length === 0 || input.lines.length > FIELD_LIMITS.maxInvoiceItems) {
    throw new Error('La facture technicien doit contenir entre 1 et 50 lignes.');
  }

  const invoiceId = makeDocId('tinv');
  const invoicePath = `workspaces/${workspaceId}/technicianInvoices/${invoiceId}`;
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

  // Aggregate & verify sufficient stock before writing anything
  const stockDeductions = new Map<string, { product: Product; deductQty: number }>();
  const items: InvoiceLineItem[] = [];
  let totalQuantity = 0;
  let totalAmount = 0;

  for (const line of input.lines) {
    const qty = cleanNum(line.quantity, 0);
    const price = cleanNum(line.unitPrice, 0);
    if (qty <= 0) {
      throw new Error(`Quantité invalide pour ${line.product.name}.`);
    }
    const prev = stockDeductions.get(line.product.id);
    const nextDeduct = cleanNum((prev?.deductQty ?? 0) + qty, 0);
    const availableStock = cleanNum(line.product.currentStock, 0);
    if (nextDeduct > availableStock) {
      throw new Error(
        `Stock insuffisant pour "${line.product.name}" : demandé ${nextDeduct} ${line.product.unit}, disponible ${availableStock} ${line.product.unit}.`
      );
    }
    stockDeductions.set(line.product.id, { product: line.product, deductQty: nextDeduct });

    const lineTotal = cleanNum(qty * price, 0);
    totalQuantity = cleanNum(totalQuantity + qty, 0);
    totalAmount = cleanNum(totalAmount + lineTotal, 0);

    items.push({
      productId: line.product.id,
      productName: cleanStr(line.product.name, FIELD_LIMITS.productName) || 'Article',
      sku: cleanStr(line.product.sku, FIELD_LIMITS.sku) || 'REF',
      unit: cleanStr(line.product.unit, FIELD_LIMITS.unit) || 'Pièce',
      quantity: qty,
      unitPrice: price,
      lineTotal,
    });
  }

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'workspaces', workspaceId, 'technicianInvoices', invoiceId), {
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const runningStock = new Map<string, number>();
    for (const [productId, agg] of stockDeductions.entries()) {
      const nextStock = cleanNum(agg.product.currentStock - agg.deductQty, 0);
      batch.update(doc(db, 'workspaces', workspaceId, 'products', productId), {
        currentStock: nextStock,
        updatedAt: serverTimestamp(),
      });
      runningStock.set(productId, agg.product.currentStock);
    }

    for (const item of items) {
      const before = runningStock.get(item.productId) ?? 0;
      const after = cleanNum(before - item.quantity, 0);
      runningStock.set(item.productId, after);

      const movId = makeDocId('mov');
      batch.set(doc(db, 'workspaces', workspaceId, 'movements', movId), {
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
        notes: cleanStr(
          [
            srCode ? `SR : ${srCode}` : '',
            siteOrProject ? `Chantier : ${siteOrProject}` : '',
            input.notes,
          ]
            .filter(Boolean)
            .join(' — '),
          FIELD_LIMITS.notes
        ),
        movementDate: dateStr,
        monthKey,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return invoiceId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, invoicePath);
  }
}

export async function markTechnicianInvoicePaid(
  workspaceId: string,
  invoiceId: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/technicianInvoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'technicianInvoices', invoiceId), {
      status: 'PAID',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTechnicianInvoice(
  workspaceId: string,
  uid: string,
  existingInvoice: TechnicianInvoice,
  products: Product[],
  linkedMovementIds: string[],
  input: CreateTechnicianInvoiceInput
): Promise<void> {
  if (input.lines.length === 0 || input.lines.length > FIELD_LIMITS.maxInvoiceItems) {
    throw new Error('La facture technicien doit contenir entre 1 et 50 lignes.');
  }

  const invoicePath = `workspaces/${workspaceId}/technicianInvoices/${existingInvoice.id}`;
  const invoiceNumber =
    cleanStr(input.invoiceNumber, FIELD_LIMITS.invoiceNumber) || existingInvoice.invoiceNumber;
  const technicianName = cleanStr(input.technicianName, FIELD_LIMITS.technicianName);
  if (!technicianName) {
    throw new Error('Le nom du technicien est obligatoire.');
  }
  const technicianCode = cleanStr(input.technicianCode, FIELD_LIMITS.technicianCode);
  const srCode = cleanStr(input.srCode || '', FIELD_LIMITS.srCode);
  const siteOrProject = cleanStr(input.siteOrProject, FIELD_LIMITS.siteOrProject);
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate)
    ? input.invoiceDate
    : existingInvoice.invoiceDate;
  const monthKey = getMonthKey(dateStr);

  // Sum old deducted quantities per productId so they can be restored before applying new quantities
  const oldQtyByProduct = new Map<string, number>();
  for (const oldItem of existingInvoice.items) {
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
    const qty = cleanNum(line.quantity, 0);
    const price = cleanNum(line.unitPrice, 0);
    if (qty <= 0) {
      throw new Error(`Quantité invalide pour ${line.product.name}.`);
    }

    const prev = newQtyByProduct.get(line.product.id);
    const nextQty = cleanNum((prev?.qty ?? 0) + qty, 0);
    const effectiveAvailable = cleanNum(
      line.product.currentStock + (oldQtyByProduct.get(line.product.id) ?? 0),
      0
    );

    if (nextQty > effectiveAvailable) {
      throw new Error(
        `Stock insuffisant pour "${line.product.name}" : demandé ${nextQty} ${line.product.unit}, disponible ${effectiveAvailable} ${line.product.unit}.`
      );
    }

    newQtyByProduct.set(line.product.id, { product: line.product, qty: nextQty });

    const lineTotal = cleanNum(qty * price, 0);
    totalQuantity = cleanNum(totalQuantity + qty, 0);
    totalAmount = cleanNum(totalAmount + lineTotal, 0);

    items.push({
      productId: line.product.id,
      productName: cleanStr(line.product.name, FIELD_LIMITS.productName) || 'Article',
      sku: cleanStr(line.product.sku, FIELD_LIMITS.sku) || 'REF',
      unit: cleanStr(line.product.unit, FIELD_LIMITS.unit) || 'Pièce',
      quantity: qty,
      unitPrice: price,
      lineTotal,
    });
  }

  try {
    const batch = writeBatch(db);

    batch.update(doc(db, 'workspaces', workspaceId, 'technicianInvoices', existingInvoice.id), {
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
      updatedAt: serverTimestamp(),
    });

    // Reconcile stock across all affected products (old and new)
    const affectedProductIds = new Set<string>([
      ...oldQtyByProduct.keys(),
      ...newQtyByProduct.keys(),
    ]);
    const runningStock = new Map<string, number>();

    for (const productId of affectedProductIds) {
      const prod =
        newQtyByProduct.get(productId)?.product ?? products.find((p) => p.id === productId);
      if (!prod) continue;
      const oldQty = oldQtyByProduct.get(productId) ?? 0;
      const newQty = newQtyByProduct.get(productId)?.qty ?? 0;
      const restoredBase = cleanNum(prod.currentStock + oldQty, 0);
      const reconciledStock = cleanNum(restoredBase - newQty, 0);

      batch.update(doc(db, 'workspaces', workspaceId, 'products', productId), {
        currentStock: reconciledStock,
        updatedAt: serverTimestamp(),
      });
      runningStock.set(productId, restoredBase);
    }

    // Remove previous movements linked to this invoice
    for (const movId of linkedMovementIds) {
      batch.delete(doc(db, 'workspaces', workspaceId, 'movements', movId));
    }

    // Create fresh movements matching the updated invoice lines
    for (const item of items) {
      const before = runningStock.get(item.productId) ?? 0;
      const after = cleanNum(before - item.quantity, 0);
      runningStock.set(item.productId, after);

      const movId = makeDocId('mov');
      batch.set(doc(db, 'workspaces', workspaceId, 'movements', movId), {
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
        notes: cleanStr(
          [
            srCode ? `SR : ${srCode}` : '',
            siteOrProject ? `Chantier : ${siteOrProject}` : '',
            input.notes,
          ]
            .filter(Boolean)
            .join(' — '),
          FIELD_LIMITS.notes
        ),
        movementDate: dateStr,
        monthKey,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, invoicePath);
  }
}

export async function deleteTechnicianInvoice(
  workspaceId: string,
  invoice: TechnicianInvoice,
  products: Product[],
  linkedMovementIds: string[]
): Promise<void> {
  const invoicePath = `workspaces/${workspaceId}/technicianInvoices/${invoice.id}`;
  const qtyToRestore = new Map<string, number>();

  for (const item of invoice.items) {
    qtyToRestore.set(
      item.productId,
      cleanNum((qtyToRestore.get(item.productId) ?? 0) + item.quantity, 0)
    );
  }

  try {
    const batch = writeBatch(db);

    // Restore stock for each product still in catalog
    for (const [productId, qty] of qtyToRestore.entries()) {
      const prod = products.find((p) => p.id === productId);
      if (!prod) continue;
      batch.update(doc(db, 'workspaces', workspaceId, 'products', productId), {
        currentStock: cleanNum(prod.currentStock + qty, 0),
        updatedAt: serverTimestamp(),
      });
    }

    // Delete linked stock movements
    for (const movId of linkedMovementIds) {
      batch.delete(doc(db, 'workspaces', workspaceId, 'movements', movId));
    }

    // Delete invoice document
    batch.delete(doc(db, 'workspaces', workspaceId, 'technicianInvoices', invoice.id));

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, invoicePath);
  }
}

export async function createTechnician(
  workspaceId: string,
  uid: string,
  input: { name: string; code: string; specialty: string }
): Promise<void> {
  const cleanName = cleanStr(input.name, FIELD_LIMITS.technicianName);
  if (!cleanName) {
    throw new Error('Le nom du technicien est obligatoire.');
  }
  const id = makeDocId('tech');
  const path = `workspaces/${workspaceId}/technicians/${id}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'technicians', id), {
      workspaceId,
      name: cleanName,
      code: cleanStr(input.code, FIELD_LIMITS.technicianCode),
      specialty: cleanStr(input.specialty, FIELD_LIMITS.specialty),
      active: true,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteTechnician(workspaceId: string, id: string): Promise<void> {
  const path = `workspaces/${workspaceId}/technicians/${id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'technicians', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createSupplier(
  workspaceId: string,
  uid: string,
  input: { name: string; category: string; city: string }
): Promise<void> {
  const cleanName = cleanStr(input.name, FIELD_LIMITS.supplierName);
  if (!cleanName) {
    throw new Error('Le nom du fournisseur est obligatoire.');
  }
  const id = makeDocId('sup');
  const path = `workspaces/${workspaceId}/suppliers/${id}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'suppliers', id), {
      workspaceId,
      name: cleanName,
      category: cleanStr(input.category, FIELD_LIMITS.category) || 'Autre',
      city: cleanStr(input.city, FIELD_LIMITS.city),
      active: true,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSupplier(workspaceId: string, id: string): Promise<void> {
  const path = `workspaces/${workspaceId}/suppliers/${id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'suppliers', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteMovement(workspaceId: string, movementId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/movements/${movementId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'movements', movementId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteMovementsBatch(
  workspaceId: string,
  movementIds: string[]
): Promise<void> {
  if (movementIds.length === 0) return;
  const path = `workspaces/${workspaceId}/movements`;
  try {
    const chunkSize = 400;
    for (let i = 0; i < movementIds.length; i += chunkSize) {
      const chunk = movementIds.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, 'workspaces', workspaceId, 'movements', id));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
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
  const equipmentId = makeDocId('eq');
  const path = `workspaces/${workspaceId}/equipments/${equipmentId}`;
  const totalQty = Math.min(10000, Math.max(1, Math.round(cleanNum(input.totalQuantity, 1))));
  const cleanCode =
    cleanStr(input.code, FIELD_LIMITS.sku).toUpperCase() ||
    `EQ-${Date.now().toString(36).slice(-4).toUpperCase()}`;

  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'equipments', equipmentId), {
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return equipmentId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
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
  const path = `workspaces/${workspaceId}/equipments/${existingEq.id}`;
  const checkedOutCount = Math.max(0, existingEq.totalQuantity - existingEq.availableQuantity);
  const nextTotal = Math.min(
    10000,
    Math.max(Math.max(1, checkedOutCount), Math.round(cleanNum(input.totalQuantity, 1)))
  );
  const nextAvailable = Math.max(0, Math.min(nextTotal, nextTotal - checkedOutCount));

  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'equipments', existingEq.id), {
      code: cleanStr(input.code, FIELD_LIMITS.sku).toUpperCase() || existingEq.code,
      name: cleanStr(input.name, FIELD_LIMITS.productName) || existingEq.name,
      category: cleanStr(input.category, FIELD_LIMITS.category) || existingEq.category,
      serialNumber: cleanStr(input.serialNumber, FIELD_LIMITS.serialNumber),
      location: cleanStr(input.location, FIELD_LIMITS.location),
      condition: input.condition,
      totalQuantity: nextTotal,
      availableQuantity: nextAvailable,
      notes: cleanStr(input.notes, FIELD_LIMITS.notes),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteEquipment(
  workspaceId: string,
  equipmentId: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/equipments/${equipmentId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'equipments', equipmentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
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
  const qty = Math.max(1, Math.round(cleanNum(input.quantity, 1)));
  if (qty > equipment.availableQuantity) {
    throw new Error('Quantité indisponible pour cet équipement.');
  }

  const loanId = makeDocId('loan');
  const eqRef = doc(db, 'workspaces', workspaceId, 'equipments', equipment.id);
  const loanRef = doc(db, 'workspaces', workspaceId, 'equipmentLoans', loanId);
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.checkoutDate)
    ? input.checkoutDate
    : getTodayIso();

  const nextAvailable = Math.max(0, equipment.availableQuantity - qty);

  try {
    const batch = writeBatch(db);
    batch.update(eqRef, {
      availableQuantity: nextAvailable,
      updatedAt: serverTimestamp(),
    });
    batch.set(loanRef, {
      workspaceId,
      equipmentId: equipment.id,
      equipmentCode: cleanStr(equipment.code, FIELD_LIMITS.sku) || 'EQ',
      equipmentName: cleanStr(equipment.name, FIELD_LIMITS.productName) || 'Équipement',
      technicianName: cleanStr(input.technicianName, FIELD_LIMITS.technicianName) || 'Technicien',
      technicianCode: cleanStr(input.technicianCode, FIELD_LIMITS.technicianCode),
      quantity: qty,
      taskOrVehicle: cleanStr(input.taskOrVehicle, FIELD_LIMITS.taskOrVehicle),
      status: 'OUT',
      checkoutDate: dateStr,
      checkoutCondition: equipment.condition,
      returnDate: '',
      returnCondition: '',
      notes: cleanStr(input.notes, FIELD_LIMITS.notes),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return loanId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}/equipmentLoans/${loanId}`);
  }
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
  const loanRef = doc(db, 'workspaces', workspaceId, 'equipmentLoans', loan.id);
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(input.returnDate)
    ? input.returnDate
    : getTodayIso();

  try {
    const batch = writeBatch(db);
    batch.update(loanRef, {
      status: 'RETURNED',
      returnDate: dateStr,
      returnCondition: input.returnCondition,
      notes: cleanStr(input.notes || loan.notes, FIELD_LIMITS.notes),
      updatedAt: serverTimestamp(),
    });

    if (equipment) {
      const eqRef = doc(db, 'workspaces', workspaceId, 'equipments', equipment.id);
      const nextAvailable = Math.min(
        equipment.totalQuantity,
        equipment.availableQuantity + loan.quantity
      );
      if (input.returnCondition !== equipment.condition) {
        batch.update(eqRef, {
          availableQuantity: nextAvailable,
          condition: input.returnCondition,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(eqRef, {
          availableQuantity: nextAvailable,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}/equipmentLoans/${loan.id}`);
  }
}

export async function deleteEquipmentLoan(
  workspaceId: string,
  loanId: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/equipmentLoans/${loanId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'equipmentLoans', loanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
