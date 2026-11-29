# Security Specification & TDD Plan — Hound & Coat

## 1. Data Invariants
1. **Default Deny**: Every unmatched path is denied read and write access (`/{document=**}`).
2. **PII Isolation**: Customer profiles (`customers`), dog profiles (`dogs`), and appointment records (`appointments`) contain PII and private behavioral/medical notes. Reads (`get`, `list`) are strictly restricted to the record owner (`resource.data.ownerUid == request.auth.uid`) or verified Salon Administrators (`isAdmin()` / `isBootstrappedAdmin()`).
3. **Zero-Trust Slot Locks**: Public schedule availability uses `/bookedSlots/{slotLockId}` containing only non-PII schedule coordinates (`date`, `timeSlot`, `groomerId`, `appointmentId`, `createdAt`). Creation requires atomic `existsAfter` verification of the corresponding `/appointments/{appointmentId}` document, and deletion requires admin or verified ownership of that parent appointment.
4. **Relational Integrity**:
   - A `Dog` cannot be created without an existing parent `Customer` whose `ownerUid` matches `incoming().ownerUid`.
   - An `Appointment` cannot be created without an existing `Customer`, `Dog` (belonging to that `Customer`), `Service`, `Groomer`, and atomic `BookedSlot` (`existsAfter`).
5. **Identity & Role Integrity**: Non-admins cannot create records with another user's `ownerUid`, cannot self-promote to `admins`, cannot create non-`pending` appointments, and cannot modify `groomerNotes`, `priceCents`, or `ownerUid`.
6. **Terminal State Locking**: Once an appointment reaches `completed` or `cancelled`, non-admins are blocked from mutating it.
7. **Temporal & Volumetric Integrity**: All `createdAt` and `updatedAt` fields must equal `request.time`. Every string field has strict `.size()` bounds and IDs match `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Ghost Field Shadow Write (`customers`)**: Authenticated user creates a customer with extra `{ isAdmin: true }` field. Must be rejected (`hasOnly`).
2. **Identity Spoofing (`customers`)**: User A creates a customer with `ownerUid: "userB_uid"`. Must be rejected.
3. **Unverified Email Bypass (`customers`)**: User with `email_verified: false` attempts to create a customer or booking. Must be rejected.
4. **Admin Email Spoof (`customers` / `services`)**: Attacker sets email to admin email with `email_verified: false` to read all customers or edit services. Must be rejected.
5. **ID Poisoning (`dogs`)**: User attempts to create `/dogs/invalid$id*123...` or 500-char ID. Must be rejected (`isValidId`).
6. **Orphan Dog Write (`dogs`)**: User creates a dog referencing a non-existent `customerId`. Must be rejected (`exists`).
7. **Cross-Tenant Dog Attachment (`dogs`)**: User A creates a dog referencing User B's `customerId`. Must be rejected (`get().data.ownerUid == incoming().ownerUid`).
8. **Appointment Status Shortcutting (`appointments`)**: Customer creates an appointment directly with `status: "confirmed"` or updates `status` from `pending` to `completed`. Must be rejected.
9. **Terminal State Reopening (`appointments`)**: Customer tries to update a `completed` or `cancelled` appointment back to `pending`. Must be rejected.
10. **Non-Atomic Orphaned Booking (`appointments`)**: Customer creates an appointment without creating the paired `/bookedSlots/{slotLockId}` in the same batch. Must be rejected (`existsAfter`).
11. **Value Poisoning (`appointments`)**: Customer cancels an appointment (`status: "cancelled"`) while also changing `priceCents: 0` or `groomerNotes: "free"`. Must be rejected (`affectedKeys().hasOnly`).
12. **Blanket PII Scrape (`customers` / `dogs`)**: Authenticated non-admin attempts `list` on `/customers` without a `where('ownerUid', '==', auth.uid)` filter. Must be rejected (`resource.data.ownerUid == request.auth.uid`).
