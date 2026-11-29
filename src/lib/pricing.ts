import type {
  AppointmentStatus,
  CoatCondition,
  CoatSizeTier,
  GroomerItem,
  ServiceItem,
  StudioOptionsRecord,
  StudioWorkingHours,
} from '../types/domain';

export const APPOINTMENT_STATUS_ORDER: AppointmentStatus[] = [
  'pending',
  'confirmed',
  'in_progress',
  'completed',
  'cancelled',
];

export const APPOINTMENT_STATUS_META: Record<
  AppointmentStatus,
  { label: string; textClass: string }
> = {
  pending: { label: 'Pending', textClass: 'text-[#B45309]' },
  confirmed: { label: 'Confirmed', textClass: 'text-[#1B4332]' },
  in_progress: { label: 'In Progress', textClass: 'text-[#0369A1]' },
  completed: { label: 'Completed', textClass: 'text-[#15803D]' },
  cancelled: { label: 'Cancelled', textClass: 'text-[#6B6B65]' },
};

export const STUDIO_TIME_SLOTS = [
  '09:00',
  '10:30',
  '12:00',
  '13:30',
  '15:00',
  '16:30',
] as const;

export const WEEKDAY_OPTIONS = [
  { value: 1, short: 'Mon', full: 'Monday' },
  { value: 2, short: 'Tue', full: 'Tuesday' },
  { value: 3, short: 'Wed', full: 'Wednesday' },
  { value: 4, short: 'Thu', full: 'Thursday' },
  { value: 5, short: 'Fri', full: 'Friday' },
  { value: 6, short: 'Sat', full: 'Saturday' },
  { value: 0, short: 'Sun', full: 'Sunday' },
] as const;

export const DEFAULT_STUDIO_WORKING_HOURS: StudioWorkingHours = {
  openDays: [2, 3, 4, 5, 6, 0],
  openTime: '09:00',
  closeTime: '18:00',
  slotIntervalMinutes: 90,
  defaultTimeSlots: [...STUDIO_TIME_SLOTS],
};

export const SIZE_TIER_INFO: Record<
  CoatSizeTier,
  { label: string; weightHint: string; surchargeCents: number; extraMinutes: number }
> = {
  small: {
    label: 'Small',
    weightHint: 'Under 20 lbs',
    surchargeCents: 0,
    extraMinutes: 0,
  },
  medium: {
    label: 'Medium',
    weightHint: '20–45 lbs',
    surchargeCents: 1500,
    extraMinutes: 15,
  },
  large: {
    label: 'Large',
    weightHint: '46–80 lbs',
    surchargeCents: 3000,
    extraMinutes: 30,
  },
  xl: {
    label: 'Extra Large',
    weightHint: '81+ lbs',
    surchargeCents: 4500,
    extraMinutes: 45,
  },
};

export const COAT_CONDITION_INFO: Record<
  CoatCondition,
  { label: string; detail: string; surchargeCents: number }
> = {
  well_maintained: {
    label: 'Well Maintained',
    detail: 'Regularly brushed, free of knots',
    surchargeCents: 0,
  },
  light_tangling: {
    label: 'Light Tangling',
    detail: 'Minor tangles behind ears or collar (+$15)',
    surchargeCents: 1500,
  },
  matted: {
    label: 'Matted Coat',
    detail: 'Requires gentle dematting care (+$35)',
    surchargeCents: 3500,
  },
};

export function calculateAppointmentQuote(
  basePriceCents: number,
  baseDurationMinutes: number,
  sizeTier: CoatSizeTier,
  coatCondition: CoatCondition
): { totalPriceCents: number; totalDurationMinutes: number } {
  const sizeInfo = SIZE_TIER_INFO[sizeTier];
  const conditionInfo = COAT_CONDITION_INFO[coatCondition];
  return {
    totalPriceCents: basePriceCents + sizeInfo.surchargeCents + conditionInfo.surchargeCents,
    totalDurationMinutes: baseDurationMinutes + sizeInfo.extraMinutes,
  };
}

export function calculateMultiServiceQuote(params: {
  selectedServices: ServiceItem[];
  selectedAddOns: ServiceItem[];
  sizeTier: CoatSizeTier;
  coatCondition: CoatCondition;
}): {
  servicesPriceCents: number;
  addOnsPriceCents: number;
  sizeSurchargeCents: number;
  coatSurchargeCents: number;
  totalPriceCents: number;
  totalDurationMinutes: number;
} {
  const servicesPriceCents = params.selectedServices.reduce(
    (sum, s) => sum + s.basePriceCents,
    0
  );
  const addOnsPriceCents = params.selectedAddOns.reduce(
    (sum, a) => sum + a.basePriceCents,
    0
  );
  const baseDurationMinutes =
    params.selectedServices.reduce((sum, s) => sum + s.durationMinutes, 0) +
    params.selectedAddOns.reduce((sum, a) => sum + a.durationMinutes, 0);

  const sizeInfo = SIZE_TIER_INFO[params.sizeTier];
  const conditionInfo = COAT_CONDITION_INFO[params.coatCondition];

  return {
    servicesPriceCents,
    addOnsPriceCents,
    sizeSurchargeCents: sizeInfo.surchargeCents,
    coatSurchargeCents: conditionInfo.surchargeCents,
    totalPriceCents:
      servicesPriceCents +
      addOnsPriceCents +
      sizeInfo.surchargeCents +
      conditionInfo.surchargeCents,
    totalDurationMinutes: Math.min(480, Math.max(15, baseDurationMinutes + sizeInfo.extraMinutes)),
  };
}

export function formatAppointmentServiceSummary(
  serviceNames: string[],
  addOnNames: string[] = []
): string {
  const primary = serviceNames[0] || 'Grooming Session';
  const extraServices = Math.max(0, serviceNames.length - 1);
  const totalExtras = extraServices + addOnNames.length;
  if (totalExtras === 0) return primary.slice(0, 140);
  if (serviceNames.length <= 2 && addOnNames.length === 0) {
    const joined = serviceNames.join(' + ');
    if (joined.length <= 140) return joined;
  }
  const parts: string[] = [primary];
  if (extraServices > 0) {
    parts.push(`+${extraServices} ${extraServices === 1 ? 'service' : 'services'}`);
  }
  if (addOnNames.length > 0) {
    parts.push(`+${addOnNames.length} ${addOnNames.length === 1 ? 'add-on' : 'add-ons'}`);
  }
  return parts.join(' ').slice(0, 140);
}

export const LOYALTY_POINTS_PER_DOLLAR = 1;

export function calculateLoyaltyPoints(priceCents: number): number {
  return Math.max(0, Math.round((priceCents / 100) * LOYALTY_POINTS_PER_DOLLAR));
}

export type LoyaltyTierId = 'new' | 'bronze' | 'silver' | 'gold' | 'platinum';

export interface LoyaltyTierInfo {
  id: LoyaltyTierId;
  label: string;
  textClass: string;
  perk: string;
  minVisits: number;
  nextTierLabel: string | null;
  nextTierMinVisits: number | null;
  visitsToNext: number;
  progressClass: string;
}

export function getLoyaltyTier(completedVisits: number): LoyaltyTierInfo {
  const visits = Math.max(0, Math.floor(completedVisits));

  if (visits >= 10) {
    return {
      id: 'platinum',
      label: 'Platinum',
      textClass: 'text-[#1B4332]',
      perk: 'VIP styling perks & priority scheduling',
      minVisits: 10,
      nextTierLabel: null,
      nextTierMinVisits: null,
      visitsToNext: 0,
      progressClass: 'w-full',
    };
  }
  if (visits >= 6) {
    const progressClass =
      visits === 9 ? 'w-3/4' : visits === 8 ? 'w-1/2' : visits === 7 ? 'w-1/4' : 'w-0';
    return {
      id: 'gold',
      label: 'Gold',
      textClass: 'text-[#A16207]',
      perk: 'Complimentary blueberry facial or paw balm',
      minVisits: 6,
      nextTierLabel: 'Platinum',
      nextTierMinVisits: 10,
      visitsToNext: 10 - visits,
      progressClass,
    };
  }
  if (visits >= 3) {
    const progressClass =
      visits === 5 ? 'w-2/3' : visits === 4 ? 'w-1/3' : 'w-0';
    return {
      id: 'silver',
      label: 'Silver',
      textClass: 'text-[#475569]',
      perk: 'Priority morning slot requests',
      minVisits: 3,
      nextTierLabel: 'Gold',
      nextTierMinVisits: 6,
      visitsToNext: 6 - visits,
      progressClass,
    };
  }
  if (visits >= 1) {
    return {
      id: 'bronze',
      label: 'Bronze',
      textClass: 'text-[#9A3412]',
      perk: '1 pt per $1 spent on completed grooms',
      minVisits: 1,
      nextTierLabel: 'Silver',
      nextTierMinVisits: 3,
      visitsToNext: 3 - visits,
      progressClass: visits === 2 ? 'w-1/2' : 'w-0',
    };
  }
  return {
    id: 'new',
    label: 'New Member',
    textClass: 'text-[#52524E]',
    perk: 'Bronze tier unlocks after 1st completed groom',
    minVisits: 0,
    nextTierLabel: 'Bronze',
    nextTierMinVisits: 1,
    visitsToNext: 1,
    progressClass: 'w-0',
  };
}

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(0)}`;
}

export function formatTimeSlotLabel(slot: string): string {
  const [hourStr, minStr] = slot.split(':');
  const hour = Number(hourStr);
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${minStr} ${period}`;
}

export function buildSlotLockId(date: string, groomerId: string, timeSlot: string): string {
  const cleanTime = timeSlot.replace(':', '');
  const cleanGroomer = groomerId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `${date}_${cleanGroomer}_${cleanTime}`;
}

export function getUpcomingDates(days = 14): string[] {
  const list: string[] = [];
  const now = new Date();
  for (let i = 0; i < days; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() + i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    list.push(`${yyyy}-${mm}-${dd}`);
  }
  return list;
}

export function formatReadableDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dateObj = new Date(y, m - 1, d);
  return dateObj.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function addWeeksToIsoDate(isoDate: string, weeks: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const base = y && m && d ? new Date(y, m - 1, d) : new Date();
  const clampedWeeks = Math.max(1, Math.min(52, Math.round(weeks || 6)));
  base.setDate(base.getDate() + clampedWeeks * 7);
  const yyyy = base.getFullYear();
  const mm = String(base.getMonth() + 1).padStart(2, '0');
  const dd = String(base.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export const DEFAULT_GROOMING_INTERVAL_WEEKS = 6;

export function buildRebookDueMessage(params: {
  customerName: string;
  dogName: string;
  weeks: number;
  dueDateIso: string;
}): string {
  const clampedWeeks = Math.max(1, Math.min(52, Math.round(params.weeks || 6)));
  const weekUnit = clampedWeeks === 1 ? 'week' : 'weeks';
  return `Hi ${params.customerName}, ${params.dogName} is all set from today's visit at GroomXpress! Your dog is due for grooming after ${clampedWeeks} ${weekUnit} (around ${formatReadableDate(params.dueDateIso)}). Reply anytime to reserve ${params.dogName}'s next spot.`;
}

export function createSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function compute24hReminderTiming(
  isoDate: string,
  timeSlot: string
): { sendAtIso: string; within24Hours: boolean; isPastAppointment: boolean } {
  const [y, m, d] = isoDate.split('-').map(Number);
  const [hh, mm] = timeSlot.split(':').map(Number);
  const apptDate = new Date(y || 2026, (m || 1) - 1, d || 1, hh || 9, mm || 0, 0, 0);
  const now = new Date();
  const reminderTime = new Date(apptDate.getTime() - 24 * 60 * 60 * 1000);
  const isPastAppointment = apptDate.getTime() <= now.getTime();
  const within24Hours = !isPastAppointment && reminderTime.getTime() <= now.getTime();
  const effectiveSend = within24Hours ? now : reminderTime;
  return {
    sendAtIso: effectiveSend.toISOString(),
    within24Hours,
    isPastAppointment,
  };
}

export const DEFAULT_SMS_REMINDER_TEMPLATE =
  'Hi {customerName}, reminder from GroomXpress: {dogName} is scheduled for {serviceName} on {date} at {time}. Reply if you need to reschedule.';

export function buildDefaultSmsReminderMessage(params: {
  customerName: string;
  dogName: string;
  serviceName: string;
  date: string;
  timeSlot: string;
  template?: string;
}): string {
  const tpl = params.template?.trim() || DEFAULT_SMS_REMINDER_TEMPLATE;
  return tpl
    .replace(/\{customerName\}/g, params.customerName)
    .replace(/\{dogName\}/g, params.dogName)
    .replace(/\{serviceName\}/g, params.serviceName)
    .replace(/\{date\}/g, formatReadableDate(params.date))
    .replace(/\{time\}/g, formatTimeSlotLabel(params.timeSlot));
}

export function formatIsoDateTimeShort(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return isoString;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatIsoTimeShort(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return isoString;
  return parsed.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function isAppointmentReminderDue(
  isoDate: string,
  timeSlot: string,
  nowMs = Date.now()
): boolean {
  const [y, m, d] = isoDate.split('-').map(Number);
  const [hh, mm] = timeSlot.split(':').map(Number);
  if (!y || !m || !d) return false;
  const apptMs = new Date(y, m - 1, d, hh || 9, mm || 0, 0, 0).getTime();
  const oneDayMs = 24 * 60 * 60 * 1000;
  // Due if scheduled within the next 24h (or started less than 2 hours ago and still pending/confirmed)
  return apptMs >= nowMs - 2 * 60 * 60 * 1000 && apptMs <= nowMs + oneDayMs;
}

export function parseTimeToMinutes(hhmm: string): number {
  const [hh, mm] = hhmm.split(':').map(Number);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return 0;
  return hh * 60 + mm;
}

export function minutesToTimeStr(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.floor(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function generateTimeSlotsFromRange(
  openTime: string,
  closeTime: string,
  intervalMinutes: number
): string[] {
  const start = parseTimeToMinutes(openTime);
  const end = parseTimeToMinutes(closeTime);
  const step = Math.max(30, Math.min(240, Math.round(intervalMinutes || 90)));
  if (end <= start) return [openTime];

  const slots: string[] = [];
  for (let mins = start; mins < end && slots.length < 24; mins += step) {
    slots.push(minutesToTimeStr(mins));
  }
  return slots.length > 0 ? slots : [openTime];
}

export function getEffectiveWorkingHours(
  studioOptions?: StudioOptionsRecord
): StudioWorkingHours {
  const wh = studioOptions?.workingHours;
  if (!wh || !Array.isArray(wh.openDays) || wh.openDays.length === 0) {
    return DEFAULT_STUDIO_WORKING_HOURS;
  }
  return {
    openDays: wh.openDays,
    openTime: wh.openTime || DEFAULT_STUDIO_WORKING_HOURS.openTime,
    closeTime: wh.closeTime || DEFAULT_STUDIO_WORKING_HOURS.closeTime,
    slotIntervalMinutes:
      wh.slotIntervalMinutes || DEFAULT_STUDIO_WORKING_HOURS.slotIntervalMinutes,
    defaultTimeSlots:
      Array.isArray(wh.defaultTimeSlots) && wh.defaultTimeSlots.length > 0
        ? [...wh.defaultTimeSlots].sort()
        : [...STUDIO_TIME_SLOTS],
  };
}

export function getWeekdayNumber(isoDate: string): number | null {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d).getDay();
}

export function formatWorkingHoursSummary(hours: StudioWorkingHours): string {
  const openSet = new Set(hours.openDays);
  const orderedOpen = WEEKDAY_OPTIONS.filter((d) => openSet.has(d.value));
  let dayLabel = 'Daily';
  if (orderedOpen.length === 7) {
    dayLabel = 'Mon – Sun';
  } else if (orderedOpen.length > 0) {
    // Check if contiguous in Mon..Sun order
    const indices = orderedOpen.map((o) =>
      WEEKDAY_OPTIONS.findIndex((w) => w.value === o.value)
    );
    const isContiguous = indices.every(
      (val, i) => i === 0 || val === indices[i - 1] + 1
    );
    if (isContiguous && orderedOpen.length >= 3) {
      dayLabel = `${orderedOpen[0].short} – ${orderedOpen[orderedOpen.length - 1].short}`;
    } else {
      dayLabel = orderedOpen.map((d) => d.short).join(', ');
    }
  }
  return `${dayLabel} · ${formatTimeSlotLabel(hours.openTime)} to ${formatTimeSlotLabel(
    hours.closeTime
  )}`;
}

export function getAvailableSlotsForGroomerOnDate(params: {
  date: string;
  groomer: GroomerItem | null;
  workingHours: StudioWorkingHours;
}): {
  isStudioClosed: boolean;
  isGroomerOff: boolean;
  closedReason: string | null;
  slots: string[];
} {
  const { date, groomer, workingHours } = params;
  const weekday = getWeekdayNumber(date);

  if (weekday !== null && !workingHours.openDays.includes(weekday)) {
    const dayMeta = WEEKDAY_OPTIONS.find((d) => d.value === weekday);
    return {
      isStudioClosed: true,
      isGroomerOff: false,
      closedReason: `GroomXpress is closed on ${dayMeta?.full ?? 'this day'}s.`,
      slots: [],
    };
  }

  if (groomer) {
    if (groomer.blockedDates?.includes(date)) {
      return {
        isStudioClosed: false,
        isGroomerOff: true,
        closedReason: `${groomer.displayName} is scheduled off on ${formatReadableDate(
          date
        )}.`,
        slots: [],
      };
    }

    const groomerDays =
      groomer.workingDays && groomer.workingDays.length > 0
        ? groomer.workingDays
        : workingHours.openDays;

    if (weekday !== null && !groomerDays.includes(weekday)) {
      const dayMeta = WEEKDAY_OPTIONS.find((d) => d.value === weekday);
      return {
        isStudioClosed: false,
        isGroomerOff: true,
        closedReason: `${groomer.displayName} does not take bookings on ${
          dayMeta?.full ?? 'this day'
        }s.`,
        slots: [],
      };
    }

    const rawSlots =
      groomer.dailyTimeSlots && groomer.dailyTimeSlots.length > 0
        ? groomer.dailyTimeSlots
        : workingHours.defaultTimeSlots;

    return {
      isStudioClosed: false,
      isGroomerOff: false,
      closedReason: null,
      slots: [...new Set(rawSlots)].sort(),
    };
  }

  return {
    isStudioClosed: false,
    isGroomerOff: false,
    closedReason: null,
    slots: [...new Set(workingHours.defaultTimeSlots)].sort(),
  };
}
