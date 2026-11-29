import React, { useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Camera, Upload, VideoOff, X } from 'lucide-react';
import { useSalon } from '../context/SalonContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  compressImageFileToJpegDataUrl,
  compressVideoFrameToJpegDataUrl,
  uploadGroomingPhoto,
} from '../lib/photoClient';
import { createSafeId, getUpcomingDates } from '../lib/pricing';
import {
  FIELD_LIMITS,
  type CustomerRecord,
  type DogRecord,
  type GroomingPhotoRecord,
} from '../types/domain';

interface DogPhotoModalProps {
  customer: CustomerRecord;
  dog: DogRecord;
  existingRecord?: GroomingPhotoRecord | null;
  initialSlot?: 'before' | 'after';
  onClose: () => void;
}

export function DogPhotoModal({
  customer,
  dog,
  existingRecord,
  initialSlot = 'after',
  onClose,
}: DogPhotoModalProps) {
  const { user } = useSalon();
  const todayIso = getUpcomingDates(1)[0];

  const [sessionDate, setSessionDate] = useState(
    existingRecord?.sessionDate || todayIso
  );
  const [caption, setCaption] = useState(existingRecord?.caption || '');
  const [beforeValue, setBeforeValue] = useState(
    existingRecord?.beforePhotoUrl || ''
  );
  const [afterValue, setAfterValue] = useState(
    existingRecord?.afterPhotoUrl || ''
  );
  const [activeSlot, setActiveSlot] = useState<'before' | 'after'>(initialSlot);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
        streamRef.current = null;
      }
    };
  }, []);

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Live camera preview is unavailable in this browser. Use "Upload / Device Camera" below instead.'
      );
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch {
      setCameraError(
        'Camera permission was declined or no camera was detected. Use "Upload / Device Camera" below to take or choose a photo.'
      );
      setCameraActive(false);
    }
  };

  const handleCaptureFromCamera = () => {
    if (!videoRef.current) return;
    try {
      const dataUrl = compressVideoFrameToJpegDataUrl(videoRef.current);
      if (activeSlot === 'before') {
        setBeforeValue(dataUrl);
      } else {
        setAfterValue(dataUrl);
      }
      stopCamera();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to capture photo.');
    }
  };

  const handleFileChange = async (
    slot: 'before' | 'after',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageFileToJpegDataUrl(file);
      if (slot === 'before') {
        setBeforeValue(compressed);
      } else {
        setAfterValue(compressed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);

    if (!beforeValue && !afterValue) {
      setError('Capture or upload at least one Before or After photo.');
      return;
    }

    setSaving(true);
    try {
      let nextBeforeUrl = beforeValue;
      let nextAfterUrl = afterValue;

      if (beforeValue.startsWith('data:image/')) {
        nextBeforeUrl = await uploadGroomingPhoto(user, beforeValue);
      }
      if (afterValue.startsWith('data:image/')) {
        nextAfterUrl = await uploadGroomingPhoto(user, afterValue);
      }

      const trimmedCaption = caption.trim().slice(0, FIELD_LIMITS.photo.captionMax);

      if (existingRecord) {
        try {
          await updateDoc(doc(db, 'groomingPhotos', existingRecord.id), {
            sessionDate,
            caption: trimmedCaption,
            beforePhotoUrl: nextBeforeUrl,
            afterPhotoUrl: nextAfterUrl,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `groomingPhotos/${existingRecord.id}`);
        }
      } else {
        const photoId = createSafeId('photo');
        try {
          await setDoc(doc(db, 'groomingPhotos', photoId), {
            dogId: dog.id,
            customerId: customer.id,
            ownerUid: customer.ownerUid,
            sessionDate,
            caption: trimmedCaption,
            beforePhotoUrl: nextBeforeUrl,
            afterPhotoUrl: nextAfterUrl,
            createdByUid: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `groomingPhotos/${photoId}`);
        }
      }

      stopCamera();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save photo record.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dog-photo-modal-title"
    >
      <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5E5E0] mb-5">
          <div>
            <h2
              id="dog-photo-modal-title"
              className="text-xl font-semibold text-[#141413]"
            >
              {existingRecord ? 'Update Before / After Record' : 'Before / After Grooming Photo'}
            </h2>
            <p className="text-xs text-[#6B6B65] mt-0.5">
              {dog.name} ({dog.breed}) · {customer.fullName}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close photo dialog"
            className="p-1.5 text-[#52524E] hover:text-[#141413] rounded-lg hover:bg-[#F5F5F2]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-5">
          {error && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {error}
            </div>
          )}

          {/* Target Slot Selector + Camera Controls */}
          <div className="bg-[#FAFAFA] border border-[#E5E5E0] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-[#EFEFEA] rounded-lg">
                <button
                  type="button"
                  onClick={() => setActiveSlot('before')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    activeSlot === 'before'
                      ? 'bg-white text-[#141413] shadow-xs'
                      : 'text-[#52524E] hover:text-[#141413]'
                  }`}
                >
                  Before Photo
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSlot('after')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    activeSlot === 'after'
                      ? 'bg-white text-[#141413] shadow-xs'
                      : 'text-[#52524E] hover:text-[#141413]'
                  }`}
                >
                  After Photo
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!cameraActive ? (
                  <button
                    type="button"
                    onClick={startCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Open Camera for {activeSlot === 'before' ? 'Before' : 'After'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2]"
                  >
                    <VideoOff className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Close Camera</span>
                  </button>
                )}

                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2] cursor-pointer">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload / Device Camera</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => handleFileChange(activeSlot, e)}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            {cameraError && (
              <p className="text-xs text-[#B45309]">{cameraError}</p>
            )}

            {cameraActive && (
              <div className="space-y-3 pt-1">
                <div className="relative overflow-hidden rounded-lg bg-[#141413] aspect-[4/3] max-h-72 mx-auto">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={handleCaptureFromCamera}
                    className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
                  >
                    <Camera className="w-4 h-4" aria-hidden="true" />
                    <span>Capture {activeSlot === 'before' ? 'Before' : 'After'} Photo</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Side-by-Side Before / After Preview */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="border border-[#E5E5E0] rounded-xl p-3 space-y-2 bg-white">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#141413]">Before Groom</span>
                {beforeValue && (
                  <button
                    type="button"
                    onClick={() => setBeforeValue('')}
                    className="text-[#6B6B65] hover:text-[#B91C1C]"
                  >
                    Clear
                  </button>
                )}
              </div>
              {beforeValue ? (
                <img
                  src={beforeValue}
                  alt={`${dog.name} before grooming`}
                  className="w-full aspect-[4/3] object-cover rounded-lg border border-[#E5E5E0]"
                />
              ) : (
                <div className="w-full aspect-[4/3] rounded-lg border border-dashed border-[#D4D4CE] bg-[#FAFAFA] flex flex-col items-center justify-center p-4 text-center">
                  <p className="text-xs text-[#6B6B65]">Optional pre-groom photo</p>
                  <button
                    type="button"
                    onClick={() => setActiveSlot('before')}
                    className="mt-1.5 text-xs font-medium text-[#1B4332] underline"
                  >
                    Select Before slot
                  </button>
                </div>
              )}
            </div>

            <div className="border border-[#E5E5E0] rounded-xl p-3 space-y-2 bg-white">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#141413]">After Groom</span>
                {afterValue && (
                  <button
                    type="button"
                    onClick={() => setAfterValue('')}
                    className="text-[#6B6B65] hover:text-[#B91C1C]"
                  >
                    Clear
                  </button>
                )}
              </div>
              {afterValue ? (
                <img
                  src={afterValue}
                  alt={`${dog.name} after grooming`}
                  className="w-full aspect-[4/3] object-cover rounded-lg border border-[#E5E5E0]"
                />
              ) : (
                <div className="w-full aspect-[4/3] rounded-lg border border-dashed border-[#D4D4CE] bg-[#FAFAFA] flex flex-col items-center justify-center p-4 text-center">
                  <p className="text-xs text-[#6B6B65]">Finished styling photo</p>
                  <button
                    type="button"
                    onClick={() => setActiveSlot('after')}
                    className="mt-1.5 text-xs font-medium text-[#1B4332] underline"
                  >
                    Select After slot
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                Session Date
              </label>
              <input
                type="date"
                required
                value={sessionDate}
                onChange={(e) => setSessionDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1">
                Session / Trim Note
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.photo.captionMax}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="e.g. Summer teddy bear trim, 1/2 in guard"
                className="w-full px-3 py-2 text-xs bg-white border border-[#D4D4CE] rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-[#E5E5E0]">
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="px-4 py-2 text-sm text-[#52524E] hover:text-[#141413]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
            >
              {saving ? 'Saving Photos...' : 'Save Before / After Record'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
