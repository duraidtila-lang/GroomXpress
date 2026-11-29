import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from '../lib/firebase';
import {
  DEFAULT_GROOMERS,
  DEFAULT_SERVICES,
  DEFAULT_STUDIO_OPTIONS,
  seedCatalogIfAdmin,
  seedDefaultAddOnsIfAdmin,
  seedStudioOptionsIfAdmin,
} from '../lib/seedData';
import { createSafeId } from '../lib/pricing';
import {
  fetchSmsGatewayStatus,
  syncServerSmsTriggers,
  type ServerSmsTriggerUpdate,
} from '../lib/smsClient';
import type {
  AppointmentRecord,
  BookedSlotRecord,
  CustomerRecord,
  DogRecord,
  GroomerItem,
  GroomingPhotoRecord,
  InternalReviewRecord,
  ReminderRecord,
  ServiceItem,
  SmsTriggerRecord,
  StudioOptionsRecord,
} from '../types/domain';

interface SalonContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  catalogSynced: boolean;
  dataLoading: boolean;
  services: ServiceItem[];
  allServices: ServiceItem[];
  groomers: GroomerItem[];
  allGroomers: GroomerItem[];
  studioOptions: StudioOptionsRecord;
  bookedSlots: BookedSlotRecord[];
  customers: CustomerRecord[];
  dogs: DogRecord[];
  appointments: AppointmentRecord[];
  reminders: ReminderRecord[];
  smsTriggers: SmsTriggerRecord[];
  groomingPhotos: GroomingPhotoRecord[];
  reviews: InternalReviewRecord[];
  smsGatewayConfigured: boolean;
  runSmsSyncNow: () => Promise<{
    reconciledCount: number;
    gatewayConfigured: boolean;
  }>;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const SalonContext = createContext<SalonContextValue | null>(null);

export function SalonProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [firestoreServices, setFirestoreServices] = useState<ServiceItem[]>([]);
  const [servicesLoaded, setServicesLoaded] = useState(false);
  const [firestoreGroomers, setFirestoreGroomers] = useState<GroomerItem[]>([]);
  const [groomersLoaded, setGroomersLoaded] = useState(false);
  const [studioOptions, setStudioOptions] = useState<StudioOptionsRecord>(
    DEFAULT_STUDIO_OPTIONS
  );
  const [optionsLoaded, setOptionsLoaded] = useState(false);
  const [optionsExists, setOptionsExists] = useState(false);
  const [bookedSlots, setBookedSlots] = useState<BookedSlotRecord[]>([]);

  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [dogs, setDogs] = useState<DogRecord[]>([]);
  const [appointments, setAppointments] = useState<AppointmentRecord[]>([]);
  const [reminders, setReminders] = useState<ReminderRecord[]>([]);
  const [smsTriggers, setSmsTriggers] = useState<SmsTriggerRecord[]>([]);
  const [groomingPhotos, setGroomingPhotos] = useState<GroomingPhotoRecord[]>([]);
  const [reviews, setReviews] = useState<InternalReviewRecord[]>([]);
  const [smsGatewayConfigured, setSmsGatewayConfigured] = useState(false);
  const [privateLoading, setPrivateLoading] = useState(false);

  const seededRef = useRef(false);
  const seededAddonsRef = useRef(false);
  const seededOptionsRef = useRef(false);
  const reconcilingTriggersRef = useRef<Set<string>>(new Set());
  const smsTriggersRef = useRef<SmsTriggerRecord[]>([]);
  const customersRef = useRef<CustomerRecord[]>([]);
  const appointmentsRef = useRef<AppointmentRecord[]>([]);

  smsTriggersRef.current = smsTriggers;
  customersRef.current = customers;
  appointmentsRef.current = appointments;

  // Test Firestore connectivity once on startup
  useEffect(() => {
    void testConnection();
  }, []);

  // Auth listener + admin check
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setIsAdmin(false);
        setCustomers([]);
        setDogs([]);
        setAppointments([]);
        setReminders([]);
        setSmsTriggers([]);
        setGroomingPhotos([]);
        setReviews([]);
        setSmsGatewayConfigured(false);
        setAuthReady(true);
        return;
      }

      const isBootstrapped =
        nextUser.emailVerified &&
        nextUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

      if (isBootstrapped) {
        setIsAdmin(true);
        setAuthReady(true);
        return;
      }

      try {
        const adminSnap = await getDoc(doc(db, 'admins', nextUser.uid));
        setIsAdmin(adminSnap.exists() && nextUser.emailVerified);
      } catch {
        setIsAdmin(false);
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  // Public catalog listeners (services, groomers, studioOptions, bookedSlots)
  useEffect(() => {
    const servicesQ = query(collection(db, 'services'), orderBy('sortOrder', 'asc'));
    const unsubServices = onSnapshot(
      servicesQ,
      (snap) => {
        setFirestoreServices(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceItem, 'id'>) }))
        );
        setServicesLoaded(true);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'services')
    );

    const unsubGroomers = onSnapshot(
      collection(db, 'groomers'),
      (snap) => {
        setFirestoreGroomers(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GroomerItem, 'id'>) }))
        );
        setGroomersLoaded(true);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'groomers')
    );

    const unsubOptions = onSnapshot(
      doc(db, 'studioOptions', 'catalog'),
      (snap) => {
        if (snap.exists()) {
          setStudioOptions(snap.data() as StudioOptionsRecord);
          setOptionsExists(true);
        } else {
          setOptionsExists(false);
        }
        setOptionsLoaded(true);
      },
      (error) => handleFirestoreError(error, OperationType.GET, 'studioOptions/catalog')
    );

    const unsubSlots = onSnapshot(
      collection(db, 'bookedSlots'),
      (snap) => {
        setBookedSlots(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BookedSlotRecord, 'id'>) }))
        );
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'bookedSlots')
    );

    return () => {
      unsubServices();
      unsubGroomers();
      unsubOptions();
      unsubSlots();
    };
  }, []);

  // Automatically seed services & groomers into Firestore when admin connects to empty catalog
  useEffect(() => {
    if (
      authReady &&
      isAdmin &&
      servicesLoaded &&
      groomersLoaded &&
      (firestoreServices.length === 0 || firestoreGroomers.length === 0) &&
      !seededRef.current
    ) {
      seededRef.current = true;
      seededAddonsRef.current = true;
      seededOptionsRef.current = true;
      void seedCatalogIfAdmin();
    }
  }, [authReady, isAdmin, servicesLoaded, groomersLoaded, firestoreServices.length, firestoreGroomers.length]);

  // Backfill default add-on treatments if catalog already existed before add-ons
  useEffect(() => {
    if (
      authReady &&
      isAdmin &&
      servicesLoaded &&
      firestoreServices.length > 0 &&
      !firestoreServices.some((s) => s.category === 'addon') &&
      !seededAddonsRef.current &&
      !seededRef.current
    ) {
      seededAddonsRef.current = true;
      void seedDefaultAddOnsIfAdmin();
    }
  }, [authReady, isAdmin, servicesLoaded, firestoreServices]);

  // Ensure studioOptions/catalog exists for existing admin databases
  useEffect(() => {
    if (
      authReady &&
      isAdmin &&
      optionsLoaded &&
      !optionsExists &&
      !seededOptionsRef.current &&
      !seededRef.current
    ) {
      seededOptionsRef.current = true;
      void seedStudioOptionsIfAdmin();
    }
  }, [authReady, isAdmin, optionsLoaded, optionsExists]);

  // Authenticated private collections (customers, dogs, appointments, reminders, smsTriggers)
  useEffect(() => {
    if (!authReady || !user) {
      setCustomers([]);
      setDogs([]);
      setAppointments([]);
      setReminders([]);
      setSmsTriggers([]);
      setGroomingPhotos([]);
      setReviews([]);
      setSmsGatewayConfigured(false);
      setPrivateLoading(false);
      return;
    }

    void fetchSmsGatewayStatus(user).then((status) => {
      setSmsGatewayConfigured(status.configured);
    });

    setPrivateLoading(true);
    let pendingCount = 3;
    const markReady = () => {
      pendingCount -= 1;
      if (pendingCount <= 0) setPrivateLoading(false);
    };

    const customersQ = isAdmin
      ? query(collection(db, 'customers'))
      : query(collection(db, 'customers'), where('ownerUid', '==', user.uid));

    const dogsQ = isAdmin
      ? query(collection(db, 'dogs'))
      : query(collection(db, 'dogs'), where('ownerUid', '==', user.uid));

    const appointmentsQ = isAdmin
      ? query(collection(db, 'appointments'))
      : query(collection(db, 'appointments'), where('ownerUid', '==', user.uid));

    const unsubCustomers = onSnapshot(
      customersQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CustomerRecord, 'id'>),
        }));
        list.sort((a, b) => a.fullName.localeCompare(b.fullName));
        setCustomers(list);
        markReady();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'customers')
    );

    const unsubDogs = onSnapshot(
      dogsQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DogRecord, 'id'>),
        }));
        list.sort((a, b) => a.name.localeCompare(b.name));
        setDogs(list);
        markReady();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'dogs')
    );

    const unsubAppointments = onSnapshot(
      appointmentsQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AppointmentRecord, 'id'>),
        }));
        list.sort((a, b) => {
          const cmp = a.date.localeCompare(b.date);
          return cmp !== 0 ? cmp : a.timeSlot.localeCompare(b.timeSlot);
        });
        setAppointments(list);
        markReady();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'appointments')
    );

    let unsubReminders: (() => void) | null = null;
    if (isAdmin) {
      unsubReminders = onSnapshot(
        collection(db, 'reminders'),
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ReminderRecord, 'id'>),
          }));
          list.sort((a, b) => {
            const ta = a.createdAt?.toMillis() ?? 0;
            const tb = b.createdAt?.toMillis() ?? 0;
            return tb - ta;
          });
          setReminders(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'reminders')
      );
    } else {
      setReminders([]);
    }

    const smsTriggersQ = isAdmin
      ? query(collection(db, 'smsTriggers'))
      : query(collection(db, 'smsTriggers'), where('ownerUid', '==', user.uid));

    const unsubSmsTriggers = onSnapshot(
      smsTriggersQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<SmsTriggerRecord, 'id'>),
        }));
        list.sort((a, b) => a.sendAt.localeCompare(b.sendAt));
        setSmsTriggers(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'smsTriggers')
    );

    const groomingPhotosQ = isAdmin
      ? query(collection(db, 'groomingPhotos'))
      : query(collection(db, 'groomingPhotos'), where('ownerUid', '==', user.uid));

    const unsubPhotos = onSnapshot(
      groomingPhotosQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<GroomingPhotoRecord, 'id'>),
        }));
        list.sort((a, b) => {
          const dateCmp = b.sessionDate.localeCompare(a.sessionDate);
          if (dateCmp !== 0) return dateCmp;
          return (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0);
        });
        setGroomingPhotos(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'groomingPhotos')
    );

    const reviewsQ = isAdmin
      ? query(collection(db, 'reviews'))
      : query(collection(db, 'reviews'), where('ownerUid', '==', user.uid));

    const unsubReviews = onSnapshot(
      reviewsQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<InternalReviewRecord, 'id'>),
        }));
        list.sort(
          (a, b) =>
            (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0)
        );
        setReviews(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'reviews')
    );

    return () => {
      unsubCustomers();
      unsubDogs();
      unsubAppointments();
      unsubReminders?.();
      unsubSmsTriggers();
      unsubPhotos();
      unsubReviews();
    };
  }, [authReady, user, isAdmin]);

  const reconcileServerUpdates = async (
    currentUser: User,
    updates: ServerSmsTriggerUpdate[]
  ): Promise<number> => {
    let reconciled = 0;
    for (const upd of updates) {
      if (reconcilingTriggersRef.current.has(upd.triggerId)) continue;
      const trigger = smsTriggersRef.current.find((t) => t.id === upd.triggerId);
      if (!trigger || trigger.status !== 'scheduled') continue;

      reconcilingTriggersRef.current.add(upd.triggerId);
      try {
        if (upd.status === 'sent') {
          const apptExists = appointmentsRef.current.some(
            (a) => a.id === trigger.appointmentId
          );
          if (!apptExists) continue;
          const cust = customersRef.current.find((c) => c.id === trigger.customerId);
          const batch = writeBatch(db);
          batch.update(doc(db, 'smsTriggers', trigger.id), {
            status: 'sent',
            deliveryProvider: 'twilio',
            sentAt: upd.sentAt || new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'appointments', trigger.appointmentId), {
            smsReminderStatus: 'sent',
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'reminders', createSafeId('rem')), {
            appointmentId: trigger.appointmentId,
            customerId: trigger.customerId,
            customerName: trigger.customerName,
            customerEmail: cust?.email || '',
            customerPhone: trigger.customerPhone,
            dogName: trigger.dogName,
            appointmentDate: trigger.appointmentDate,
            appointmentTime: trigger.appointmentTime,
            channel: 'sms',
            message: trigger.message,
            sentByUid: currentUser.uid,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
          reconciled += 1;
        } else if (upd.status === 'failed') {
          const batch = writeBatch(db);
          batch.update(doc(db, 'smsTriggers', trigger.id), {
            status: 'failed',
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
          reconciled += 1;
        }
      } catch {
        // Retry on next sync cycle if transient
      } finally {
        reconcilingTriggersRef.current.delete(upd.triggerId);
      }
    }
    return reconciled;
  };

  const runSmsSyncNow = async (): Promise<{
    reconciledCount: number;
    gatewayConfigured: boolean;
  }> => {
    if (!user || !isAdmin) {
      return { reconciledCount: 0, gatewayConfigured: smsGatewayConfigured };
    }
    const payload = smsTriggersRef.current.map((t) => ({
      triggerId: t.id,
      appointmentId: t.appointmentId,
      ownerUid: t.ownerUid,
      customerPhone: t.customerPhone,
      message: t.message,
      sendAt: t.sendAt,
      status: t.status,
    }));
    const syncRes = await syncServerSmsTriggers(user, payload);
    setSmsGatewayConfigured(syncRes.gatewayConfigured);
    const reconciledCount = await reconcileServerUpdates(user, syncRes.updates);
    return {
      reconciledCount,
      gatewayConfigured: syncRes.gatewayConfigured,
    };
  };

  // Sync admin 24h SMS triggers with server scheduler on change & every 30s
  useEffect(() => {
    if (!authReady || !user || !isAdmin) return;
    void runSmsSyncNow();
    const timer = setInterval(() => {
      void runSmsSyncNow();
    }, 30_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user, isAdmin, smsTriggers.length]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to sign in with Google.';
      setAuthError(msg);
    }
  };

  const signOutUser = async () => {
    setAuthError(null);
    await signOut(auth);
  };

  const allServices = useMemo<ServiceItem[]>(() => {
    if (firestoreServices.length > 0) return firestoreServices;
    return DEFAULT_SERVICES;
  }, [firestoreServices]);

  const services = useMemo<ServiceItem[]>(
    () => allServices.filter((s) => s.active !== false),
    [allServices]
  );

  const allGroomers = useMemo<GroomerItem[]>(() => {
    if (firestoreGroomers.length > 0) return firestoreGroomers;
    return DEFAULT_GROOMERS;
  }, [firestoreGroomers]);

  const groomers = useMemo<GroomerItem[]>(
    () => allGroomers.filter((g) => g.active !== false),
    [allGroomers]
  );

  const catalogSynced = firestoreServices.length > 0 && firestoreGroomers.length > 0;

  return (
    <SalonContext.Provider
      value={{
        user,
        authReady,
        isAdmin,
        catalogSynced,
        dataLoading: !servicesLoaded || !groomersLoaded || privateLoading,
        services,
        allServices,
        groomers,
        allGroomers,
        studioOptions,
        bookedSlots,
        customers,
        dogs,
        appointments,
        reminders,
        smsTriggers,
        groomingPhotos,
        reviews,
        smsGatewayConfigured,
        runSmsSyncNow,
        authError,
        signInWithGoogle,
        signOutUser,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </SalonContext.Provider>
  );
}

export function useSalon(): SalonContextValue {
  const ctx = useContext(SalonContext);
  if (!ctx) {
    throw new Error('useSalon must be used inside SalonProvider');
  }
  return ctx;
}
