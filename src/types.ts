export interface AppTimestamp {
  seconds: number;
  nanoseconds: number;
  toMillis: () => number;
  toDate: () => Date;
  toJSON?: () => { _ms: number };
}

type Timestamp = AppTimestamp;

export type CurrencyCode = 'MAD' | 'EUR' | 'USD';

export type MovementType = 'IN' | 'OUT' | 'ADJUSTMENT';
export type MovementSource =
  | 'QUICK_ENTRY'
  | 'QUICK_EXIT'
  | 'SUPPLIER_INVOICE'
  | 'TECHNICIAN_INVOICE'
  | 'INVENTORY_ADJUSTMENT';

export type SupplierInvoiceStatus = 'VALIDATED' | 'PAID';
export type TechnicianInvoiceStatus = 'BILLED' | 'PAID';

export interface AuthSession {
  token: string;
  username: string;
  workspaceId: string;
  vaultProof: string;
  expiresAt: number;
}

export type AlertTriggerMode = 'LOW_AND_ZERO' | 'ZERO_ONLY';

export interface AlertSettings {
  enabled: boolean;
  triggerMode: AlertTriggerMode;
  recipientName: string;
  smsPhone: string;
  whatsappPhone: string;
  email: string;
  callmebotApiKey: string;
  browserNotifications: boolean;
}

export type AlertDeliveryStatus = 'SENT_AUTO' | 'PARTIAL' | 'FAILED' | 'IN_APP_ONLY';

export interface AlertMessage {
  id: string;
  workspaceId: string;
  productId: string;
  productName: string;
  productSku: string;
  productUnit: string;
  currentStock: number;
  minThreshold: number;
  severity: 'RUPTURE' | 'LOW_STOCK';
  recipient: string;
  message: string;
  deliveryStatus: AlertDeliveryStatus;
  channelsSent: string[];
  channelErrors: string[];
  read: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
}

export interface AlertDispatchItem {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  currentStock: number;
  minThreshold: number;
  unit: string;
  supplierName: string;
  severity: 'RUPTURE' | 'LOW_STOCK';
  message: string;
  channelsSent: string[];
  channelErrors: string[];
  createdAtIso: string;
}

export interface Workspace {
  id: string;
  workspaceId: string;
  accountLabel: string;
  ownerUid: string;
  vaultProofHash: string;
  currency: CurrencyCode;
  companyName: string;
  alertSettings?: Partial<AlertSettings>;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Product {
  id: string;
  workspaceId: string;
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
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StockMovement {
  id: string;
  workspaceId: string;
  productId: string;
  productName: string;
  productSku: string;
  productUnit: string;
  type: MovementType;
  source: MovementSource;
  quantity: number;
  stockBefore: number;
  stockAfter: number;
  unitPrice: number;
  totalAmount: number;
  referenceId: string;
  referenceLabel: string;
  actorName: string;
  notes: string;
  movementDate: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  createdBy: string;
  createdAt: Timestamp | null;
}

export interface InvoiceLineItem {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface SupplierInvoice {
  id: string;
  workspaceId: string;
  invoiceNumber: string;
  supplierName: string;
  technicianName?: string;
  invoiceDate: string;
  monthKey: string;
  status: SupplierInvoiceStatus;
  itemsCount: number;
  totalQuantity: number;
  totalAmount: number;
  items: InvoiceLineItem[];
  notes: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TechnicianInvoice {
  id: string;
  workspaceId: string;
  invoiceNumber: string;
  technicianName: string;
  technicianCode: string;
  srCode?: string;
  siteOrProject: string;
  invoiceDate: string;
  monthKey: string;
  status: TechnicianInvoiceStatus;
  itemsCount: number;
  totalQuantity: number;
  totalAmount: number;
  items: InvoiceLineItem[];
  notes: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Technician {
  id: string;
  workspaceId: string;
  name: string;
  code: string;
  specialty: string;
  active: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Supplier {
  id: string;
  workspaceId: string;
  name: string;
  category: string;
  city: string;
  active: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type EquipmentCondition = 'GOOD' | 'MAINTENANCE' | 'DAMAGED';
export type EquipmentLoanStatus = 'OUT' | 'RETURNED';

export interface Equipment {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  category: string;
  serialNumber: string;
  location: string;
  condition: EquipmentCondition;
  totalQuantity: number;
  availableQuantity: number;
  notes: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface EquipmentLoan {
  id: string;
  workspaceId: string;
  equipmentId: string;
  equipmentCode: string;
  equipmentName: string;
  technicianName: string;
  technicianCode: string;
  quantity: number;
  taskOrVehicle: string;
  status: EquipmentLoanStatus;
  checkoutDate: string; // YYYY-MM-DD
  checkoutCondition: EquipmentCondition;
  returnDate: string; // '' or YYYY-MM-DD
  returnCondition: '' | EquipmentCondition;
  notes: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type ActiveTab =
  | 'dashboard'
  | 'quick-move'
  | 'stock'
  | 'equipments'
  | 'supplier-invoices'
  | 'technician-invoices'
  | 'history'
  | 'reports'
  | 'directory';

// Synchronized verbatim with firebase-blueprint.json maxLength constraints
export const FIELD_LIMITS = {
  sku: 40,
  productName: 120,
  category: 60,
  unit: 24,
  supplierName: 100,
  location: 60,
  invoiceNumber: 60,
  technicianName: 100,
  technicianCode: 40,
  srCode: 60,
  siteOrProject: 120,
  specialty: 80,
  city: 80,
  notes: 300,
  referenceLabel: 120,
  actorName: 100,
  companyName: 120,
  serialNumber: 80,
  taskOrVehicle: 120,
  maxInvoiceItems: 50,
} as const;

export const DEFAULT_CATEGORIES = [
  'Électricité',
  'Plomberie & Sanitaire',
  'Fixation & Visserie',
  'Soudure & Métallerie',
  'EPI & Sécurité',
  'Outillage consommable',
  'Entretien & Nettoyage',
  'Câblage & Réseau',
  'Autre',
];

export const DEFAULT_EQUIPMENT_CATEGORIES = [
  'Diagnostic électronique',
  'Outillage électroportatif',
  'Outillage mécanique',
  'Mesure & Contrôle',
  'Levage & Atelier',
  'Informatique & Test',
  'Autre',
];

export const DEFAULT_UNITS = [
  'Pièce',
  'Boîte',
  'Rouleau',
  'Paquet',
  'Paire',
  'Litre',
  'Kg',
  'Mètre',
  'Carton',
  'Bidon',
];
