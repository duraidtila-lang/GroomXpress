import type { Timestamp } from 'firebase/firestore';

export type ServiceCategory = 'full_groom' | 'bath_brush' | 'puppy' | 'specialty' | 'addon';
export type CoatSizeTier = 'small' | 'medium' | 'large' | 'xl';
export type CoatType = 'short' | 'double' | 'curly' | 'silky' | 'wire';
export type DogTemperament = 'calm' | 'nervous' | 'energetic' | 'reactive';
export type AppointmentStatus = 'pending' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled';
export type CoatCondition = 'well_maintained' | 'light_tangling' | 'matted';
export type SmsReminderStatus = 'scheduled' | 'sent' | 'cancelled' | 'skipped';
export type SmsTriggerStatus = 'scheduled' | 'sent' | 'cancelled' | 'failed';
export type SmsDeliveryProvider = 'twilio' | 'sms_link' | 'pending';

export interface ServiceItem {
  id: string;
  name: string;
  description: string;
  category: ServiceCategory;
  durationMinutes: number;
  basePriceCents: number;
  imageUrl?: string;
  includedItems: string[];
  active: boolean;
  sortOrder: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GroomerItem {
  id: string;
  displayName: string;
  roleTitle: string;
  specialty: string;
  bio: string;
  portraitUrl?: string;
  yearsExperience: number;
  active: boolean;
  workingDays?: number[];
  dailyTimeSlots?: string[];
  blockedDates?: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CustomerRecord {
  id: string;
  ownerUid: string;
  fullName: string;
  email: string;
  phone: string;
  address: string;
  emergencyContact: string;
  preferredGroomerId: string;
  notes: string;
  internalNotes?: string;
  loyaltyPoints?: number;
  createdByRole: 'customer' | 'admin';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DogRecord {
  id: string;
  customerId: string;
  ownerUid: string;
  name: string;
  breed: string;
  ageYears: number;
  weightLbs: number;
  sizeTier: CoatSizeTier;
  coatType: CoatType;
  temperament: DogTemperament;
  rabiesVaccinated: boolean;
  vaccinationExpiry: string;
  coatColor?: string;
  characteristics?: string[];
  allergies: string;
  groomingNotes: string;
  groomingIntervalWeeks?: number;
  nextGroomingDueDate?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AppointmentRecord {
  id: string;
  customerId: string;
  customerName: string;
  dogId: string;
  dogName: string;
  dogBreed: string;
  ownerUid: string;
  serviceId: string;
  serviceName: string;
  serviceIds?: string[];
  serviceNames?: string[];
  addOnIds?: string[];
  addOnNames?: string[];
  addOnPriceCents?: number;
  groomerId: string;
  groomerName: string;
  date: string;
  timeSlot: string;
  durationMinutes: number;
  priceCents: number;
  status: AppointmentStatus;
  coatCondition: CoatCondition;
  clientNotes: string;
  groomerNotes: string;
  slotLockId: string;
  smsReminderEnabled?: boolean;
  smsReminderSendAt?: string;
  smsReminderStatus?: SmsReminderStatus;
  checkedInAt?: string;
  startedAt?: string;
  checkedOutAt?: string;
  checkInNotes?: string;
  rebookWeeks?: number;
  nextDueDate?: string;
  dueReminderSentAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BookedSlotRecord {
  id: string;
  date: string;
  timeSlot: string;
  groomerId: string;
  appointmentId: string;
  createdAt?: Timestamp;
}

export interface StudioWorkingHours {
  openDays: number[];
  openTime: string;
  closeTime: string;
  slotIntervalMinutes: number;
  defaultTimeSlots: string[];
}

export interface StudioOptionsRecord {
  breeds: string[];
  coatColors: string[];
  characteristics: string[];
  googleBusinessReviewUrl?: string;
  workingHours?: StudioWorkingHours;
  smsReminderTemplate?: string;
  updatedAt?: Timestamp;
}

export type ReminderChannel = 'email' | 'sms' | 'copy';

export interface ReminderRecord {
  id: string;
  appointmentId: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  dogName: string;
  appointmentDate: string;
  appointmentTime: string;
  channel: ReminderChannel;
  message: string;
  sentByUid: string;
  createdAt?: Timestamp;
}

export interface SmsTriggerRecord {
  id: string;
  appointmentId: string;
  customerId: string;
  ownerUid: string;
  customerName: string;
  customerPhone: string;
  dogName: string;
  serviceName: string;
  appointmentDate: string;
  appointmentTime: string;
  sendAt: string;
  message: string;
  status: SmsTriggerStatus;
  deliveryProvider: SmsDeliveryProvider;
  sentAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GroomingPhotoRecord {
  id: string;
  dogId: string;
  customerId: string;
  ownerUid: string;
  sessionDate: string;
  caption: string;
  beforePhotoUrl: string;
  afterPhotoUrl: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface InternalReviewRecord {
  id: string;
  appointmentId: string;
  customerId: string;
  ownerUid: string;
  customerName: string;
  dogName: string;
  groomerId: string;
  groomerName: string;
  rating: number;
  comment: string;
  googleReviewPrompted: boolean;
  googleReviewClicked: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// Validation limits synchronized with firebase-blueprint.json
export const FIELD_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  datePattern: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  timePattern: /^[0-9]{2}:[0-9]{2}$/,
  service: {
    nameMin: 2,
    nameMax: 80,
    descriptionMin: 5,
    descriptionMax: 400,
  },
  groomer: {
    displayNameMin: 2,
    displayNameMax: 60,
    roleTitleMin: 2,
    roleTitleMax: 80,
    specialtyMin: 2,
    specialtyMax: 120,
    bioMin: 5,
    bioMax: 400,
  },
  customer: {
    fullNameMin: 2,
    fullNameMax: 80,
    emailMin: 3,
    emailMax: 120,
    phoneMin: 5,
    phoneMax: 30,
    addressMax: 200,
    emergencyContactMax: 120,
    notesMax: 600,
    internalNotesMax: 600,
  },
  dog: {
    nameMin: 1,
    nameMax: 60,
    breedMin: 2,
    breedMax: 80,
    ageMin: 0,
    ageMax: 30,
    weightMin: 1,
    weightMax: 250,
    vaccinationExpiryMax: 20,
    coatColorMax: 50,
    allergiesMax: 240,
    groomingNotesMax: 600,
    defaultGroomingIntervalWeeks: 6,
  },
  appointment: {
    clientNotesMax: 500,
    groomerNotesMax: 600,
    checkInNotesMax: 300,
  },
  reminder: {
    messageMin: 5,
    messageMax: 600,
  },
  photo: {
    captionMax: 200,
  },
  review: {
    commentMax: 600,
  },
  studioOptions: {
    googleBusinessReviewUrlMax: 300,
    smsReminderTemplateMax: 500,
  },
} as const;
