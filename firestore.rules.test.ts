/**
 * Security Rules Verification Suite — Dirty Dozen Adversarial Payloads
 * Run against Firebase Emulator Suite (@firebase/rules-unit-testing) when emulator is active.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const dirtyDozenCases: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Shadow Update / Ghost Field on Customer Create',
    collection: 'customers',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      ownerUid: 'user_a',
      fullName: 'Alice',
      email: 'alice@example.com',
      phone: '555-0100',
      address: '',
      emergencyContact: '',
      preferredGroomerId: '',
      notes: '',
      createdByRole: 'customer',
      isAdmin: true,
    },
  },
  {
    id: 2,
    name: 'Identity Spoofing on Customer Create',
    collection: 'customers',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      ownerUid: 'user_b',
      fullName: 'Spoofed',
      email: 'spoof@example.com',
      phone: '555-0100',
      address: '',
      emergencyContact: '',
      preferredGroomerId: '',
      notes: '',
      createdByRole: 'customer',
    },
  },
  {
    id: 3,
    name: 'Unverified Email Write Rejection',
    collection: 'customers',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Admin Email Spoof with email_verified=false',
    collection: 'services',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Path Variable ID Poisoning',
    collection: 'dogs',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Orphan Dog Creation (Missing Parent Customer)',
    collection: 'dogs',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Cross-Tenant Dog Attachment',
    collection: 'dogs',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Appointment Status Shortcutting to confirmed/completed',
    collection: 'appointments',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Terminal State Reopening after completed/cancelled',
    collection: 'appointments',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Non-Atomic Appointment without BookedSlot lock',
    collection: 'appointments',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value Poisoning during Customer Cancel (mutating priceCents)',
    collection: 'appointments',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket PII List Query without ownerUid filter',
    collection: 'customers',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
];
