/**
 * Phase 0 Security Specification Test Suite (Dirty Dozen Adversarial Payloads)
 * Verifies that every adversarial payload is rejected by firestore.rules.
 * Designed for execution against the Firebase Rules Unit Testing emulator.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Product Read',
    operation: 'get',
    path: '/workspaces/ws_raja_consumables/products/prod_1',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified Email Create',
    operation: 'create',
    path: '/workspaces/ws_raja_consumables/products/prod_unverified',
    auth: { uid: 'user_unverified', email: 'test@example.com', email_verified: false },
    payload: { workspaceId: 'ws_raja_consumables', name: 'Vis M6' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Non-Member Cross-Tenant List',
    operation: 'list',
    path: '/workspaces/ws_raja_consumables/products',
    auth: { uid: 'intruder_uid', email: 'intruder@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Vault Proof Forgery on Member Join',
    operation: 'create',
    path: '/workspaces/ws_raja_consumables/members/intruder_uid',
    auth: { uid: 'intruder_uid', email: 'intruder@example.com', email_verified: true },
    payload: {
      workspaceId: 'ws_raja_consumables',
      uid: 'intruder_uid',
      role: 'member',
      vaultProof: '0'.repeat(64),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow Field Injection on Product Create',
    operation: 'create',
    path: '/workspaces/ws_raja_consumables/products/prod_shadow',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: {
      workspaceId: 'ws_raja_consumables',
      sku: 'SKU-01',
      name: 'Gants',
      category: 'EPI',
      unit: 'Paire',
      currentStock: 10,
      minThreshold: 5,
      purchasePrice: 20,
      sellingPrice: 30,
      supplierName: 'Atlas Pro',
      location: 'A1',
      createdBy: 'member_uid',
      ghostAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Identity Spoofing on Product Create',
    operation: 'create',
    path: '/workspaces/ws_raja_consumables/products/prod_spoof',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: {
      workspaceId: 'ws_raja_consumables',
      sku: 'SKU-02',
      name: 'Ruban',
      category: 'Électricité',
      unit: 'Rouleau',
      currentStock: 10,
      minThreshold: 2,
      purchasePrice: 12,
      sellingPrice: 18,
      supplierName: 'ElectroSud',
      location: 'B2',
      createdBy: 'another_user_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Client-Forged Timestamp on Movement Create',
    operation: 'create',
    path: '/workspaces/ws_raja_consumables/movements/mov_forged_time',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: {
      workspaceId: 'ws_raja_consumables',
      productId: 'prod_1',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immutable Audit Log Update Attempt',
    operation: 'update',
    path: '/workspaces/ws_raja_consumables/movements/mov_1',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: { quantity: 999 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Terminal PAID Invoice Mutation Attempt',
    operation: 'update',
    path: '/workspaces/ws_raja_consumables/technicianInvoices/inv_paid_1',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: { status: 'BILLED', totalAmount: 0 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Document ID Poisoning',
    operation: 'create',
    path: '/workspaces/ws_raja_consumables/products/' + 'x'.repeat(200),
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: { workspaceId: 'ws_raja_consumables' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Negative Stock Value Poisoning',
    operation: 'update',
    path: '/workspaces/ws_raja_consumables/products/prod_1',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: { currentStock: -15 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Empty or Oversized Invoice Line Items',
    operation: 'create',
    path: '/workspaces/ws_raja_consumables/supplierInvoices/inv_empty',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: {
      workspaceId: 'ws_raja_consumables',
      invoiceNumber: 'FA-001',
      items: [],
    },
    expected: 'PERMISSION_DENIED',
  },
];
