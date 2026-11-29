import React, { useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  Bell,
  CalendarClock,
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  LogIn,
  LogOut,
  Mail,
  MessageSquare,
  Play,
  Send,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { ReviewModal } from './ReviewModal';
import { useSalon } from '../context/SalonContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  APPOINTMENT_STATUS_META,
  APPOINTMENT_STATUS_ORDER,
  DEFAULT_GROOMING_INTERVAL_WEEKS,
  addWeeksToIsoDate,
  buildDefaultSmsReminderMessage,
  buildRebookDueMessage,
  calculateLoyaltyPoints,
  compute24hReminderTiming,
  createSafeId,
  formatCents,
  formatIsoDateTimeShort,
  formatIsoTimeShort,
  formatReadableDate,
  formatTimeSlotLabel,
  getTodayIsoDate,
  isAppointmentReminderDue,
} from '../lib/pricing';
import {
  cancelServerSmsTrigger,
  dispatchServerSms,
  scheduleServerSmsTrigger,
} from '../lib/smsClient';
import {
  FIELD_LIMITS,
  type AppointmentRecord,
  type AppointmentStatus,
  type CustomerRecord,
  type ReminderChannel,
  type SmsTriggerRecord,
} from '../types/domain';

interface ScheduleViewProps {
  onNewBooking: () => void;
}

type StatusFilter = 'all' | AppointmentStatus;
type ScheduleViewTab = 'today' | 'checkout' | 'all';
type DogProgressStage = 0 | 1 | 2 | 3 | -1;

function getDogProgressStage(appt: AppointmentRecord): DogProgressStage {
  if (appt.status === 'cancelled') return -1;
  if (appt.status === 'completed' || Boolean(appt.checkedOutAt)) return 3;
  if (appt.status === 'in_progress' && Boolean(appt.startedAt)) return 2;
  if (appt.status === 'in_progress' || Boolean(appt.checkedInAt)) return 1;
  return 0;
}

function getAppointmentServicesList(appt: AppointmentRecord): string[] {
  if (appt.serviceNames && appt.serviceNames.length > 0) {
    return appt.serviceNames;
  }
  return appt.serviceName ? [appt.serviceName] : [];
}

interface DueReminderEntry {
  appointment: AppointmentRecord;
  customer?: CustomerRecord;
  trigger?: SmsTriggerRecord;
  message: string;
  reason: 'scheduled_trigger' | 'within_24h';
}

export function ScheduleView({ onNewBooking }: ScheduleViewProps) {
  const {
    user,
    isAdmin,
    dataLoading,
    appointments,
    customers,
    dogs,
    groomers,
    reminders,
    reviews,
    smsTriggers,
    smsGatewayConfigured,
    signInWithGoogle,
  } = useSalon();

  const triggerByAppointmentId = useMemo(
    () => new Map(smsTriggers.map((t) => [t.appointmentId, t])),
    [smsTriggers]
  );

  const triggerById = useMemo(
    () => new Map(smsTriggers.map((t) => [t.id, t])),
    [smsTriggers]
  );

  const customerById = useMemo(
    () => new Map(customers.map((c) => [c.id, c])),
    [customers]
  );

  const dogById = useMemo(() => new Map(dogs.map((d) => [d.id, d])), [dogs]);

  const remindedAppointmentIds = useMemo(
    () => new Set(reminders.map((r) => r.appointmentId)),
    [reminders]
  );

  const reviewByAppointmentId = useMemo(
    () => new Map(reviews.map((r) => [r.appointmentId, r])),
    [reviews]
  );

  const unreviewedCompletedAppts = useMemo(
    () =>
      appointments.filter(
        (a) => a.status === 'completed' && !reviewByAppointmentId.has(a.id)
      ),
    [appointments, reviewByAppointmentId]
  );

  const [activeTab, setActiveTab] = useState<ScheduleViewTab>(
    isAdmin ? 'today' : 'all'
  );
  const hasUserSelectedTabRef = useRef(false);
  useEffect(() => {
    if (!hasUserSelectedTabRef.current) {
      setActiveTab(isAdmin ? 'today' : 'all');
    }
  }, [isAdmin]);

  const selectTab = (tab: ScheduleViewTab) => {
    hasUserSelectedTabRef.current = true;
    setActiveTab(tab);
  };

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [groomerFilter, setGroomerFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [editingNotesAppt, setEditingNotesAppt] = useState<AppointmentRecord | null>(
    null
  );
  const [notesDraft, setNotesDraft] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSuccess, setStatusSuccess] = useState<string | null>(null);

  // Check-In modal state
  const [checkInAppt, setCheckInAppt] = useState<AppointmentRecord | null>(null);
  const [checkInNotesDraft, setCheckInNotesDraft] = useState('');

  // Check-Out modal state
  const [checkOutAppt, setCheckOutAppt] = useState<AppointmentRecord | null>(null);
  const [checkOutNotesDraft, setCheckOutNotesDraft] = useState('');
  const [checkOutWeeksDraft, setCheckOutWeeksDraft] = useState<number>(
    DEFAULT_GROOMING_INTERVAL_WEEKS
  );
  const [checkOutIncludeDueNotice, setCheckOutIncludeDueNotice] = useState(true);
  const [checkOutScheduleFollowUp, setCheckOutScheduleFollowUp] = useState(true);

  // Per-appointment Check-Out tab drafts (independent per dog)
  const [dueWeeksByApptId, setDueWeeksByApptId] = useState<Record<string, number>>({});
  const [dueMessageByApptId, setDueMessageByApptId] = useState<Record<string, string>>(
    {}
  );
  const [scheduleFollowUpByApptId, setScheduleFollowUpByApptId] = useState<
    Record<string, boolean>
  >({});

  // Due Reminders modal state
  const [showDueRemindersModal, setShowDueRemindersModal] = useState(false);
  const [sendingDueId, setSendingDueId] = useState<string | null>(null);

  // Post-Checkout Review modal state
  const [reviewTargetAppt, setReviewTargetAppt] =
    useState<AppointmentRecord | null>(null);

  const todayIso = getTodayIsoDate();

  const todayAppointments = useMemo(() => {
    return appointments
      .filter((a) => a.date === todayIso)
      .sort((a, b) => a.timeSlot.localeCompare(b.timeSlot));
  }, [appointments, todayIso]);

  const todayStageStats = useMemo(() => {
    let waiting = 0;
    let checkedIn = 0;
    let started = 0;
    let checkedOut = 0;
    for (const appt of todayAppointments) {
      const stage = getDogProgressStage(appt);
      if (stage === 0) waiting += 1;
      else if (stage === 1) checkedIn += 1;
      else if (stage === 2) started += 1;
      else if (stage === 3) checkedOut += 1;
    }
    return {
      totalActive: waiting + checkedIn + started + checkedOut,
      waiting,
      checkedIn,
      started,
      checkedOut,
    };
  }, [todayAppointments]);

  const checkOutQueueAppointments = useMemo(() => {
    const inProgress = appointments
      .filter((a) => a.status === 'in_progress')
      .sort((a, b) => `${a.date}T${a.timeSlot}`.localeCompare(`${b.date}T${b.timeSlot}`));
    const completedToday = appointments
      .filter((a) => a.status === 'completed' && a.date === todayIso)
      .sort((a, b) => b.timeSlot.localeCompare(a.timeSlot));
    const completedEarlier = appointments
      .filter((a) => a.status === 'completed' && a.date !== todayIso)
      .sort((a, b) => `${b.date}T${b.timeSlot}`.localeCompare(`${a.date}T${a.timeSlot}`))
      .slice(0, 12);
    return [...inProgress, ...completedToday, ...completedEarlier];
  }, [appointments, todayIso]);

  const getInitialWeeksForAppt = (appt: AppointmentRecord): number => {
    const draft = dueWeeksByApptId[appt.id];
    if (typeof draft === 'number' && draft >= 1 && draft <= 52) {
      return draft;
    }
    const dogWeeks = dogById.get(appt.dogId)?.groomingIntervalWeeks;
    const raw = appt.rebookWeeks ?? dogWeeks ?? DEFAULT_GROOMING_INTERVAL_WEEKS;
    return Math.max(1, Math.min(52, Math.round(raw)));
  };

  const handleChangeApptDueWeeks = (appt: AppointmentRecord, nextRaw: number) => {
    const clamped = Math.max(1, Math.min(52, Math.round(nextRaw || 6)));
    setDueWeeksByApptId((prev) => ({ ...prev, [appt.id]: clamped }));
    const nextDue = addWeeksToIsoDate(appt.date || todayIso, clamped);
    setDueMessageByApptId((prev) => ({
      ...prev,
      [appt.id]: buildRebookDueMessage({
        customerName: appt.customerName,
        dogName: appt.dogName,
        weeks: clamped,
        dueDateIso: nextDue,
      }),
    }));
  };

  const dueReminderEntries = useMemo<DueReminderEntry[]>(() => {
    if (!isAdmin) return [];
    const nowMs = Date.now();
    const list: DueReminderEntry[] = [];

    for (const appt of appointments) {
      if (
        appt.status === 'completed' ||
        appt.status === 'cancelled' ||
        appt.status === 'in_progress'
      ) {
        continue;
      }
      const trigger = triggerByAppointmentId.get(appt.id);
      if (
        trigger?.status === 'sent' ||
        appt.smsReminderStatus === 'sent' ||
        remindedAppointmentIds.has(appt.id)
      ) {
        continue;
      }

      const triggerDue =
        trigger?.status === 'scheduled' && Date.parse(trigger.sendAt) <= nowMs;
      const withinWindow = isAppointmentReminderDue(appt.date, appt.timeSlot, nowMs);

      if (!triggerDue && !withinWindow) continue;

      const message = (
        trigger?.message ||
        buildDefaultSmsReminderMessage({
          customerName: appt.customerName,
          dogName: appt.dogName,
          serviceName: appt.serviceName,
          date: appt.date,
          timeSlot: appt.timeSlot,
        })
      ).slice(0, FIELD_LIMITS.reminder.messageMax);

      list.push({
        appointment: appt,
        customer: customerById.get(appt.customerId),
        trigger,
        message,
        reason: triggerDue ? 'scheduled_trigger' : 'within_24h',
      });
    }

    return list.sort((a, b) =>
      `${a.appointment.date}T${a.appointment.timeSlot}`.localeCompare(
        `${b.appointment.date}T${b.appointment.timeSlot}`
      )
    );
  }, [
    isAdmin,
    appointments,
    triggerByAppointmentId,
    remindedAppointmentIds,
    customerById,
  ]);

  const filteredAppointments = useMemo(() => {
    return appointments.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (groomerFilter !== 'all' && a.groomerId !== groomerFilter) return false;
      if (dateFilter && a.date !== dateFilter) return false;
      return true;
    });
  }, [appointments, statusFilter, groomerFilter, dateFilter]);

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      all: appointments.length,
      pending: 0,
      confirmed: 0,
      in_progress: 0,
      completed: 0,
      cancelled: 0,
    };
    for (const a of appointments) {
      counts[a.status] += 1;
    }
    return counts;
  }, [appointments]);

  const metrics = useMemo(() => {
    const active = appointments.filter((a) => a.status !== 'cancelled');
    const checkedIn = appointments.filter((a) => a.status === 'in_progress').length;
    const checkedOut = appointments.filter((a) => a.status === 'completed').length;
    const scheduledValue = active.reduce((acc, a) => acc + a.priceCents, 0);
    return {
      total: active.length,
      checkedIn,
      checkedOut,
      scheduledValue,
    };
  }, [appointments]);

  const computeLoyaltyTotalForCustomer = (
    customerId: string,
    overrideApptId: string,
    overrideStatus: AppointmentStatus
  ) =>
    appointments.reduce((sum, a) => {
      const effectiveStatus = a.id === overrideApptId ? overrideStatus : a.status;
      if (a.customerId === customerId && effectiveStatus === 'completed') {
        return sum + calculateLoyaltyPoints(a.priceCents);
      }
      return sum;
    }, 0);

  const handleStatusChange = async (
    appt: AppointmentRecord,
    nextStatus: AppointmentStatus
  ) => {
    if (appt.status === nextStatus) return;
    setStatusError(null);
    setStatusSuccess(null);
    setBusyId(appt.id);

    const nowIso = new Date().toISOString();
    const affectsLoyalty =
      isAdmin &&
      (appt.status === 'completed' || nextStatus === 'completed') &&
      customers.some((c) => c.id === appt.customerId);

    const nextCustomerPoints = affectsLoyalty
      ? computeLoyaltyTotalForCustomer(appt.customerId, appt.id, nextStatus)
      : null;

    const timestampPatch: Record<string, unknown> = {};
    if (nextStatus === 'in_progress' && !appt.checkedInAt) {
      timestampPatch.checkedInAt = nowIso;
    }
    if (nextStatus === 'completed') {
      if (!appt.checkedInAt) timestampPatch.checkedInAt = nowIso;
      if (!appt.startedAt) timestampPatch.startedAt = appt.checkedInAt || nowIso;
      if (!appt.checkedOutAt) timestampPatch.checkedOutAt = nowIso;
    }

    try {
      const matchingTrigger = triggerByAppointmentId.get(appt.id);
      if (nextStatus === 'cancelled') {
        const batch = writeBatch(db);
        batch.update(doc(db, 'appointments', appt.id), {
          status: 'cancelled',
          ...(appt.smsReminderEnabled ? { smsReminderStatus: 'cancelled' } : {}),
          updatedAt: serverTimestamp(),
        });
        batch.delete(doc(db, 'bookedSlots', appt.slotLockId));
        if (matchingTrigger && matchingTrigger.status !== 'cancelled') {
          batch.update(doc(db, 'smsTriggers', matchingTrigger.id), {
            status: 'cancelled',
            updatedAt: serverTimestamp(),
          });
        }
        if (nextCustomerPoints !== null) {
          batch.update(doc(db, 'customers', appt.customerId), {
            loyaltyPoints: nextCustomerPoints,
            updatedAt: serverTimestamp(),
          });
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `appointments/${appt.id}`);
        }
        if (user) {
          void cancelServerSmsTrigger(user, {
            triggerId: matchingTrigger?.id,
            appointmentId: appt.id,
          });
        }
      } else if (appt.status === 'cancelled') {
        const slotRef = doc(db, 'bookedSlots', appt.slotLockId);
        const existingSlot = await getDoc(slotRef);
        if (existingSlot.exists() && existingSlot.data().appointmentId !== appt.id) {
          setStatusError(
            `Cannot restore ${appt.dogName}'s appointment because that time slot has since been booked by another client.`
          );
          return;
        }
        const batch = writeBatch(db);
        batch.update(doc(db, 'appointments', appt.id), {
          status: nextStatus,
          ...timestampPatch,
          updatedAt: serverTimestamp(),
        });
        if (!existingSlot.exists()) {
          batch.set(slotRef, {
            date: appt.date,
            timeSlot: appt.timeSlot,
            groomerId: appt.groomerId,
            appointmentId: appt.id,
            createdAt: serverTimestamp(),
          });
        }
        if (nextCustomerPoints !== null) {
          batch.update(doc(db, 'customers', appt.customerId), {
            loyaltyPoints: nextCustomerPoints,
            updatedAt: serverTimestamp(),
          });
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `appointments/${appt.id}`);
        }
      } else if (nextCustomerPoints !== null) {
        const batch = writeBatch(db);
        batch.update(doc(db, 'appointments', appt.id), {
          status: nextStatus,
          ...timestampPatch,
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'customers', appt.customerId), {
          loyaltyPoints: nextCustomerPoints,
          updatedAt: serverTimestamp(),
        });
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `appointments/${appt.id}`);
        }
      } else {
        try {
          await updateDoc(doc(db, 'appointments', appt.id), {
            status: nextStatus,
            ...timestampPatch,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `appointments/${appt.id}`);
        }
      }
    } finally {
      setBusyId(null);
    }
  };

  const openCheckInModal = (appt: AppointmentRecord) => {
    setStatusError(null);
    setStatusSuccess(null);
    setCheckInAppt(appt);
    setCheckInNotesDraft(appt.checkInNotes || '');
  };

  const handleConfirmCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkInAppt || !isAdmin) return;
    setBusyId(checkInAppt.id);
    setStatusError(null);
    const nowIso = new Date().toISOString();
    const matchingTrigger = triggerByAppointmentId.get(checkInAppt.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'appointments', checkInAppt.id), {
        status: 'in_progress',
        checkedInAt: checkInAppt.checkedInAt || nowIso,
        checkInNotes: checkInNotesDraft
          .trim()
          .slice(0, FIELD_LIMITS.appointment.checkInNotesMax),
        ...(matchingTrigger?.status === 'scheduled'
          ? { smsReminderStatus: 'cancelled' }
          : {}),
        updatedAt: serverTimestamp(),
      });
      if (matchingTrigger?.status === 'scheduled') {
        batch.update(doc(db, 'smsTriggers', matchingTrigger.id), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      if (user && matchingTrigger?.status === 'scheduled') {
        void cancelServerSmsTrigger(user, {
          triggerId: matchingTrigger.id,
          appointmentId: checkInAppt.id,
        });
      }
      setStatusSuccess(
        `${checkInAppt.dogName} checked in at ${formatIsoTimeShort(
          checkInAppt.checkedInAt || nowIso
        )}.`
      );
      setCheckInAppt(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `appointments/${checkInAppt.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleStartGrooming = async (appt: AppointmentRecord) => {
    if (!isAdmin) return;
    setBusyId(appt.id);
    setStatusError(null);
    setStatusSuccess(null);
    const nowIso = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'appointments', appt.id), {
        status: 'in_progress',
        checkedInAt: appt.checkedInAt || nowIso,
        startedAt: nowIso,
        updatedAt: serverTimestamp(),
      });
      setStatusSuccess(
        `Started grooming ${appt.dogName} at ${formatIsoTimeShort(nowIso)}.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `appointments/${appt.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const openCheckOutModal = (appt: AppointmentRecord) => {
    setStatusError(null);
    setStatusSuccess(null);
    setCheckOutAppt(appt);
    setCheckOutNotesDraft(appt.groomerNotes || '');
    const initialWeeks = getInitialWeeksForAppt(appt);
    setCheckOutWeeksDraft(initialWeeks);
    setCheckOutIncludeDueNotice(true);
    setCheckOutScheduleFollowUp(Boolean(customerById.get(appt.customerId)?.phone));
  };

  const persistNextDueSchedule = async (params: {
    batch: ReturnType<typeof writeBatch>;
    appt: AppointmentRecord;
    weeks: number;
    dueDateIso: string;
    scheduleAutoSms: boolean;
    customMessage: string;
  }): Promise<{
    dueTriggerPayload?: {
      triggerId: string;
      appointmentId: string;
      customerPhone: string;
      message: string;
      sendAt: string;
    };
  }> => {
    const { batch, appt, weeks, dueDateIso, scheduleAutoSms, customMessage } = params;
    const customer = customerById.get(appt.customerId);
    const dogExists = dogById.has(appt.dogId);

    if (dogExists) {
      batch.update(doc(db, 'dogs', appt.dogId), {
        groomingIntervalWeeks: weeks,
        nextGroomingDueDate: dueDateIso,
        updatedAt: serverTimestamp(),
      });
    }

    if (!scheduleAutoSms || !customer?.phone) {
      return {};
    }

    const timing = compute24hReminderTiming(dueDateIso, appt.timeSlot);
    const dueTriggerId = `tr_due_${appt.id}`;
    const existingDueTrigger = triggerById.get(dueTriggerId);
    const dueSmsText = customMessage.trim().slice(0, FIELD_LIMITS.reminder.messageMax);

    if (existingDueTrigger) {
      batch.update(doc(db, 'smsTriggers', dueTriggerId), {
        customerPhone: customer.phone,
        serviceName: appt.serviceName.slice(0, 140),
        appointmentDate: dueDateIso,
        appointmentTime: appt.timeSlot,
        sendAt: timing.sendAtIso,
        message: dueSmsText,
        status: 'scheduled',
        deliveryProvider: 'pending',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'smsTriggers', dueTriggerId), {
        appointmentId: appt.id,
        customerId: appt.customerId,
        ownerUid: appt.ownerUid,
        customerName: appt.customerName,
        customerPhone: customer.phone,
        dogName: appt.dogName,
        serviceName: appt.serviceName.slice(0, 140),
        appointmentDate: dueDateIso,
        appointmentTime: appt.timeSlot,
        sendAt: timing.sendAtIso,
        message: dueSmsText,
        status: 'scheduled',
        deliveryProvider: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return {
      dueTriggerPayload: {
        triggerId: dueTriggerId,
        appointmentId: appt.id,
        customerPhone: customer.phone,
        message: dueSmsText,
        sendAt: timing.sendAtIso,
      },
    };
  };

  const handleConfirmCheckOut = async (notifyChannel: 'none' | 'sms' | 'email') => {
    if (!checkOutAppt || !isAdmin || !user) return;
    setBusyId(checkOutAppt.id);
    setStatusError(null);

    const nowIso = new Date().toISOString();
    const customer = customerById.get(checkOutAppt.customerId);
    const trimmedNotes = checkOutNotesDraft
      .trim()
      .slice(0, FIELD_LIMITS.appointment.groomerNotesMax);
    const clampedWeeks = Math.max(
      1,
      Math.min(52, Math.round(checkOutWeeksDraft || DEFAULT_GROOMING_INTERVAL_WEEKS))
    );
    const dueDateIso = addWeeksToIsoDate(checkOutAppt.date || todayIso, clampedWeeks);
    const dueNoticeText = buildRebookDueMessage({
      customerName: checkOutAppt.customerName,
      dogName: checkOutAppt.dogName,
      weeks: clampedWeeks,
      dueDateIso,
    });

    const nextCustomerPoints = customers.some((c) => c.id === checkOutAppt.customerId)
      ? computeLoyaltyTotalForCustomer(
          checkOutAppt.customerId,
          checkOutAppt.id,
          'completed'
        )
      : null;

    const pickupBase = `Hi ${checkOutAppt.customerName}, ${checkOutAppt.dogName} has finished grooming at GroomXpress and is ready for pickup!`;
    const dueSuffix = checkOutIncludeDueNotice
      ? ` Your dog is due for grooming after ${clampedWeeks} ${
          clampedWeeks === 1 ? 'week' : 'weeks'
        } (${formatReadableDate(dueDateIso)}).`
      : '';
    const notesSuffix = trimmedNotes ? ` Stylist notes: ${trimmedNotes}` : '';
    const pickupMessage = `${pickupBase}${dueSuffix}${notesSuffix}`.slice(
      0,
      FIELD_LIMITS.reminder.messageMax
    );

    try {
      if (notifyChannel === 'sms' && customer?.phone) {
        const dispatch = await dispatchServerSms(user, {
          triggerId: `pickup_${checkOutAppt.id}`,
          customerPhone: customer.phone,
          message: pickupMessage,
        });
        if (!dispatch.sent) {
          window.location.href = `sms:${customer.phone}?&body=${encodeURIComponent(
            pickupMessage
          )}`;
        }
      } else if (notifyChannel === 'email' && customer?.email) {
        const subject = encodeURIComponent(
          `${checkOutAppt.dogName} is ready for pickup — GroomXpress`
        );
        const body = encodeURIComponent(pickupMessage);
        window.location.href = `mailto:${customer.email}?subject=${subject}&body=${body}`;
      }

      const matchingTrigger = triggerByAppointmentId.get(checkOutAppt.id);
      const batch = writeBatch(db);
      batch.update(doc(db, 'appointments', checkOutAppt.id), {
        status: 'completed',
        checkedInAt: checkOutAppt.checkedInAt || nowIso,
        startedAt: checkOutAppt.startedAt || checkOutAppt.checkedInAt || nowIso,
        checkedOutAt: nowIso,
        groomerNotes: trimmedNotes,
        rebookWeeks: clampedWeeks,
        nextDueDate: dueDateIso,
        ...(notifyChannel !== 'none' && checkOutIncludeDueNotice
          ? { dueReminderSentAt: nowIso }
          : {}),
        ...(matchingTrigger?.status === 'scheduled' &&
        matchingTrigger.id !== `tr_due_${checkOutAppt.id}`
          ? { smsReminderStatus: 'cancelled' }
          : {}),
        updatedAt: serverTimestamp(),
      });

      if (
        matchingTrigger?.status === 'scheduled' &&
        matchingTrigger.id !== `tr_due_${checkOutAppt.id}`
      ) {
        batch.update(doc(db, 'smsTriggers', matchingTrigger.id), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
      }

      if (nextCustomerPoints !== null) {
        batch.update(doc(db, 'customers', checkOutAppt.customerId), {
          loyaltyPoints: nextCustomerPoints,
          updatedAt: serverTimestamp(),
        });
      }

      const { dueTriggerPayload } = await persistNextDueSchedule({
        batch,
        appt: checkOutAppt,
        weeks: clampedWeeks,
        dueDateIso,
        scheduleAutoSms: checkOutScheduleFollowUp,
        customMessage: dueNoticeText,
      });

      if (notifyChannel !== 'none') {
        const remId = createSafeId('rem');
        batch.set(doc(db, 'reminders', remId), {
          appointmentId: checkOutAppt.id,
          customerId: checkOutAppt.customerId,
          customerName: checkOutAppt.customerName,
          customerEmail: customer?.email || '',
          customerPhone: customer?.phone || '',
          dogName: checkOutAppt.dogName,
          appointmentDate: checkOutAppt.date,
          appointmentTime: checkOutAppt.timeSlot,
          channel: notifyChannel,
          message: pickupMessage,
          sentByUid: user.uid,
          createdAt: serverTimestamp(),
        });
      }

      const finishedAppt = checkOutAppt;
      await batch.commit();
      if (
        matchingTrigger?.status === 'scheduled' &&
        matchingTrigger.id !== `tr_due_${finishedAppt.id}`
      ) {
        void cancelServerSmsTrigger(user, {
          triggerId: matchingTrigger.id,
          appointmentId: finishedAppt.id,
        });
      }
      if (dueTriggerPayload) {
        void scheduleServerSmsTrigger(user, dueTriggerPayload);
      }
      setStatusSuccess(
        `${finishedAppt.dogName} checked out at ${formatIsoTimeShort(
          nowIso
        )} · next groom set for ${clampedWeeks} wk${
          clampedWeeks === 1 ? '' : 's'
        } (${formatReadableDate(dueDateIso)}).`
      );
      setCheckOutAppt(null);
      setReviewTargetAppt(finishedAppt);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `appointments/${checkOutAppt.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleSendCheckOutDueNotice = async (
    appt: AppointmentRecord,
    channel: ReminderChannel
  ) => {
    if (!user || !isAdmin) return;
    setBusyId(appt.id);
    setStatusError(null);
    setStatusSuccess(null);

    const nowIso = new Date().toISOString();
    const customer = customerById.get(appt.customerId);
    const weeks = getInitialWeeksForAppt(appt);
    const dueDateIso = addWeeksToIsoDate(appt.date || todayIso, weeks);
    const message = (
      dueMessageByApptId[appt.id] ||
      buildRebookDueMessage({
        customerName: appt.customerName,
        dogName: appt.dogName,
        weeks,
        dueDateIso,
      })
    )
      .trim()
      .slice(0, FIELD_LIMITS.reminder.messageMax);
    const scheduleAutoFollowUp =
      scheduleFollowUpByApptId[appt.id] ?? Boolean(customer?.phone);

    try {
      let sentViaTwilio = false;
      if (channel === 'sms' && customer?.phone) {
        const res = await dispatchServerSms(user, {
          triggerId: `rebook_${appt.id}`,
          customerPhone: customer.phone,
          message,
        });
        if (res.sent) {
          sentViaTwilio = true;
        } else {
          window.location.href = `sms:${customer.phone}?&body=${encodeURIComponent(
            message
          )}`;
        }
      } else if (channel === 'email' && customer?.email) {
        const subject = encodeURIComponent(
          `${appt.dogName} is due for grooming in ${weeks} ${
            weeks === 1 ? 'week' : 'weeks'
          } — GroomXpress`
        );
        window.location.href = `mailto:${customer.email}?subject=${subject}&body=${encodeURIComponent(
          message
        )}`;
      } else if (channel === 'copy' && navigator.clipboard) {
        await navigator.clipboard.writeText(message);
      }

      const batch = writeBatch(db);
      const apptPatch: Record<string, unknown> = {
        rebookWeeks: weeks,
        nextDueDate: dueDateIso,
        dueReminderSentAt: nowIso,
        updatedAt: serverTimestamp(),
      };

      let completingNow = false;
      if (appt.status === 'in_progress') {
        completingNow = true;
        apptPatch.status = 'completed';
        apptPatch.checkedInAt = appt.checkedInAt || nowIso;
        apptPatch.startedAt = appt.startedAt || appt.checkedInAt || nowIso;
        apptPatch.checkedOutAt = appt.checkedOutAt || nowIso;

        if (customers.some((c) => c.id === appt.customerId)) {
          const nextPoints = computeLoyaltyTotalForCustomer(
            appt.customerId,
            appt.id,
            'completed'
          );
          batch.update(doc(db, 'customers', appt.customerId), {
            loyaltyPoints: nextPoints,
            updatedAt: serverTimestamp(),
          });
        }
      }

      batch.update(doc(db, 'appointments', appt.id), apptPatch);

      const { dueTriggerPayload } = await persistNextDueSchedule({
        batch,
        appt,
        weeks,
        dueDateIso,
        scheduleAutoSms: scheduleAutoFollowUp,
        customMessage: message,
      });

      batch.set(doc(db, 'reminders', createSafeId('rem')), {
        appointmentId: appt.id,
        customerId: appt.customerId,
        customerName: appt.customerName,
        customerEmail: customer?.email || '',
        customerPhone: customer?.phone || '',
        dogName: appt.dogName,
        appointmentDate: appt.date,
        appointmentTime: appt.timeSlot,
        channel,
        message,
        sentByUid: user.uid,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      if (dueTriggerPayload) {
        void scheduleServerSmsTrigger(user, dueTriggerPayload);
      }

      setStatusSuccess(
        `${completingNow ? `Checked out ${appt.dogName} & ` : ''}${
          sentViaTwilio
            ? 'Sent due-for-grooming SMS via Twilio'
            : channel === 'copy'
            ? 'Copied & saved due-for-grooming notice'
            : 'Logged due-for-grooming reminder'
        } (${weeks} wk${weeks === 1 ? '' : 's'} · ${formatReadableDate(dueDateIso)}).`
      );
      if (completingNow) {
        setReviewTargetAppt(appt);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `appointments/${appt.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleSendSingleDueReminder = async (
    entry: DueReminderEntry,
    channel: ReminderChannel
  ) => {
    if (!user || !isAdmin) return;
    setSendingDueId(entry.appointment.id);
    setStatusError(null);
    try {
      const phone = entry.customer?.phone || entry.trigger?.customerPhone || '';
      const email = entry.customer?.email || '';
      let sentViaTwilio = false;

      if (channel === 'sms') {
        const res = await dispatchServerSms(user, {
          triggerId: entry.trigger?.id || `due_${entry.appointment.id}`,
          customerPhone: phone,
          message: entry.message,
        });
        if (res.sent) {
          sentViaTwilio = true;
        } else if (phone) {
          window.location.href = `sms:${phone}?&body=${encodeURIComponent(
            entry.message
          )}`;
        }
      } else if (channel === 'email' && email) {
        const subject = encodeURIComponent(
          `Grooming Reminder for ${entry.appointment.dogName} — GroomXpress`
        );
        window.location.href = `mailto:${email}?subject=${subject}&body=${encodeURIComponent(
          entry.message
        )}`;
      } else if (channel === 'copy' && navigator.clipboard) {
        await navigator.clipboard.writeText(entry.message);
      }

      const batch = writeBatch(db);
      batch.set(doc(db, 'reminders', createSafeId('rem')), {
        appointmentId: entry.appointment.id,
        customerId: entry.appointment.customerId,
        customerName: entry.appointment.customerName,
        customerEmail: email,
        customerPhone: phone,
        dogName: entry.appointment.dogName,
        appointmentDate: entry.appointment.date,
        appointmentTime: entry.appointment.timeSlot,
        channel,
        message: entry.message,
        sentByUid: user.uid,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'appointments', entry.appointment.id), {
        smsReminderStatus: 'sent',
        updatedAt: serverTimestamp(),
      });
      if (entry.trigger && entry.trigger.status !== 'sent') {
        batch.update(doc(db, 'smsTriggers', entry.trigger.id), {
          status: 'sent',
          deliveryProvider: sentViaTwilio ? 'twilio' : 'sms_link',
          sentAt: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      setStatusSuccess(
        sentViaTwilio
          ? `Sent SMS reminder via Twilio to ${entry.appointment.customerName}.`
          : `Reminder logged for ${entry.appointment.customerName} (${entry.appointment.dogName}).`
      );
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `appointments/${entry.appointment.id}`
      );
    } finally {
      setSendingDueId(null);
    }
  };

  const handleSendAllDueReminders = async () => {
    if (!user || !isAdmin || dueReminderEntries.length === 0) return;
    setSendingDueId('batch');
    setStatusError(null);
    let processed = 0;

    try {
      for (const entry of dueReminderEntries) {
        const phone = entry.customer?.phone || entry.trigger?.customerPhone || '';
        const email = entry.customer?.email || '';
        let sentViaTwilio = false;

        if (smsGatewayConfigured && phone) {
          const res = await dispatchServerSms(user, {
            triggerId: entry.trigger?.id || `due_${entry.appointment.id}`,
            customerPhone: phone,
            message: entry.message,
          });
          if (res.sent) {
            sentViaTwilio = true;
          }
        }

        const batch = writeBatch(db);
        batch.set(doc(db, 'reminders', createSafeId('rem')), {
          appointmentId: entry.appointment.id,
          customerId: entry.appointment.customerId,
          customerName: entry.appointment.customerName,
          customerEmail: email,
          customerPhone: phone,
          dogName: entry.appointment.dogName,
          appointmentDate: entry.appointment.date,
          appointmentTime: entry.appointment.timeSlot,
          channel: sentViaTwilio ? 'sms' : 'copy',
          message: entry.message,
          sentByUid: user.uid,
          createdAt: serverTimestamp(),
        });
        batch.update(doc(db, 'appointments', entry.appointment.id), {
          smsReminderStatus: 'sent',
          updatedAt: serverTimestamp(),
        });
        if (entry.trigger && entry.trigger.status !== 'sent') {
          batch.update(doc(db, 'smsTriggers', entry.trigger.id), {
            status: 'sent',
            deliveryProvider: sentViaTwilio ? 'twilio' : 'sms_link',
            sentAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        processed += 1;
      }

      if (processed > 0) {
        setStatusSuccess(
          smsGatewayConfigured
            ? `Dispatched ${processed} due reminder(s) via Twilio and updated reminder logs.`
            : `Marked ${processed} due reminder(s) as sent and recorded them in the studio log.`
        );
        setShowDueRemindersModal(false);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'reminders');
    } finally {
      setSendingDueId(null);
    }
  };

  const handleSaveNotes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNotesAppt) return;
    setBusyId(editingNotesAppt.id);
    try {
      if (isAdmin) {
        await updateDoc(doc(db, 'appointments', editingNotesAppt.id), {
          groomerNotes: notesDraft
            .trim()
            .slice(0, FIELD_LIMITS.appointment.groomerNotesMax),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'appointments', editingNotesAppt.id), {
          clientNotes: notesDraft
            .trim()
            .slice(0, FIELD_LIMITS.appointment.clientNotesMax),
          updatedAt: serverTimestamp(),
        });
      }
      setEditingNotesAppt(null);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `appointments/${editingNotesAppt.id}`
      );
    } finally {
      setBusyId(null);
    }
  };

  if (!user) {
    return (
      <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-16">
        <div className="max-w-lg mx-auto bg-white border border-[#E5E5E0] rounded-xl p-8 text-center">
          <p className="text-xs font-medium text-[#52524E] mb-2">
            Salon Schedule &amp; Reservations
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#141413] mb-3">
            Sign in to view your bookings
          </h1>
          <p className="text-sm text-[#52524E] leading-relaxed mb-6">
            View upcoming grooming appointments, check session status, or cancel a reservation anytime.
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

  return (
    <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-8 lg:py-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E5E5E0]">
        <div>
          <p className="text-xs text-[#6B6B65] mb-1">
            Studio / {isAdmin ? 'Appointment Schedule' : 'My Bookings'}
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#141413] tracking-tight">
            {isAdmin ? 'Studio Appointment Queue' : 'My Grooming Bookings'}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isAdmin && dueReminderEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDueRemindersModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2] whitespace-nowrap shrink-0"
            >
              <Bell className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
              <span>Send Due Reminders ({dueReminderEntries.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={onNewBooking}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] whitespace-nowrap shrink-0"
          >
            <CalendarPlus className="w-4 h-4" aria-hidden="true" />
            <span>Book Appointment</span>
          </button>
        </div>
      </div>

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-[#E5E5E0] divide-y lg:divide-y-0 lg:divide-x divide-[#E5E5E0] bg-white">
        <div className="p-5">
          <p className="text-xs text-[#6B6B65]">Active Bookings</p>
          <p className="font-mono text-2xl font-semibold text-[#141413] tabular-nums mt-1">
            {metrics.total}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B6B65]">Checked In</p>
          <p className="font-mono text-2xl font-semibold text-[#0369A1] tabular-nums mt-1">
            {metrics.checkedIn}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B6B65]">Checked Out</p>
          <p className="font-mono text-2xl font-semibold text-[#15803D] tabular-nums mt-1">
            {metrics.checkedOut}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B6B65]">Scheduled Total</p>
          <p className="font-mono text-2xl font-semibold text-[#141413] tabular-nums mt-1">
            {formatCents(metrics.scheduledValue)}
          </p>
        </div>
      </div>

      {isAdmin && dueReminderEntries.length > 0 && (
        <div className="mt-4 p-3.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-[#92400E]">
            <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>{dueReminderEntries.length}</strong> upcoming{' '}
              {dueReminderEntries.length === 1 ? 'appointment has' : 'appointments have'} a
              due 24-hour reminder ready to dispatch.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowDueRemindersModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#143326] whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Review &amp; Send Due Reminders</span>
          </button>
        </div>
      )}

      {!isAdmin && unreviewedCompletedAppts.length > 0 && (
        <div className="mt-4 p-4 bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 text-xs text-[#141413]">
            <Star
              className="w-4 h-4 text-[#D97706] fill-[#D97706] shrink-0 mt-0.5 sm:mt-0"
              aria-hidden="true"
            />
            <span>
              <strong>{unreviewedCompletedAppts[0].dogName}</strong>&apos;s{' '}
              {unreviewedCompletedAppts[0].serviceName} is checked out! How was your visit? Share a quick 1–5 star review
              {unreviewedCompletedAppts.length > 1
                ? ` (${unreviewedCompletedAppts.length} visits awaiting feedback)`
                : ''}
              .
            </span>
          </div>
          <button
            type="button"
            onClick={() => setReviewTargetAppt(unreviewedCompletedAppts[0])}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#143326] whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Star className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Rate Visit (1–5 ★)</span>
          </button>
        </div>
      )}

      {statusSuccess && (
        <div className="mt-4 p-3 text-xs text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg flex items-center justify-between gap-4">
          <span>{statusSuccess}</span>
          <button
            type="button"
            onClick={() => setStatusSuccess(null)}
            aria-label="Dismiss confirmation"
            className="p-1 hover:bg-[#DCFCE7] rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {statusError && (
        <div className="mt-4 p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg flex items-center justify-between gap-4">
          <span>{statusError}</span>
          <button
            type="button"
            onClick={() => setStatusError(null)}
            aria-label="Dismiss status warning"
            className="p-1 hover:bg-[#FEE2E2] rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Schedule View Mode Tabs */}
      <div className="pt-5 pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E5E0]">
        <div className="flex items-center gap-1 p-1 bg-[#EFEFEA] rounded-lg overflow-x-auto">
          <button
            type="button"
            onClick={() => selectTab('today')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === 'today'
                ? 'bg-white text-[#141413] shadow-xs'
                : 'text-[#52524E] hover:text-[#141413]'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5 text-[#1B4332]" aria-hidden="true" />
            <span>Today ({todayAppointments.length})</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => selectTab('checkout')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === 'checkout'
                  ? 'bg-white text-[#141413] shadow-xs'
                  : 'text-[#52524E] hover:text-[#141413]'
              }`}
            >
              <LogOut className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              <span>
                Check-Out &amp; Rebook ({checkOutQueueAppointments.length})
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => selectTab('all')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === 'all'
                ? 'bg-white text-[#141413] shadow-xs'
                : 'text-[#52524E] hover:text-[#141413]'
            }`}
          >
            <span>All Appointments ({appointments.length})</span>
          </button>
        </div>

        <p className="text-xs text-[#6B6B65] tabular-nums">
          Today: <strong className="text-[#141413]">{formatReadableDate(todayIso)}</strong>
        </p>
      </div>

      {/* TODAY TAB */}
      {activeTab === 'today' && (
        <div className="pt-5 space-y-5">
          {/* Today Stage Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-[#E5E5E0] rounded-xl p-4">
              <p className="text-xs text-[#6B6B65]">Scheduled Today</p>
              <p className="font-mono text-2xl font-semibold text-[#141413] tabular-nums mt-1">
                {todayStageStats.totalActive}
              </p>
              <p className="text-[11px] text-[#6B6B65] mt-0.5 tabular-nums">
                {todayStageStats.waiting} waiting arrival
              </p>
            </div>
            <div className="bg-white border border-[#E5E5E0] rounded-xl p-4">
              <p className="text-xs text-[#6B6B65]">1 · Checked In</p>
              <p className="font-mono text-2xl font-semibold text-[#0369A1] tabular-nums mt-1">
                {todayStageStats.checkedIn}
              </p>
              <p className="text-[11px] text-[#6B6B65] mt-0.5">Ready for grooming table</p>
            </div>
            <div className="bg-white border border-[#E5E5E0] rounded-xl p-4">
              <p className="text-xs text-[#6B6B65]">2 · Grooming Started</p>
              <p className="font-mono text-2xl font-semibold text-[#B45309] tabular-nums mt-1">
                {todayStageStats.started}
              </p>
              <p className="text-[11px] text-[#6B6B65] mt-0.5">Currently on table</p>
            </div>
            <div className="bg-white border border-[#E5E5E0] rounded-xl p-4">
              <p className="text-xs text-[#6B6B65]">3 · Checked Out</p>
              <p className="font-mono text-2xl font-semibold text-[#15803D] tabular-nums mt-1">
                {todayStageStats.checkedOut}
              </p>
              <p className="text-[11px] text-[#6B6B65] mt-0.5">Session complete</p>
            </div>
          </div>

          {todayAppointments.length === 0 ? (
            <div className="bg-white border border-[#E5E5E0] rounded-xl p-10 text-center">
              <h2 className="font-display text-2xl font-semibold text-[#141413] mb-2">
                No appointments scheduled for today
              </h2>
              <p className="text-sm text-[#52524E] max-w-md mx-auto mb-6">
                No dogs are booked for {formatReadableDate(todayIso)}. Switch to All Appointments to inspect upcoming dates or book a new session.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onNewBooking}
                  className="px-5 py-2.5 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
                >
                  Book Today&apos;s Session
                </button>
                <button
                  type="button"
                  onClick={() => selectTab('all')}
                  className="px-4 py-2.5 text-sm font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2]"
                >
                  View All Appointments
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {todayAppointments.map((appt) => {
                const stage = getDogProgressStage(appt);
                const isBusy = busyId === appt.id;
                const customer = customerById.get(appt.customerId);
                const servicesList = getAppointmentServicesList(appt);
                const addOnsList = appt.addOnNames || [];
                const statusMeta = APPOINTMENT_STATUS_META[appt.status];
                const existingReview = reviewByAppointmentId.get(appt.id);

                return (
                  <div
                    key={appt.id}
                    className={`bg-white border rounded-xl p-5 transition-colors ${
                      stage === -1
                        ? 'border-[#E5E5E0] opacity-70'
                        : stage === 2
                        ? 'border-[#FDE68A]'
                        : stage === 1
                        ? 'border-[#BAE6FD]'
                        : stage === 3
                        ? 'border-[#BBF7D0]'
                        : 'border-[#E5E5E0]'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      {/* Left: Time, Dog, Services + Add-ons */}
                      <div className="space-y-2 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono text-xs font-semibold px-2.5 py-1 rounded bg-[#F5F5F2] text-[#141413] tabular-nums">
                            {formatTimeSlotLabel(appt.timeSlot)} · {appt.durationMinutes}m
                          </span>
                          <span className={`text-xs font-semibold ${statusMeta.textClass}`}>
                            {statusMeta.label}
                          </span>
                          <span className="text-xs text-[#6B6B65]">
                            Stylist: <strong className="text-[#141413]">{appt.groomerName}</strong>
                          </span>
                          <span className="font-mono text-xs font-semibold text-[#141413] tabular-nums">
                            {formatCents(appt.priceCents)}
                          </span>
                        </div>

                        <div>
                          <h3 className="text-base font-semibold text-[#141413]">
                            {appt.dogName}{' '}
                            <span className="text-sm font-normal text-[#6B6B65]">
                              ({appt.dogBreed}) · Owner: {appt.customerName}
                              {customer?.phone ? ` (${customer.phone})` : ''}
                            </span>
                          </h3>
                        </div>

                        {/* Services & Add-ons Badges */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {servicesList.map((svc, idx) => (
                            <span
                              key={`${appt.id}_svc_${idx}`}
                              className="inline-flex items-center px-2 py-0.5 text-xs font-medium bg-[#F0FDF4] text-[#1B4332] border border-[#BBF7D0] rounded"
                            >
                              {svc}
                            </span>
                          ))}
                          {addOnsList.map((addon, idx) => (
                            <span
                              key={`${appt.id}_addon_${idx}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] rounded"
                            >
                              <Sparkles className="w-3 h-3" aria-hidden="true" />
                              <span>{addon}</span>
                            </span>
                          ))}
                        </div>

                        {(appt.checkInNotes || appt.clientNotes || appt.groomerNotes) && (
                          <div className="text-xs text-[#52524E] space-y-0.5 pt-1">
                            {appt.checkInNotes && (
                              <p className="text-[#0369A1]">
                                Drop-off: {appt.checkInNotes}
                              </p>
                            )}
                            {(appt.groomerNotes || appt.clientNotes) && (
                              <p>{appt.groomerNotes || appt.clientNotes}</p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Right: Action buttons */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isAdmin && stage === 0 && (
                          <>
                            {appt.status === 'pending' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleStatusChange(appt, 'confirmed')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1B4332] bg-white border border-[#1B4332]/30 rounded-lg hover:bg-[#F0FDF4] disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Confirm</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openCheckInModal(appt)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0369A1] rounded-lg hover:bg-[#075985] disabled:opacity-50"
                            >
                              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Check In</span>
                            </button>
                          </>
                        )}

                        {isAdmin && stage === 1 && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleStartGrooming(appt)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#B45309] rounded-lg hover:bg-[#92400E] disabled:opacity-50"
                            >
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Start Grooming</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openCheckOutModal(appt)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#15803D] bg-white border border-[#BBF7D0] rounded-lg hover:bg-[#F0FDF4] disabled:opacity-50"
                            >
                              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Check Out</span>
                            </button>
                          </>
                        )}

                        {isAdmin && stage === 2 && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openCheckOutModal(appt)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#15803D] rounded-lg hover:bg-[#166534] disabled:opacity-50"
                          >
                            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Check Out</span>
                          </button>
                        )}

                        {isAdmin && stage === 3 && (
                          <button
                            type="button"
                            onClick={() => selectTab('checkout')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2]"
                          >
                            <CalendarClock className="w-3.5 h-3.5 text-[#1B4332]" aria-hidden="true" />
                            <span>
                              {appt.nextDueDate
                                ? `Due ${formatReadableDate(appt.nextDueDate)}`
                                : 'Set Next Groom'}
                            </span>
                          </button>
                        )}

                        {appt.status === 'completed' && (
                          <button
                            type="button"
                            onClick={() => setReviewTargetAppt(appt)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#1B4332] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg hover:bg-[#DCFCE7]"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                existingReview
                                  ? 'text-[#D97706] fill-[#D97706]'
                                  : 'text-[#1B4332]'
                              }`}
                              aria-hidden="true"
                            />
                            <span>
                              {existingReview ? `${existingReview.rating}/5 ★` : 'Review'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 3-Step Horizontal Dog Progress Tracker: Check-In -> Start -> Check-Out */}
                    {stage !== -1 && (
                      <div className="mt-4 pt-3.5 border-t border-[#F0F0EC]">
                        <div className="grid grid-cols-3 gap-2 sm:gap-4">
                          {/* Step 1: Check-In */}
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                                stage >= 1
                                  ? 'bg-[#0369A1] text-white'
                                  : 'bg-[#F3F3F0] text-[#6B6B65] border border-[#D4D4CE]'
                              }`}
                            >
                              {stage >= 1 ? (
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                '1'
                              )}
                            </span>
                            <div className="min-w-0">
                              <p
                                className={`text-xs font-medium ${
                                  stage >= 1 ? 'text-[#0369A1]' : 'text-[#52524E]'
                                }`}
                              >
                                Check-In
                              </p>
                              <p className="font-mono text-[11px] text-[#6B6B65] tabular-nums truncate">
                                {appt.checkedInAt
                                  ? formatIsoTimeShort(appt.checkedInAt)
                                  : stage >= 1
                                  ? 'Checked in'
                                  : 'Waiting'}
                              </p>
                            </div>
                          </div>

                          {/* Step 2: Start */}
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                                stage >= 2
                                  ? 'bg-[#B45309] text-white'
                                  : 'bg-[#F3F3F0] text-[#6B6B65] border border-[#D4D4CE]'
                              }`}
                            >
                              {stage >= 3 ? (
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : stage === 2 ? (
                                <Play className="w-3 h-3" aria-hidden="true" />
                              ) : (
                                '2'
                              )}
                            </span>
                            <div className="min-w-0">
                              <p
                                className={`text-xs font-medium ${
                                  stage >= 2 ? 'text-[#B45309]' : 'text-[#52524E]'
                                }`}
                              >
                                Start Groom
                              </p>
                              <p className="font-mono text-[11px] text-[#6B6B65] tabular-nums truncate">
                                {appt.startedAt
                                  ? formatIsoTimeShort(appt.startedAt)
                                  : stage >= 2
                                  ? 'In progress'
                                  : 'Pending start'}
                              </p>
                            </div>
                          </div>

                          {/* Step 3: Check-Out */}
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                                stage >= 3
                                  ? 'bg-[#15803D] text-white'
                                  : 'bg-[#F3F3F0] text-[#6B6B65] border border-[#D4D4CE]'
                              }`}
                            >
                              {stage >= 3 ? (
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                '3'
                              )}
                            </span>
                            <div className="min-w-0">
                              <p
                                className={`text-xs font-medium ${
                                  stage >= 3 ? 'text-[#15803D]' : 'text-[#52524E]'
                                }`}
                              >
                                Check-Out
                              </p>
                              <p className="font-mono text-[11px] text-[#6B6B65] tabular-nums truncate">
                                {appt.checkedOutAt
                                  ? formatIsoTimeShort(appt.checkedOutAt)
                                  : stage === 3
                                  ? 'Completed'
                                  : 'Not checked out'}
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Visual progress bar */}
                        <div className="mt-2.5 h-1.5 w-full bg-[#EFEFEA] rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              stage === 3
                                ? 'w-full bg-[#15803D]'
                                : stage === 2
                                ? 'w-2/3 bg-[#B45309]'
                                : stage === 1
                                ? 'w-1/3 bg-[#0369A1]'
                                : 'w-0'
                            }`}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* CHECK-OUT & REBOOK TAB */}
      {isAdmin && activeTab === 'checkout' && (
        <div className="pt-5 space-y-4">
          <div className="bg-[#FAFAFA] border border-[#E5E5E0] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#141413]">
                Check-Out &amp; Next-Groom Due Reminders
              </h2>
              <p className="text-xs text-[#52524E] mt-0.5">
                Set how many weeks until each dog&apos;s next groom (6 weeks default) and send their &ldquo;due for grooming after N weeks&rdquo; notice.
              </p>
            </div>
            <span className="text-xs font-mono text-[#52524E] tabular-nums shrink-0">
              Default cadence: {DEFAULT_GROOMING_INTERVAL_WEEKS} weeks
            </span>
          </div>

          {checkOutQueueAppointments.length === 0 ? (
            <div className="bg-white border border-[#E5E5E0] rounded-xl p-10 text-center">
              <h3 className="font-display text-2xl font-semibold text-[#141413] mb-2">
                No dogs ready for check-out yet
              </h3>
              <p className="text-sm text-[#52524E] max-w-md mx-auto">
                Check dogs in from the Today tab as they arrive. Once in progress or completed, they appear here so you can check them out and send their next-grooming due reminder.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {checkOutQueueAppointments.map((appt) => {
                const customer = customerById.get(appt.customerId);
                const weeks = getInitialWeeksForAppt(appt);
                const dueDateIso = addWeeksToIsoDate(appt.date || todayIso, weeks);
                const messageDraft =
                  dueMessageByApptId[appt.id] ??
                  buildRebookDueMessage({
                    customerName: appt.customerName,
                    dogName: appt.dogName,
                    weeks,
                    dueDateIso,
                  });
                const scheduleAutoFollowUp =
                  scheduleFollowUpByApptId[appt.id] ?? Boolean(customer?.phone);
                const isBusy = busyId === appt.id;
                const servicesList = getAppointmentServicesList(appt);
                const addOnsList = appt.addOnNames || [];
                const isCompleted = appt.status === 'completed';

                return (
                  <div
                    key={appt.id}
                    className="bg-white border border-[#E5E5E0] rounded-xl p-5 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded ${
                              isCompleted
                                ? 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]'
                                : 'bg-[#EFF6FF] text-[#0369A1] border border-[#BAE6FD]'
                            }`}
                          >
                            {isCompleted ? 'Checked Out' : 'Ready for Check-Out'}
                          </span>
                          <span className="font-mono text-xs text-[#6B6B65] tabular-nums">
                            {formatReadableDate(appt.date)} ·{' '}
                            {formatTimeSlotLabel(appt.timeSlot)}
                          </span>
                          <span className="font-mono text-xs font-semibold text-[#141413] tabular-nums">
                            {formatCents(appt.priceCents)}
                          </span>
                        </div>

                        <h3 className="text-base font-semibold text-[#141413]">
                          {appt.dogName}{' '}
                          <span className="text-sm font-normal text-[#6B6B65]">
                            ({appt.dogBreed}) · {appt.customerName}
                          </span>
                        </h3>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {servicesList.map((svc, idx) => (
                            <span
                              key={`${appt.id}_co_svc_${idx}`}
                              className="px-2 py-0.5 text-[11px] font-medium bg-[#FAFAFA] border border-[#E5E5E0] rounded text-[#141413]"
                            >
                              {svc}
                            </span>
                          ))}
                          {addOnsList.map((addon, idx) => (
                            <span
                              key={`${appt.id}_co_addon_${idx}`}
                              className="px-2 py-0.5 text-[11px] font-medium bg-[#FFFBEB] border border-[#FDE68A] rounded text-[#92400E]"
                            >
                              + {addon}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {!isCompleted && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openCheckOutModal(appt)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50"
                          >
                            <LogOut className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
                            <span>Full Check-Out Modal</span>
                          </button>
                        )}
                        {appt.dueReminderSentAt && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg tabular-nums">
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              Sent {formatIsoTimeShort(appt.dueReminderSentAt)} (
                              {appt.rebookWeeks ?? weeks}w)
                            </span>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Per-dog weeks control + message editor */}
                    <div className="p-4 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg space-y-3">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <label
                            htmlFor={`weeks_${appt.id}`}
                            className="text-xs font-medium text-[#141413]"
                          >
                            Due for grooming after
                          </label>
                          <div className="inline-flex items-center border border-[#D4D4CE] bg-white rounded-lg overflow-hidden">
                            <button
                              type="button"
                              onClick={() =>
                                handleChangeApptDueWeeks(appt, Math.max(1, weeks - 1))
                              }
                              className="px-2.5 py-1 text-xs font-semibold text-[#52524E] hover:bg-[#F5F5F2]"
                              aria-label={`Decrease weeks for ${appt.dogName}`}
                            >
                              -
                            </button>
                            <input
                              id={`weeks_${appt.id}`}
                              type="number"
                              min={1}
                              max={52}
                              value={weeks}
                              onChange={(e) =>
                                handleChangeApptDueWeeks(
                                  appt,
                                  Number(e.target.value) || DEFAULT_GROOMING_INTERVAL_WEEKS
                                )
                              }
                              className="w-12 text-center py-1 text-xs font-mono font-semibold text-[#141413] tabular-nums focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                handleChangeApptDueWeeks(appt, Math.min(52, weeks + 1))
                              }
                              className="px-2.5 py-1 text-xs font-semibold text-[#52524E] hover:bg-[#F5F5F2]"
                              aria-label={`Increase weeks for ${appt.dogName}`}
                            >
                              +
                            </button>
                          </div>
                          <span className="text-xs text-[#52524E]">
                            {weeks === 1 ? 'week' : 'weeks'} (Next due:{' '}
                            <strong className="text-[#1B4332] tabular-nums">
                              {formatReadableDate(dueDateIso)}
                            </strong>
                            )
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {[4, 6, 8, 12].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => handleChangeApptDueWeeks(appt, preset)}
                              className={`px-2 py-1 text-[11px] font-mono font-medium rounded border tabular-nums ${
                                weeks === preset
                                  ? 'bg-[#1B4332] text-white border-[#1B4332]'
                                  : 'bg-white text-[#52524E] border-[#D4D4CE] hover:bg-[#F5F5F2]'
                              }`}
                            >
                              {preset}w{preset === DEFAULT_GROOMING_INTERVAL_WEEKS ? ' default' : ''}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6B6B65] mb-1">
                          Due Notice Message Preview
                        </label>
                        <textarea
                          rows={2}
                          maxLength={FIELD_LIMITS.reminder.messageMax}
                          value={messageDraft}
                          onChange={(e) =>
                            setDueMessageByApptId((prev) => ({
                              ...prev,
                              [appt.id]: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 text-xs bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                        />
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs text-[#3F3F3B]">
                          <input
                            type="checkbox"
                            checked={scheduleAutoFollowUp}
                            disabled={!customer?.phone}
                            onChange={(e) =>
                              setScheduleFollowUpByApptId((prev) => ({
                                ...prev,
                                [appt.id]: e.target.checked,
                              }))
                            }
                            className="rounded border-[#D4D4CE] text-[#1B4332] focus:ring-[#1B4332]"
                          />
                          <span>
                            Schedule automated 24h SMS before {formatReadableDate(dueDateIso)}
                            {!customer?.phone ? ' (add customer phone to enable)' : ''}
                          </span>
                        </label>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy || !customer?.phone}
                            onClick={() => handleSendCheckOutDueNotice(appt, 'sms')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
                          >
                            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {isCompleted ? 'Send Due SMS' : 'Check Out & Send Due SMS'}
                            </span>
                          </button>

                          {customer?.email && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSendCheckOutDueNotice(appt, 'email')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50"
                            >
                              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Email Notice</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSendCheckOutDueNotice(appt, 'copy')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50"
                          >
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Copy &amp; Save ({weeks}w)</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ALL APPOINTMENTS TAB */}
      {activeTab === 'all' && (
        <>
          {/* Filter Bar */}
          <div className="py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 bg-[#EFEFEA] rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'pending', label: 'Pending' },
                  { id: 'confirmed', label: 'Confirmed' },
                  { id: 'in_progress', label: 'In Progress' },
                  { id: 'completed', label: 'Completed' },
                  { id: 'cancelled', label: 'Cancelled' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    statusFilter === tab.id
                      ? 'bg-white text-[#141413] shadow-xs'
                      : 'text-[#52524E] hover:text-[#141413]'
                  }`}
                >
                  {tab.label} ({statusCounts[tab.id]})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={groomerFilter}
                onChange={(e) => setGroomerFilter(e.target.value)}
                aria-label="Filter by stylist"
                className="px-3 py-2 text-xs bg-white border border-[#E5E5E0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              >
                <option value="all">All Stylists</option>
                {groomers.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.displayName}
                  </option>
                ))}
              </select>

              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                aria-label="Filter by date"
                className="px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-[#E5E5E0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />

              {dateFilter && (
                <button
                  type="button"
                  onClick={() => setDateFilter('')}
                  className="text-xs text-[#52524E] hover:text-[#141413] underline"
                >
                  Clear date
                </button>
              )}
            </div>
          </div>

          {/* Appointments Table */}
          {dataLoading && appointments.length === 0 ? (
            <div className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-3">
              <div className="h-10 bg-[#F3F3F0] rounded animate-pulse" />
              <div className="h-10 bg-[#F3F3F0] rounded animate-pulse" />
            </div>
          ) : filteredAppointments.length === 0 ? (
            <div className="bg-white border border-[#E5E5E0] rounded-xl p-10 text-center">
              <h2 className="font-display text-2xl font-semibold text-[#141413] mb-2">
                No appointments found
              </h2>
              <p className="text-sm text-[#52524E] max-w-md mx-auto mb-6">
                {appointments.length === 0
                  ? 'Reserve a time slot online to see your upcoming dog grooming sessions here.'
                  : 'No bookings match the selected filters.'}
              </p>
              <button
                type="button"
                onClick={onNewBooking}
                className="px-5 py-2.5 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
              >
                Book Grooming Session
              </button>
            </div>
          ) : (
            <div className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E5E0] bg-[#FAFAFA] text-xs font-medium text-[#6B6B65]">
                      <th className="py-3 px-4">Date &amp; Time</th>
                      <th className="py-3 px-4">Dog &amp; Owner</th>
                      <th className="py-3 px-4">Services &amp; Add-Ons</th>
                      <th className="py-3 px-4">Stylist</th>
                      <th className="py-3 px-4">Progress &amp; Status</th>
                      <th className="py-3 px-4 text-right">Total</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-sm">
                    {filteredAppointments.map((appt) => {
                      const statusMeta = APPOINTMENT_STATUS_META[appt.status];
                      const stage = getDogProgressStage(appt);
                      const isTerminal =
                        appt.status === 'completed' || appt.status === 'cancelled';
                      const isBusy = busyId === appt.id;
                      const smsTrigger = triggerByAppointmentId.get(appt.id);
                      const isDueReminder = dueReminderEntries.some(
                        (d) => d.appointment.id === appt.id
                      );
                      const existingReview = reviewByAppointmentId.get(appt.id);
                      const servicesList = getAppointmentServicesList(appt);
                      const addOnsList = appt.addOnNames || [];
                      return (
                        <tr key={appt.id} className="hover:bg-[#FAFAFA]">
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <p className="font-mono text-xs font-medium text-[#141413] tabular-nums">
                              {formatReadableDate(appt.date)}
                            </p>
                            <p className="font-mono text-xs text-[#6B6B65] tabular-nums mt-0.5">
                              {formatTimeSlotLabel(appt.timeSlot)} · {appt.durationMinutes}m
                            </p>
                            {smsTrigger && (
                              <p className="text-[11px] text-[#52524E] tabular-nums mt-1">
                                24h SMS:{' '}
                                <span
                                  className={
                                    smsTrigger.status === 'sent'
                                      ? 'text-[#15803D] font-medium'
                                      : smsTrigger.status === 'cancelled'
                                      ? 'text-[#6B6B65]'
                                      : isDueReminder
                                      ? 'text-[#B45309] font-medium'
                                      : 'text-[#1B4332] font-medium'
                                  }
                                >
                                  {smsTrigger.status === 'sent'
                                    ? 'Sent'
                                    : smsTrigger.status === 'cancelled'
                                    ? 'Cancelled'
                                    : isDueReminder
                                    ? 'Due Now'
                                    : `Scheduled (${formatIsoDateTimeShort(smsTrigger.sendAt)})`}
                                </span>
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <p className="font-medium text-[#141413]">
                              {appt.dogName}{' '}
                              <span className="font-normal text-[#6B6B65]">
                                ({appt.dogBreed})
                              </span>
                            </p>
                            <p className="text-xs text-[#6B6B65] mt-0.5">
                              {appt.customerName}
                            </p>
                            {appt.checkInNotes && (
                              <p className="text-xs text-[#0369A1] mt-1 max-w-xs truncate">
                                Drop-off: {appt.checkInNotes}
                              </p>
                            )}
                            {(appt.clientNotes || appt.groomerNotes) && (
                              <p className="text-xs text-[#52524E] mt-0.5 max-w-xs truncate">
                                {appt.groomerNotes || appt.clientNotes}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex flex-wrap gap-1">
                              {servicesList.map((svc, idx) => (
                                <span
                                  key={`${appt.id}_tbl_svc_${idx}`}
                                  className="inline-block px-1.5 py-0.5 text-xs font-medium bg-[#F5F5F2] text-[#141413] rounded"
                                >
                                  {svc}
                                </span>
                              ))}
                              {addOnsList.map((addon, idx) => (
                                <span
                                  key={`${appt.id}_tbl_addon_${idx}`}
                                  className="inline-block px-1.5 py-0.5 text-xs font-medium bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] rounded"
                                >
                                  + {addon}
                                </span>
                              ))}
                            </div>
                            <p className="text-xs text-[#6B6B65] capitalize mt-1">
                              {appt.coatCondition.replace('_', ' ')}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-[#3F3F3B]">
                            {appt.groomerName}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {isAdmin ? (
                              <select
                                aria-label={`Appointment status for ${appt.dogName}`}
                                value={appt.status}
                                disabled={isBusy}
                                onChange={(e) =>
                                  handleStatusChange(
                                    appt,
                                    e.target.value as AppointmentStatus
                                  )
                                }
                                className={`text-xs font-medium bg-white border border-[#E5E5E0] rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-[#1B4332] ${statusMeta.textClass}`}
                              >
                                {APPOINTMENT_STATUS_ORDER.map((st) => (
                                  <option key={st} value={st} className="text-[#141413]">
                                    {APPOINTMENT_STATUS_META[st].label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className={`text-xs font-medium ${statusMeta.textClass}`}>
                                {statusMeta.label}
                              </span>
                            )}
                            {(appt.checkedInAt || appt.startedAt || appt.checkedOutAt) && (
                              <p className="font-mono text-[11px] text-[#52524E] tabular-nums mt-1">
                                {appt.checkedInAt &&
                                  `In ${formatIsoTimeShort(appt.checkedInAt)}`}
                                {appt.startedAt &&
                                  `${appt.checkedInAt ? ' · ' : ''}Start ${formatIsoTimeShort(
                                    appt.startedAt
                                  )}`}
                                {appt.checkedOutAt &&
                                  `${
                                    appt.checkedInAt || appt.startedAt ? ' · ' : ''
                                  }Out ${formatIsoTimeShort(appt.checkedOutAt)}`}
                              </p>
                            )}
                            {appt.nextDueDate && (
                              <p className="text-[11px] text-[#1B4332] mt-0.5 tabular-nums">
                                Next due: {formatReadableDate(appt.nextDueDate)} (
                                {appt.rebookWeeks ?? DEFAULT_GROOMING_INTERVAL_WEEKS}w)
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            <p className="font-medium text-[#141413]">
                              {formatCents(appt.priceCents)}
                            </p>
                            {appt.status === 'completed' && (
                              <p className="text-xs text-[#15803D] mt-0.5">
                                +{calculateLoyaltyPoints(appt.priceCents)} pts
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {isAdmin && appt.status === 'pending' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleStatusChange(appt, 'confirmed')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1B4332] bg-white border border-[#1B4332]/30 rounded hover:bg-[#F0FDF4] disabled:opacity-50"
                                >
                                  <Check className="w-3 h-3" aria-hidden="true" />
                                  <span>Confirm</span>
                                </button>
                              )}
                              {isAdmin &&
                                (appt.status === 'pending' ||
                                  appt.status === 'confirmed') && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => openCheckInModal(appt)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#0369A1] rounded hover:bg-[#075985] disabled:opacity-50"
                                  >
                                    <LogIn className="w-3 h-3" aria-hidden="true" />
                                    <span>Check In</span>
                                  </button>
                                )}
                              {isAdmin && stage === 1 && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleStartGrooming(appt)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#B45309] rounded hover:bg-[#92400E] disabled:opacity-50"
                                >
                                  <Play className="w-3 h-3" aria-hidden="true" />
                                  <span>Start</span>
                                </button>
                              )}
                              {isAdmin &&
                                (appt.status === 'in_progress' ||
                                  (appt.status === 'completed' && !appt.checkedOutAt)) && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => openCheckOutModal(appt)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#15803D] rounded hover:bg-[#166534] disabled:opacity-50"
                                  >
                                    <LogOut className="w-3 h-3" aria-hidden="true" />
                                    <span>
                                      {appt.status === 'completed'
                                        ? 'Record Check Out'
                                        : 'Check Out'}
                                    </span>
                                  </button>
                                )}

                              {isAdmin && isDueReminder && (
                                <button
                                  type="button"
                                  onClick={() => setShowDueRemindersModal(true)}
                                  title="Reminder due — send now"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded hover:bg-[#FEF3C7]"
                                >
                                  <Bell className="w-3 h-3" aria-hidden="true" />
                                  <span>Remind</span>
                                </button>
                              )}

                              {appt.status === 'completed' && (
                                <button
                                  type="button"
                                  onClick={() => setReviewTargetAppt(appt)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border ${
                                    existingReview
                                      ? 'text-[#141413] bg-[#FFFBEB] border-[#FDE68A] hover:bg-[#FEF3C7]'
                                      : 'text-[#1B4332] bg-[#F0FDF4] border-[#BBF7D0] hover:bg-[#DCFCE7]'
                                  }`}
                                >
                                  <Star
                                    className={`w-3 h-3 ${
                                      existingReview
                                        ? 'text-[#D97706] fill-[#D97706]'
                                        : 'text-[#1B4332]'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {existingReview
                                      ? `${existingReview.rating}/5${
                                          existingReview.googleReviewPrompted
                                            ? ' · Google'
                                            : ''
                                        }`
                                      : 'Leave Review'}
                                  </span>
                                </button>
                              )}

                              {(isAdmin || appt.status === 'pending') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingNotesAppt(appt);
                                    setNotesDraft(
                                      isAdmin ? appt.groomerNotes : appt.clientNotes
                                    );
                                  }}
                                  title={
                                    isAdmin ? 'Edit groomer notes' : 'Edit client notes'
                                  }
                                  className="p-1.5 text-[#52524E] hover:text-[#141413] border border-[#E5E5E0] rounded hover:bg-[#F5F5F2]"
                                >
                                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}

                              {!isTerminal && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleStatusChange(appt, 'cancelled')}
                                  className="px-2.5 py-1 text-xs font-medium text-[#B91C1C] border border-[#FECACA] rounded hover:bg-[#FEF2F2] disabled:opacity-50"
                                >
                                  Cancel
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Check-In Dialog */}
      {checkInAppt && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-md w-full p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E0] mb-4">
              <div>
                <h2 className="text-lg font-semibold text-[#141413]">
                  Check In {checkInAppt.dogName}
                </h2>
                <p className="text-xs text-[#6B6B65]">
                  {checkInAppt.customerName} · {checkInAppt.serviceName} with{' '}
                  {checkInAppt.groomerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckInAppt(null)}
                className="p-1 text-[#52524E] hover:text-[#141413]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {customerById.get(checkInAppt.customerId)?.internalNotes && (
              <div className="mb-4 p-3 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg text-xs text-[#3F3F3B]">
                <p className="font-medium text-[#141413] mb-0.5">
                  Staff Internal Note
                </p>
                <p>{customerById.get(checkInAppt.customerId)?.internalNotes}</p>
              </div>
            )}

            <form onSubmit={handleConfirmCheckIn} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                  Drop-Off &amp; Coat Check Notes (Optional)
                </label>
                <textarea
                  rows={3}
                  maxLength={FIELD_LIMITS.appointment.checkInNotesMax}
                  value={checkInNotesDraft}
                  onChange={(e) => setCheckInNotesDraft(e.target.value)}
                  placeholder="e.g., Red harness left at desk, coat checked for tangles behind ears, pickup around 12:30 PM..."
                  className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#E5E5E0]">
                <button
                  type="button"
                  onClick={() => setCheckInAppt(null)}
                  className="px-4 py-2 text-sm text-[#52524E] hover:text-[#141413]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === checkInAppt.id}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0369A1] rounded-lg hover:bg-[#075985] disabled:opacity-50"
                >
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {busyId === checkInAppt.id ? 'Checking In...' : 'Confirm Check In'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Check-Out Dialog */}
      {checkOutAppt && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E0] mb-4">
              <div>
                <h2 className="text-lg font-semibold text-[#141413]">
                  Check Out {checkOutAppt.dogName}
                </h2>
                <p className="text-xs text-[#6B6B65]">
                  {checkOutAppt.customerName} · {checkOutAppt.serviceName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckOutAppt(null)}
                className="p-1 text-[#52524E] hover:text-[#141413]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 p-3 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg text-xs mb-4">
              <div>
                <p className="text-[#6B6B65]">Checked In</p>
                <p className="font-mono font-medium text-[#141413] mt-0.5 tabular-nums">
                  {checkOutAppt.checkedInAt
                    ? formatIsoTimeShort(checkOutAppt.checkedInAt)
                    : 'Not stamped'}
                </p>
              </div>
              <div>
                <p className="text-[#6B6B65]">Session Total</p>
                <p className="font-mono font-medium text-[#141413] mt-0.5 tabular-nums">
                  {formatCents(checkOutAppt.priceCents)}
                </p>
              </div>
              <div>
                <p className="text-[#6B6B65]">Loyalty Earned</p>
                <p className="font-mono font-medium text-[#15803D] mt-0.5 tabular-nums">
                  +{calculateLoyaltyPoints(checkOutAppt.priceCents)} pts
                </p>
              </div>
            </div>

            <div className="space-y-4">
              {/* Next-Grooming Due Interval (default 6 weeks) */}
              <div className="p-3.5 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="checkout_rebook_weeks"
                    className="text-xs font-medium text-[#141413]"
                  >
                    Next Groom Due After (Weeks)
                  </label>
                  <div className="flex items-center gap-1.5">
                    {[4, 6, 8, 12].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCheckOutWeeksDraft(preset)}
                        className={`px-2 py-0.5 text-[11px] font-mono rounded border tabular-nums ${
                          checkOutWeeksDraft === preset
                            ? 'bg-[#1B4332] text-white border-[#1B4332]'
                            : 'bg-white text-[#52524E] border-[#D4D4CE] hover:bg-[#F5F5F2]'
                        }`}
                      >
                        {preset}w
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <input
                    id="checkout_rebook_weeks"
                    type="number"
                    min={1}
                    max={52}
                    value={checkOutWeeksDraft}
                    onChange={(e) =>
                      setCheckOutWeeksDraft(
                        Math.max(
                          1,
                          Math.min(
                            52,
                            Number(e.target.value) || DEFAULT_GROOMING_INTERVAL_WEEKS
                          )
                        )
                      )
                    }
                    className="w-20 px-2.5 py-1.5 text-sm font-mono font-semibold text-[#141413] bg-white border border-[#D4D4CE] rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                  />
                  <p className="text-xs text-[#52524E] tabular-nums">
                    Your dog is due after{' '}
                    <strong className="text-[#141413]">{checkOutWeeksDraft}</strong>{' '}
                    {checkOutWeeksDraft === 1 ? 'week' : 'weeks'} (around{' '}
                    <strong className="text-[#1B4332]">
                      {formatReadableDate(
                        addWeeksToIsoDate(
                          checkOutAppt.date || todayIso,
                          checkOutWeeksDraft
                        )
                      )}
                    </strong>
                    )
                  </p>
                </div>

                <div className="pt-1 space-y-1.5">
                  <label className="flex items-center gap-2 text-xs text-[#3F3F3B]">
                    <input
                      type="checkbox"
                      checked={checkOutIncludeDueNotice}
                      onChange={(e) => setCheckOutIncludeDueNotice(e.target.checked)}
                      className="rounded border-[#D4D4CE] text-[#1B4332] focus:ring-[#1B4332]"
                    />
                    <span>
                      Include &ldquo;due for grooming after {checkOutWeeksDraft}{' '}
                      {checkOutWeeksDraft === 1 ? 'week' : 'weeks'}&rdquo; in pickup SMS/Email
                    </span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#3F3F3B]">
                    <input
                      type="checkbox"
                      checked={checkOutScheduleFollowUp}
                      disabled={!customerById.get(checkOutAppt.customerId)?.phone}
                      onChange={(e) => setCheckOutScheduleFollowUp(e.target.checked)}
                      className="rounded border-[#D4D4CE] text-[#1B4332] focus:ring-[#1B4332]"
                    />
                    <span>
                      Schedule automated 24h follow-up SMS before due date
                    </span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                  Stylist Wrap-Up / Pickup Notes
                </label>
                <textarea
                  rows={3}
                  maxLength={FIELD_LIMITS.appointment.groomerNotesMax}
                  value={checkOutNotesDraft}
                  onChange={(e) => setCheckOutNotesDraft(e.target.value)}
                  placeholder="Coat condition notes, blade length used, or home brushing recommendations..."
                  className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
                <button
                  type="button"
                  onClick={() => setCheckOutAppt(null)}
                  className="px-3.5 py-2 text-xs font-medium text-[#52524E] hover:text-[#141413]"
                >
                  Cancel
                </button>
                {customerById.get(checkOutAppt.customerId)?.email && (
                  <button
                    type="button"
                    disabled={busyId === checkOutAppt.id}
                    onClick={() => handleConfirmCheckOut('email')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Check Out &amp; Email Pickup</span>
                  </button>
                )}
                {customerById.get(checkOutAppt.customerId)?.phone && (
                  <button
                    type="button"
                    disabled={busyId === checkOutAppt.id}
                    onClick={() => handleConfirmCheckOut('sms')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2] disabled:opacity-50"
                  >
                    <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Check Out &amp; SMS Pickup</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyId === checkOutAppt.id}
                  onClick={() => handleConfirmCheckOut('none')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#15803D] rounded-lg hover:bg-[#166534] disabled:opacity-50"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {busyId === checkOutAppt.id
                      ? 'Completing...'
                      : 'Complete & Check Out'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Due Reminders Modal */}
      {showDueRemindersModal && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E5E5E0] flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-[#141413]">
                  Due Appointment Reminders ({dueReminderEntries.length})
                </h2>
                <p className="text-xs text-[#6B6B65] mt-0.5">
                  {smsGatewayConfigured
                    ? 'Twilio SMS gateway connected — send all at once or dispatch individually.'
                    : 'Send individually via SMS or Email, or mark all due reminders as sent.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDueRemindersModal(false)}
                className="p-1 text-[#52524E] hover:text-[#141413]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-3">
              {dueReminderEntries.length === 0 ? (
                <p className="text-sm text-[#52524E] text-center py-6">
                  All due appointment reminders have been sent.
                </p>
              ) : (
                dueReminderEntries.map((entry) => {
                  const phone =
                    entry.customer?.phone || entry.trigger?.customerPhone || '';
                  const email = entry.customer?.email || '';
                  const busy = sendingDueId === entry.appointment.id || sendingDueId === 'batch';
                  return (
                    <div
                      key={entry.appointment.id}
                      className="p-4 border border-[#E5E5E0] rounded-lg bg-[#FAFAFA] space-y-2.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-medium text-[#141413]">
                            {entry.appointment.dogName} · {entry.appointment.customerName}
                          </p>
                          <p className="text-xs text-[#6B6B65] tabular-nums">
                            {formatReadableDate(entry.appointment.date)} at{' '}
                            {formatTimeSlotLabel(entry.appointment.timeSlot)} ·{' '}
                            {entry.appointment.serviceName}
                          </p>
                        </div>
                        <span className="text-[11px] font-medium text-[#B45309] bg-[#FEF3C7] px-2 py-0.5 rounded self-start sm:self-auto">
                          {entry.reason === 'scheduled_trigger'
                            ? '24h Trigger Due'
                            : 'Within 24 Hours'}
                        </span>
                      </div>

                      <p className="text-xs text-[#3F3F3B] bg-white border border-[#E5E5E0] rounded p-2.5">
                        {entry.message}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-mono text-[#52524E] tabular-nums">
                          {phone || 'No phone'} · {email || 'No email'}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleSendSingleDueReminder(entry, 'sms')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded hover:bg-[#143326] disabled:opacity-50"
                          >
                            <MessageSquare className="w-3 h-3" aria-hidden="true" />
                            <span>Send SMS</span>
                          </button>
                          {email && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSendSingleDueReminder(entry, 'email')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded hover:bg-[#F5F5F2] disabled:opacity-50"
                            >
                              <Mail className="w-3 h-3" aria-hidden="true" />
                              <span>Email</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleSendSingleDueReminder(entry, 'copy')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded hover:bg-[#F5F5F2] disabled:opacity-50"
                          >
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            <span>Copy &amp; Mark Sent</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-6 py-4 border-t border-[#E5E5E0] bg-[#FAFAFA] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setShowDueRemindersModal(false)}
                className="px-4 py-2 text-xs font-medium text-[#52524E] hover:text-[#141413]"
              >
                Close
              </button>
              {dueReminderEntries.length > 0 && (
                <button
                  type="button"
                  disabled={sendingDueId !== null}
                  onClick={handleSendAllDueReminders}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {sendingDueId === 'batch'
                      ? 'Sending...'
                      : smsGatewayConfigured
                      ? `Send All via Twilio (${dueReminderEntries.length})`
                      : `Mark All Sent & Log (${dueReminderEntries.length})`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Notes Dialog */}
      {editingNotesAppt && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-md w-full p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E0] mb-4">
              <h2 className="text-lg font-semibold text-[#141413]">
                {isAdmin ? 'Groomer Session Notes' : 'Update Visit Notes'}
              </h2>
              <button
                type="button"
                onClick={() => setEditingNotesAppt(null)}
                className="p-1 text-[#52524E] hover:text-[#141413]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveNotes} className="space-y-4">
              <p className="text-xs text-[#52524E]">
                {editingNotesAppt.dogName} · {editingNotesAppt.serviceName} (
                {formatReadableDate(editingNotesAppt.date)})
              </p>
              <textarea
                rows={4}
                maxLength={
                  isAdmin
                    ? FIELD_LIMITS.appointment.groomerNotesMax
                    : FIELD_LIMITS.appointment.clientNotesMax
                }
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Add styling notes, coat observations, or pickup remarks..."
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingNotesAppt(null)}
                  className="px-4 py-2 text-sm text-[#52524E] hover:text-[#141413]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === editingNotesAppt.id}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
                >
                  Save Notes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Post-Checkout Review Dialog */}
      {reviewTargetAppt && (
        <ReviewModal
          appointment={reviewTargetAppt}
          existingReview={reviewByAppointmentId.get(reviewTargetAppt.id)}
          onClose={() => setReviewTargetAppt(null)}
        />
      )}
    </div>
  );
}
