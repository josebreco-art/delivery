# Security Specification — Pollo Frito Sabor Cervanteño (Firestore Rules)

## 1. Data Invariants
1. **Default Deny**: Any unmatched path under `/databases/{database}/documents` is unconditionally denied.
2. **Verified Identity & Anti-Spoofing**: All writes require `request.auth != null && request.auth.token.email_verified == true`. Admin access requires either an `/admins/{uid}` document OR verified email matching the bootstrapped admin (`josebreco@gmail.com`) with `email_verified == true`.
3. **PII Isolation (Split Collection)**:
   - `/drivers/{driverId}` contains ONLY non-PII operational fields (`id`, `uid`, `name`, `vehicle`, `plate`, `online`, `ratingAvg`, `lat`, `lng`, `updatedAt`).
   - `/drivers/{driverId}/contact/{contactDocId}` contains isolated PII (`email`, `phone`, `notes`) readable/writable ONLY by the driver owner (`uid == request.auth.uid`) or an Admin.
   - `/customers/{customerId}` contains customer PII (`email`, `phone`, `address`, `reference`, `points`) readable/writable ONLY when `customerId == request.auth.uid` or `isAdmin()`.
4. **Order Access & Assigned Driver Contact Snapshot**:
   - `/orders/{orderId}` stores the assigned driver's contact snapshot (`driverName`, `driverPhone`, `driverEmail`, `driverVehicle`, `driverPlate`) so the customer of THAT order can see and contact their assigned driver without gaining read access to other drivers' PII.
   - Orders are readable ONLY by `customerUid == request.auth.uid`, `driverUid == request.auth.uid`, or `isAdmin()`.
5. **Master Gate on Chat Messages**:
   - `/orders/{orderId}/messages/{messageId}` verifies via `get(/databases/$(database)/documents/orders/$(orderId))` that the caller is the order's customer, assigned driver, or an Admin, and that `senderUid == request.auth.uid`.
6. **Terminal State Locking**:
   - Once an order status reaches `ENTREGADO` or `RECHAZADO`, non-admins cannot modify the order.
7. **Temporal Integrity**:
   - `createdAt` and `updatedAt` fields MUST equal `request.time` on creation/update; `createdAt` and `customerUid` are immutable after creation.
8. **Path ID & Volumetric Bounds**:
   - All single-document operations validate document IDs against `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and every string enforces exact `maxLength` bounds from `firebase-blueprint.json`.
9. **Immutable Daily Shift Closures (`/driverShifts/{shiftId}`)**:
   - Shift closure summaries require `businessDate` (`YYYY-MM-DD`), non-negative numeric totals, `closedAt == request.time`, and `update` is unconditionally forbidden (`allow update: if false;`). Non-admins may only read or create closures where `driverUid == request.auth.uid` and the referenced `/drivers/{driverId}` exists.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)

1. **Identity Spoofing on Customer Create**: User `uid_attacker` attempts to create `/customers/uid_victim` with `{ "uid": "uid_victim", "name": "Fake", "email": "a@b.com", "phone": "8888-8888", "points": 99999, "updatedAt": "SERVER_TIME" }`.
2. **Self-Assigned Admin Escalation**: Regular user attempts to create `/admins/uid_attacker` with `{ "uid": "uid_attacker", "email": "attacker@evil.com", "role": "admin", "createdAt": "SERVER_TIME" }`.
3. **Email Spoofing (Unverified Admin Email)**: Token with `email: "josebreco@gmail.com"` and `email_verified: false` attempts to write `/menu/prod_1`.
4. **Shadow Field Injection on Customer Profile**: Authenticated owner sends valid customer fields plus ghost field `"isAdmin": true` to `/customers/uid_alice`.
5. **PII Blanket Read on Driver Contact**: Non-owner authenticated customer attempts `get` on `/drivers/drv_carlos/contact/info`.
6. **PII Blanket Read on Another Customer**: Authenticated user `uid_bob` attempts `get` on `/customers/uid_alice`.
7. **Unfiltered List Scraping on Orders**: Non-admin user attempts `list` on `/orders` without filtering to `customerUid == request.auth.uid`.
8. **Path ID Poisoning**: Authenticated user attempts to create `/orders/../../../poison!!<200-chars>` with invalid characters/oversized ID.
9. **Value Poisoning on Whitelisted Update Key**: Assigned driver attempts to update `/orders/ord_1` `status` field to `true` (boolean instead of allowed enum string) or a 10KB string.
10. **Terminal State Mutation**: Non-admin attempts to update `/orders/ord_delivered` whose existing `status == "ENTREGADO"` back to `"PREPARANDO"`.
11. **Orphaned / Unauthorized Order Message**: Authenticated user who is neither `customerUid` nor `driverUid` on `/orders/ord_1` attempts to create `/orders/ord_1/messages/msg_hack`.
12. **Client-Forged Timestamp / Points Tampering**: Customer attempts to create `/orders/ord_fake` with a client-forged `createdAt` timestamp from 1999 instead of `request.time`.
13. **Driver Shift Forgery / Negative Totals**: Non-admin user attempts to create `/driverShifts/shift_hack` with another driver's `driverUid` or negative `cashToSettle` / `totalEarnings`.
14. **Immutable Shift Tampering**: Any user (including owner or admin) attempts `update` on `/driverShifts/shift_1` after closure.
