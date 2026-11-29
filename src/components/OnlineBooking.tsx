import React, { useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { Check } from 'lucide-react';
import { Calendar, CheckCircle2, Clock, Info, MessageSquare, Plus, UserPlus } from 'lucide-react';
import { useSalon } from '../context/SalonContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  APPOINTMENT_STATUS_META,
  buildDefaultSmsReminderMessage,
  buildSlotLockId,
  calculateMultiServiceQuote,
  COAT_CONDITION_INFO,
  compute24hReminderTiming,
  createSafeId,
  formatAppointmentServiceSummary,
  formatCents,
  formatIsoDateTimeShort,
  formatReadableDate,
  formatTimeSlotLabel,
  formatWorkingHoursSummary,
  getAvailableSlotsForGroomerOnDate,
  getEffectiveWorkingHours,
  getUpcomingDates,
  SIZE_TIER_INFO,
} from '../lib/pricing';
import { seedCatalogIfAdmin } from '../lib/seedData';
import { scheduleServerSmsTrigger } from '../lib/smsClient';
import {
  FIELD_LIMITS,
  type AppointmentStatus,
  type CoatCondition,
  type CustomerRecord,
  type DogRecord,
} from '../types/domain';
import { CustomerModal, DogModal } from './CustomerDogModals';

interface OnlineBookingProps {
  initialServiceId?: string;
  initialGroomerId?: string;
  initialCustomerId?: string;
  initialDogId?: string;
  onBookingComplete: () => void;
}

export function OnlineBooking({
  initialServiceId,
  initialGroomerId,
  initialCustomerId,
  initialDogId,
  onBookingComplete,
}: OnlineBookingProps) {
  const {
    user,
    isAdmin,
    catalogSynced,
    services,
    groomers,
    studioOptions,
    bookedSlots,
    customers,
    dogs,
    signInWithGoogle,
  } = useSalon();

  const workingHours = useMemo(
    () => getEffectiveWorkingHours(studioOptions),
    [studioOptions]
  );

  const upcomingDates = useMemo(() => getUpcomingDates(14), []);

  const coreServices = useMemo(
    () => services.filter((s) => s.category !== 'addon'),
    [services]
  );
  const addOnServices = useMemo(
    () => services.filter((s) => s.category === 'addon'),
    [services]
  );

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    initialCustomerId || ''
  );
  const [selectedDogId, setSelectedDogId] = useState<string>(initialDogId || '');
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>(() => {
    const firstCore = services.find((s) => s.category !== 'addon')?.id || 'svc_full_groom';
    if (initialServiceId) {
      const match = services.find((s) => s.id === initialServiceId);
      if (match && match.category !== 'addon') return [match.id];
    }
    return [firstCore];
  });
  const [selectedAddOnIds, setSelectedAddOnIds] = useState<string[]>(() => {
    if (initialServiceId) {
      const match = services.find((s) => s.id === initialServiceId);
      if (match && match.category === 'addon') return [match.id];
    }
    return [];
  });
  const [selectedGroomerId, setSelectedGroomerId] = useState<string>(
    initialGroomerId || groomers[0]?.id || 'grm_claire'
  );
  const [selectedDate, setSelectedDate] = useState<string>(
    upcomingDates[1] || upcomingDates[0]
  );
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string>('');
  const [coatCondition, setCoatCondition] =
    useState<CoatCondition>('well_maintained');
  const [initialStatus, setInitialStatus] = useState<AppointmentStatus>(
    isAdmin ? 'confirmed' : 'pending'
  );
  const [clientNotes, setClientNotes] = useState('');
  const [smsReminderEnabled, setSmsReminderEnabled] = useState(true);

  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [dogModalCustomer, setDogModalCustomer] =
    useState<CustomerRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<{
    id: string;
    dogName: string;
    serviceName: string;
    serviceNames: string[];
    addOnNames: string[];
    groomerName: string;
    date: string;
    timeSlot: string;
    priceCents: number;
    status: AppointmentStatus;
    smsSendAt?: string;
    smsStatus?: 'scheduled' | 'sent' | 'skipped';
  } | null>(null);

  // Sync incoming pre-selections
  useEffect(() => {
    if (isAdmin) setInitialStatus('confirmed');
  }, [isAdmin]);

  useEffect(() => {
    if (!initialServiceId) return;
    const match = services.find((s) => s.id === initialServiceId);
    if (match?.category === 'addon') {
      setSelectedAddOnIds((prev) =>
        prev.includes(match.id) ? prev : [...prev, match.id]
      );
    } else if (match) {
      setSelectedServiceIds([match.id]);
    }
  }, [initialServiceId, services]);

  useEffect(() => {
    if (initialGroomerId) setSelectedGroomerId(initialGroomerId);
  }, [initialGroomerId]);

  useEffect(() => {
    if (initialCustomerId) setSelectedCustomerId(initialCustomerId);
  }, [initialCustomerId]);

  useEffect(() => {
    if (initialDogId) setSelectedDogId(initialDogId);
  }, [initialDogId]);

  // Auto-select first customer & dog when loaded
  useEffect(() => {
    if (customers.length > 0 && !customers.some((c) => c.id === selectedCustomerId)) {
      setSelectedCustomerId(customers[0].id);
    }
  }, [customers, selectedCustomerId]);

  const customerDogs = useMemo<DogRecord[]>(
    () => dogs.filter((d) => d.customerId === selectedCustomerId),
    [dogs, selectedCustomerId]
  );

  useEffect(() => {
    if (customerDogs.length > 0 && !customerDogs.some((d) => d.id === selectedDogId)) {
      setSelectedDogId(customerDogs[0].id);
    } else if (customerDogs.length === 0) {
      setSelectedDogId('');
    }
  }, [customerDogs, selectedDogId]);

  // Keep at least one valid core service selected when catalog changes
  useEffect(() => {
    const validIds = selectedServiceIds.filter((id) =>
      coreServices.some((s) => s.id === id)
    );
    if (validIds.length === 0 && coreServices.length > 0) {
      setSelectedServiceIds([coreServices[0].id]);
    } else if (validIds.length !== selectedServiceIds.length) {
      setSelectedServiceIds(validIds);
    }
  }, [coreServices, selectedServiceIds]);

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) || null;
  const selectedDog = customerDogs.find((d) => d.id === selectedDogId) || null;
  const selectedServices = useMemo(
    () => coreServices.filter((s) => selectedServiceIds.includes(s.id)),
    [coreServices, selectedServiceIds]
  );
  const selectedAddOns = useMemo(
    () => addOnServices.filter((a) => selectedAddOnIds.includes(a.id)),
    [addOnServices, selectedAddOnIds]
  );
  const primaryService = selectedServices[0] || coreServices[0] || services[0] || null;
  const selectedGroomer =
    groomers.find((g) => g.id === selectedGroomerId) || groomers[0] || null;

  const dayAvailability = useMemo(
    () =>
      getAvailableSlotsForGroomerOnDate({
        date: selectedDate,
        groomer: selectedGroomer,
        workingHours,
      }),
    [selectedDate, selectedGroomer, workingHours]
  );

  // Set of taken slot IDs for selected date + groomer
  const takenSlotsSet = useMemo(() => {
    const taken = new Set<string>();
    for (const slot of bookedSlots) {
      if (slot.date === selectedDate && slot.groomerId === selectedGroomerId) {
        taken.add(slot.timeSlot);
      }
    }
    return taken;
  }, [bookedSlots, selectedDate, selectedGroomerId]);

  // Clear time slot if it becomes booked or unavailable in the groomer's schedule
  useEffect(() => {
    if (
      selectedTimeSlot &&
      (takenSlotsSet.has(selectedTimeSlot) ||
        !dayAvailability.slots.includes(selectedTimeSlot))
    ) {
      setSelectedTimeSlot('');
    }
  }, [takenSlotsSet, dayAvailability.slots, selectedTimeSlot]);

  const quote = useMemo(() => {
    const servicesToPrice =
      selectedServices.length > 0
        ? selectedServices
        : primaryService
        ? [primaryService]
        : [];
    if (servicesToPrice.length === 0) {
      return {
        servicesPriceCents: 0,
        addOnsPriceCents: 0,
        sizeSurchargeCents: 0,
        coatSurchargeCents: 0,
        totalPriceCents: 0,
        totalDurationMinutes: 60,
      };
    }
    const sizeTier = selectedDog?.sizeTier || 'small';
    return calculateMultiServiceQuote({
      selectedServices: servicesToPrice,
      selectedAddOns,
      sizeTier,
      coatCondition,
    });
  }, [selectedServices, primaryService, selectedAddOns, selectedDog, coatCondition]);

  const toggleServiceId = (serviceId: string) => {
    setSelectedServiceIds((prev) => {
      if (prev.includes(serviceId)) {
        if (prev.length <= 1) return prev;
        return prev.filter((id) => id !== serviceId);
      }
      if (prev.length >= 10) return prev;
      return [...prev, serviceId];
    });
  };

  const toggleAddOnId = (addOnId: string) => {
    setSelectedAddOnIds((prev) => {
      if (prev.includes(addOnId)) {
        return prev.filter((id) => id !== addOnId);
      }
      if (prev.length >= 12) return prev;
      return [...prev, addOnId];
    });
  };

  const smsTimingPreview = useMemo(() => {
    if (!selectedDate || !selectedTimeSlot) return null;
    return compute24hReminderTiming(selectedDate, selectedTimeSlot);
  }, [selectedDate, selectedTimeSlot]);

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!user) {
      await signInWithGoogle();
      return;
    }

    if (!selectedCustomer || !selectedDog || !primaryService || !selectedGroomer) {
      setSubmitError('Please select a customer profile, dog, service, and stylist.');
      return;
    }

    const servicesForBooking =
      selectedServices.length > 0 ? selectedServices : [primaryService];
    const serviceIdsList = servicesForBooking.map((s) => s.id).slice(0, 10);
    const serviceNamesList = servicesForBooking
      .map((s) => s.name.slice(0, 80))
      .slice(0, 10);
    const addOnIdsList = selectedAddOns.map((a) => a.id).slice(0, 12);
    const addOnNamesList = selectedAddOns
      .map((a) => a.name.slice(0, 80))
      .slice(0, 12);
    const serviceSummaryName = formatAppointmentServiceSummary(
      serviceNamesList,
      addOnNamesList
    );

    if (!selectedDate || !selectedTimeSlot) {
      setSubmitError('Please choose a date and an available appointment time.');
      return;
    }

    if (!dayAvailability.slots.includes(selectedTimeSlot)) {
      setSubmitError(
        dayAvailability.closedReason ||
          'That time window is outside the stylist’s schedule for this date.'
      );
      return;
    }

    if (takenSlotsSet.has(selectedTimeSlot)) {
      setSubmitError('That time slot was just reserved. Please pick another window.');
      return;
    }

    setSubmitting(true);
    try {
      if (!catalogSynced && isAdmin) {
        await seedCatalogIfAdmin();
      }

      const appointmentId = createSafeId('appt');
      const triggerId = `tr_${appointmentId}`;
      const slotLockId = buildSlotLockId(
        selectedDate,
        selectedGroomer.id,
        selectedTimeSlot
      );

      const reminderTiming = compute24hReminderTiming(selectedDate, selectedTimeSlot);
      const hasPhone = Boolean(selectedCustomer.phone.trim());
      const shouldScheduleSms =
        smsReminderEnabled && hasPhone && !reminderTiming.isPastAppointment;
      const smsMessage = buildDefaultSmsReminderMessage({
        customerName: selectedCustomer.fullName,
        dogName: selectedDog.name,
        serviceName: serviceSummaryName,
        date: selectedDate,
        timeSlot: selectedTimeSlot,
        template: studioOptions.smsReminderTemplate,
      }).slice(0, FIELD_LIMITS.reminder.messageMax);

      const batch = writeBatch(db);
      batch.set(doc(db, 'appointments', appointmentId), {
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.fullName,
        dogId: selectedDog.id,
        dogName: selectedDog.name,
        dogBreed: selectedDog.breed,
        ownerUid: selectedCustomer.ownerUid,
        serviceId: servicesForBooking[0].id,
        serviceName: serviceSummaryName,
        serviceIds: serviceIdsList,
        serviceNames: serviceNamesList,
        addOnIds: addOnIdsList,
        addOnNames: addOnNamesList,
        addOnPriceCents: quote.addOnsPriceCents,
        groomerId: selectedGroomer.id,
        groomerName: selectedGroomer.displayName,
        date: selectedDate,
        timeSlot: selectedTimeSlot,
        durationMinutes: quote.totalDurationMinutes,
        priceCents: quote.totalPriceCents,
        status: isAdmin ? initialStatus : 'pending',
        coatCondition,
        clientNotes: clientNotes
          .trim()
          .slice(0, FIELD_LIMITS.appointment.clientNotesMax),
        groomerNotes: '',
        slotLockId,
        smsReminderEnabled: shouldScheduleSms,
        smsReminderSendAt: shouldScheduleSms ? reminderTiming.sendAtIso : '',
        smsReminderStatus: shouldScheduleSms ? 'scheduled' : 'skipped',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'bookedSlots', slotLockId), {
        date: selectedDate,
        timeSlot: selectedTimeSlot,
        groomerId: selectedGroomer.id,
        appointmentId,
        createdAt: serverTimestamp(),
      });

      if (shouldScheduleSms) {
        batch.set(doc(db, 'smsTriggers', triggerId), {
          appointmentId,
          customerId: selectedCustomer.id,
          ownerUid: selectedCustomer.ownerUid,
          customerName: selectedCustomer.fullName,
          customerPhone: selectedCustomer.phone.trim().slice(0, FIELD_LIMITS.customer.phoneMax),
          dogName: selectedDog.name,
          serviceName: serviceSummaryName,
          appointmentDate: selectedDate,
          appointmentTime: selectedTimeSlot,
          sendAt: reminderTiming.sendAtIso,
          message: smsMessage,
          status: 'scheduled',
          deliveryProvider: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `appointments/${appointmentId}`);
      }

      let resolvedSmsStatus: 'scheduled' | 'sent' | 'skipped' = shouldScheduleSms
        ? 'scheduled'
        : 'skipped';

      if (shouldScheduleSms) {
        const serverSchedule = await scheduleServerSmsTrigger(user, {
          triggerId,
          appointmentId,
          customerPhone: selectedCustomer.phone.trim(),
          message: smsMessage,
          sendAt: reminderTiming.sendAtIso,
        });

        if (serverSchedule.status === 'sent') {
          resolvedSmsStatus = 'sent';
          if (isAdmin) {
            try {
              await Promise.all([
                updateDoc(doc(db, 'smsTriggers', triggerId), {
                  status: 'sent',
                  deliveryProvider: 'twilio',
                  sentAt: new Date().toISOString(),
                  updatedAt: serverTimestamp(),
                }),
                updateDoc(doc(db, 'appointments', appointmentId), {
                  smsReminderStatus: 'sent',
                  updatedAt: serverTimestamp(),
                }),
              ]);
            } catch {
              // Non-fatal if background update fails
            }
          }
        }
      }

      setConfirmedBooking({
        id: appointmentId,
        dogName: selectedDog.name,
        serviceName: serviceSummaryName,
        serviceNames: serviceNamesList,
        addOnNames: addOnNamesList,
        groomerName: selectedGroomer.displayName,
        date: selectedDate,
        timeSlot: selectedTimeSlot,
        priceCents: quote.totalPriceCents,
        status: isAdmin ? initialStatus : 'pending',
        smsSendAt: shouldScheduleSms ? reminderTiming.sendAtIso : undefined,
        smsStatus: resolvedSmsStatus,
      });
      setSelectedTimeSlot('');
      setSelectedAddOnIds([]);
      setClientNotes('');
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to complete booking.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmedBooking) {
    return (
      <div className="max-w-[720px] mx-auto px-4 sm:px-8 py-14">
        <div className="bg-white border border-[#E5E5E0] rounded-xl p-8">
          <div className="w-11 h-11 rounded-full bg-[#1B4332]/10 text-[#1B4332] flex items-center justify-center mb-5">
            <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
          </div>
          <p className="text-xs font-medium text-[#1B4332] mb-1">
            Appointment Reserved
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#141413] mb-3">
            We&apos;re ready for {confirmedBooking.dogName}
          </h1>
          <p className="text-sm text-[#52524E] leading-relaxed mb-6">
            Your time window has been locked in our studio schedule. You can review notes or manage your reservation anytime under {isAdmin ? 'Schedule' : 'My Bookings'}.
          </p>

          <dl className="grid grid-cols-2 gap-4 border-t border-b border-[#E5E5E0] py-5 text-sm mb-6">
            <div>
              <dt className="text-xs text-[#6B6B65]">Services &amp; Add-Ons</dt>
              <dd className="font-medium text-[#141413] mt-0.5">
                {confirmedBooking.serviceNames.join(' + ')}
                {confirmedBooking.addOnNames.length > 0 && (
                  <span className="block text-xs text-[#52524E] font-normal mt-0.5">
                    Add-ons: {confirmedBooking.addOnNames.join(', ')}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B6B65]">Stylist</dt>
              <dd className="font-medium text-[#141413] mt-0.5">
                {confirmedBooking.groomerName}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B6B65]">Date &amp; Time</dt>
              <dd className="font-mono text-[#141413] tabular-nums mt-0.5">
                {formatReadableDate(confirmedBooking.date)} ·{' '}
                {formatTimeSlotLabel(confirmedBooking.timeSlot)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B6B65]">Estimated Total</dt>
              <dd className="font-mono font-semibold text-[#141413] tabular-nums mt-0.5">
                {formatCents(confirmedBooking.priceCents)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B6B65]">Appointment Status</dt>
              <dd className={`font-medium mt-0.5 ${APPOINTMENT_STATUS_META[confirmedBooking.status].textClass}`}>
                {APPOINTMENT_STATUS_META[confirmedBooking.status].label}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B6B65]">24h SMS Reminder</dt>
              <dd className="text-xs font-medium text-[#141413] mt-0.5 tabular-nums">
                {confirmedBooking.smsStatus === 'sent'
                  ? 'Sent immediately (within 24h)'
                  : confirmedBooking.smsStatus === 'scheduled' && confirmedBooking.smsSendAt
                  ? `Scheduled · ${formatIsoDateTimeShort(confirmedBooking.smsSendAt)}`
                  : 'Not scheduled'}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onBookingComplete}
              className="px-5 py-2.5 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
            >
              View in Schedule
            </button>
            <button
              type="button"
              onClick={() => setConfirmedBooking(null)}
              className="px-5 py-2.5 text-sm font-medium text-[#141413] bg-[#F5F5F2] border border-[#E5E5E0] rounded-lg hover:bg-[#EAEAE4]"
            >
              Book Another Appointment
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-8 lg:py-10">
      <div className="pb-6 border-b border-[#E5E5E0] mb-8">
        <p className="text-xs text-[#6B6B65] mb-1">Studio / Online Booking</p>
        <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#141413] tracking-tight">
          Reserve a grooming session
        </h1>
      </div>

      <form
        onSubmit={handleConfirmBooking}
        className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
      >
        {/* Left Column: Booking Steps */}
        <div className="lg:col-span-8 space-y-8">
          {/* Step 1: Pet Parent & Dog */}
          <section className="bg-white border border-[#E5E5E0] rounded-xl p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2 className="text-lg font-semibold text-[#141413]">
                01. Pet Parent &amp; Dog
              </h2>
              {user && (
                <div className="flex items-center gap-2">
                  {(isAdmin || customers.length === 0) && (
                    <button
                      type="button"
                      onClick={() => setShowCustomerModal(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2]"
                    >
                      <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isAdmin ? 'New Customer' : 'Create Profile'}</span>
                    </button>
                  )}
                  {selectedCustomer && (
                    <button
                      type="button"
                      onClick={() => setDogModalCustomer(selectedCustomer)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1B4332] border border-[#1B4332]/30 rounded-lg hover:bg-[#1B4332]/5"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add Dog</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {!user ? (
              <div className="p-5 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[#141413]">
                    Sign in to select or register your dog
                  </p>
                  <p className="text-xs text-[#52524E] mt-1">
                    You can still preview live studio pricing and open time slots below before signing in.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={signInWithGoogle}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] whitespace-nowrap shrink-0"
                >
                  Sign In with Google
                </button>
              </div>
            ) : customers.length === 0 ? (
              <div className="p-5 bg-[#FAFAFA] border border-dashed border-[#D4D4CE] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[#141413]">
                    Create your customer profile first
                  </p>
                  <p className="text-xs text-[#52524E] mt-1">
                    Save your contact details so we can send pickup updates and link your dog&apos;s coat notes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCustomerModal(true)}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] whitespace-nowrap shrink-0"
                >
                  Create Profile
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {customers.length > 1 && (
                  <div>
                    <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                      Customer Account
                    </label>
                    <select
                      value={selectedCustomerId}
                      onChange={(e) => setSelectedCustomerId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                    >
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.fullName} · {c.phone}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {isAdmin && selectedCustomer?.internalNotes?.trim() && (
                  <div
                    aria-label="Customer internal notes"
                    className="p-3.5 bg-[#FFFDF5] border border-[#E8DEC0] rounded-lg"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141413] mb-1">
                      <Info className="w-3.5 h-3.5 text-[#92400E]" aria-hidden="true" />
                      <span>Internal Notes · Read-only</span>
                    </div>
                    <p className="text-xs text-[#3F3F3B] leading-relaxed">
                      {selectedCustomer.internalNotes}
                    </p>
                  </div>
                )}

                {customerDogs.length === 0 ? (
                  <div className="p-5 bg-[#FAFAFA] border border-dashed border-[#D4D4CE] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-[#141413]">
                        No dogs registered for {selectedCustomer?.fullName}
                      </p>
                      <p className="text-xs text-[#52524E] mt-1">
                        Add your dog&apos;s breed, weight, and coat type to calculate session time.
                      </p>
                    </div>
                    {selectedCustomer && (
                      <button
                        type="button"
                        onClick={() => setDogModalCustomer(selectedCustomer)}
                        className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] whitespace-nowrap shrink-0"
                      >
                        Add Dog Profile
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {customerDogs.map((dog) => {
                      const active = dog.id === selectedDogId;
                      return (
                        <button
                          key={dog.id}
                          type="button"
                          onClick={() => setSelectedDogId(dog.id)}
                          className={`text-left p-4 rounded-lg border transition-colors ${
                            active
                              ? 'border-[#1B4332] bg-[#1B4332]/5'
                              : 'border-[#E5E5E0] bg-white hover:border-[#B5B5AE]'
                          }`}
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-semibold text-sm text-[#141413]">
                              {dog.name}
                            </span>
                            <span className="text-xs text-[#52524E] tabular-nums">
                              {dog.weightLbs} lbs
                            </span>
                          </div>
                          <p className="text-xs text-[#52524E] mt-1">
                            {dog.breed} · {SIZE_TIER_INFO[dog.sizeTier].label} ·{' '}
                            {dog.coatType} coat
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Step 2: Grooming Services, Add-Ons & Coat Condition */}
          <section className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-6">
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                <h2 className="text-lg font-semibold text-[#141413]">
                  02. Grooming Services &amp; Add-Ons
                </h2>
                <span className="text-xs text-[#6B6B65]">
                  Select one or more services ({selectedServices.length} selected)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {coreServices.map((svc) => {
                  const active = selectedServiceIds.includes(svc.id);
                  return (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => toggleServiceId(svc.id)}
                      className={`text-left p-4 rounded-lg border transition-colors ${
                        active
                          ? 'border-[#1B4332] bg-[#1B4332]/5'
                          : 'border-[#E5E5E0] bg-white hover:border-[#B5B5AE]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              active
                                ? 'bg-[#1B4332] border-[#1B4332] text-white'
                                : 'border-[#B5B5AE] bg-white'
                            }`}
                          >
                            {active && <Check className="w-3 h-3" aria-hidden="true" />}
                          </span>
                          <span className="font-semibold text-sm text-[#141413]">
                            {svc.name}
                          </span>
                        </div>
                        <span className="font-mono text-sm font-medium text-[#141413] tabular-nums shrink-0">
                          {formatCents(svc.basePriceCents)}
                        </span>
                      </div>
                      <p className="text-xs text-[#52524E] mt-1.5 pl-6 tabular-nums">
                        {svc.durationMinutes} min base · {svc.includedItems[0]}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {addOnServices.length > 0 && (
              <div className="border-t border-[#E5E5E0] pt-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                  <label className="block text-xs font-medium text-[#3F3F3B]">
                    Optional Add-On Treatments ({selectedAddOns.length} selected)
                  </label>
                  <span className="text-[11px] text-[#6B6B65]">
                    Tap any add-ons to include them in this session
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {addOnServices.map((addon) => {
                    const active = selectedAddOnIds.includes(addon.id);
                    return (
                      <button
                        key={addon.id}
                        type="button"
                        onClick={() => toggleAddOnId(addon.id)}
                        className={`text-left p-3 rounded-lg border transition-colors ${
                          active
                            ? 'border-[#1B4332] bg-[#1B4332]/5'
                            : 'border-[#E5E5E0] bg-white hover:border-[#B5B5AE]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                active
                                  ? 'bg-[#1B4332] border-[#1B4332] text-white'
                                  : 'border-[#B5B5AE] bg-white'
                              }`}
                            >
                              {active && <Check className="w-3 h-3" aria-hidden="true" />}
                            </span>
                            <span className="text-xs font-semibold text-[#141413] truncate">
                              {addon.name}
                            </span>
                          </div>
                          <span className="font-mono text-xs font-medium text-[#1B4332] tabular-nums shrink-0">
                            +{formatCents(addon.basePriceCents)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6B6B65] mt-1 pl-6 tabular-nums">
                          +{addon.durationMinutes} min · {addon.includedItems[0] || addon.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="border-t border-[#E5E5E0] pt-5">
              <label className="block text-xs font-medium text-[#3F3F3B] mb-2.5">
                Current Coat Condition
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(Object.keys(COAT_CONDITION_INFO) as CoatCondition[]).map(
                  (key) => {
                    const info = COAT_CONDITION_INFO[key];
                    const active = coatCondition === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setCoatCondition(key)}
                        className={`text-left p-3.5 rounded-lg border transition-colors ${
                          active
                            ? 'border-[#1B4332] bg-[#1B4332]/5'
                            : 'border-[#E5E5E0] bg-white hover:border-[#B5B5AE]'
                        }`}
                      >
                        <p className="text-xs font-semibold text-[#141413]">
                          {info.label}
                        </p>
                        <p className="text-xs text-[#6B6B65] mt-1">
                          {info.detail}
                        </p>
                      </button>
                    );
                  }
                )}
              </div>
            </div>
          </section>

          {/* Step 3: Stylist, Date & Time Slot */}
          <section className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-6">
            <h2 className="text-lg font-semibold text-[#141413]">
              03. Stylist, Date &amp; Time Window
            </h2>

            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-2.5">
                Preferred Stylist
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {groomers.map((grm) => {
                  const active = grm.id === selectedGroomerId;
                  return (
                    <button
                      key={grm.id}
                      type="button"
                      onClick={() => setSelectedGroomerId(grm.id)}
                      className={`text-left p-3.5 rounded-lg border transition-colors ${
                        active
                          ? 'border-[#1B4332] bg-[#1B4332]/5'
                          : 'border-[#E5E5E0] bg-white hover:border-[#B5B5AE]'
                      }`}
                    >
                      <p className="text-sm font-semibold text-[#141413]">
                        {grm.displayName}
                      </p>
                      <p className="text-xs text-[#52524E] mt-0.5">
                        {grm.specialty}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end border-t border-[#E5E5E0] pt-5">
              <div>
                <label
                  htmlFor="booking-date"
                  className="block text-xs font-medium text-[#3F3F3B] mb-1.5"
                >
                  Appointment Date
                </label>
                <div className="relative">
                  <Calendar
                    className="w-4 h-4 text-[#6B6B65] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="booking-date"
                    type="date"
                    min={upcomingDates[0]}
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {upcomingDates.slice(0, 4).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedDate(d)}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
                      selectedDate === d
                        ? 'border-[#1B4332] bg-[#1B4332] text-white'
                        : 'border-[#E5E5E0] bg-white text-[#52524E] hover:text-[#141413]'
                    }`}
                  >
                    {formatReadableDate(d)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
                <label className="block text-xs font-medium text-[#3F3F3B]">
                  Open Windows for {selectedGroomer?.displayName} on{' '}
                  {formatReadableDate(selectedDate)}
                </label>
                <span className="text-[11px] text-[#6B6B65]">
                  Studio Hours: {formatWorkingHoursSummary(workingHours)}
                </span>
              </div>
              {dayAvailability.closedReason ? (
                <div className="p-4 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-xs text-[#92400E]">
                  {dayAvailability.closedReason} Please choose another date
                  {dayAvailability.isGroomerOff ? ' or select another available stylist above' : ''}.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {dayAvailability.slots.map((slot) => {
                    const isTaken = takenSlotsSet.has(slot);
                    const isActive = selectedTimeSlot === slot && !isTaken;
                    return (
                      <button
                        key={slot}
                        type="button"
                        disabled={isTaken}
                        onClick={() => setSelectedTimeSlot(slot)}
                        className={`px-4 py-3 rounded-lg border text-sm font-mono tabular-nums flex items-center justify-between transition-colors ${
                          isTaken
                            ? 'bg-[#F5F5F2] border-[#E5E5E0] text-[#9A9A94] cursor-not-allowed'
                            : isActive
                            ? 'border-[#1B4332] bg-[#1B4332] text-white'
                            : 'border-[#E5E5E0] bg-white text-[#141413] hover:border-[#1B4332]'
                        }`}
                      >
                        <span>{formatTimeSlotLabel(slot)}</span>
                        <span className="font-sans text-xs">
                          {isTaken ? 'Booked' : isActive ? 'Selected' : 'Open'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Step 4: Notes & Status */}
          <section className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-[#141413]">
              04. Session Instructions
            </h2>
            {isAdmin && (
              <div>
                <label
                  htmlFor="initial-booking-status"
                  className="block text-xs font-medium text-[#3F3F3B] mb-1.5"
                >
                  Appointment Status
                </label>
                <select
                  id="initial-booking-status"
                  value={initialStatus}
                  onChange={(e) => setInitialStatus(e.target.value as AppointmentStatus)}
                  className="w-full sm:w-64 px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                >
                  <option value="confirmed">Confirmed</option>
                  <option value="pending">Pending</option>
                  <option value="in_progress">In Progress</option>
                </select>
              </div>
            )}
            <textarea
              rows={3}
              maxLength={FIELD_LIMITS.appointment.clientNotesMax}
              value={clientNotes}
              onChange={(e) => setClientNotes(e.target.value)}
              placeholder="Any specific trim requests, tender spots, or drop-off details..."
              className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
            />

            <div className="pt-2 border-t border-[#E5E5E0]">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={smsReminderEnabled}
                  onChange={(e) => setSmsReminderEnabled(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#1B4332]"
                />
                <div className="text-xs">
                  <p className="font-medium text-[#141413] flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-[#1B4332]" aria-hidden="true" />
                    <span>Automated 24-hour SMS reminder</span>
                  </p>
                  <p className="text-[#6B6B65] mt-0.5 tabular-nums">
                    {!selectedCustomer?.phone
                      ? 'Add a client phone number on file to enable SMS reminders.'
                      : !smsReminderEnabled
                      ? 'Client will not receive an automated 24-hour SMS reminder.'
                      : smsTimingPreview
                      ? smsTimingPreview.within24Hours
                        ? `Appointment is within 24 hours — trigger fires immediately to ${selectedCustomer.phone}.`
                        : `Trigger scheduled for ${formatIsoDateTimeShort(
                            smsTimingPreview.sendAtIso
                          )} (24h before) to ${selectedCustomer.phone}.`
                      : `Schedules a reminder 24 hours before the session to ${selectedCustomer.phone}.`}
                  </p>
                </div>
              </label>
            </div>
          </section>
        </div>

        {/* Right Column: Sticky Booking Summary */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24 bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-5">
          <div>
            <p className="text-xs font-medium text-[#6B6B65] mb-1">
              Booking Summary
            </p>
            <h2 className="font-display text-2xl font-semibold text-[#141413]">
              {selectedServices.length > 0
                ? selectedServices.map((s) => s.name).join(' + ')
                : primaryService?.name || 'Select a Service'}
            </h2>
            {selectedAddOns.length > 0 && (
              <p className="text-xs text-[#1B4332] font-medium mt-1">
                + {selectedAddOns.map((a) => a.name).join(', ')}
              </p>
            )}
          </div>

          <dl className="space-y-3 text-sm border-t border-[#E5E5E0] pt-4">
            <div className="flex justify-between gap-3">
              <dt className="text-[#6B6B65]">Pet Parent</dt>
              <dd className="font-medium text-[#141413] text-right">
                {selectedCustomer?.fullName || 'Not selected'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[#6B6B65]">Dog</dt>
              <dd className="font-medium text-[#141413] text-right">
                {selectedDog
                  ? `${selectedDog.name} (${selectedDog.breed})`
                  : 'Not selected'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[#6B6B65]">Stylist</dt>
              <dd className="font-medium text-[#141413] text-right">
                {selectedGroomer?.displayName || 'Any'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[#6B6B65]">Date &amp; Time</dt>
              <dd className="font-mono text-[#141413] tabular-nums text-right">
                {formatReadableDate(selectedDate)} ·{' '}
                {selectedTimeSlot ? formatTimeSlotLabel(selectedTimeSlot) : 'Pick time'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[#6B6B65] flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Est. Duration</span>
              </dt>
              <dd className="font-mono text-[#141413] tabular-nums">
                {quote.totalDurationMinutes} min
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[#6B6B65] flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                <span>24h SMS Trigger</span>
              </dt>
              <dd className="text-xs font-medium text-[#141413] tabular-nums text-right">
                {smsReminderEnabled && selectedCustomer?.phone
                  ? smsTimingPreview
                    ? smsTimingPreview.within24Hours
                      ? 'Immediate (<24h)'
                      : formatIsoDateTimeShort(smsTimingPreview.sendAtIso)
                    : 'Enabled (24h prior)'
                  : 'Off'}
              </dd>
            </div>
          </dl>

          {isAdmin && selectedCustomer?.internalNotes?.trim() && (
            <div className="p-3 bg-[#FFFDF5] border border-[#E8DEC0] rounded-lg text-xs">
              <p className="font-semibold text-[#141413] mb-1">
                Internal Notes · Read-only
              </p>
              <p className="text-[#3F3F3B] leading-relaxed">
                {selectedCustomer.internalNotes}
              </p>
            </div>
          )}

          {/* Price Breakdown */}
          <div className="border-t border-[#E5E5E0] pt-4 space-y-2 text-xs">
            <div className="flex justify-between text-[#52524E]">
              <span>
                Services ({selectedServices.length || (primaryService ? 1 : 0)})
              </span>
              <span className="font-mono tabular-nums">
                {formatCents(quote.servicesPriceCents)}
              </span>
            </div>
            {selectedAddOns.length > 0 && (
              <div className="flex justify-between text-[#52524E]">
                <span>Add-ons ({selectedAddOns.length})</span>
                <span className="font-mono tabular-nums">
                  +{formatCents(quote.addOnsPriceCents)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-[#52524E]">
              <span>
                Size tier ({selectedDog ? SIZE_TIER_INFO[selectedDog.sizeTier].label : 'Small'})
              </span>
              <span className="font-mono tabular-nums">
                +{formatCents(quote.sizeSurchargeCents)}
              </span>
            </div>
            <div className="flex justify-between text-[#52524E]">
              <span>Coat condition ({COAT_CONDITION_INFO[coatCondition].label})</span>
              <span className="font-mono tabular-nums">
                +{formatCents(quote.coatSurchargeCents)}
              </span>
            </div>
            <div className="flex justify-between items-baseline pt-3 border-t border-[#E5E5E0] text-base font-semibold text-[#141413]">
              <span>Estimated Total</span>
              <span className="font-mono tabular-nums">
                {formatCents(quote.totalPriceCents)}
              </span>
            </div>
          </div>

          {submitError && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {submitError}
            </div>
          )}

          {!catalogSynced && user && !isAdmin && (
            <div className="p-3 text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg">
              Studio catalog is awaiting administrator initialization. Please sign in with the studio admin account first to publish services.
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || (Boolean(user) && (!selectedCustomer || !selectedDog || !selectedTimeSlot))}
            className="w-full px-5 py-3 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] transition-colors disabled:opacity-50"
          >
            {!user
              ? 'Sign In with Google to Book'
              : submitting
              ? 'Reserving Slot...'
              : 'Confirm Appointment'}
          </button>
        </aside>
      </form>

      {showCustomerModal && (
        <CustomerModal
          onClose={() => setShowCustomerModal(false)}
          onSaved={(cid) => setSelectedCustomerId(cid)}
        />
      )}

      {dogModalCustomer && (
        <DogModal
          customer={dogModalCustomer}
          onClose={() => setDogModalCustomer(null)}
          onSaved={(did) => setSelectedDogId(did)}
        />
      )}
    </div>
  );
}
