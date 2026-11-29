import React, { useEffect, useMemo, useState } from 'react';
import { deleteDoc, doc } from 'firebase/firestore';
import { CalendarPlus, Camera, Edit3, Plus, Search, Trash2, UserPlus, X } from 'lucide-react';
import { useSalon } from '../context/SalonContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  APPOINTMENT_STATUS_META,
  calculateLoyaltyPoints,
  formatCents,
  formatReadableDate,
  formatTimeSlotLabel,
  getLoyaltyTier,
  SIZE_TIER_INFO,
} from '../lib/pricing';
import { seedSampleClientsAndBookings } from '../lib/seedData';
import type { CustomerRecord, DogRecord, GroomingPhotoRecord } from '../types/domain';
import { CustomerModal, DogModal } from './CustomerDogModals';
import { DogPhotoModal } from './DogPhotoModal';

interface CustomerDogDatabaseProps {
  onBookForDog: (customerId: string, dogId: string) => void;
}

type DatabaseFilter = 'all' | 'small_medium' | 'large_xl' | 'vaccine_attention';

export function CustomerDogDatabase({ onBookForDog }: CustomerDogDatabaseProps) {
  const {
    user,
    isAdmin,
    dataLoading,
    customers,
    dogs,
    appointments,
    groomers,
    groomingPhotos,
    signInWithGoogle,
  } = useSalon();

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<DatabaseFilter>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [seedingSamples, setSeedingSamples] = useState(false);

  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
  const [dogModalTarget, setDogModalTarget] = useState<{
    customer: CustomerRecord;
    dog: DogRecord | null;
  } | null>(null);
  const [photoModalTarget, setPhotoModalTarget] = useState<{
    customer: CustomerRecord;
    dog: DogRecord;
    record: GroomingPhotoRecord | null;
    initialSlot: 'before' | 'after';
  } | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    url: string;
    label: string;
  } | null>(null);
  const [confirmDeleteDogId, setConfirmDeleteDogId] = useState<string | null>(null);
  const [confirmDeletePhotoId, setConfirmDeletePhotoId] = useState<string | null>(null);

  const dogsByCustomer = useMemo(() => {
    const map = new Map<string, DogRecord[]>();
    for (const d of dogs) {
      const list = map.get(d.customerId) ?? [];
      list.push(d);
      map.set(d.customerId, list);
    }
    return map;
  }, [dogs]);

  const photosByDog = useMemo(() => {
    const map = new Map<string, GroomingPhotoRecord[]>();
    for (const p of groomingPhotos) {
      const list = map.get(p.dogId) ?? [];
      list.push(p);
      map.set(p.dogId, list);
    }
    return map;
  }, [groomingPhotos]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customers.filter((c) => {
      const cDogs = dogsByCustomer.get(c.id) ?? [];

      if (filter === 'small_medium') {
        if (!cDogs.some((d) => d.sizeTier === 'small' || d.sizeTier === 'medium')) {
          return false;
        }
      } else if (filter === 'large_xl') {
        if (!cDogs.some((d) => d.sizeTier === 'large' || d.sizeTier === 'xl')) {
          return false;
        }
      } else if (filter === 'vaccine_attention') {
        if (!cDogs.some((d) => !d.rabiesVaccinated)) {
          return false;
        }
      }

      if (!q) return true;
      const ownerMatch =
        c.fullName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q);
      const dogMatch = cDogs.some(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.breed.toLowerCase().includes(q)
      );
      return ownerMatch || dogMatch;
    });
  }, [customers, dogsByCustomer, searchQuery, filter]);

  // Keep selected customer synced with filtered list
  useEffect(() => {
    if (
      filteredCustomers.length > 0 &&
      (!selectedCustomerId || !filteredCustomers.some((c) => c.id === selectedCustomerId))
    ) {
      setSelectedCustomerId(filteredCustomers[0].id);
    } else if (filteredCustomers.length === 0) {
      setSelectedCustomerId(null);
    }
  }, [filteredCustomers, selectedCustomerId]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId]
  );

  const selectedCustomerDogs = useMemo(
    () => (selectedCustomer ? dogsByCustomer.get(selectedCustomer.id) ?? [] : []),
    [selectedCustomer, dogsByCustomer]
  );

  const selectedCustomerAppointments = useMemo(() => {
    if (!selectedCustomer) return [];
    return appointments
      .filter((a) => a.customerId === selectedCustomer.id)
      .slice()
      .reverse();
  }, [appointments, selectedCustomer]);

  const loyaltyByCustomer = useMemo(() => {
    const completedByCust = new Map<
      string,
      { computedPoints: number; completedVisits: number }
    >();
    for (const appt of appointments) {
      if (appt.status === 'completed') {
        const prev = completedByCust.get(appt.customerId) ?? {
          computedPoints: 0,
          completedVisits: 0,
        };
        prev.computedPoints += calculateLoyaltyPoints(appt.priceCents);
        prev.completedVisits += 1;
        completedByCust.set(appt.customerId, prev);
      }
    }

    const result = new Map<string, { points: number; completedVisits: number }>();
    for (const c of customers) {
      const stats = completedByCust.get(c.id) ?? {
        computedPoints: 0,
        completedVisits: 0,
      };
      const points =
        typeof c.loyaltyPoints === 'number' ? c.loyaltyPoints : stats.computedPoints;
      result.set(c.id, {
        points,
        completedVisits: stats.completedVisits,
      });
    }
    return result;
  }, [customers, appointments]);

  const selectedLoyalty = selectedCustomer
    ? loyaltyByCustomer.get(selectedCustomer.id) ?? {
        points: 0,
        completedVisits: 0,
      }
    : { points: 0, completedVisits: 0 };

  const selectedTier = getLoyaltyTier(selectedLoyalty.completedVisits);

  const handleLoadSamples = async () => {
    if (!user || !isAdmin) return;
    setSeedingSamples(true);
    try {
      await seedSampleClientsAndBookings(user.uid);
    } finally {
      setSeedingSamples(false);
    }
  };

  const handleDeleteDog = async (dogId: string) => {
    try {
      await deleteDoc(doc(db, 'dogs', dogId));
      setConfirmDeleteDogId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `dogs/${dogId}`);
    }
  };

  const handleDeletePhotoRecord = async (photoId: string) => {
    try {
      await deleteDoc(doc(db, 'groomingPhotos', photoId));
      setConfirmDeletePhotoId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `groomingPhotos/${photoId}`);
    }
  };

  if (!user) {
    return (
      <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-16">
        <div className="max-w-lg mx-auto bg-white border border-[#E5E5E0] rounded-xl p-8 text-center">
          <p className="text-xs font-medium text-[#52524E] mb-2">
            Private Client &amp; Canine Directory
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#141413] mb-3">
            Sign in to access customer &amp; dog records
          </h1>
          <p className="text-sm text-[#52524E] leading-relaxed mb-6">
            Pet parent contact info, coat styling notes, and vaccination dates are protected in Firestore. Sign in with Google to manage your dogs or access the studio database.
          </p>
          <button
            type="button"
            onClick={signInWithGoogle}
            className="px-6 py-2.5 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] transition-colors"
          >
            Sign In with Google
          </button>
        </div>
      </div>
    );
  }

  const vaccinatedDogsCount = dogs.filter((d) => d.rabiesVaccinated).length;
  const activeBookingsCount = appointments.filter(
    (a) => a.status !== 'cancelled' && a.status !== 'completed'
  ).length;

  return (
    <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-8 lg:py-10">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E5E5E0]">
        <div>
          <p className="text-xs text-[#6B6B65] mb-1">
            Studio / {isAdmin ? 'Customer & Dog Database' : 'My Profile & Dogs'}
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#141413] tracking-tight">
            {isAdmin ? 'Customer & Dog Directory' : 'My Profile & Registered Dogs'}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {isAdmin && customers.length === 0 && !dataLoading && (
            <button
              type="button"
              onClick={handleLoadSamples}
              disabled={seedingSamples}
              className="px-4 py-2 text-sm font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {seedingSamples ? 'Loading Samples...' : 'Load Sample Clients'}
            </button>
          )}
          {(isAdmin || customers.length === 0) && (
            <button
              type="button"
              onClick={() => {
                setEditingCustomer(null);
                setShowCustomerModal(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] transition-colors whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>{isAdmin ? 'New Customer' : 'Create My Profile'}</span>
            </button>
          )}
          {selectedCustomer && (
            <button
              type="button"
              onClick={() =>
                setDogModalTarget({ customer: selectedCustomer, dog: null })
              }
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Dog</span>
            </button>
          )}
        </div>
      </div>

      {/* 4-Column Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-[#E5E5E0] divide-y lg:divide-y-0 lg:divide-x divide-[#E5E5E0] bg-white">
        <div className="p-5">
          <p className="text-xs text-[#6B6B65]">Customers on File</p>
          <p className="font-mono text-2xl font-semibold text-[#141413] tabular-nums mt-1">
            {customers.length}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B6B65]">Registered Dogs</p>
          <p className="font-mono text-2xl font-semibold text-[#141413] tabular-nums mt-1">
            {dogs.length}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B6B65]">Rabies Verified</p>
          <p className="font-mono text-2xl font-semibold text-[#141413] tabular-nums mt-1">
            {vaccinatedDogsCount}/{dogs.length}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B6B65]">Active Bookings</p>
          <p className="font-mono text-2xl font-semibold text-[#141413] tabular-nums mt-1">
            {activeBookingsCount}
          </p>
        </div>
      </div>

      {/* Toolbar: Search & Segmented Filters */}
      <div className="py-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="relative w-full md:max-w-sm">
          <Search
            className="w-4 h-4 text-[#6B6B65] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search owner, phone, dog name, or breed..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#E5E5E0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#EFEFEA] rounded-lg overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All Profiles' },
              { id: 'small_medium', label: 'Small & Medium' },
              { id: 'large_xl', label: 'Large & XL' },
              { id: 'vaccine_attention', label: 'Vaccine Check' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? 'bg-white text-[#141413] shadow-xs'
                  : 'text-[#52524E] hover:text-[#141413]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Loading / Empty / Master-Detail Content */}
      {dataLoading && customers.length === 0 ? (
        <div className="bg-white border border-[#E5E5E0] rounded-xl p-6 space-y-3">
          <div className="h-10 bg-[#F3F3F0] rounded animate-pulse" />
          <div className="h-10 bg-[#F3F3F0] rounded animate-pulse" />
          <div className="h-10 bg-[#F3F3F0] rounded animate-pulse" />
        </div>
      ) : customers.length === 0 ? (
        <div className="bg-white border border-[#E5E5E0] rounded-xl p-10 text-center">
          <h2 className="font-display text-2xl font-semibold text-[#141413] mb-2">
            No customer records yet
          </h2>
          <p className="text-sm text-[#52524E] max-w-md mx-auto mb-6">
            {isAdmin
              ? 'Add your first pet parent and dog profile, or load sample studio clients to explore the database and booking schedule.'
              : 'Create your pet parent profile and add your dog so you can book grooming appointments online.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setEditingCustomer(null);
                setShowCustomerModal(true);
              }}
              className="px-5 py-2.5 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
            >
              {isAdmin ? 'Add First Customer' : 'Create My Profile'}
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={handleLoadSamples}
                disabled={seedingSamples}
                className="px-5 py-2.5 text-sm font-medium text-[#141413] bg-[#F5F5F2] border border-[#E5E5E0] rounded-lg hover:bg-[#EAEAE4]"
              >
                {seedingSamples ? 'Loading...' : 'Load Sample Clients'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: High-Density Customer & Dog Table */}
          <div className="lg:col-span-7 bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
            {filteredCustomers.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm text-[#52524E] mb-3">
                  No customers or dogs match your current search.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setFilter('all');
                  }}
                  className="text-sm font-medium text-[#1B4332] underline"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E5E0] bg-[#FAFAFA] text-xs font-medium text-[#6B6B65]">
                      <th className="py-3 px-4">Pet Parent</th>
                      <th className="py-3 px-4">Dogs</th>
                      <th className="py-3 px-4">Phone</th>
                      <th className="py-3 px-4 text-right">Loyalty Tier</th>
                      <th className="py-3 px-4 text-right">Rabies</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-sm">
                    {filteredCustomers.map((customer) => {
                      const cDogs = dogsByCustomer.get(customer.id) ?? [];
                      const isSelected = customer.id === selectedCustomerId;
                      const allVax =
                        cDogs.length > 0 && cDogs.every((d) => d.rabiesVaccinated);
                      const loyalty = loyaltyByCustomer.get(customer.id) ?? {
                        points: 0,
                        completedVisits: 0,
                      };
                      const tier = getLoyaltyTier(loyalty.completedVisits);
                      return (
                        <tr
                          key={customer.id}
                          onClick={() => setSelectedCustomerId(customer.id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[#1B4332]/6'
                              : 'hover:bg-[#FAFAFA]'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <p className="font-medium text-[#141413]">
                              {customer.fullName}
                            </p>
                            <p className="text-xs text-[#6B6B65] truncate max-w-[180px]">
                              {customer.email}
                            </p>
                          </td>
                          <td className="py-3 px-4">
                            {cDogs.length === 0 ? (
                              <span className="text-xs text-[#6B6B65]">No dogs added</span>
                            ) : (
                              <div>
                                <p className="font-medium text-[#141413]">
                                  {cDogs.map((d) => d.name).join(', ')}
                                </p>
                                <p className="text-xs text-[#6B6B65]">
                                  {cDogs.map((d) => d.breed).join(' · ')}
                                </p>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-[#3F3F3B] tabular-nums whitespace-nowrap">
                            {customer.phone}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <p className={`text-xs font-semibold ${tier.textClass}`}>
                              {tier.label}
                            </p>
                            <p className="font-mono text-[11px] text-[#6B6B65] tabular-nums mt-0.5">
                              {loyalty.completedVisits}{' '}
                              {loyalty.completedVisits === 1 ? 'visit' : 'visits'} ·{' '}
                              {loyalty.points} pts
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {cDogs.length === 0 ? (
                              <span className="text-xs text-[#6B6B65]">—</span>
                            ) : allVax ? (
                              <span className="text-xs font-medium text-[#15803D]">
                                Verified
                              </span>
                            ) : (
                              <span className="text-xs font-medium text-[#B45309]">
                                Needs Update
                              </span>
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

          {/* Right: Selected Customer & Dog Inspector */}
          <div className="lg:col-span-5 lg:sticky lg:top-24 bg-white border border-[#E5E5E0] rounded-xl p-6">
            {!selectedCustomer ? (
              <p className="text-sm text-[#52524E]">
                Select a customer row to inspect contact info, dog coat profiles, and grooming history.
              </p>
            ) : (
              <div className="space-y-6">
                {/* Customer Details */}
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs text-[#6B6B65] mb-1">Customer Record</p>
                      <h2 className="text-xl font-semibold text-[#141413]">
                        {selectedCustomer.fullName}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCustomer(selectedCustomer);
                        setShowCustomerModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2]"
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                  </div>

                  {/* Loyalty Tier & Points Summary */}
                  <div className="mt-4 p-4 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-[11px] uppercase tracking-wider font-medium text-[#6B6B65]">
                          Loyalty Tier
                        </p>
                        <p className={`text-lg font-semibold mt-0.5 ${selectedTier.textClass}`}>
                          {selectedTier.label}
                        </p>
                        <p className="text-xs text-[#52524E] mt-0.5">
                          {selectedTier.perk}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-xl font-semibold text-[#1B4332] tabular-nums">
                          {selectedLoyalty.points} pts
                        </p>
                        <p className="text-xs text-[#6B6B65] tabular-nums mt-0.5">
                          {selectedLoyalty.completedVisits}{' '}
                          {selectedLoyalty.completedVisits === 1
                            ? 'completed groom'
                            : 'completed grooms'}
                        </p>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[#E5E5E0]">
                      <div className="flex items-center justify-between text-[11px] text-[#6B6B65] mb-1.5">
                        <span>
                          {selectedTier.nextTierLabel
                            ? `${selectedTier.visitsToNext} more completed ${
                                selectedTier.visitsToNext === 1
                                  ? 'appointment'
                                  : 'appointments'
                              } to ${selectedTier.nextTierLabel}`
                            : 'Highest loyalty tier reached (10+ completed grooms)'}
                        </span>
                        <span className="font-mono tabular-nums">
                          {selectedTier.nextTierMinVisits
                            ? `${selectedLoyalty.completedVisits}/${selectedTier.nextTierMinVisits}`
                            : `${selectedLoyalty.completedVisits}/10+`}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-[#E5E5E0] rounded-full overflow-hidden">
                        <div
                          className={`h-full bg-[#1B4332] transition-all ${selectedTier.progressClass}`}
                        />
                      </div>
                    </div>
                  </div>

                  <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-[#E5E5E0] pt-4">
                    <div>
                      <dt className="text-[#6B6B65]">Phone</dt>
                      <dd className="font-mono text-[#141413] tabular-nums mt-0.5">
                        {selectedCustomer.phone}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B6B65]">Email</dt>
                      <dd className="text-[#141413] mt-0.5 break-all">
                        {selectedCustomer.email}
                      </dd>
                    </div>
                    {selectedCustomer.address && (
                      <div>
                        <dt className="text-[#6B6B65]">Address</dt>
                        <dd className="text-[#141413] mt-0.5">
                          {selectedCustomer.address}
                        </dd>
                      </div>
                    )}
                    {selectedCustomer.emergencyContact && (
                      <div>
                        <dt className="text-[#6B6B65]">Emergency Contact</dt>
                        <dd className="text-[#141413] mt-0.5">
                          {selectedCustomer.emergencyContact}
                        </dd>
                      </div>
                    )}
                    {selectedCustomer.preferredGroomerId && (
                      <div>
                        <dt className="text-[#6B6B65]">Preferred Stylist</dt>
                        <dd className="text-[#141413] mt-0.5">
                          {groomers.find(
                            (g) => g.id === selectedCustomer.preferredGroomerId
                          )?.displayName || 'Studio Stylist'}
                        </dd>
                      </div>
                    )}
                  </dl>
                  {selectedCustomer.notes && (
                    <div className="mt-3 text-xs text-[#52524E] bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg p-3">
                      <p className="font-medium text-[#141413] mb-1">
                        Client &amp; Pickup Notes
                      </p>
                      <p>{selectedCustomer.notes}</p>
                    </div>
                  )}
                  {isAdmin && selectedCustomer.internalNotes?.trim() && (
                    <div className="mt-3 text-xs text-[#3F3F3B] bg-[#FFFDF5] border border-[#E8DEC0] rounded-lg p-3">
                      <p className="font-medium text-[#141413] mb-1">
                        Internal Notes · Staff Only
                      </p>
                      <p>{selectedCustomer.internalNotes}</p>
                    </div>
                  )}
                </div>

                {/* Linked Dogs */}
                <div className="border-t border-[#E5E5E0] pt-5">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-semibold text-[#141413]">
                      Registered Dogs ({selectedCustomerDogs.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setDogModalTarget({
                          customer: selectedCustomer,
                          dog: null,
                        })
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add Dog</span>
                    </button>
                  </div>

                  {selectedCustomerDogs.length === 0 ? (
                    <div className="p-4 border border-dashed border-[#D4D4CE] rounded-lg text-center">
                      <p className="text-xs text-[#52524E] mb-2">
                        No dog profiles linked to {selectedCustomer.fullName} yet.
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setDogModalTarget({
                            customer: selectedCustomer,
                            dog: null,
                          })
                        }
                        className="text-xs font-medium text-[#1B4332] underline"
                      >
                        Add first dog
                      </button>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5E5E0] border-t border-b border-[#E5E5E0]">
                      {selectedCustomerDogs.map((dog) => (
                        <div key={dog.id} className="py-4 space-y-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h4 className="text-base font-semibold text-[#141413]">
                                {dog.name}
                              </h4>
                              <p className="text-xs text-[#52524E] mt-0.5">
                                {dog.breed} ·{' '}
                                <span className="tabular-nums">
                                  {dog.ageYears} yrs
                                </span>{' '}
                                ·{' '}
                                <span className="tabular-nums">
                                  {dog.weightLbs} lbs
                                </span>{' '}
                                ({SIZE_TIER_INFO[dog.sizeTier].label})
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                onBookForDog(selectedCustomer.id, dog.id)
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] whitespace-nowrap shrink-0"
                            >
                              <CalendarPlus
                                className="w-3.5 h-3.5"
                                aria-hidden="true"
                              />
                              <span>Book Grooming</span>
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#52524E]">
                            <span>Coat: {dog.coatType}</span>
                            {dog.coatColor && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Color: {dog.coatColor}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>Temperament: {dog.temperament}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                dog.rabiesVaccinated
                                  ? 'text-[#15803D] font-medium'
                                  : 'text-[#B45309] font-medium'
                              }
                            >
                              {dog.rabiesVaccinated
                                ? `Rabies valid (${dog.vaccinationExpiry || 'on file'})`
                                : 'Rabies update required'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              Due every {dog.groomingIntervalWeeks ?? 6} wks
                              {dog.nextGroomingDueDate
                                ? ` (Next: ${formatReadableDate(dog.nextGroomingDueDate)})`
                                : ''}
                            </span>
                          </div>

                          {(dog.characteristics?.length || dog.allergies || dog.groomingNotes) && (
                            <div className="text-xs text-[#3F3F3B] space-y-1 bg-[#FAFAFA] p-2.5 rounded-lg">
                              {dog.characteristics && dog.characteristics.length > 0 && (
                                <p>
                                  <span className="font-medium text-[#141413]">
                                    Characteristics:
                                  </span>{' '}
                                  {dog.characteristics.join(' · ')}
                                </p>
                              )}
                              {dog.allergies && (
                                <p>
                                  <span className="font-medium text-[#141413]">
                                    Allergies:
                                  </span>{' '}
                                  {dog.allergies}
                                </p>
                              )}
                              {dog.groomingNotes && (
                                <p>
                                  <span className="font-medium text-[#141413]">
                                    Styling Notes:
                                  </span>{' '}
                                  {dog.groomingNotes}
                                </p>
                              )}
                            </div>
                          )}

                          {/* Before / After Grooming Photos */}
                          <div className="pt-2 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-medium text-[#141413]">
                                Before / After Records ({(photosByDog.get(dog.id) ?? []).length})
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  setPhotoModalTarget({
                                    customer: selectedCustomer,
                                    dog,
                                    record: null,
                                    initialSlot: 'after',
                                  })
                                }
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] hover:underline"
                              >
                                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Take Before / After Photo</span>
                              </button>
                            </div>

                            {(photosByDog.get(dog.id) ?? []).length > 0 && (
                              <div className="space-y-2.5">
                                {(photosByDog.get(dog.id) ?? []).map((rec) => (
                                  <div
                                    key={rec.id}
                                    className="p-3 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg space-y-2"
                                  >
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                      <span className="font-mono font-medium text-[#141413] tabular-nums">
                                        {formatReadableDate(rec.sessionDate)}
                                      </span>
                                      <div className="flex items-center gap-3">
                                        {!rec.afterPhotoUrl && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setPhotoModalTarget({
                                                customer: selectedCustomer,
                                                dog,
                                                record: rec,
                                                initialSlot: 'after',
                                              })
                                            }
                                            className="text-[#1B4332] font-medium hover:underline"
                                          >
                                            Add After Photo
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPhotoModalTarget({
                                              customer: selectedCustomer,
                                              dog,
                                              record: rec,
                                              initialSlot: rec.afterPhotoUrl ? 'after' : 'before',
                                            })
                                          }
                                          className="text-[#52524E] hover:text-[#141413] underline"
                                        >
                                          Edit
                                        </button>
                                        {confirmDeletePhotoId === rec.id ? (
                                          <span className="flex items-center gap-2">
                                            <button
                                              type="button"
                                              onClick={() => handleDeletePhotoRecord(rec.id)}
                                              className="text-[#B91C1C] font-medium hover:underline"
                                            >
                                              Confirm
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeletePhotoId(null)}
                                              className="text-[#6B6B65] hover:underline"
                                            >
                                              Cancel
                                            </button>
                                          </span>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeletePhotoId(rec.id)}
                                            className="text-[#6B6B65] hover:text-[#B91C1C]"
                                          >
                                            Remove
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2">
                                      <div>
                                        <p className="text-[11px] font-medium text-[#6B6B65] mb-1">
                                          Before
                                        </p>
                                        {rec.beforePhotoUrl ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setLightboxPhoto({
                                                url: rec.beforePhotoUrl,
                                                label: `${dog.name} — Before (${formatReadableDate(rec.sessionDate)})`,
                                              })
                                            }
                                            className="block w-full overflow-hidden rounded border border-[#E5E5E0]"
                                          >
                                            <img
                                              src={rec.beforePhotoUrl}
                                              alt={`${dog.name} before groom`}
                                              className="w-full aspect-[4/3] object-cover hover:scale-[1.02] transition-transform"
                                            />
                                          </button>
                                        ) : (
                                          <div className="w-full aspect-[4/3] rounded border border-dashed border-[#D4D4CE] bg-white flex items-center justify-center text-[11px] text-[#6B6B65]">
                                            No before photo
                                          </div>
                                        )}
                                      </div>

                                      <div>
                                        <p className="text-[11px] font-medium text-[#6B6B65] mb-1">
                                          After
                                        </p>
                                        {rec.afterPhotoUrl ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setLightboxPhoto({
                                                url: rec.afterPhotoUrl,
                                                label: `${dog.name} — After (${formatReadableDate(rec.sessionDate)})`,
                                              })
                                            }
                                            className="block w-full overflow-hidden rounded border border-[#E5E5E0]"
                                          >
                                            <img
                                              src={rec.afterPhotoUrl}
                                              alt={`${dog.name} after groom`}
                                              className="w-full aspect-[4/3] object-cover hover:scale-[1.02] transition-transform"
                                            />
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setPhotoModalTarget({
                                                customer: selectedCustomer,
                                                dog,
                                                record: rec,
                                                initialSlot: 'after',
                                              })
                                            }
                                            className="w-full aspect-[4/3] rounded border border-dashed border-[#1B4332]/40 bg-white flex flex-col items-center justify-center text-[11px] font-medium text-[#1B4332] hover:bg-[#1B4332]/5"
                                          >
                                            <Camera className="w-3.5 h-3.5 mb-1" aria-hidden="true" />
                                            <span>Take After Photo</span>
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {rec.caption && (
                                      <p className="text-xs text-[#3F3F3B]">
                                        {rec.caption}
                                      </p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-4 pt-1 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                setDogModalTarget({
                                  customer: selectedCustomer,
                                  dog,
                                })
                              }
                              className="text-[#52524E] hover:text-[#141413] underline underline-offset-2"
                            >
                              Edit Coat Profile
                            </button>
                            {confirmDeleteDogId === dog.id ? (
                              <span className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDog(dog.id)}
                                  className="text-[#B91C1C] font-medium hover:underline"
                                >
                                  Confirm Remove
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteDogId(null)}
                                  className="text-[#6B6B65] hover:underline"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDogId(dog.id)}
                                className="inline-flex items-center gap-1 text-[#6B6B65] hover:text-[#B91C1C]"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                <span>Remove</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Appointments for Customer */}
                <div className="pt-1">
                  <h3 className="text-sm font-semibold text-[#141413] mb-3">
                    Appointment History ({selectedCustomerAppointments.length})
                  </h3>
                  {selectedCustomerAppointments.length === 0 ? (
                    <p className="text-xs text-[#6B6B65]">
                      No grooming sessions booked yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#E5E5E0] border-t border-[#E5E5E0] text-xs">
                      {selectedCustomerAppointments.slice(0, 4).map((appt) => (
                        <li
                          key={appt.id}
                          className="py-2.5 flex items-center justify-between gap-2"
                        >
                          <div>
                            <p className="font-medium text-[#141413]">
                              {appt.dogName} · {appt.serviceName}
                            </p>
                            <p className="text-[#6B6B65] tabular-nums mt-0.5">
                              {formatReadableDate(appt.date)} at{' '}
                              {formatTimeSlotLabel(appt.timeSlot)} · {appt.groomerName}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono font-medium text-[#141413] tabular-nums">
                              {formatCents(appt.priceCents)}
                            </p>
                            <p className={`font-medium ${APPOINTMENT_STATUS_META[appt.status].textClass}`}>
                              {APPOINTMENT_STATUS_META[appt.status].label}
                              {appt.status === 'completed' && (
                                <span className="font-mono tabular-nums ml-1.5">
                                  (+{calculateLoyaltyPoints(appt.priceCents)} pts)
                                </span>
                              )}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {showCustomerModal && (
        <CustomerModal
          existingCustomer={editingCustomer}
          onClose={() => {
            setShowCustomerModal(false);
            setEditingCustomer(null);
          }}
          onSaved={(cid) => setSelectedCustomerId(cid)}
        />
      )}

      {dogModalTarget && (
        <DogModal
          customer={dogModalTarget.customer}
          existingDog={dogModalTarget.dog}
          onClose={() => setDogModalTarget(null)}
        />
      )}

      {photoModalTarget && (
        <DogPhotoModal
          customer={photoModalTarget.customer}
          dog={photoModalTarget.dog}
          existingRecord={photoModalTarget.record}
          initialSlot={photoModalTarget.initialSlot}
          onClose={() => setPhotoModalTarget(null)}
        />
      )}

      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="bg-white rounded-xl max-w-2xl w-full overflow-hidden border border-[#E5E5E0]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#E5E5E0] flex items-center justify-between gap-4">
              <p className="text-sm font-medium text-[#141413]">
                {lightboxPhoto.label}
              </p>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                aria-label="Close photo preview"
                className="p-1 text-[#52524E] hover:text-[#141413]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={lightboxPhoto.url}
              alt={lightboxPhoto.label}
              className="w-full max-h-[75vh] object-contain bg-[#141413]"
            />
          </div>
        </div>
      )}
    </div>
  );
}
