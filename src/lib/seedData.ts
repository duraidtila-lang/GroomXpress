import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import type { GroomerItem, ServiceItem, StudioOptionsRecord } from '../types/domain';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  buildSlotLockId,
  createSafeId,
  DEFAULT_SMS_REMINDER_TEMPLATE,
  DEFAULT_STUDIO_WORKING_HOURS,
  getUpcomingDates,
} from './pricing';

export const DEFAULT_STUDIO_OPTIONS: Omit<StudioOptionsRecord, 'updatedAt'> = {
  breeds: [
    'Standard Poodle',
    'Miniature Poodle',
    'Goldendoodle',
    'Cavapoo',
    'Golden Retriever',
    'Australian Shepherd',
    'French Bulldog',
    'Shih Tzu',
    'Cavalier King Charles Spaniel',
    'Yorkshire Terrier',
    'Dachshund',
    'Mixed Breed',
  ],
  coatColors: [
    'Apricot',
    'Black',
    'Black & Tan',
    'Blue Merle',
    'Brindle',
    'Chocolate',
    'Cream',
    'Fawn',
    'Golden',
    'Red',
    'Silver / Gray',
    'Tricolor',
    'White',
  ],
  characteristics: [
    'Dryer Shy',
    'Sensitive Ears',
    'Nail Trim Wiggler',
    'Prone to Matting',
    'Senior Gentle Care',
    'Treat Motivated',
    'Happy Hoodie Needed',
    'Fragrance-Free Only',
  ],
  googleBusinessReviewUrl: '',
  workingHours: DEFAULT_STUDIO_WORKING_HOURS,
  smsReminderTemplate: DEFAULT_SMS_REMINDER_TEMPLATE,
};

export const HERO_STUDIO_IMAGE = '/src/assets/images/hero_grooming_studio_1795974539444.jpg';

export const DEFAULT_SERVICES: Omit<ServiceItem, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'svc_full_groom',
    name: 'Full Atelier Groom',
    description:
      'Complete coat styling with botanical hydro-bath, warm velocity blow-dry, hand-scissored breed trim, nail shaping, and ear care.',
    category: 'full_groom',
    durationMinutes: 90,
    basePriceCents: 9500,
    imageUrl: '/src/assets/images/service_full_groom_1795974537315.jpg',
    includedItems: [
      'Double oat & chamomile cleanse',
      'Hand-scissored & clipper breed styling',
      'Dremel nail buff & paw pad balm',
      'Gentle ear cleanse & sanitary trim',
    ],
    active: true,
    sortOrder: 1,
  },
  {
    id: 'svc_bath_brush',
    name: 'Botanical Bath & Brush',
    description:
      'Between-cut refresh designed to lift loose coat, soothe sensitive skin, and leave double or short coats plush and clean.',
    category: 'bath_brush',
    durationMinutes: 60,
    basePriceCents: 6500,
    imageUrl: '/src/assets/images/service_bath_brush_1795974540540.jpg',
    includedItems: [
      'Conditioning botanical bath',
      'Full brush-out & fluff blow-dry',
      'Nail trim & paw tidy',
      'Light face & feet neatening',
    ],
    active: true,
    sortOrder: 2,
  },
  {
    id: 'svc_puppy_intro',
    name: 'Puppy First Introduction',
    description:
      'Low-stimulation, confidence-building first session for puppies under 6 months to learn bath, dryer, and brush handling calmly.',
    category: 'puppy',
    durationMinutes: 45,
    basePriceCents: 5000,
    imageUrl: '/src/assets/images/service_puppy_intro_1795974540972.jpg',
    includedItems: [
      'Tear-free lavender puppy wash',
      'Low-decibel warm towel & gentle dry',
      'Eye, paw & sanitary tidy trim',
      'Positive-reinforcement brush intro',
    ],
    active: true,
    sortOrder: 3,
  },
  {
    id: 'svc_deshed',
    name: 'De-Shed & Undercoat Renewal',
    description:
      'Targeted undercoat release treatment for double-coated breeds such as Retrievers, Huskies, Corgis, and Shepherds.',
    category: 'specialty',
    durationMinutes: 75,
    basePriceCents: 8500,
    imageUrl: '',
    includedItems: [
      'Omega-rich coat release soak',
      'High-velocity undercoat blowout',
      'Carding & rake deshedding pass',
      'Nail buff & blueberry facial',
    ],
    active: true,
    sortOrder: 4,
  },
  {
    id: 'addon_blueberry_facial',
    name: 'Blueberry Brightening Facial',
    description:
      'Gentle tear-free botanical facial cleanse that softens muzzle fur and brightens tear-stain areas.',
    category: 'addon',
    durationMinutes: 10,
    basePriceCents: 1500,
    imageUrl: '',
    includedItems: [
      'Antioxidant blueberry wash',
      'Warm facial towel massage',
    ],
    active: true,
    sortOrder: 5,
  },
  {
    id: 'addon_teeth_brush',
    name: 'Fresh Breath Teeth Brushing',
    description:
      'Enzymatic mint gel brushing session to freshen breath and gently lift surface plaque.',
    category: 'addon',
    durationMinutes: 15,
    basePriceCents: 1800,
    imageUrl: '',
    includedItems: [
      'Canine enzymatic mint paste',
      'Gentle gum & tooth brush-out',
    ],
    active: true,
    sortOrder: 6,
  },
  {
    id: 'addon_paw_balm',
    name: 'Shea Paw & Nose Balm',
    description:
      'Restorative organic shea and calendula conditioning treatment for dry noses and paw pads.',
    category: 'addon',
    durationMinutes: 10,
    basePriceCents: 1200,
    imageUrl: '',
    includedItems: [
      'Warm paw wipe & trim tidy',
      'Organic shea pad & nose balm',
    ],
    active: true,
    sortOrder: 7,
  },
  {
    id: 'addon_nail_buff',
    name: 'Dremel Nail Buff Upgrade',
    description:
      'Precision diamond-bit rotary smoothing after clipping for snag-free, rounded nails.',
    category: 'addon',
    durationMinutes: 15,
    basePriceCents: 1600,
    imageUrl: '',
    includedItems: [
      'Smooth rounded nail shaping',
      'Gentle pad fur tidy',
    ],
    active: true,
    sortOrder: 8,
  },
  {
    id: 'addon_oatmeal_mask',
    name: 'Botanical Oatmeal Skin Mask',
    description:
      'Deep-moisture colloidal oatmeal & aloe coat wrap to calm dry, itchy, or seasonal skin.',
    category: 'addon',
    durationMinutes: 15,
    basePriceCents: 2200,
    imageUrl: '',
    includedItems: [
      '5-minute warm oatmeal wrap',
      'Cool soothing rinse',
    ],
    active: true,
    sortOrder: 9,
  },
];

export const DEFAULT_GROOMERS: Omit<GroomerItem, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'grm_claire',
    displayName: 'Claire Bennett',
    roleTitle: 'Lead Coat Stylist',
    specialty: 'Hand-Scissoring & Curly Coats',
    bio: 'Nine years specializing in Poodles, Doodles, and Bichon silhouettes using quiet, one-on-one table sessions.',
    portraitUrl: '/src/assets/images/groomer_portrait_1_1795974541883.jpg',
    yearsExperience: 9,
    active: true,
  },
  {
    id: 'grm_marcus',
    displayName: 'Marcus Reid',
    roleTitle: 'Senior Groomer',
    specialty: 'Double Coats & Terrier Stripping',
    bio: 'Former show-ring coat handler focused on double-coat health, natural breed proportions, and skin-barrier care.',
    portraitUrl: '/src/assets/images/groomer_portrait_2_1795974541745.jpg',
    yearsExperience: 11,
    active: true,
  },
  {
    id: 'grm_elena',
    displayName: 'Elena Vance',
    roleTitle: 'Fear-Free Specialist',
    specialty: 'Puppies, Seniors & Sensitive Dogs',
    bio: 'Certified low-stress handler guiding anxious rescues, young puppies, and senior companions at an unhurried pace.',
    portraitUrl: '',
    yearsExperience: 7,
    active: true,
  },
];

export async function seedCatalogIfAdmin(): Promise<void> {
  try {
    const [servicesSnap, groomersSnap, optionsSnap] = await Promise.all([
      getDocs(collection(db, 'services')),
      getDocs(collection(db, 'groomers')),
      getDoc(doc(db, 'studioOptions', 'catalog')),
    ]);

    const batch = writeBatch(db);
    let hasWrites = false;

    if (servicesSnap.empty) {
      for (const svc of DEFAULT_SERVICES) {
        const { id: svcId, ...svcData } = svc;
        batch.set(doc(db, 'services', svcId), {
          ...svcData,
          imageUrl: svcData.imageUrl || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        hasWrites = true;
      }
    }

    if (groomersSnap.empty) {
      for (const grm of DEFAULT_GROOMERS) {
        const { id: grmId, ...grmData } = grm;
        batch.set(doc(db, 'groomers', grmId), {
          ...grmData,
          portraitUrl: grmData.portraitUrl || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        hasWrites = true;
      }
    }

    if (!optionsSnap.exists()) {
      batch.set(doc(db, 'studioOptions', 'catalog'), {
        ...DEFAULT_STUDIO_OPTIONS,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }

    if (hasWrites) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'services/groomers/studioOptions');
  }
}

export async function seedDefaultAddOnsIfAdmin(): Promise<void> {
  try {
    const servicesSnap = await getDocs(collection(db, 'services'));
    const existingIds = new Set(servicesSnap.docs.map((d) => d.id));
    const hasAnyAddon = servicesSnap.docs.some(
      (d) => d.data().category === 'addon'
    );
    if (hasAnyAddon) return;

    const batch = writeBatch(db);
    let hasWrites = false;
    for (const svc of DEFAULT_SERVICES) {
      if (svc.category !== 'addon' || existingIds.has(svc.id)) continue;
      const { id: svcId, ...svcData } = svc;
      batch.set(doc(db, 'services', svcId), {
        ...svcData,
        imageUrl: svcData.imageUrl || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }
    if (hasWrites) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'services');
  }
}

export async function seedStudioOptionsIfAdmin(): Promise<void> {
  try {
    await setDoc(doc(db, 'studioOptions', 'catalog'), {
      ...DEFAULT_STUDIO_OPTIONS,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'studioOptions/catalog');
  }
}

export async function seedSampleClientsAndBookings(adminUid: string): Promise<void> {
  await seedCatalogIfAdmin();

  const dates = getUpcomingDates(7);
  const tomorrow = dates[1] ?? dates[0];
  const dayAfter = dates[2] ?? dates[0];

  const c1Id = createSafeId('cust');
  const c2Id = createSafeId('cust');
  const c3Id = createSafeId('cust');

  const customersBatch = writeBatch(db);

  customersBatch.set(doc(db, 'customers', c1Id), {
    ownerUid: adminUid,
    fullName: 'Hannah Brooks',
    email: 'hannah.brooks@example.com',
    phone: '(415) 555-0142',
    address: '214 Maplewood Ave',
    emergencyContact: 'David Brooks (415) 555-0199',
    preferredGroomerId: 'grm_claire',
    notes: 'Prefers morning drop-offs before 11 AM. Text upon completion.',
    internalNotes:
      'Staff note: Text 20 mins prior to pickup; Milo can be protective of back paws during nail buffing.',
    loyaltyPoints: 0,
    createdByRole: 'admin',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  customersBatch.set(doc(db, 'customers', c2Id), {
    ownerUid: adminUid,
    fullName: 'Noah Takahashi',
    email: 'noah.t@example.com',
    phone: '(415) 555-0178',
    address: '89 Cedar Street, Apt 3B',
    emergencyContact: 'Dr. Miller Vet Clinic (415) 555-0112',
    preferredGroomerId: 'grm_marcus',
    notes: 'Brings two dogs together when possible.',
    internalNotes:
      'Staff note: Schedule Kuma & Biscuit on adjacent tables; always inspect behind ears for seasonal burrs.',
    loyaltyPoints: 115,
    createdByRole: 'admin',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  customersBatch.set(doc(db, 'customers', c3Id), {
    ownerUid: adminUid,
    fullName: 'Sofia Alvarez',
    email: 'sofia.alvarez@example.com',
    phone: '(415) 555-0164',
    address: '407 Elmhurst Ln',
    emergencyContact: 'Mateo Alvarez (415) 555-0165',
    preferredGroomerId: 'grm_elena',
    notes: 'First-time studio client, puppy acclimation.',
    internalNotes:
      'Staff note: Allow 10 extra minutes at check-in so Pip settles calmly before table work.',
    loyaltyPoints: 0,
    createdByRole: 'admin',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await customersBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'customers');
  }

  const dogsBatch = writeBatch(db);

  const d1Id = createSafeId('dog');
  const d2Id = createSafeId('dog');
  const d3Id = createSafeId('dog');
  const d4Id = createSafeId('dog');

  dogsBatch.set(doc(db, 'dogs', d1Id), {
    customerId: c1Id,
    ownerUid: adminUid,
    name: 'Milo',
    breed: 'Standard Poodle',
    ageYears: 3,
    weightLbs: 48,
    sizeTier: 'large',
    coatType: 'curly',
    temperament: 'calm',
    rabiesVaccinated: true,
    vaccinationExpiry: '2027-08-15',
    allergies: 'Avoid artificial fragrance sprays',
    groomingNotes: '1/2 inch teddy bear trim on body, round fluff head and clean feet.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  dogsBatch.set(doc(db, 'dogs', d2Id), {
    customerId: c2Id,
    ownerUid: adminUid,
    name: 'Kuma',
    breed: 'Australian Shepherd',
    ageYears: 4,
    weightLbs: 42,
    sizeTier: 'medium',
    coatType: 'double',
    temperament: 'energetic',
    rabiesVaccinated: true,
    vaccinationExpiry: '2027-04-20',
    allergies: 'None',
    groomingNotes: 'Never shave body. Light feather tidy on legs and tail.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  dogsBatch.set(doc(db, 'dogs', d3Id), {
    customerId: c2Id,
    ownerUid: adminUid,
    name: 'Biscuit',
    breed: 'Golden Retriever',
    ageYears: 6,
    weightLbs: 66,
    sizeTier: 'large',
    coatType: 'double',
    temperament: 'calm',
    rabiesVaccinated: true,
    vaccinationExpiry: '2027-04-20',
    allergies: 'Sensitive ears — keep water out during rinse',
    groomingNotes: 'Loves gentle chest brushing and blueberry facial.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  dogsBatch.set(doc(db, 'dogs', d4Id), {
    customerId: c3Id,
    ownerUid: adminUid,
    name: 'Pip',
    breed: 'Cavapoo',
    ageYears: 0.5,
    weightLbs: 9,
    sizeTier: 'small',
    coatType: 'curly',
    temperament: 'nervous',
    rabiesVaccinated: true,
    vaccinationExpiry: '2027-10-01',
    allergies: 'None',
    groomingNotes: 'Use happy hoodie at low dryer speed; reward with freeze-dried beef treats.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await dogsBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'dogs');
  }

  const batch = writeBatch(db);

  const a1Id = createSafeId('appt');
  const lock1 = buildSlotLockId(tomorrow, 'grm_claire', '09:00');
  batch.set(doc(db, 'appointments', a1Id), {
    customerId: c1Id,
    customerName: 'Hannah Brooks',
    dogId: d1Id,
    dogName: 'Milo',
    dogBreed: 'Standard Poodle',
    ownerUid: adminUid,
    serviceId: 'svc_full_groom',
    serviceName: 'Full Atelier Groom',
    groomerId: 'grm_claire',
    groomerName: 'Claire Bennett',
    date: tomorrow,
    timeSlot: '09:00',
    durationMinutes: 120,
    priceCents: 12500,
    status: 'confirmed',
    coatCondition: 'well_maintained',
    clientNotes: 'Please keep ears a touch shorter this visit.',
    groomerNotes: 'Confirmed morning slot.',
    slotLockId: lock1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'bookedSlots', lock1), {
    date: tomorrow,
    timeSlot: '09:00',
    groomerId: 'grm_claire',
    appointmentId: a1Id,
    createdAt: serverTimestamp(),
  });

  const a2Id = createSafeId('appt');
  const lock2 = buildSlotLockId(dayAfter, 'grm_elena', '10:30');
  batch.set(doc(db, 'appointments', a2Id), {
    customerId: c3Id,
    customerName: 'Sofia Alvarez',
    dogId: d4Id,
    dogName: 'Pip',
    dogBreed: 'Cavapoo',
    ownerUid: adminUid,
    serviceId: 'svc_puppy_intro',
    serviceName: 'Puppy First Introduction',
    groomerId: 'grm_elena',
    groomerName: 'Elena Vance',
    date: dayAfter,
    timeSlot: '10:30',
    durationMinutes: 45,
    priceCents: 5000,
    status: 'pending',
    coatCondition: 'well_maintained',
    clientNotes: 'First ever salon visit!',
    groomerNotes: '',
    slotLockId: lock2,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'bookedSlots', lock2), {
    date: dayAfter,
    timeSlot: '10:30',
    groomerId: 'grm_elena',
    appointmentId: a2Id,
    createdAt: serverTimestamp(),
  });

  const today = dates[0];
  const a3Id = createSafeId('appt');
  const lock3 = buildSlotLockId(today, 'grm_marcus', '12:00');
  batch.set(doc(db, 'appointments', a3Id), {
    customerId: c2Id,
    customerName: 'Noah Takahashi',
    dogId: d2Id,
    dogName: 'Kuma',
    dogBreed: 'Australian Shepherd',
    ownerUid: adminUid,
    serviceId: 'svc_bath_brush',
    serviceName: 'Botanical Bath & Brush',
    groomerId: 'grm_marcus',
    groomerName: 'Marcus Reid',
    date: today,
    timeSlot: '12:00',
    durationMinutes: 75,
    priceCents: 8000,
    status: 'in_progress',
    coatCondition: 'light_tangling',
    clientNotes: 'Focus on brushing out undercoat around hind legs.',
    groomerNotes: 'Bath complete, currently towel & fluff drying.',
    slotLockId: lock3,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'bookedSlots', lock3), {
    date: today,
    timeSlot: '12:00',
    groomerId: 'grm_marcus',
    appointmentId: a3Id,
    createdAt: serverTimestamp(),
  });

  const a4Id = createSafeId('appt');
  const lock4 = buildSlotLockId(today, 'grm_claire', '09:00');
  batch.set(doc(db, 'appointments', a4Id), {
    customerId: c2Id,
    customerName: 'Noah Takahashi',
    dogId: d3Id,
    dogName: 'Biscuit',
    dogBreed: 'Golden Retriever',
    ownerUid: adminUid,
    serviceId: 'svc_deshed',
    serviceName: 'De-Shed & Undercoat Renewal',
    groomerId: 'grm_claire',
    groomerName: 'Claire Bennett',
    date: today,
    timeSlot: '09:00',
    durationMinutes: 105,
    priceCents: 11500,
    status: 'completed',
    coatCondition: 'well_maintained',
    clientNotes: 'Blueberry facial if available.',
    groomerNotes: 'Undercoat released cleanly; ready for pickup.',
    slotLockId: lock4,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'bookedSlots', lock4), {
    date: today,
    timeSlot: '09:00',
    groomerId: 'grm_claire',
    appointmentId: a4Id,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'customers/dogs/appointments');
  }
}
