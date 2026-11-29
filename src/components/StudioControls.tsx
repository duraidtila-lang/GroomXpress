import React, { useEffect, useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useSalon } from '../context/SalonContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  APPOINTMENT_STATUS_META,
  buildDefaultSmsReminderMessage,
  createSafeId,
  DEFAULT_SMS_REMINDER_TEMPLATE,
  formatCents,
  formatIsoDateTimeShort,
  formatReadableDate,
  formatTimeSlotLabel,
  formatWorkingHoursSummary,
  generateTimeSlotsFromRange,
  getEffectiveWorkingHours,
  parseTimeToMinutes,
  WEEKDAY_OPTIONS,
} from '../lib/pricing';
import { dispatchServerSms } from '../lib/smsClient';
import {
  FIELD_LIMITS,
  type AppointmentRecord,
  type GroomerItem,
  type ReminderChannel,
  type ServiceCategory,
  type ServiceItem,
  type SmsTriggerRecord,
  type StudioWorkingHours,
} from '../types/domain';

type ControlTab =
  | 'services'
  | 'staff'
  | 'schedules'
  | 'attributes'
  | 'reminders'
  | 'reviews';

interface GroomerScheduleDraft {
  workingDays: number[];
  dailyTimeSlots: string[];
  blockedDates: string[];
  newSlotInput: string;
  newBlockedDateInput: string;
}

export function StudioControls() {
  const {
    user,
    isAdmin,
    allServices,
    allGroomers,
    studioOptions,
    appointments,
    customers,
    reminders,
    reviews,
    smsTriggers,
    smsGatewayConfigured,
    runSmsSyncNow,
    signInWithGoogle,
  } = useSalon();

  const [activeTab, setActiveTab] = useState<ControlTab>('services');
  const [feedback, setFeedback] = useState<string | null>(null);

  // --- Services state ---
  const [editingService, setEditingService] = useState<ServiceItem | null>(null);
  const [showServiceForm, setShowServiceForm] = useState(false);
  const [svcName, setSvcName] = useState('');
  const [svcCategory, setSvcCategory] = useState<ServiceCategory>('full_groom');
  const [svcPriceDollars, setSvcPriceDollars] = useState('95');
  const [svcDuration, setSvcDuration] = useState('90');
  const [svcDescription, setSvcDescription] = useState('');
  const [svcIncludedText, setSvcIncludedText] = useState('');
  const [svcActive, setSvcActive] = useState(true);
  const [savingService, setSavingService] = useState(false);

  // --- Staff state ---
  const [editingGroomer, setEditingGroomer] = useState<GroomerItem | null>(null);
  const [showGroomerForm, setShowGroomerForm] = useState(false);
  const [grmName, setGrmName] = useState('');
  const [grmRole, setGrmRole] = useState('');
  const [grmSpecialty, setGrmSpecialty] = useState('');
  const [grmYears, setGrmYears] = useState('5');
  const [grmBio, setGrmBio] = useState('');
  const [grmActive, setGrmActive] = useState(true);
  const [savingGroomer, setSavingGroomer] = useState(false);

  // --- Breeds / Colors / Characteristics state ---
  const [newBreed, setNewBreed] = useState('');
  const [newColor, setNewColor] = useState('');
  const [newCharacteristic, setNewCharacteristic] = useState('');
  const [savingOptions, setSavingOptions] = useState(false);

  // --- Reminders state ---
  const [selectedApptForReminder, setSelectedApptForReminder] =
    useState<AppointmentRecord | null>(null);
  const [reminderMessage, setReminderMessage] = useState('');
  const [sendingReminder, setSendingReminder] = useState(false);
  const [dispatchingTriggerId, setDispatchingTriggerId] = useState<string | null>(null);
  const [smsTemplateDraft, setSmsTemplateDraft] = useState(
    studioOptions.smsReminderTemplate || DEFAULT_SMS_REMINDER_TEMPLATE
  );
  const [savingSmsTemplate, setSavingSmsTemplate] = useState(false);
  const [runningSmsSweep, setRunningSmsSweep] = useState(false);

  // --- Reviews & Google Business Profile state ---
  const [gbpUrlDraft, setGbpUrlDraft] = useState(
    studioOptions.googleBusinessReviewUrl || ''
  );
  const [savingGbpUrl, setSavingGbpUrl] = useState(false);

  // --- Studio Working Hours & Per-Groomer Schedules state ---
  const effectiveWorkingHours = useMemo(
    () => getEffectiveWorkingHours(studioOptions),
    [studioOptions]
  );
  const [openDaysDraft, setOpenDaysDraft] = useState<number[]>(
    effectiveWorkingHours.openDays
  );
  const [openTimeDraft, setOpenTimeDraft] = useState(effectiveWorkingHours.openTime);
  const [closeTimeDraft, setCloseTimeDraft] = useState(effectiveWorkingHours.closeTime);
  const [slotIntervalDraft, setSlotIntervalDraft] = useState(
    String(effectiveWorkingHours.slotIntervalMinutes)
  );
  const [defaultSlotsDraft, setDefaultSlotsDraft] = useState<string[]>(
    effectiveWorkingHours.defaultTimeSlots
  );
  const [newStudioSlotInput, setNewStudioSlotInput] = useState('17:30');
  const [savingWorkingHours, setSavingWorkingHours] = useState(false);

  const [groomerSchedules, setGroomerSchedules] = useState<
    Record<string, GroomerScheduleDraft>
  >({});
  const [savingGroomerScheduleId, setSavingGroomerScheduleId] = useState<string | null>(
    null
  );

  useEffect(() => {
    setGbpUrlDraft(studioOptions.googleBusinessReviewUrl || '');
  }, [studioOptions.googleBusinessReviewUrl]);

  useEffect(() => {
    setSmsTemplateDraft(
      studioOptions.smsReminderTemplate || DEFAULT_SMS_REMINDER_TEMPLATE
    );
  }, [studioOptions.smsReminderTemplate]);

  useEffect(() => {
    setOpenDaysDraft(effectiveWorkingHours.openDays);
    setOpenTimeDraft(effectiveWorkingHours.openTime);
    setCloseTimeDraft(effectiveWorkingHours.closeTime);
    setSlotIntervalDraft(String(effectiveWorkingHours.slotIntervalMinutes));
    setDefaultSlotsDraft(effectiveWorkingHours.defaultTimeSlots);
  }, [effectiveWorkingHours]);

  useEffect(() => {
    setGroomerSchedules((prev) => {
      const next: Record<string, GroomerScheduleDraft> = {};
      for (const grm of allGroomers) {
        next[grm.id] = {
          workingDays:
            grm.workingDays && grm.workingDays.length > 0
              ? grm.workingDays
              : effectiveWorkingHours.openDays,
          dailyTimeSlots:
            grm.dailyTimeSlots && grm.dailyTimeSlots.length > 0
              ? [...grm.dailyTimeSlots].sort()
              : effectiveWorkingHours.defaultTimeSlots,
          blockedDates: grm.blockedDates ? [...grm.blockedDates].sort() : [],
          newSlotInput: prev[grm.id]?.newSlotInput || '08:30',
          newBlockedDateInput: prev[grm.id]?.newBlockedDateInput || '',
        };
      }
      return next;
    });
  }, [allGroomers, effectiveWorkingHours]);

  const upcomingAppointments = useMemo(
    () =>
      appointments.filter(
        (a) => a.status === 'pending' || a.status === 'confirmed'
      ),
    [appointments]
  );

  const customerById = useMemo(() => {
    const map = new Map(customers.map((c) => [c.id, c]));
    return map;
  }, [customers]);

  const remindedApptIds = useMemo(
    () => new Set(reminders.map((r) => r.appointmentId)),
    [reminders]
  );

  const dueSmsTriggers = useMemo(
    () =>
      smsTriggers.filter(
        (t) => t.status === 'scheduled' && Date.parse(t.sendAt) <= Date.now()
      ),
    [smsTriggers]
  );

  const smsTriggerCounts = useMemo(() => {
    let scheduled = 0;
    let sent = 0;
    let failed = 0;
    for (const t of smsTriggers) {
      if (t.status === 'scheduled') scheduled += 1;
      else if (t.status === 'sent') sent += 1;
      else if (t.status === 'failed') failed += 1;
    }
    return { scheduled, sent, failed };
  }, [smsTriggers]);

  const monthlyPerformance = useMemo(() => {
    const now = new Date();
    const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
      2,
      '0'
    )}`;
    const monthLabel = now.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });

    const statsByGroomer = new Map<
      string,
      { name: string; count: number; revenueCents: number }
    >();

    for (const appt of appointments) {
      if (appt.status === 'completed' && appt.date.startsWith(monthPrefix)) {
        const prev = statsByGroomer.get(appt.groomerId) ?? {
          name: appt.groomerName,
          count: 0,
          revenueCents: 0,
        };
        prev.count += 1;
        prev.revenueCents += appt.priceCents;
        statsByGroomer.set(appt.groomerId, prev);
      }
    }

    const rows: {
      id: string;
      displayName: string;
      roleTitle: string;
      completedCount: number;
      revenueCents: number;
    }[] = [];
    const seenIds = new Set<string>();

    for (const g of allGroomers) {
      seenIds.add(g.id);
      const st = statsByGroomer.get(g.id);
      rows.push({
        id: g.id,
        displayName: g.displayName,
        roleTitle: g.roleTitle,
        completedCount: st?.count ?? 0,
        revenueCents: st?.revenueCents ?? 0,
      });
    }

    for (const [groomerId, st] of statsByGroomer.entries()) {
      if (!seenIds.has(groomerId)) {
        rows.push({
          id: groomerId,
          displayName: st.name,
          roleTitle: 'Studio Stylist',
          completedCount: st.count,
          revenueCents: st.revenueCents,
        });
      }
    }

    rows.sort(
      (a, b) =>
        b.completedCount - a.completedCount ||
        a.displayName.localeCompare(b.displayName)
    );

    const totalCompleted = rows.reduce((sum, r) => sum + r.completedCount, 0);
    const totalRevenueCents = rows.reduce((sum, r) => sum + r.revenueCents, 0);

    return {
      monthLabel,
      rows,
      totalCompleted,
      totalRevenueCents,
    };
  }, [appointments, allGroomers]);

  const reviewStats = useMemo(() => {
    const total = reviews.length;
    const sum = reviews.reduce((acc, r) => acc + r.rating, 0);
    const avg = total > 0 ? (sum / total).toFixed(1) : '—';
    const googleEligible = reviews.filter((r) => r.rating >= 4).length;
    const googleClicks = reviews.filter((r) => r.googleReviewClicked).length;
    return { total, avg, googleEligible, googleClicks };
  }, [reviews]);

  if (!user) {
    return (
      <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-16">
        <div className="max-w-lg mx-auto bg-white border border-[#E5E5E0] rounded-xl p-8 text-center">
          <h1 className="font-display text-3xl font-semibold text-[#141413] mb-3">
            Studio Controls
          </h1>
          <p className="text-sm text-[#52524E] mb-6">
            Sign in with the studio administrator account to manage services, staff, dog attributes, and client reminders.
          </p>
          <button
            type="button"
            onClick={signInWithGoogle}
            className="px-6 py-2.5 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
          >
            Sign In with Google
          </button>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-16">
        <div className="max-w-lg mx-auto bg-white border border-[#E5E5E0] rounded-xl p-8 text-center">
          <h1 className="font-display text-3xl font-semibold text-[#141413] mb-3">
            Administrator Access Required
          </h1>
          <p className="text-sm text-[#52524E]">
            Signed in as {user.email}. Only salon administrators can modify services, staff, studio breeds/traits, and send client reminders.
          </p>
        </div>
      </div>
    );
  }

  // --- Handlers: Services ---
  const openServiceEditor = (svc?: ServiceItem) => {
    if (svc) {
      setEditingService(svc);
      setSvcName(svc.name);
      setSvcCategory(svc.category);
      setSvcPriceDollars(String(Math.round(svc.basePriceCents / 100)));
      setSvcDuration(String(svc.durationMinutes));
      setSvcDescription(svc.description);
      setSvcIncludedText(svc.includedItems.join('\n'));
      setSvcActive(svc.active !== false);
    } else {
      setEditingService(null);
      setSvcName('');
      setSvcCategory('full_groom');
      setSvcPriceDollars('85');
      setSvcDuration('60');
      setSvcDescription('');
      setSvcIncludedText('Botanical bath & blow-dry\nBrush-out & nail tidy');
      setSvcActive(true);
    }
    setShowServiceForm(true);
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = svcName.trim();
    const trimmedDesc = svcDescription.trim();
    const priceCents = Math.round(Number(svcPriceDollars) * 100);
    const durationMinutes = Math.round(Number(svcDuration));
    const includedItems = svcIncludedText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 12)
      .map((item) => item.slice(0, 100));

    if (
      trimmedName.length < FIELD_LIMITS.service.nameMin ||
      trimmedDesc.length < FIELD_LIMITS.service.descriptionMin ||
      Number.isNaN(priceCents) ||
      priceCents < 500 ||
      Number.isNaN(durationMinutes) ||
      durationMinutes < 5 ||
      includedItems.length === 0
    ) {
      setFeedback('Please enter valid service name, description, price ($5+), duration (5m+), and at least 1 included item.');
      return;
    }

    setSavingService(true);
    try {
      const payload = {
        name: trimmedName.slice(0, FIELD_LIMITS.service.nameMax),
        description: trimmedDesc.slice(0, FIELD_LIMITS.service.descriptionMax),
        category: svcCategory,
        durationMinutes,
        basePriceCents: priceCents,
        imageUrl: editingService?.imageUrl || '',
        includedItems,
        active: svcActive,
        sortOrder: editingService?.sortOrder ?? allServices.length + 1,
        updatedAt: serverTimestamp(),
      };

      if (editingService) {
        await updateDoc(doc(db, 'services', editingService.id), payload);
        setFeedback(`Updated service "${trimmedName}".`);
      } else {
        const newId = createSafeId('svc');
        await setDoc(doc(db, 'services', newId), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        setFeedback(`Added service "${trimmedName}".`);
      }
      setShowServiceForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'services');
    } finally {
      setSavingService(false);
    }
  };

  const handleDeleteService = async (serviceId: string) => {
    try {
      await deleteDoc(doc(db, 'services', serviceId));
      setFeedback('Service removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `services/${serviceId}`);
    }
  };

  // --- Handlers: Staff ---
  const openGroomerEditor = (grm?: GroomerItem) => {
    if (grm) {
      setEditingGroomer(grm);
      setGrmName(grm.displayName);
      setGrmRole(grm.roleTitle);
      setGrmSpecialty(grm.specialty);
      setGrmYears(String(grm.yearsExperience));
      setGrmBio(grm.bio);
      setGrmActive(grm.active !== false);
    } else {
      setEditingGroomer(null);
      setGrmName('');
      setGrmRole('Coat Stylist');
      setGrmSpecialty('');
      setGrmYears('3');
      setGrmBio('');
      setGrmActive(true);
    }
    setShowGroomerForm(true);
  };

  const handleSaveGroomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = grmName.trim();
    const trimmedRole = grmRole.trim();
    const trimmedSpec = grmSpecialty.trim();
    const trimmedBio = grmBio.trim();
    const yearsExperience = Math.max(0, Math.min(60, Math.round(Number(grmYears) || 0)));

    if (
      trimmedName.length < FIELD_LIMITS.groomer.displayNameMin ||
      trimmedRole.length < FIELD_LIMITS.groomer.roleTitleMin ||
      trimmedSpec.length < FIELD_LIMITS.groomer.specialtyMin ||
      trimmedBio.length < FIELD_LIMITS.groomer.bioMin
    ) {
      setFeedback('Please complete name, role, specialty, and bio (min 5 characters).');
      return;
    }

    setSavingGroomer(true);
    try {
      const payload = {
        displayName: trimmedName.slice(0, FIELD_LIMITS.groomer.displayNameMax),
        roleTitle: trimmedRole.slice(0, FIELD_LIMITS.groomer.roleTitleMax),
        specialty: trimmedSpec.slice(0, FIELD_LIMITS.groomer.specialtyMax),
        bio: trimmedBio.slice(0, FIELD_LIMITS.groomer.bioMax),
        portraitUrl: editingGroomer?.portraitUrl || '',
        yearsExperience,
        active: grmActive,
        workingDays:
          editingGroomer?.workingDays && editingGroomer.workingDays.length > 0
            ? editingGroomer.workingDays
            : effectiveWorkingHours.openDays,
        dailyTimeSlots:
          editingGroomer?.dailyTimeSlots && editingGroomer.dailyTimeSlots.length > 0
            ? editingGroomer.dailyTimeSlots
            : effectiveWorkingHours.defaultTimeSlots,
        blockedDates: editingGroomer?.blockedDates || [],
        updatedAt: serverTimestamp(),
      };

      if (editingGroomer) {
        await updateDoc(doc(db, 'groomers', editingGroomer.id), payload);
        setFeedback(`Updated staff member "${trimmedName}".`);
      } else {
        const newId = createSafeId('grm');
        await setDoc(doc(db, 'groomers', newId), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        setFeedback(`Added staff member "${trimmedName}".`);
      }
      setShowGroomerForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'groomers');
    } finally {
      setSavingGroomer(false);
    }
  };

  const handleDeleteGroomer = async (groomerId: string) => {
    try {
      await deleteDoc(doc(db, 'groomers', groomerId));
      setFeedback('Staff member removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `groomers/${groomerId}`);
    }
  };

  // --- Handlers: Breeds / Colors / Characteristics / Studio Options ---
  const saveStudioOptions = async (
    nextBreeds: string[],
    nextColors: string[],
    nextChars: string[]
  ) => {
    if (nextBreeds.length === 0 || nextColors.length === 0 || nextChars.length === 0) {
      setFeedback('Each list must keep at least 1 item.');
      return;
    }
    setSavingOptions(true);
    try {
      await setDoc(doc(db, 'studioOptions', 'catalog'), {
        breeds: nextBreeds.slice(0, 100),
        coatColors: nextColors.slice(0, 60),
        characteristics: nextChars.slice(0, 60),
        googleBusinessReviewUrl: studioOptions.googleBusinessReviewUrl || '',
        workingHours: effectiveWorkingHours,
        smsReminderTemplate:
          studioOptions.smsReminderTemplate || DEFAULT_SMS_REMINDER_TEMPLATE,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'studioOptions/catalog');
    } finally {
      setSavingOptions(false);
    }
  };

  const handleSaveGbpUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = gbpUrlDraft
      .trim()
      .slice(0, FIELD_LIMITS.studioOptions.googleBusinessReviewUrlMax);
    if (trimmed && !/^https?:\/\/.+/.test(trimmed)) {
      setFeedback(
        'Please enter a valid Google Business Profile review URL starting with https:// or http:// (or leave blank to clear).'
      );
      return;
    }
    setSavingGbpUrl(true);
    try {
      await setDoc(doc(db, 'studioOptions', 'catalog'), {
        breeds: studioOptions.breeds,
        coatColors: studioOptions.coatColors,
        characteristics: studioOptions.characteristics,
        googleBusinessReviewUrl: trimmed,
        workingHours: effectiveWorkingHours,
        smsReminderTemplate:
          studioOptions.smsReminderTemplate || DEFAULT_SMS_REMINDER_TEMPLATE,
        updatedAt: serverTimestamp(),
      });
      setFeedback(
        trimmed
          ? 'Linked GroomXpress Google Business Profile review URL saved.'
          : 'Cleared linked Google Business Profile review URL.'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'studioOptions/catalog');
    } finally {
      setSavingGbpUrl(false);
    }
  };

  // --- Handlers: Studio Working Hours & Groomer Schedules ---
  const handleToggleStudioOpenDay = (dayVal: number) => {
    setOpenDaysDraft((prev) => {
      if (prev.includes(dayVal)) {
        if (prev.length <= 1) {
          setFeedback('Keep at least 1 open day for GroomXpress.');
          return prev;
        }
        return prev.filter((d) => d !== dayVal);
      }
      return [...prev, dayVal];
    });
  };

  const handleGenerateStudioSlots = () => {
    if (parseTimeToMinutes(closeTimeDraft) <= parseTimeToMinutes(openTimeDraft)) {
      setFeedback('Closing time must be later than opening time.');
      return;
    }
    const interval = Math.max(30, Math.min(240, Number(slotIntervalDraft) || 90));
    const generated = generateTimeSlotsFromRange(
      openTimeDraft,
      closeTimeDraft,
      interval
    );
    setDefaultSlotsDraft(generated);
    setFeedback(
      `Generated ${generated.length} daily booking slot(s) from ${formatTimeSlotLabel(
        openTimeDraft
      )} to ${formatTimeSlotLabel(closeTimeDraft)}. Click "Save Working Hours" to apply.`
    );
  };

  const handleAddStudioDefaultSlot = () => {
    if (!FIELD_LIMITS.timePattern.test(newStudioSlotInput)) return;
    if (defaultSlotsDraft.includes(newStudioSlotInput)) return;
    if (defaultSlotsDraft.length >= 24) {
      setFeedback('Maximum of 24 daily booking slots reached.');
      return;
    }
    setDefaultSlotsDraft((prev) => [...prev, newStudioSlotInput].sort());
  };

  const handleRemoveStudioDefaultSlot = (slot: string) => {
    if (defaultSlotsDraft.length <= 1) {
      setFeedback('Keep at least 1 default booking slot.');
      return;
    }
    setDefaultSlotsDraft((prev) => prev.filter((s) => s !== slot));
  };

  const handleSaveWorkingHours = async (e: React.FormEvent) => {
    e.preventDefault();
    if (openDaysDraft.length === 0 || defaultSlotsDraft.length === 0) {
      setFeedback('Select at least 1 open day and 1 daily booking slot.');
      return;
    }
    if (parseTimeToMinutes(closeTimeDraft) <= parseTimeToMinutes(openTimeDraft)) {
      setFeedback('Closing time must be later than opening time.');
      return;
    }

    const nextHours: StudioWorkingHours = {
      openDays: [...openDaysDraft],
      openTime: openTimeDraft,
      closeTime: closeTimeDraft,
      slotIntervalMinutes: Math.max(
        30,
        Math.min(240, Math.round(Number(slotIntervalDraft) || 90))
      ),
      defaultTimeSlots: [...new Set(defaultSlotsDraft)].sort().slice(0, 24),
    };

    setSavingWorkingHours(true);
    try {
      await setDoc(doc(db, 'studioOptions', 'catalog'), {
        breeds: studioOptions.breeds,
        coatColors: studioOptions.coatColors,
        characteristics: studioOptions.characteristics,
        googleBusinessReviewUrl: studioOptions.googleBusinessReviewUrl || '',
        workingHours: nextHours,
        smsReminderTemplate:
          studioOptions.smsReminderTemplate || DEFAULT_SMS_REMINDER_TEMPLATE,
        updatedAt: serverTimestamp(),
      });
      setFeedback(
        `Saved GroomXpress working hours (${formatWorkingHoursSummary(nextHours)}).`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'studioOptions/catalog');
    } finally {
      setSavingWorkingHours(false);
    }
  };

  const updateGroomerDraft = (
    groomerId: string,
    updater: (draft: GroomerScheduleDraft) => GroomerScheduleDraft
  ) => {
    setGroomerSchedules((prev) => {
      const current = prev[groomerId];
      if (!current) return prev;
      return { ...prev, [groomerId]: updater(current) };
    });
  };

  const handleToggleGroomerDay = (groomerId: string, dayVal: number) => {
    updateGroomerDraft(groomerId, (draft) => {
      if (draft.workingDays.includes(dayVal)) {
        if (draft.workingDays.length <= 1) {
          setFeedback('Each groomer must have at least 1 working day (or mark Inactive in Staff).');
          return draft;
        }
        return {
          ...draft,
          workingDays: draft.workingDays.filter((d) => d !== dayVal),
        };
      }
      return { ...draft, workingDays: [...draft.workingDays, dayVal] };
    });
  };

  const handleAddGroomerSlot = (groomerId: string) => {
    updateGroomerDraft(groomerId, (draft) => {
      if (!FIELD_LIMITS.timePattern.test(draft.newSlotInput)) return draft;
      if (draft.dailyTimeSlots.includes(draft.newSlotInput)) return draft;
      if (draft.dailyTimeSlots.length >= 24) {
        setFeedback('Maximum of 24 daily time slots per groomer.');
        return draft;
      }
      return {
        ...draft,
        dailyTimeSlots: [...draft.dailyTimeSlots, draft.newSlotInput].sort(),
      };
    });
  };

  const handleRemoveGroomerSlot = (groomerId: string, slot: string) => {
    updateGroomerDraft(groomerId, (draft) => {
      if (draft.dailyTimeSlots.length <= 1) {
        setFeedback('Keep at least 1 daily slot for each groomer.');
        return draft;
      }
      return {
        ...draft,
        dailyTimeSlots: draft.dailyTimeSlots.filter((s) => s !== slot),
      };
    });
  };

  const handleAddGroomerBlockedDate = (groomerId: string) => {
    updateGroomerDraft(groomerId, (draft) => {
      const val = draft.newBlockedDateInput.trim();
      if (!FIELD_LIMITS.datePattern.test(val)) return draft;
      if (draft.blockedDates.includes(val)) return { ...draft, newBlockedDateInput: '' };
      if (draft.blockedDates.length >= 60) {
        setFeedback('Maximum of 60 blocked dates per groomer.');
        return draft;
      }
      return {
        ...draft,
        blockedDates: [...draft.blockedDates, val].sort(),
        newBlockedDateInput: '',
      };
    });
  };

  const handleRemoveGroomerBlockedDate = (groomerId: string, dateStr: string) => {
    updateGroomerDraft(groomerId, (draft) => ({
      ...draft,
      blockedDates: draft.blockedDates.filter((d) => d !== dateStr),
    }));
  };

  const handleSaveGroomerSchedule = async (grm: GroomerItem) => {
    const draft = groomerSchedules[grm.id];
    if (!draft) return;
    if (draft.workingDays.length === 0 || draft.dailyTimeSlots.length === 0) {
      setFeedback('Each groomer schedule requires at least 1 working day and 1 daily slot.');
      return;
    }
    setSavingGroomerScheduleId(grm.id);
    try {
      await updateDoc(doc(db, 'groomers', grm.id), {
        workingDays: draft.workingDays,
        dailyTimeSlots: [...new Set(draft.dailyTimeSlots)].sort().slice(0, 24),
        blockedDates: [...new Set(draft.blockedDates)].sort().slice(0, 60),
        updatedAt: serverTimestamp(),
      });
      setFeedback(`Updated daily schedule & slots for ${grm.displayName}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `groomers/${grm.id}`);
    } finally {
      setSavingGroomerScheduleId(null);
    }
  };

  const handleAddOption = async (
    kind: 'breeds' | 'coatColors' | 'characteristics',
    rawValue: string,
    clearFn: () => void
  ) => {
    const val = rawValue.trim();
    if (val.length < 2) return;
    const current = studioOptions[kind];
    if (current.some((x) => x.toLowerCase() === val.toLowerCase())) {
      clearFn();
      return;
    }
    const updated = [...current, val];
    await saveStudioOptions(
      kind === 'breeds' ? updated : studioOptions.breeds,
      kind === 'coatColors' ? updated : studioOptions.coatColors,
      kind === 'characteristics' ? updated : studioOptions.characteristics
    );
    clearFn();
    setFeedback(`Added "${val}".`);
  };

  const handleRemoveOption = async (
    kind: 'breeds' | 'coatColors' | 'characteristics',
    item: string
  ) => {
    const updated = studioOptions[kind].filter((x) => x !== item);
    await saveStudioOptions(
      kind === 'breeds' ? updated : studioOptions.breeds,
      kind === 'coatColors' ? updated : studioOptions.coatColors,
      kind === 'characteristics' ? updated : studioOptions.characteristics
    );
  };

  // --- Handlers: Reminders ---
  const openReminderComposer = (appt: AppointmentRecord) => {
    setSelectedApptForReminder(appt);
    setReminderMessage(
      buildDefaultSmsReminderMessage({
        customerName: appt.customerName,
        dogName: appt.dogName,
        serviceName: appt.serviceName,
        date: appt.date,
        timeSlot: appt.timeSlot,
        template: studioOptions.smsReminderTemplate,
      })
    );
  };

  const handleSaveSmsTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = smsTemplateDraft
      .trim()
      .slice(0, FIELD_LIMITS.studioOptions.smsReminderTemplateMax);
    if (trimmed.length < 10) {
      setFeedback('SMS reminder template must be at least 10 characters.');
      return;
    }
    setSavingSmsTemplate(true);
    try {
      await setDoc(doc(db, 'studioOptions', 'catalog'), {
        breeds: studioOptions.breeds,
        coatColors: studioOptions.coatColors,
        characteristics: studioOptions.characteristics,
        googleBusinessReviewUrl: studioOptions.googleBusinessReviewUrl || '',
        workingHours: effectiveWorkingHours,
        smsReminderTemplate: trimmed,
        updatedAt: serverTimestamp(),
      });
      setFeedback('Saved 24-hour automated SMS reminder template for future bookings.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'studioOptions/catalog');
    } finally {
      setSavingSmsTemplate(false);
    }
  };

  const handleRunAutomatedSmsSweep = async () => {
    setRunningSmsSweep(true);
    try {
      const result = await runSmsSyncNow();
      if (result.reconciledCount > 0) {
        setFeedback(
          `Automated 24h scheduler dispatched and synced ${result.reconciledCount} reminder(s).`
        );
      } else if (!result.gatewayConfigured) {
        setFeedback(
          '24h scheduler synced. Add TWILIO_* server secrets for automatic carrier SMS dispatch, or send due reminders manually below.'
        );
      } else {
        setFeedback('24h scheduler synced with Twilio gateway. No due reminders pending right now.');
      }
    } catch {
      setFeedback('Unable to sync with the 24h SMS scheduler right now.');
    } finally {
      setRunningSmsSweep(false);
    }
  };

  const dispatchReminder = async (channel: ReminderChannel) => {
    if (!selectedApptForReminder || !user) return;
    const customer = customerById.get(selectedApptForReminder.customerId);
    const trimmedMsg = reminderMessage.trim().slice(0, FIELD_LIMITS.reminder.messageMax);
    if (trimmedMsg.length < FIELD_LIMITS.reminder.messageMin) return;

    setSendingReminder(true);
    try {
      const remId = createSafeId('rem');
      await setDoc(doc(db, 'reminders', remId), {
        appointmentId: selectedApptForReminder.id,
        customerId: selectedApptForReminder.customerId,
        customerName: selectedApptForReminder.customerName,
        customerEmail: customer?.email || '',
        customerPhone: customer?.phone || '',
        dogName: selectedApptForReminder.dogName,
        appointmentDate: selectedApptForReminder.date,
        appointmentTime: selectedApptForReminder.timeSlot,
        channel,
        message: trimmedMsg,
        sentByUid: user.uid,
        createdAt: serverTimestamp(),
      });

      if (channel === 'copy' && navigator.clipboard) {
        await navigator.clipboard.writeText(trimmedMsg);
        setFeedback(`Reminder copied to clipboard & logged for ${selectedApptForReminder.customerName}.`);
      } else if (channel === 'email' && customer?.email) {
        const subject = encodeURIComponent(
          `Grooming Reminder for ${selectedApptForReminder.dogName} — GroomXpress`
        );
        const body = encodeURIComponent(trimmedMsg);
        window.location.href = `mailto:${customer.email}?subject=${subject}&body=${body}`;
        setFeedback(`Email reminder prepared & logged for ${customer.email}.`);
      } else if (channel === 'sms' && customer?.phone) {
        const body = encodeURIComponent(trimmedMsg);
        window.location.href = `sms:${customer.phone}?&body=${body}`;
        setFeedback(`SMS reminder prepared & logged for ${customer.phone}.`);
      } else {
        setFeedback(`Reminder logged for ${selectedApptForReminder.customerName}.`);
      }
      setSelectedApptForReminder(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'reminders');
    } finally {
      setSendingReminder(false);
    }
  };

  const handleDispatchSmsTrigger = async (trigger: SmsTriggerRecord) => {
    if (!user) return;
    setDispatchingTriggerId(trigger.id);
    try {
      const result = await dispatchServerSms(user, {
        triggerId: trigger.id,
        customerPhone: trigger.customerPhone,
        message: trigger.message,
      });

      if (result.provider === 'twilio' && !result.sent) {
        setFeedback(result.error || 'Unable to send SMS via Twilio.');
        return;
      }

      const cust = customerById.get(trigger.customerId);
      const sentIso = new Date().toISOString();
      const remId = createSafeId('rem');
      const batch = writeBatch(db);
      batch.update(doc(db, 'smsTriggers', trigger.id), {
        status: 'sent',
        deliveryProvider: result.sent ? 'twilio' : 'sms_link',
        sentAt: sentIso,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'appointments', trigger.appointmentId), {
        smsReminderStatus: 'sent',
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'reminders', remId), {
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
        sentByUid: user.uid,
        createdAt: serverTimestamp(),
      });
      await batch.commit();

      if (!result.sent && trigger.customerPhone) {
        window.location.href = `sms:${trigger.customerPhone}?&body=${encodeURIComponent(
          trigger.message
        )}`;
        setFeedback(
          `Prepared SMS reminder & logged 24h trigger for ${trigger.customerName}.`
        );
      } else {
        setFeedback(`Automated SMS reminder sent via Twilio to ${trigger.customerPhone}.`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `smsTriggers/${trigger.id}`);
    } finally {
      setDispatchingTriggerId(null);
    }
  };

  const handleDispatchAllDue = async () => {
    if (!user || dueSmsTriggers.length === 0) return;
    setDispatchingTriggerId('batch');
    let sentViaTwilio = 0;
    let loggedCount = 0;
    try {
      for (const trigger of dueSmsTriggers) {
        let deliveredByTwilio = false;
        if (smsGatewayConfigured && trigger.customerPhone) {
          const result = await dispatchServerSms(user, {
            triggerId: trigger.id,
            customerPhone: trigger.customerPhone,
            message: trigger.message,
          });
          deliveredByTwilio = result.sent;
        }
        const cust = customerById.get(trigger.customerId);
        const batch = writeBatch(db);
        batch.update(doc(db, 'smsTriggers', trigger.id), {
          status: 'sent',
          deliveryProvider: deliveredByTwilio ? 'twilio' : 'sms_link',
          sentAt: new Date().toISOString(),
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
          channel: deliveredByTwilio ? 'sms' : 'copy',
          message: trigger.message,
          sentByUid: user.uid,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
        if (deliveredByTwilio) sentViaTwilio += 1;
        loggedCount += 1;
      }
      if (loggedCount > 0) {
        setFeedback(
          sentViaTwilio > 0
            ? `Dispatched ${sentViaTwilio} due 24-hour SMS reminder(s) via Twilio.`
            : `Marked ${loggedCount} due 24-hour reminder(s) as sent and recorded them in the reminder log.`
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'smsTriggers');
    } finally {
      setDispatchingTriggerId(null);
    }
  };

  return (
    <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-8 lg:py-10">
      {/* Header */}
      <div className="pb-6 border-b border-[#E5E5E0]">
        <p className="text-xs text-[#6B6B65] mb-1">Studio / Controls</p>
        <h1 className="font-display text-3xl font-semibold text-[#141413] tracking-tight">
          Studio Management &amp; Client Reminders
        </h1>
      </div>

      {/* Current Month Groomer Performance Summary Card */}
      <section
        aria-label="Current month groomer performance summary"
        className="mt-6 bg-white border border-[#E5E5E0] rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#E5E5E0] bg-[#FAFAFA] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413]">
              {monthlyPerformance.monthLabel} · Groomer Performance
            </h2>
            <p className="text-xs text-[#6B6B65] mt-0.5">
              Total completed grooming appointments per stylist for the current month
            </p>
          </div>
          <div className="font-mono text-xs text-[#141413] tabular-nums shrink-0">
            <span className="font-semibold">
              {monthlyPerformance.totalCompleted}
            </span>{' '}
            completed ·{' '}
            <span className="font-semibold text-[#1B4332]">
              {formatCents(monthlyPerformance.totalRevenueCents)}
            </span>
          </div>
        </div>

        {monthlyPerformance.rows.length === 0 ? (
          <p className="p-5 text-xs text-[#6B6B65]">
            No groomers configured yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-[#E5E5E0]">
            {monthlyPerformance.rows.map((row) => {
              const sharePct =
                monthlyPerformance.totalCompleted > 0
                  ? Math.round(
                      (row.completedCount / monthlyPerformance.totalCompleted) * 100
                    )
                  : 0;
              return (
                <div
                  key={row.id}
                  className="bg-white p-5 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#141413] truncate">
                      {row.displayName}
                    </p>
                    <p className="text-xs text-[#6B6B65] truncate mt-0.5">
                      {row.roleTitle}
                    </p>
                    <p className="font-mono text-[11px] text-[#52524E] tabular-nums mt-2">
                      {formatCents(row.revenueCents)} completed
                      {monthlyPerformance.totalCompleted > 0
                        ? ` · ${sharePct}% share`
                        : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
                      {row.completedCount}
                    </p>
                    <p className="text-[11px] text-[#6B6B65]">
                      {row.completedCount === 1 ? 'appointment' : 'appointments'}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {feedback && (
        <div className="mt-4 p-3 text-xs text-[#1B4332] bg-[#1B4332]/8 border border-[#1B4332]/20 rounded-lg flex items-center justify-between gap-4">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss notice"
            className="p-1 hover:bg-[#1B4332]/10 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Segmented Tabs */}
      <div className="py-5 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-1 p-1 bg-[#EFEFEA] rounded-lg overflow-x-auto">
          {(
            [
              { id: 'services', label: `Services (${allServices.length})` },
              { id: 'staff', label: `Staff (${allGroomers.length})` },
              { id: 'schedules', label: 'Hours & Schedules' },
              { id: 'attributes', label: 'Breeds, Colors & Traits' },
              { id: 'reminders', label: `Client Reminders (${upcomingAppointments.length})` },
              { id: 'reviews', label: `Reviews & GBP (${reviews.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === tab.id
                  ? 'bg-white text-[#141413] shadow-xs'
                  : 'text-[#52524E] hover:text-[#141413]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'services' && (
          <button
            type="button"
            onClick={() => openServiceEditor()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Service</span>
          </button>
        )}

        {activeTab === 'staff' && (
          <button
            type="button"
            onClick={() => openGroomerEditor()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Staff Member</span>
          </button>
        )}
      </div>

      {/* TAB 1: SERVICES */}
      {activeTab === 'services' && (
        <div className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E5E0] bg-[#FAFAFA] text-xs font-medium text-[#6B6B65]">
                  <th className="py-3 px-4">Service Name</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Duration</th>
                  <th className="py-3 px-4">Base Price</th>
                  <th className="py-3 px-4">Visibility</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E0] text-sm">
                {allServices.map((svc) => (
                  <tr key={svc.id} className="hover:bg-[#FAFAFA]">
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-[#141413]">{svc.name}</p>
                      <p className="text-xs text-[#6B6B65] truncate max-w-md">
                        {svc.description}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#52524E] capitalize">
                      {svc.category === 'addon'
                        ? 'Add-On'
                        : svc.category.replace('_', ' ')}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums">
                      {svc.durationMinutes} min
                    </td>
                    <td className="py-3.5 px-4 font-mono font-medium tabular-nums">
                      {formatCents(svc.basePriceCents)}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium">
                      <span className={svc.active !== false ? 'text-[#15803D]' : 'text-[#6B6B65]'}>
                        {svc.active !== false ? 'Active' : 'Archived'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openServiceEditor(svc)}
                        className="px-3 py-1 text-xs font-medium text-[#141413] border border-[#E5E5E0] rounded hover:bg-[#F5F5F2]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteService(svc.id)}
                        className="px-2.5 py-1 text-xs text-[#B91C1C] hover:underline"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: STAFF */}
      {activeTab === 'staff' && (
        <div className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E5E0] bg-[#FAFAFA] text-xs font-medium text-[#6B6B65]">
                  <th className="py-3 px-4">Stylist Name</th>
                  <th className="py-3 px-4">Role &amp; Specialty</th>
                  <th className="py-3 px-4">Experience</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E0] text-sm">
                {allGroomers.map((grm) => (
                  <tr key={grm.id} className="hover:bg-[#FAFAFA]">
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-[#141413]">{grm.displayName}</p>
                      <p className="text-xs text-[#6B6B65] truncate max-w-sm">{grm.bio}</p>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="text-xs font-medium text-[#141413]">{grm.roleTitle}</p>
                      <p className="text-xs text-[#6B6B65]">{grm.specialty}</p>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums">
                      {grm.yearsExperience} yrs
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium">
                      <span className={grm.active !== false ? 'text-[#15803D]' : 'text-[#6B6B65]'}>
                        {grm.active !== false ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openGroomerEditor(grm)}
                        className="px-3 py-1 text-xs font-medium text-[#141413] border border-[#E5E5E0] rounded hover:bg-[#F5F5F2]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteGroomer(grm.id)}
                        className="px-2.5 py-1 text-xs text-[#B91C1C] hover:underline"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: BREEDS, COLORS & TRAITS */}
      {activeTab === 'attributes' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Breeds */}
          <div className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#141413]">
                Dog Breeds ({studioOptions.breeds.length})
              </h2>
              <p className="text-xs text-[#6B6B65] mt-0.5">
                Selectable presets when registering a dog profile.
              </p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newBreed}
                onChange={(e) => setNewBreed(e.target.value)}
                placeholder="Add breed (e.g. Bernedoodle)"
                className="flex-1 px-3 py-2 text-xs bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
              <button
                type="button"
                disabled={savingOptions}
                onClick={() =>
                  handleAddOption('breeds', newBreed, () => setNewBreed(''))
                }
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
              >
                Add
              </button>
            </div>
            <ul className="divide-y divide-[#E5E5E0] border-t border-[#E5E5E0] max-h-80 overflow-y-auto text-xs">
              {studioOptions.breeds.map((item) => (
                <li key={item} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#141413]">{item}</span>
                  <button
                    type="button"
                    disabled={savingOptions}
                    onClick={() => handleRemoveOption('breeds', item)}
                    aria-label={`Remove ${item}`}
                    className="p-1 text-[#6B6B65] hover:text-[#B91C1C]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* Coat Colors */}
          <div className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#141413]">
                Coat Colors ({studioOptions.coatColors.length})
              </h2>
              <p className="text-xs text-[#6B6B65] mt-0.5">
                Color markings available in dog profiles.
              </p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newColor}
                onChange={(e) => setNewColor(e.target.value)}
                placeholder="Add coat color (e.g. Merle)"
                className="flex-1 px-3 py-2 text-xs bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
              <button
                type="button"
                disabled={savingOptions}
                onClick={() =>
                  handleAddOption('coatColors', newColor, () => setNewColor(''))
                }
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
              >
                Add
              </button>
            </div>
            <ul className="divide-y divide-[#E5E5E0] border-t border-[#E5E5E0] max-h-80 overflow-y-auto text-xs">
              {studioOptions.coatColors.map((item) => (
                <li key={item} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#141413]">{item}</span>
                  <button
                    type="button"
                    disabled={savingOptions}
                    onClick={() => handleRemoveOption('coatColors', item)}
                    aria-label={`Remove ${item}`}
                    className="p-1 text-[#6B6B65] hover:text-[#B91C1C]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* Dog Characteristics */}
          <div className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#141413]">
                Dog Characteristics ({studioOptions.characteristics.length})
              </h2>
              <p className="text-xs text-[#6B6B65] mt-0.5">
                Handling &amp; coat tags shown on dog profiles.
              </p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newCharacteristic}
                onChange={(e) => setNewCharacteristic(e.target.value)}
                placeholder="Add trait (e.g. Sensitive Paws)"
                className="flex-1 px-3 py-2 text-xs bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
              <button
                type="button"
                disabled={savingOptions}
                onClick={() =>
                  handleAddOption('characteristics', newCharacteristic, () =>
                    setNewCharacteristic('')
                  )
                }
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
              >
                Add
              </button>
            </div>
            <ul className="divide-y divide-[#E5E5E0] border-t border-[#E5E5E0] max-h-80 overflow-y-auto text-xs">
              {studioOptions.characteristics.map((item) => (
                <li key={item} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#141413]">{item}</span>
                  <button
                    type="button"
                    disabled={savingOptions}
                    onClick={() => handleRemoveOption('characteristics', item)}
                    aria-label={`Remove ${item}`}
                    className="p-1 text-[#6B6B65] hover:text-[#B91C1C]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* TAB 4: CLIENT REMINDERS */}
      {activeTab === 'reminders' && (
        <div className="space-y-8">
          {/* Automated 24-Hour SMS Scheduler & Template Card */}
          <div className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E5E0] bg-[#FAFAFA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#141413]">
                  24-Hour Automated SMS Scheduler
                </h2>
                <p className="text-xs text-[#6B6B65] mt-0.5">
                  {smsGatewayConfigured
                    ? 'Twilio carrier auto-send active · Server sweeps due reminders every 30 seconds.'
                    : 'Background 24h queue active · Add TWILIO_* server environment secrets for automatic carrier delivery.'}
                </p>
              </div>
              <button
                type="button"
                disabled={runningSmsSweep}
                onClick={handleRunAutomatedSmsSweep}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${runningSmsSweep ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{runningSmsSweep ? 'Sweeping...' : 'Run 24h Scheduler Sweep'}</span>
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-4 grid grid-cols-2 gap-3">
                <div className="p-3 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg">
                  <p className="text-[11px] uppercase tracking-wider text-[#6B6B65]">
                    Scheduled
                  </p>
                  <p className="text-xl font-semibold text-[#141413] font-mono tabular-nums mt-0.5">
                    {smsTriggerCounts.scheduled}
                  </p>
                </div>
                <div className="p-3 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg">
                  <p className="text-[11px] uppercase tracking-wider text-[#6B6B65]">
                    Due Now
                  </p>
                  <p className="text-xl font-semibold text-[#B45309] font-mono tabular-nums mt-0.5">
                    {dueSmsTriggers.length}
                  </p>
                </div>
                <div className="p-3 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg">
                  <p className="text-[11px] uppercase tracking-wider text-[#6B6B65]">
                    Auto-Sent
                  </p>
                  <p className="text-xl font-semibold text-[#15803D] font-mono tabular-nums mt-0.5">
                    {smsTriggerCounts.sent}
                  </p>
                </div>
                <div className="p-3 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg">
                  <p className="text-[11px] uppercase tracking-wider text-[#6B6B65]">
                    Failed
                  </p>
                  <p className="text-xl font-semibold text-[#B91C1C] font-mono tabular-nums mt-0.5">
                    {smsTriggerCounts.failed}
                  </p>
                </div>
              </div>

              <form onSubmit={handleSaveSmsTemplate} className="lg:col-span-8 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="sms-template-input"
                    className="text-xs font-semibold text-[#141413]"
                  >
                    24-Hour Automated SMS Message Template
                  </label>
                  <span className="text-[11px] text-[#6B6B65] font-mono">
                    Tokens: {'{customerName}'} {'{dogName}'} {'{serviceName}'} {'{date}'} {'{time}'}
                  </span>
                </div>
                <textarea
                  id="sms-template-input"
                  rows={2}
                  maxLength={FIELD_LIMITS.studioOptions.smsReminderTemplateMax}
                  value={smsTemplateDraft}
                  onChange={(e) => setSmsTemplateDraft(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSmsTemplateDraft(DEFAULT_SMS_REMINDER_TEMPLATE)}
                    className="text-xs font-medium text-[#52524E] hover:text-[#141413] underline"
                  >
                    Reset to Default
                  </button>
                  <button
                    type="submit"
                    disabled={savingSmsTemplate}
                    className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
                  >
                    {savingSmsTemplate ? 'Saving...' : 'Save SMS Template'}
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Automated 24-Hour SMS Triggers Queue */}
          <div className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E5E0] bg-[#FAFAFA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#141413]">
                  Automated 24-Hour SMS Triggers ({smsTriggers.length})
                </h2>
                <p className="text-xs text-[#6B6B65] mt-0.5">
                  {smsGatewayConfigured
                    ? 'Twilio SMS gateway connected · Triggers dispatch automatically 24 hours before each appointment.'
                    : 'Scheduled during booking · Set TWILIO_* server secrets for automatic delivery, or dispatch due triggers via SMS.'}
                </p>
              </div>
              {dueSmsTriggers.length > 0 && (
                <button
                  type="button"
                  disabled={dispatchingTriggerId === 'batch'}
                  onClick={handleDispatchAllDue}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    Send Due Reminders ({dueSmsTriggers.length})
                  </span>
                </button>
              )}
            </div>

            {smsTriggers.length === 0 ? (
              <p className="p-6 text-xs text-[#6B6B65]">
                No automated 24-hour SMS triggers scheduled yet. Bookings created with the 24h SMS reminder toggle enabled will appear here automatically.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E5E0] bg-[#FAFAFA] text-xs font-medium text-[#6B6B65]">
                      <th className="py-2.5 px-4">Trigger Time (24h Prior)</th>
                      <th className="py-2.5 px-4">Appointment</th>
                      <th className="py-2.5 px-4">Client &amp; Phone</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-xs">
                    {smsTriggers.map((t) => {
                      const isDue =
                        t.status === 'scheduled' && Date.parse(t.sendAt) <= Date.now();
                      return (
                        <tr key={t.id} className="hover:bg-[#FAFAFA]">
                          <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-[#141413]">
                            {formatIsoDateTimeShort(t.sendAt)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <p className="font-medium text-[#141413]">
                              {t.dogName} · {t.serviceName}
                            </p>
                            <p className="text-[#6B6B65] tabular-nums">
                              {formatReadableDate(t.appointmentDate)} at{' '}
                              {formatTimeSlotLabel(t.appointmentTime)}
                            </p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-medium text-[#141413]">
                              {t.customerName}
                            </p>
                            <p className="font-mono text-[#52524E] tabular-nums">
                              {t.customerPhone}
                            </p>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`font-medium ${
                                t.status === 'sent'
                                  ? 'text-[#15803D]'
                                  : t.status === 'failed'
                                  ? 'text-[#B91C1C]'
                                  : t.status === 'cancelled'
                                  ? 'text-[#6B6B65]'
                                  : isDue
                                  ? 'text-[#B45309]'
                                  : 'text-[#1B4332]'
                              }`}
                            >
                              {t.status === 'sent'
                                ? `Sent (${t.deliveryProvider === 'twilio' ? 'Twilio' : 'SMS'})`
                                : t.status === 'failed'
                                ? 'Failed'
                                : t.status === 'cancelled'
                                ? 'Cancelled'
                                : isDue
                                ? 'Due Now'
                                : 'Scheduled'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {t.status === 'scheduled' || t.status === 'failed' ? (
                              <button
                                type="button"
                                disabled={dispatchingTriggerId === t.id}
                                onClick={() => handleDispatchSmsTrigger(t)}
                                className="px-3 py-1.5 text-xs font-medium text-[#141413] border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50"
                              >
                                {dispatchingTriggerId === t.id
                                  ? 'Sending...'
                                  : t.status === 'failed'
                                  ? 'Retry SMS'
                                  : 'Send SMS Now'}
                              </button>
                            ) : (
                              <span className="text-[#6B6B65]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Upcoming Appointments Queue */}
            <div className="lg:col-span-7 bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E5E5E0] bg-[#FAFAFA]">
                <h2 className="text-sm font-semibold text-[#141413]">
                  Upcoming Appointments ({upcomingAppointments.length})
                </h2>
              </div>
              {upcomingAppointments.length === 0 ? (
                <p className="p-6 text-sm text-[#52524E]">
                  No pending or confirmed appointments need reminders right now.
                </p>
              ) : (
                <ul className="divide-y divide-[#E5E5E0]">
                  {upcomingAppointments.map((appt) => {
                    const cust = customerById.get(appt.customerId);
                    const wasReminded = remindedApptIds.has(appt.id);
                    return (
                      <li
                        key={appt.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FAFAFA]"
                      >
                        <div>
                          <p className="text-sm font-medium text-[#141413]">
                            {appt.dogName} · {appt.customerName}
                          </p>
                          <p className="text-xs text-[#6B6B65] tabular-nums mt-0.5">
                            {formatReadableDate(appt.date)} at{' '}
                            {formatTimeSlotLabel(appt.timeSlot)} · {appt.serviceName} ·{' '}
                            <span className={APPOINTMENT_STATUS_META[appt.status].textClass}>
                              {APPOINTMENT_STATUS_META[appt.status].label}
                            </span>
                          </p>
                          {cust && (
                            <p className="text-xs text-[#52524E] font-mono tabular-nums mt-1">
                              {cust.phone} · {cust.email}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {wasReminded && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D]">
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Reminded</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => openReminderComposer(appt)}
                            className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
                          >
                            {wasReminded ? 'Send Again' : 'Send Reminder'}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Reminder Composer */}
            <div className="lg:col-span-5 bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#141413]">
                Reminder Composer
              </h2>
              {!selectedApptForReminder ? (
                <p className="text-xs text-[#52524E] leading-relaxed">
                  Select an upcoming appointment on the left to compose an email or SMS reminder and record it in your studio log.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="text-xs text-[#52524E] bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg p-3">
                    <p className="font-medium text-[#141413]">
                      To: {selectedApptForReminder.customerName} (for{' '}
                      {selectedApptForReminder.dogName})
                    </p>
                    <p className="mt-0.5 tabular-nums">
                      {customerById.get(selectedApptForReminder.customerId)?.email || 'No email'} ·{' '}
                      {customerById.get(selectedApptForReminder.customerId)?.phone || 'No phone'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                      Message
                    </label>
                    <textarea
                      rows={4}
                      maxLength={FIELD_LIMITS.reminder.messageMax}
                      value={reminderMessage}
                      onChange={(e) => setReminderMessage(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={sendingReminder}
                      onClick={() => dispatchReminder('email')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
                    >
                      <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Email &amp; Log</span>
                    </button>
                    <button
                      type="button"
                      disabled={sendingReminder}
                      onClick={() => dispatchReminder('sms')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50"
                    >
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>SMS &amp; Log</span>
                    </button>
                    <button
                      type="button"
                      disabled={sendingReminder}
                      onClick={() => dispatchReminder('copy')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50"
                    >
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copy &amp; Log</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Sent Reminders History */}
          <div className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E5E0] bg-[#FAFAFA]">
              <h2 className="text-sm font-semibold text-[#141413]">
                Sent Reminders Log ({reminders.length})
              </h2>
            </div>
            {reminders.length === 0 ? (
              <p className="p-6 text-xs text-[#6B6B65]">
                No client reminders logged yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E5E0] bg-[#FAFAFA] text-xs font-medium text-[#6B6B65]">
                      <th className="py-2.5 px-4">Appointment</th>
                      <th className="py-2.5 px-4">Client &amp; Dog</th>
                      <th className="py-2.5 px-4">Channel</th>
                      <th className="py-2.5 px-4">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-xs">
                    {reminders.map((r) => (
                      <tr key={r.id}>
                        <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                          {formatReadableDate(r.appointmentDate)} ·{' '}
                          {formatTimeSlotLabel(r.appointmentTime)}
                        </td>
                        <td className="py-3 px-4">
                          <span className="font-medium text-[#141413]">
                            {r.customerName}
                          </span>{' '}
                          · {r.dogName}
                        </td>
                        <td className="py-3 px-4 uppercase font-mono text-[#52524E]">
                          {r.channel}
                        </td>
                        <td className="py-3 px-4 text-[#52524E] max-w-md truncate">
                          {r.message}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: CLIENT REVIEWS & GOOGLE BUSINESS PROFILE */}
      {activeTab === 'reviews' && (
        <div className="space-y-6">
          {/* Linked GroomXpress Google Business Profile URL */}
          <div className="bg-white border border-[#E5E5E0] rounded-xl p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#E5E5E0]">
              <div>
                <h2 className="text-base font-semibold text-[#141413]">
                  Linked GroomXpress Google Business Profile
                </h2>
                <p className="text-xs text-[#6B6B65] mt-0.5">
                  Clients who submit 4 or 5 stars after check-out are automatically invited to post their review to this Google Business Profile link. Ratings of 1–3 stars stay private for internal follow-up.
                </p>
              </div>
              {studioOptions.googleBusinessReviewUrl && (
                <a
                  href={studioOptions.googleBusinessReviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B4332] hover:underline whitespace-nowrap shrink-0"
                >
                  <span>Test Google Profile Link</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              )}
            </div>

            <form
              onSubmit={handleSaveGbpUrl}
              className="mt-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-end"
            >
              <div className="flex-1">
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                  Google Business Profile Review URL
                </label>
                <input
                  type="url"
                  maxLength={FIELD_LIMITS.studioOptions.googleBusinessReviewUrlMax}
                  value={gbpUrlDraft}
                  onChange={(e) => setGbpUrlDraft(e.target.value)}
                  placeholder="https://g.page/r/your-groomxpress-profile-id/review"
                  className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                />
              </div>
              <button
                type="submit"
                disabled={savingGbpUrl}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {savingGbpUrl ? 'Saving...' : 'Save Google Profile Link'}
              </button>
            </form>
          </div>

          {/* 4-Column Review Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#E5E5E0] rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-[#E5E5E0] bg-white overflow-hidden">
            <div className="p-5">
              <p className="text-xs text-[#6B6B65]">Internal Reviews</p>
              <p className="font-mono text-2xl font-semibold text-[#141413] tabular-nums mt-1">
                {reviewStats.total}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#6B6B65]">Average Rating</p>
              <p className="font-mono text-2xl font-semibold text-[#D97706] tabular-nums mt-1">
                {reviewStats.avg} / 5
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#6B6B65]">4–5★ Google Eligible</p>
              <p className="font-mono text-2xl font-semibold text-[#1B4332] tabular-nums mt-1">
                {reviewStats.googleEligible}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#6B6B65]">Google Link Clicks</p>
              <p className="font-mono text-2xl font-semibold text-[#15803D] tabular-nums mt-1">
                {reviewStats.googleClicks}
              </p>
            </div>
          </div>

          {/* Internal Reviews List */}
          <div className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E5E0] bg-[#FAFAFA]">
              <h2 className="text-sm font-semibold text-[#141413]">
                Post-Checkout Internal Reviews ({reviews.length})
              </h2>
            </div>
            {reviews.length === 0 ? (
              <p className="p-6 text-xs text-[#6B6B65]">
                No post-checkout client reviews recorded yet. Clients are prompted for a 1–5 star rating immediately after check-out.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E5E0] bg-[#FAFAFA] text-xs font-medium text-[#6B6B65]">
                      <th className="py-2.5 px-4">Dog &amp; Owner</th>
                      <th className="py-2.5 px-4">Stylist</th>
                      <th className="py-2.5 px-4">Rating</th>
                      <th className="py-2.5 px-4">Feedback</th>
                      <th className="py-2.5 px-4">Google Profile Routing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-xs">
                    {reviews.map((rev) => (
                      <tr key={rev.id} className="hover:bg-[#FAFAFA]">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <p className="font-medium text-[#141413]">{rev.dogName}</p>
                          <p className="text-[#6B6B65]">{rev.customerName}</p>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap text-[#3F3F3B]">
                          {rev.groomerName}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="inline-flex items-center gap-0.5">
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star
                                key={s}
                                className={`w-3.5 h-3.5 ${
                                  s <= rev.rating
                                    ? 'text-[#D97706] fill-[#D97706]'
                                    : 'text-[#D4D4CE]'
                                }`}
                                aria-hidden="true"
                              />
                            ))}
                            <span className="ml-1.5 font-mono font-medium text-[#141413] tabular-nums">
                              {rev.rating}/5
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-[#3F3F3B] max-w-md">
                          {rev.comment ? (
                            <span>&ldquo;{rev.comment}&rdquo;</span>
                          ) : (
                            <span className="text-[#6B6B65] italic">No written comment</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {rev.googleReviewClicked ? (
                            <span className="inline-flex items-center gap-1 font-medium text-[#15803D]">
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Clicked to Google</span>
                            </span>
                          ) : rev.googleReviewPrompted ? (
                            <span className="font-medium text-[#1B4332]">
                              Prompted for Google (4–5★)
                            </span>
                          ) : (
                            <span className="text-[#6B6B65]">
                              Private Internal (1–3★)
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: WORKING HOURS & PER-GROOMER SCHEDULES */}
      {activeTab === 'schedules' && (
        <div className="space-y-8">
          {/* Studio Working Hours Card */}
          <form
            onSubmit={handleSaveWorkingHours}
            className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E5E5E0]">
              <div>
                <h2 className="text-base font-semibold text-[#141413] flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#1B4332]" aria-hidden="true" />
                  <span>GroomXpress Working Hours</span>
                </h2>
                <p className="text-xs text-[#6B6B65] mt-0.5">
                  Configure studio open days, operating hours, and default booking windows shown to clients during online booking.
                </p>
              </div>
              <span className="text-xs font-mono text-[#1B4332] bg-[#F0FDF4] border border-[#BBF7D0] px-3 py-1.5 rounded-lg tabular-nums shrink-0 self-start sm:self-auto">
                {formatWorkingHoursSummary({
                  openDays: openDaysDraft,
                  openTime: openTimeDraft,
                  closeTime: closeTimeDraft,
                  slotIntervalMinutes: Number(slotIntervalDraft) || 90,
                  defaultTimeSlots: defaultSlotsDraft,
                })}
              </span>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-2">
                Open Days of the Week
              </label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAY_OPTIONS.map((day) => {
                  const isOpen = openDaysDraft.includes(day.value);
                  return (
                    <button
                      key={day.value}
                      type="button"
                      onClick={() => handleToggleStudioOpenDay(day.value)}
                      className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors ${
                        isOpen
                          ? 'bg-[#1B4332] text-white border-[#1B4332]'
                          : 'bg-white text-[#52524E] border-[#E5E5E0] hover:text-[#141413]'
                      }`}
                    >
                      {day.short}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                  Opening Time
                </label>
                <input
                  type="time"
                  required
                  value={openTimeDraft}
                  onChange={(e) => setOpenTimeDraft(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                  Closing Time
                </label>
                <input
                  type="time"
                  required
                  value={closeTimeDraft}
                  onChange={(e) => setCloseTimeDraft(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                  Slot Interval
                </label>
                <select
                  value={slotIntervalDraft}
                  onChange={(e) => setSlotIntervalDraft(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                >
                  <option value="30">Every 30 min</option>
                  <option value="45">Every 45 min</option>
                  <option value="60">Every 60 min</option>
                  <option value="90">Every 90 min</option>
                  <option value="120">Every 120 min</option>
                </select>
              </div>
              <button
                type="button"
                onClick={handleGenerateStudioSlots}
                className="px-4 py-2 text-xs font-medium text-[#141413] bg-[#F5F5F2] border border-[#D4D4CE] rounded-lg hover:bg-[#EAEAE4] whitespace-nowrap"
              >
                Generate Slots from Hours
              </button>
            </div>

            <div className="pt-4 border-t border-[#E5E5E0] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <label className="block text-xs font-medium text-[#3F3F3B]">
                    Studio Default Daily Time Slots ({defaultSlotsDraft.length})
                  </label>
                  <p className="text-[11px] text-[#6B6B65]">
                    Used for any groomer without custom slot overrides, or as a quick template below.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    value={newStudioSlotInput}
                    onChange={(e) => setNewStudioSlotInput(e.target.value)}
                    aria-label="New studio default slot time"
                    className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={handleAddStudioDefaultSlot}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2]"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add Slot</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {defaultSlotsDraft.map((slot) => (
                  <div
                    key={slot}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E0] bg-[#FAFAFA] text-xs font-mono tabular-nums text-[#141413]"
                  >
                    <span>{formatTimeSlotLabel(slot)}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveStudioDefaultSlot(slot)}
                      aria-label={`Remove default slot ${formatTimeSlotLabel(slot)}`}
                      className="text-[#6B6B65] hover:text-[#B91C1C]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t border-[#E5E5E0] flex justify-end">
              <button
                type="submit"
                disabled={savingWorkingHours}
                className="px-5 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
              >
                {savingWorkingHours ? 'Saving...' : 'Save Working Hours'}
              </button>
            </div>
          </form>

          {/* Per-Groomer Daily Schedule Slots */}
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#141413]">
                Per-Groomer Daily Schedule Slots ({allGroomers.length})
              </h2>
              <p className="text-xs text-[#6B6B65] mt-0.5">
                Control which weekdays each groomer works, customize their daily appointment windows, and block specific dates off.
              </p>
            </div>

            <div className="space-y-4">
              {allGroomers.map((grm) => {
                const draft = groomerSchedules[grm.id];
                if (!draft) return null;
                const isSaving = savingGroomerScheduleId === grm.id;

                return (
                  <div
                    key={grm.id}
                    className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E5E5E0]">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-semibold text-[#141413]">
                            {grm.displayName}
                          </h3>
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                              grm.active !== false
                                ? 'bg-[#F0FDF4] text-[#15803D]'
                                : 'bg-[#F5F5F2] text-[#6B6B65]'
                            }`}
                          >
                            {grm.active !== false ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                        <p className="text-xs text-[#6B6B65] mt-0.5">
                          {grm.roleTitle} · {grm.specialty}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleSaveGroomerSchedule(grm)}
                        className="px-4 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50 whitespace-nowrap shrink-0 self-start sm:self-auto"
                      >
                        {isSaving ? 'Saving...' : `Save ${grm.displayName.split(' ')[0]}'s Schedule`}
                      </button>
                    </div>

                    {/* Working Days */}
                    <div>
                      <label className="block text-xs font-medium text-[#3F3F3B] mb-2">
                        Working Days
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {WEEKDAY_OPTIONS.map((day) => {
                          const worksDay = draft.workingDays.includes(day.value);
                          return (
                            <button
                              key={day.value}
                              type="button"
                              onClick={() => handleToggleGroomerDay(grm.id, day.value)}
                              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                                worksDay
                                  ? 'bg-[#1B4332] text-white border-[#1B4332]'
                                  : 'bg-white text-[#52524E] border-[#E5E5E0] hover:text-[#141413]'
                              }`}
                            >
                              {day.short}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Daily Time Slots */}
                    <div className="pt-4 border-t border-[#E5E5E0] space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-[#3F3F3B]">
                          Daily Schedule Slots ({draft.dailyTimeSlots.length})
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="time"
                            value={draft.newSlotInput}
                            onChange={(e) =>
                              updateGroomerDraft(grm.id, (d) => ({
                                ...d,
                                newSlotInput: e.target.value,
                              }))
                            }
                            aria-label={`New slot time for ${grm.displayName}`}
                            className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddGroomerSlot(grm.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2]"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Add Slot</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateGroomerDraft(grm.id, (d) => ({
                                ...d,
                                dailyTimeSlots: [...defaultSlotsDraft],
                              }))
                            }
                            className="px-3 py-1.5 text-xs text-[#52524E] bg-[#F5F5F2] border border-[#E5E5E0] rounded-lg hover:text-[#141413]"
                          >
                            Match Studio Default Slots
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {draft.dailyTimeSlots.map((slot) => (
                          <div
                            key={slot}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E0] bg-[#FAFAFA] text-xs font-mono tabular-nums text-[#141413]"
                          >
                            <span>{formatTimeSlotLabel(slot)}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveGroomerSlot(grm.id, slot)}
                              aria-label={`Remove ${formatTimeSlotLabel(slot)} for ${grm.displayName}`}
                              className="text-[#6B6B65] hover:text-[#B91C1C]"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Specific Blocked Dates / Days Off */}
                    <div className="pt-4 border-t border-[#E5E5E0] space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <label className="block text-xs font-medium text-[#3F3F3B] flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-[#52524E]" aria-hidden="true" />
                            <span>Blocked Dates / Days Off ({draft.blockedDates.length})</span>
                          </label>
                          <p className="text-[11px] text-[#6B6B65]">
                            Prevent online bookings for this stylist on specific vacation or personal dates.
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="date"
                            value={draft.newBlockedDateInput}
                            onChange={(e) =>
                              updateGroomerDraft(grm.id, (d) => ({
                                ...d,
                                newBlockedDateInput: e.target.value,
                              }))
                            }
                            aria-label={`Block date for ${grm.displayName}`}
                            className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddGroomerBlockedDate(grm.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2]"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Block Date</span>
                          </button>
                        </div>
                      </div>

                      {draft.blockedDates.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {draft.blockedDates.map((dateStr) => (
                            <div
                              key={dateStr}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-mono tabular-nums text-[#B91C1C]"
                            >
                              <span>{formatReadableDate(dateStr)}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleRemoveGroomerBlockedDate(grm.id, dateStr)
                                }
                                aria-label={`Unblock ${dateStr} for ${grm.displayName}`}
                                className="hover:text-[#7F1D1D]"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Service Modal */}
      {showServiceForm && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E0] mb-4">
              <h2 className="text-lg font-semibold text-[#141413]">
                {editingService ? 'Edit Grooming Service' : 'Add Grooming Service'}
              </h2>
              <button
                type="button"
                onClick={() => setShowServiceForm(false)}
                className="p-1 text-[#52524E] hover:text-[#141413]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveService} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                  Service Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.service.nameMax}
                  value={svcName}
                  onChange={(e) => setSvcName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4D4CE] rounded-lg"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                    Category
                  </label>
                  <select
                    value={svcCategory}
                    onChange={(e) => setSvcCategory(e.target.value as ServiceCategory)}
                    className="w-full px-2.5 py-2 text-sm border border-[#D4D4CE] rounded-lg bg-white"
                  >
                    <option value="full_groom">Full Groom</option>
                    <option value="bath_brush">Bath &amp; Brush</option>
                    <option value="puppy">Puppy</option>
                    <option value="specialty">Specialty</option>
                    <option value="addon">Add-On Treatment</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                    Base Price ($)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={1000}
                    required
                    value={svcPriceDollars}
                    onChange={(e) => setSvcPriceDollars(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-[#D4D4CE] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                    Duration (min)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={360}
                    required
                    value={svcDuration}
                    onChange={(e) => setSvcDuration(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-[#D4D4CE] rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                  Description *
                </label>
                <textarea
                  rows={2}
                  required
                  maxLength={FIELD_LIMITS.service.descriptionMax}
                  value={svcDescription}
                  onChange={(e) => setSvcDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4D4CE] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                  Included Steps (one per line) *
                </label>
                <textarea
                  rows={3}
                  required
                  value={svcIncludedText}
                  onChange={(e) => setSvcIncludedText(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#D4D4CE] rounded-lg"
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={svcActive}
                  onChange={(e) => setSvcActive(e.target.checked)}
                  className="w-4 h-4 accent-[#1B4332]"
                />
                <span>Visible on booking menu</span>
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
                <button
                  type="button"
                  onClick={() => setShowServiceForm(false)}
                  className="px-4 py-2 text-sm text-[#52524E]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingService}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg"
                >
                  {savingService ? 'Saving...' : 'Save Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Staff Modal */}
      {showGroomerForm && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E0] mb-4">
              <h2 className="text-lg font-semibold text-[#141413]">
                {editingGroomer ? 'Edit Staff Member' : 'Add Staff Member'}
              </h2>
              <button
                type="button"
                onClick={() => setShowGroomerForm(false)}
                className="p-1 text-[#52524E] hover:text-[#141413]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveGroomer} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                    Display Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.groomer.displayNameMax}
                    value={grmName}
                    onChange={(e) => setGrmName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#D4D4CE] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                    Role Title *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.groomer.roleTitleMax}
                    value={grmRole}
                    onChange={(e) => setGrmRole(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#D4D4CE] rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                    Specialty *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.groomer.specialtyMax}
                    value={grmSpecialty}
                    onChange={(e) => setGrmSpecialty(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#D4D4CE] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                    Years Exp.
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={grmYears}
                    onChange={(e) => setGrmYears(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-[#D4D4CE] rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                  Bio *
                </label>
                <textarea
                  rows={3}
                  required
                  maxLength={FIELD_LIMITS.groomer.bioMax}
                  value={grmBio}
                  onChange={(e) => setGrmBio(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4D4CE] rounded-lg"
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={grmActive}
                  onChange={(e) => setGrmActive(e.target.checked)}
                  className="w-4 h-4 accent-[#1B4332]"
                />
                <span>Available for online booking</span>
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
                <button
                  type="button"
                  onClick={() => setShowGroomerForm(false)}
                  className="px-4 py-2 text-sm text-[#52524E]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingGroomer}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg"
                >
                  {savingGroomer ? 'Saving...' : 'Save Staff'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
