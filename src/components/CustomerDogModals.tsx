import React, { useState } from 'react';
import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { X } from 'lucide-react';
import { useSalon } from '../context/SalonContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  createSafeId,
  DEFAULT_GROOMING_INTERVAL_WEEKS,
} from '../lib/pricing';
import {
  FIELD_LIMITS,
  type CoatSizeTier,
  type CoatType,
  type CustomerRecord,
  type DogRecord,
  type DogTemperament,
} from '../types/domain';

interface CustomerModalProps {
  existingCustomer?: CustomerRecord | null;
  onClose: () => void;
  onSaved?: (customerId: string) => void;
}

export function CustomerModal({
  existingCustomer,
  onClose,
  onSaved,
}: CustomerModalProps) {
  const { user, isAdmin, groomers } = useSalon();
  const [fullName, setFullName] = useState(
    existingCustomer?.fullName || (!isAdmin ? user?.displayName || '' : '')
  );
  const [email, setEmail] = useState(
    existingCustomer?.email || (!isAdmin ? user?.email || '' : '')
  );
  const [phone, setPhone] = useState(existingCustomer?.phone || '');
  const [address, setAddress] = useState(existingCustomer?.address || '');
  const [emergencyContact, setEmergencyContact] = useState(
    existingCustomer?.emergencyContact || ''
  );
  const [preferredGroomerId, setPreferredGroomerId] = useState(
    existingCustomer?.preferredGroomerId || ''
  );
  const [notes, setNotes] = useState(existingCustomer?.notes || '');
  const [internalNotes, setInternalNotes] = useState(
    existingCustomer?.internalNotes || ''
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim();

    if (
      trimmedName.length < FIELD_LIMITS.customer.fullNameMin ||
      trimmedName.length > FIELD_LIMITS.customer.fullNameMax
    ) {
      setError('Full name must be between 2 and 80 characters.');
      return;
    }
    if (
      trimmedEmail.length < FIELD_LIMITS.customer.emailMin ||
      trimmedEmail.length > FIELD_LIMITS.customer.emailMax ||
      !trimmedEmail.includes('@')
    ) {
      setError('Please enter a valid email address.');
      return;
    }
    if (
      trimmedPhone.length < FIELD_LIMITS.customer.phoneMin ||
      trimmedPhone.length > FIELD_LIMITS.customer.phoneMax
    ) {
      setError('Phone number must be at least 5 characters.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        fullName: trimmedName.slice(0, FIELD_LIMITS.customer.fullNameMax),
        email: trimmedEmail.slice(0, FIELD_LIMITS.customer.emailMax),
        phone: trimmedPhone.slice(0, FIELD_LIMITS.customer.phoneMax),
        address: address.trim().slice(0, FIELD_LIMITS.customer.addressMax),
        emergencyContact: emergencyContact
          .trim()
          .slice(0, FIELD_LIMITS.customer.emergencyContactMax),
        preferredGroomerId: preferredGroomerId.trim(),
        notes: notes.trim().slice(0, FIELD_LIMITS.customer.notesMax),
        ...(isAdmin
          ? {
              internalNotes: internalNotes
                .trim()
                .slice(0, FIELD_LIMITS.customer.internalNotesMax),
            }
          : {}),
        updatedAt: serverTimestamp(),
      };

      if (existingCustomer) {
        const ref = doc(db, 'customers', existingCustomer.id);
        try {
          await updateDoc(ref, payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `customers/${existingCustomer.id}`);
        }
        onSaved?.(existingCustomer.id);
      } else {
        const newId = createSafeId('cust');
        const ref = doc(db, 'customers', newId);
        try {
          await setDoc(ref, {
            ...payload,
            ownerUid: user.uid,
            loyaltyPoints: 0,
            createdByRole: isAdmin ? 'admin' : 'customer',
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `customers/${newId}`);
        }
        onSaved?.(newId);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-modal-title"
    >
      <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5E5E0] mb-5">
          <h2 id="customer-modal-title" className="text-xl font-semibold text-[#141413]">
            {existingCustomer ? 'Edit Customer Profile' : 'New Customer Profile'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer dialog"
            className="p-1.5 text-[#52524E] hover:text-[#141413] rounded-lg hover:bg-[#F5F5F2]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
              Full Name *
            </label>
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.customer.fullNameMax}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Hannah Brooks"
              className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Email *
              </label>
              <input
                type="email"
                required
                maxLength={FIELD_LIMITS.customer.emailMax}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Phone *
              </label>
              <input
                type="tel"
                required
                maxLength={FIELD_LIMITS.customer.phoneMax}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(415) 555-0142"
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
              Street Address
            </label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.customer.addressMax}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="214 Maplewood Ave"
              className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Emergency / Vet Contact
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.customer.emergencyContactMax}
                value={emergencyContact}
                onChange={(e) => setEmergencyContact(e.target.value)}
                placeholder="Name & phone"
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Preferred Stylist
              </label>
              <select
                value={preferredGroomerId}
                onChange={(e) => setPreferredGroomerId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              >
                <option value="">No preference</option>
                {groomers.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.displayName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
              Client &amp; Pickup Notes
            </label>
            <textarea
              rows={3}
              maxLength={FIELD_LIMITS.customer.notesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Drop-off preferences, gate codes, pickup alerts..."
              className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
            />
          </div>

          {isAdmin && (
            <div>
              <label
                htmlFor="customer-internal-notes"
                className="block text-xs font-medium text-[#3F3F3B] mb-1.5"
              >
                Internal Notes{' '}
                <span className="font-normal text-[#6B6B65]">
                  (Staff-only · shown read-only when booking)
                </span>
              </label>
              <textarea
                id="customer-internal-notes"
                rows={3}
                maxLength={FIELD_LIMITS.customer.internalNotesMax}
                value={internalNotes}
                onChange={(e) => setInternalNotes(e.target.value)}
                placeholder="Handling reminders, billing notes, or staff-only preferences..."
                className="w-full px-3 py-2 text-sm bg-[#FFFDF5] border border-[#E8DEC0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E5E0]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#52524E] hover:text-[#141413] rounded-lg hover:bg-[#F5F5F2]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
            >
              {saving ? 'Saving...' : existingCustomer ? 'Save Changes' : 'Create Customer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface DogModalProps {
  customer: CustomerRecord;
  existingDog?: DogRecord | null;
  onClose: () => void;
  onSaved?: (dogId: string) => void;
}

export function DogModal({
  customer,
  existingDog,
  onClose,
  onSaved,
}: DogModalProps) {
  const { user, studioOptions } = useSalon();
  const [name, setName] = useState(existingDog?.name || '');
  const [breed, setBreed] = useState(existingDog?.breed || '');
  const [coatColor, setCoatColor] = useState(existingDog?.coatColor || '');
  const [characteristics, setCharacteristics] = useState<string[]>(
    existingDog?.characteristics || []
  );
  const [ageYears, setAgeYears] = useState(String(existingDog?.ageYears ?? 2));
  const [weightLbs, setWeightLbs] = useState(String(existingDog?.weightLbs ?? 25));
  const [sizeTier, setSizeTier] = useState<CoatSizeTier>(
    existingDog?.sizeTier || 'medium'
  );
  const [coatType, setCoatType] = useState<CoatType>(
    existingDog?.coatType || 'curly'
  );
  const [temperament, setTemperament] = useState<DogTemperament>(
    existingDog?.temperament || 'calm'
  );
  const [rabiesVaccinated, setRabiesVaccinated] = useState(
    existingDog?.rabiesVaccinated ?? true
  );
  const [vaccinationExpiry, setVaccinationExpiry] = useState(
    existingDog?.vaccinationExpiry || '2027-06-01'
  );
  const [allergies, setAllergies] = useState(existingDog?.allergies || '');
  const [groomingNotes, setGroomingNotes] = useState(
    existingDog?.groomingNotes || ''
  );
  const [groomingIntervalWeeks, setGroomingIntervalWeeks] = useState(
    String(
      existingDog?.groomingIntervalWeeks ?? DEFAULT_GROOMING_INTERVAL_WEEKS
    )
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const toggleCharacteristic = (trait: string) => {
    setCharacteristics((prev) =>
      prev.includes(trait) ? prev.filter((t) => t !== trait) : [...prev, trait].slice(0, 15)
    );
  };

  const handleWeightChange = (val: string) => {
    setWeightLbs(val);
    const num = Number(val);
    if (!Number.isNaN(num) && num > 0) {
      if (num < 20) setSizeTier('small');
      else if (num <= 45) setSizeTier('medium');
      else if (num <= 80) setSizeTier('large');
      else setSizeTier('xl');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);

    const trimmedName = name.trim();
    const trimmedBreed = breed.trim();
    const parsedAge = Number(ageYears);
    const parsedWeight = Number(weightLbs);

    if (
      trimmedName.length < FIELD_LIMITS.dog.nameMin ||
      trimmedName.length > FIELD_LIMITS.dog.nameMax
    ) {
      setError('Dog name must be between 1 and 60 characters.');
      return;
    }
    if (
      trimmedBreed.length < FIELD_LIMITS.dog.breedMin ||
      trimmedBreed.length > FIELD_LIMITS.dog.breedMax
    ) {
      setError('Breed must be between 2 and 80 characters.');
      return;
    }
    if (
      Number.isNaN(parsedAge) ||
      parsedAge < FIELD_LIMITS.dog.ageMin ||
      parsedAge > FIELD_LIMITS.dog.ageMax
    ) {
      setError('Age must be between 0 and 30 years.');
      return;
    }
    if (
      Number.isNaN(parsedWeight) ||
      parsedWeight < FIELD_LIMITS.dog.weightMin ||
      parsedWeight > FIELD_LIMITS.dog.weightMax
    ) {
      setError('Weight must be between 1 and 250 lbs.');
      return;
    }

    const parsedInterval = Math.max(
      1,
      Math.min(52, Math.round(Number(groomingIntervalWeeks) || DEFAULT_GROOMING_INTERVAL_WEEKS))
    );

    setSaving(true);
    try {
      const payload = {
        name: trimmedName.slice(0, FIELD_LIMITS.dog.nameMax),
        breed: trimmedBreed.slice(0, FIELD_LIMITS.dog.breedMax),
        ageYears: parsedAge,
        weightLbs: parsedWeight,
        sizeTier,
        coatType,
        temperament,
        rabiesVaccinated,
        vaccinationExpiry: vaccinationExpiry
          .trim()
          .slice(0, FIELD_LIMITS.dog.vaccinationExpiryMax),
        coatColor: coatColor.trim().slice(0, FIELD_LIMITS.dog.coatColorMax),
        characteristics: characteristics.slice(0, 15).map((c) => c.slice(0, 60)),
        allergies: allergies.trim().slice(0, FIELD_LIMITS.dog.allergiesMax),
        groomingNotes: groomingNotes
          .trim()
          .slice(0, FIELD_LIMITS.dog.groomingNotesMax),
        groomingIntervalWeeks: parsedInterval,
        updatedAt: serverTimestamp(),
      };

      if (existingDog) {
        const ref = doc(db, 'dogs', existingDog.id);
        try {
          await updateDoc(ref, payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `dogs/${existingDog.id}`);
        }
        onSaved?.(existingDog.id);
      } else {
        const newId = createSafeId('dog');
        const ref = doc(db, 'dogs', newId);
        try {
          await setDoc(ref, {
            ...payload,
            customerId: customer.id,
            ownerUid: customer.ownerUid,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `dogs/${newId}`);
        }
        onSaved?.(newId);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save dog profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dog-modal-title"
    >
      <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5E5E0] mb-5">
          <div>
            <h2 id="dog-modal-title" className="text-xl font-semibold text-[#141413]">
              {existingDog ? `Edit ${existingDog.name}` : 'Add Dog Profile'}
            </h2>
            <p className="text-xs text-[#6B6B65] mt-0.5">
              Pet Parent: {customer.fullName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dog dialog"
            className="p-1.5 text-[#52524E] hover:text-[#141413] rounded-lg hover:bg-[#F5F5F2]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Dog Name *
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.dog.nameMax}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Milo"
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Breed *
              </label>
              <input
                type="text"
                required
                list="studio-breed-options"
                maxLength={FIELD_LIMITS.dog.breedMax}
                value={breed}
                onChange={(e) => setBreed(e.target.value)}
                placeholder="Select or type breed..."
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
              <datalist id="studio-breed-options">
                {studioOptions.breeds.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Coat Color
              </label>
              <input
                type="text"
                list="studio-color-options"
                maxLength={FIELD_LIMITS.dog.coatColorMax}
                value={coatColor}
                onChange={(e) => setCoatColor(e.target.value)}
                placeholder="Select or type color..."
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
              <datalist id="studio-color-options">
                {studioOptions.coatColors.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Temperament
              </label>
              <select
                value={temperament}
                onChange={(e) => setTemperament(e.target.value as DogTemperament)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              >
                <option value="calm">Calm &amp; Relaxed</option>
                <option value="energetic">Energetic / Wiggly</option>
                <option value="nervous">Nervous / Shy</option>
                <option value="reactive">Needs Extra Handling Space</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Age (yrs) *
              </label>
              <input
                type="number"
                step="0.5"
                min={0}
                max={30}
                required
                value={ageYears}
                onChange={(e) => setAgeYears(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Weight (lbs) *
              </label>
              <input
                type="number"
                min={1}
                max={250}
                required
                value={weightLbs}
                onChange={(e) => handleWeightChange(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Size Tier
              </label>
              <select
                value={sizeTier}
                onChange={(e) => setSizeTier(e.target.value as CoatSizeTier)}
                className="w-full px-2.5 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              >
                <option value="small">Small (&lt;20)</option>
                <option value="medium">Medium (20–45)</option>
                <option value="large">Large (46–80)</option>
                <option value="xl">XL (81+)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
              Coat Type
            </label>
            <select
              value={coatType}
              onChange={(e) => setCoatType(e.target.value as CoatType)}
              className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
            >
              <option value="curly">Curly / Fleece (Poodle, Doodle)</option>
              <option value="double">Double Coat (Retriever, Aussie)</option>
              <option value="silky">Silky / Drop Coat (Spaniel, Yorkie)</option>
              <option value="short">Short / Smooth Coat</option>
              <option value="wire">Wire / Terrier Coat</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3F3F3B] mb-2">
              Dog Characteristics &amp; Handling Notes
            </label>
            <div className="grid grid-cols-2 gap-2">
              {studioOptions.characteristics.map((trait) => {
                const checked = characteristics.includes(trait);
                return (
                  <label
                    key={trait}
                    className={`flex items-center gap-2 px-3 py-2 text-xs rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'border-[#1B4332] bg-[#1B4332]/6 text-[#141413] font-medium'
                        : 'border-[#E5E5E0] bg-white text-[#52524E] hover:border-[#B5B5AE]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCharacteristic(trait)}
                      className="w-3.5 h-3.5 accent-[#1B4332] rounded"
                    />
                    <span className="truncate">{trait}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center pt-1">
            <label className="flex items-center gap-2.5 text-sm text-[#141413] cursor-pointer">
              <input
                type="checkbox"
                checked={rabiesVaccinated}
                onChange={(e) => setRabiesVaccinated(e.target.checked)}
                className="w-4 h-4 accent-[#1B4332] rounded"
              />
              <span>Rabies vaccination current</span>
            </label>
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                Vaccine Expiry Date
              </label>
              <input
                type="date"
                value={vaccinationExpiry}
                onChange={(e) => setVaccinationExpiry(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Allergies &amp; Skin Sensitivities
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.dog.allergiesMax}
                value={allergies}
                onChange={(e) => setAllergies(e.target.value)}
                placeholder="e.g. Oatmeal shampoo only, sensitive ears"
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Grooming Cadence (Weeks)
              </label>
              <input
                type="number"
                min={1}
                max={52}
                value={groomingIntervalWeeks}
                onChange={(e) => setGroomingIntervalWeeks(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
              Clipper &amp; Styling Notes
            </label>
            <textarea
              rows={3}
              maxLength={FIELD_LIMITS.dog.groomingNotesMax}
              value={groomingNotes}
              onChange={(e) => setGroomingNotes(e.target.value)}
              placeholder="Blade lengths, scissor preferences, dryer tolerance..."
              className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E5E0]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#52524E] hover:text-[#141413] rounded-lg hover:bg-[#F5F5F2]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
            >
              {saving ? 'Saving...' : existingDog ? 'Save Dog Profile' : 'Add Dog'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
