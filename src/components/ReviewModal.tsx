import React, { useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Check, Copy, ExternalLink, Star, X } from 'lucide-react';
import { useSalon } from '../context/SalonContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatReadableDate, formatTimeSlotLabel } from '../lib/pricing';
import {
  FIELD_LIMITS,
  type AppointmentRecord,
  type InternalReviewRecord,
} from '../types/domain';

interface ReviewModalProps {
  appointment: AppointmentRecord;
  existingReview?: InternalReviewRecord;
  onClose: () => void;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Needs Attention',
  2: 'Below Expectations',
  3: 'Good Visit',
  4: 'Great Experience',
  5: 'Outstanding',
};

const DEFAULT_GBP_FALLBACK_URL =
  'https://www.google.com/search?q=GroomXpress+dog+grooming+reviews';

export function ReviewModal({
  appointment,
  existingReview,
  onClose,
}: ReviewModalProps) {
  const { user, studioOptions } = useSalon();
  const [rating, setRating] = useState<number>(existingReview?.rating ?? 5);
  const [hoveredRating, setHoveredRating] = useState<number>(0);
  const [comment, setComment] = useState<string>(existingReview?.comment ?? '');
  const [saving, setSaving] = useState(false);
  const [submittedRating, setSubmittedRating] = useState<number | null>(
    existingReview ? existingReview.rating : null
  );
  const [copiedComment, setCopiedComment] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reviewDocId = existingReview?.id || `rev_${appointment.id}`;
  const linkedGbpUrl = studioOptions.googleBusinessReviewUrl?.trim() || '';
  const effectiveGoogleUrl = linkedGbpUrl || DEFAULT_GBP_FALLBACK_URL;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);

    const safeRating = Math.min(5, Math.max(1, Math.round(rating)));
    const safeComment = comment.trim().slice(0, FIELD_LIMITS.review.commentMax);
    const shouldPromptGoogle = safeRating >= 4;

    setSaving(true);
    try {
      const ref = doc(db, 'reviews', reviewDocId);
      if (existingReview) {
        await updateDoc(ref, {
          rating: safeRating,
          comment: safeComment,
          googleReviewPrompted: shouldPromptGoogle,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          appointmentId: appointment.id,
          customerId: appointment.customerId,
          ownerUid: appointment.ownerUid,
          customerName: appointment.customerName,
          dogName: appointment.dogName,
          groomerId: appointment.groomerId,
          groomerName: appointment.groomerName,
          rating: safeRating,
          comment: safeComment,
          googleReviewPrompted: shouldPromptGoogle,
          googleReviewClicked: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setSubmittedRating(safeRating);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `reviews/${reviewDocId}`);
      setError('Unable to save your review right now.');
    } finally {
      setSaving(false);
    }
  };

  const handleGoogleLinkClick = async () => {
    try {
      await updateDoc(doc(db, 'reviews', reviewDocId), {
        googleReviewClicked: true,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking telemetry flag update
    }
  };

  const handleCopyReview = async () => {
    if (!comment.trim() || !navigator.clipboard) return;
    await navigator.clipboard.writeText(comment.trim());
    setCopiedComment(true);
    setTimeout(() => setCopiedComment(false), 2500);
  };

  const displayRating = hoveredRating || rating;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-modal-title"
    >
      <div className="bg-white border border-[#E5E5E0] rounded-xl max-w-md w-full p-6">
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-[#E5E5E0] mb-4">
          <div>
            <p className="text-xs text-[#6B6B65]">Post-Checkout Feedback</p>
            <h2
              id="review-modal-title"
              className="text-lg font-semibold text-[#141413] mt-0.5"
            >
              How was {appointment.dogName}&apos;s groom?
            </h2>
            <p className="text-xs text-[#6B6B65] mt-0.5 tabular-nums">
              {appointment.serviceName} with {appointment.groomerName} ·{' '}
              {formatReadableDate(appointment.date)} at{' '}
              {formatTimeSlotLabel(appointment.timeSlot)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close review modal"
            className="p-1 text-[#52524E] hover:text-[#141413]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {submittedRating !== null ? (
          <div className="space-y-4">
            <div className="p-4 bg-[#FAFAFA] border border-[#E5E5E0] rounded-lg">
              <div className="flex items-center gap-1 mb-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <Star
                    key={star}
                    className={`w-5 h-5 ${
                      star <= submittedRating
                        ? 'text-[#D97706] fill-[#D97706]'
                        : 'text-[#D4D4CE]'
                    }`}
                    aria-hidden="true"
                  />
                ))}
                <span className="ml-2 text-xs font-medium text-[#141413]">
                  {submittedRating}/5 · {RATING_LABELS[submittedRating]}
                </span>
              </div>
              {comment.trim() && (
                <p className="text-xs text-[#3F3F3B] italic">&ldquo;{comment.trim()}&rdquo;</p>
              )}
            </div>

            {submittedRating >= 4 ? (
              <div className="p-4 bg-[#F0FDF4] border border-[#BBF7D0] rounded-xl space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#141413]">
                    Share on our GroomXpress Google Business Profile
                  </h3>
                  <p className="text-xs text-[#3F3F3B] leading-relaxed mt-1">
                    Thank you for the {submittedRating}-star review! Positive reviews help local dog owners discover GroomXpress—would you add it to our linked Google Business Profile?
                  </p>
                </div>

                {comment.trim() && (
                  <button
                    type="button"
                    onClick={handleCopyReview}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141413] bg-white border border-[#D4D4CE] rounded-lg hover:bg-[#F5F5F2]"
                  >
                    {copiedComment ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
                        <span>Copied Comment</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copy Review Text</span>
                      </>
                    )}
                  </button>
                )}

                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <a
                    href={effectiveGoogleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={handleGoogleLinkClick}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326]"
                  >
                    <span>Post on GroomXpress Google Profile</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setSubmittedRating(null)}
                    className="px-3 py-2 text-xs text-[#52524E] hover:text-[#141413]"
                  >
                    Edit Rating
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 bg-[#FAFAFA] border border-[#E5E5E0] rounded-xl space-y-2">
                <h3 className="text-sm font-semibold text-[#141413]">
                  Thank you for your private feedback
                </h3>
                <p className="text-xs text-[#52524E] leading-relaxed">
                  Your feedback has been saved internally for the GroomXpress studio manager so we can make {appointment.dogName}&apos;s next visit even better.
                </p>
                <button
                  type="button"
                  onClick={() => setSubmittedRating(null)}
                  className="text-xs font-medium text-[#1B4332] underline pt-1"
                >
                  Edit Rating
                </button>
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-[#E5E5E0]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-[#141413] bg-[#F5F5F2] border border-[#E5E5E0] rounded-lg hover:bg-[#EAEAE4]"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <p className="p-2.5 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {error}
              </p>
            )}

            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-2">
                Select Rating (1–5 Stars)
              </label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    aria-label={`Rate ${star} out of 5 stars`}
                    onMouseEnter={() => setHoveredRating(star)}
                    onMouseLeave={() => setHoveredRating(0)}
                    onClick={() => setRating(star)}
                    className="p-1.5 rounded-lg hover:bg-[#F5F5F2] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1B4332]"
                  >
                    <Star
                      className={`w-7 h-7 transition-colors ${
                        star <= displayRating
                          ? 'text-[#D97706] fill-[#D97706]'
                          : 'text-[#D4D4CE]'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                ))}
                <span className="ml-2 text-xs font-medium text-[#141413]">
                  {displayRating}/5 · {RATING_LABELS[displayRating]}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#3F3F3B] mb-1.5">
                Comments (Optional)
              </label>
              <textarea
                rows={3}
                maxLength={FIELD_LIMITS.review.commentMax}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={`How did ${appointment.dogName} look and feel after today's session?`}
                className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4CE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E5E5E0]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm text-[#52524E] hover:text-[#141413]"
              >
                Skip
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] disabled:opacity-50"
              >
                {saving ? 'Submitting...' : 'Submit Review'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
