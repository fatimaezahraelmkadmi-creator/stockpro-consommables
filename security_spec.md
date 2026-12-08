# Security Specification — StockPro Consommables

## 1. Data Invariants
1. Every business document (`products`, `movements`, `supplierInvoices`, `technicianInvoices`, `technicians`, `suppliers`) MUST reside inside `/workspaces/{workspaceId}` and carry `workspaceId == workspaceId`.
2. Access to any subcollection inside `/workspaces/{workspaceId}` requires verified Firebase Authentication (`request.auth != null && request.auth.token.email_verified == true`) AND active membership in `/workspaces/{workspaceId}/members/$(request.auth.uid)` (Master Gate).
3. Joining `/workspaces/{workspaceId}/members/{memberId}` is only allowed for `memberId == request.auth.uid` when `incoming().vaultProof` matches the workspace's `vaultProofHash` (which is never readable by non-members).
4. All document IDs in single-document operations (`get`, `create`, `update`, `delete`) must satisfy `isValidId` (`^[a-zA-Z0-9_\-]+$`, `size() <= 128`).
5. `movements` are append-only audit logs: once created, they cannot be updated or deleted by clients.
6. Invoices (`supplierInvoices`, `technicianInvoices`) enforce terminal state locking once `status == 'PAID'` and strictly bound line item arrays (`1..50`).
7. Timestamps (`createdAt`, `updatedAt`, `joinedAt`) must strictly equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Product Read/Write**: Read or write `/workspaces/ws_raja_consumables/products/p1` with `request.auth == null`. -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: Create product with `email_verified == false`. -> `PERMISSION_DENIED`.
3. **Non-Member Cross-Tenant Read**: Verified user without a `members/{uid}` document attempts `get` or `list` on `products`. -> `PERMISSION_DENIED`.
4. **Vault Proof Forgery**: Non-member tries to create `members/{uid}` with a wrong `vaultProof`. -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: Member attempts to create or update a `Product` with an extra key `isAdmin: true`. -> `PERMISSION_DENIED`.
6. **Identity Spoofing on Create**: Member creates a `Product` with `createdBy: "other_uid"`. -> `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Member creates a `StockMovement` with a backdated `createdAt != request.time`. -> `PERMISSION_DENIED`.
8. **Audit Log Tampering**: Member attempts to `update` or `delete` an existing `StockMovement`. -> `PERMISSION_DENIED`.
9. **Terminal Invoice Mutation**: Member attempts to change `status` or `totalAmount` on a `SupplierInvoice` or `TechnicianInvoice` whose existing `status == 'PAID'`. -> `PERMISSION_DENIED`.
10. **ID Poisoning**: Member attempts to create a `Product` with a 200-char or invalid-character `productId` (`bad/id$!`). -> `PERMISSION_DENIED`.
11. **Negative Stock / Value Poisoning**: Member attempts to update `Product.currentStock` to `-50` or a string `"100"`. -> `PERMISSION_DENIED`.
12. **Unbounded Invoice Items DoS**: Member attempts to create a `TechnicianInvoice` with `items: []` or `items.size() > 50` or invalid first item shape. -> `PERMISSION_DENIED`.
