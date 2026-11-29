import React from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { useSalon } from '../context/SalonContext';
import {
  formatCents,
  formatWorkingHoursSummary,
  getEffectiveWorkingHours,
} from '../lib/pricing';
import { HERO_STUDIO_IMAGE } from '../lib/seedData';
import { SafeImage } from './SafeImage';

interface StudioLandingProps {
  onStartBooking: (options?: { serviceId?: string; groomerId?: string }) => void;
  onOpenDatabase: () => void;
}

export function StudioLanding({ onStartBooking, onOpenDatabase }: StudioLandingProps) {
  const { services, groomers, studioOptions, isAdmin, user } = useSalon();
  const workingHours = getEffectiveWorkingHours(studioOptions);

  return (
    <div className="w-full">
      {/* Hero Section */}
      <section className="max-w-[1320px] mx-auto px-4 sm:px-8 pt-10 pb-12 lg:pt-14 lg:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          {/* Left Column: Value Proposition & Primary CTA */}
          <div className="lg:col-span-5 flex flex-col justify-between py-2">
            <div>
              <p className="text-xs font-medium text-[#52524E] tracking-wide mb-4">
                One-on-One Canine Atelier · San Francisco
              </p>
              <h1 className="font-display text-4xl sm:text-5xl lg:text-[3.25rem] font-semibold leading-[1.1] tracking-tight text-[#141413] mb-6">
                Calm, unhurried grooming tailored to your dog&apos;s coat.
              </h1>
              <p className="text-base text-[#52524E] leading-relaxed max-w-md mb-8">
                Every visit pairs your dog with one dedicated stylist in a sunlit, cage-free bay. Keep coat profiles, allergies, and vaccine records on file and reserve open appointment windows online.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onStartBooking()}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#1B4332]"
                >
                  <span>Book Appointment</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onOpenDatabase}
                  className="px-4 py-3 text-sm font-medium text-[#141413] hover:text-[#1B4332] transition-colors underline underline-offset-4 decoration-[#D4D4CE] hover:decoration-[#1B4332] whitespace-nowrap shrink-0"
                >
                  {isAdmin ? 'Open Customer Database' : user ? 'Manage My Dogs' : 'View Client Portal'}
                </button>
              </div>
            </div>

            <div className="mt-10 pt-6 border-t border-[#E5E5E0] flex items-center justify-between text-xs text-[#6B6B65]">
              <span>{formatWorkingHoursSummary(workingHours)}</span>
              <span className="tabular-nums">Same-week slots open</span>
            </div>
          </div>

          {/* Right Column: Dominant 16:9 Studio Visual */}
          <div className="lg:col-span-7">
            <div className="w-full h-full min-h-[320px] lg:min-h-[440px] rounded-xl overflow-hidden border border-[#E5E5E0] bg-[#F1F1EC]">
              <SafeImage
                src={HERO_STUDIO_IMAGE}
                alt="Freshly hand-scissored apricot standard poodle sitting calmly on an oak grooming table in a sunlit studio"
                fallbackTitle="GroomXpress Studio"
                fallbackSubtitle="Quiet, cage-free grooming bays"
                className="w-full h-full lg:h-full object-cover"
              />
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column Proof Strip */}
        <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-t border-b border-[#E5E5E0] divide-y sm:divide-y-0 sm:divide-x divide-[#E5E5E0]">
          <div className="py-5 sm:pr-6">
            <p className="font-mono text-xs text-[#6B6B65] tabular-nums mb-1">01</p>
            <p className="text-sm font-semibold text-[#141413]">Zero Kennel Drying</p>
            <p className="text-xs text-[#52524E] mt-1">
              Quiet hand blow-drying and single-dog table sessions from check-in to pickup.
            </p>
          </div>
          <div className="py-5 sm:px-6">
            <p className="font-mono text-xs text-[#6B6B65] tabular-nums mb-1">02</p>
            <p className="text-sm font-semibold text-[#141413]">Saved Coat Profiles</p>
            <p className="text-xs text-[#52524E] mt-1">
              Clipper guard notes, skin sensitivities, and rabies dates stored per dog.
            </p>
          </div>
          <div className="py-5 sm:px-6">
            <p className="font-mono text-xs text-[#6B6B65] tabular-nums mb-1">03</p>
            <p className="text-sm font-semibold text-[#141413]">Live Stylist Availability</p>
            <p className="text-xs text-[#52524E] mt-1">
              Real-time slot locking prevents double-booking across every studio table.
            </p>
          </div>
          <div className="py-5 sm:pl-6">
            <p className="font-mono text-xs text-[#6B6B65] tabular-nums mb-1">04</p>
            <p className="text-sm font-semibold text-[#141413]">Botanical Formulations</p>
            <p className="text-xs text-[#52524E] mt-1">
              Oatmeal, chamomile, and fragrance-free rinses gentle on sensitive skin.
            </p>
          </div>
        </div>
      </section>

      {/* Services Menu Section */}
      <section
        id="services"
        className="max-w-[1320px] mx-auto px-4 sm:px-8 py-12 lg:py-16"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
          <div>
            <p className="text-xs font-medium text-[#52524E] mb-2">
              Service Menu
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#141413] tracking-tight">
              Coat care packages
            </h2>
          </div>
          <p className="text-sm text-[#52524E] max-w-md">
            Base rates apply to small coats under 20 lbs. Final session time and pricing adjust cleanly by size tier and coat condition during booking.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {services
            .filter((s) => s.category !== 'addon')
            .map((service, idx) => (
              <article
                key={service.id}
                className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="aspect-[16/10] w-full bg-[#F1F1EC] border-b border-[#E5E5E0] overflow-hidden">
                    <SafeImage
                      src={service.imageUrl}
                      alt={`${service.name} grooming service`}
                      fallbackTitle={service.name}
                      fallbackSubtitle={`${service.durationMinutes} min · From ${formatCents(service.basePriceCents)}`}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-6">
                    <div className="flex items-baseline justify-between gap-4 mb-2">
                      <h3 className="text-lg font-semibold text-[#141413]">
                        0{idx + 1}. {service.name}
                      </h3>
                      <span className="font-mono text-base font-medium text-[#141413] tabular-nums shrink-0">
                        From {formatCents(service.basePriceCents)}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B6B65] tabular-nums mb-4">
                      {service.durationMinutes} min base session · All breed coats
                    </p>
                    <p className="text-sm text-[#52524E] leading-relaxed mb-5">
                      {service.description}
                    </p>
                    <ul className="space-y-2 border-t border-[#E5E5E0] pt-4">
                      {service.includedItems.map((item) => (
                        <li
                          key={item}
                          className="flex items-start gap-2.5 text-xs text-[#3F3F3B]"
                        >
                          <Check
                            className="w-3.5 h-3.5 text-[#1B4332] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="px-6 pb-6 pt-2">
                  <button
                    type="button"
                    onClick={() => onStartBooking({ serviceId: service.id })}
                    className="w-full px-4 py-2.5 text-sm font-medium text-[#141413] bg-[#F5F5F2] border border-[#E5E5E0] rounded-lg hover:bg-[#1B4332] hover:text-white hover:border-[#1B4332] transition-colors"
                  >
                    Select {service.name}
                  </button>
                </div>
              </article>
            ))}
        </div>

        {services.some((s) => s.category === 'addon') && (
          <div className="mt-12 pt-10 border-t border-[#E5E5E0]">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-6">
              <div>
                <p className="text-xs font-medium text-[#52524E] mb-1">
                  Optional Treatments
                </p>
                <h3 className="font-display text-2xl font-semibold text-[#141413]">
                  Add-on enhancements
                </h3>
              </div>
              <p className="text-xs text-[#6B6B65]">
                Combine any add-ons with your grooming session during booking.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {services
                .filter((s) => s.category === 'addon')
                .map((addon) => (
                  <div
                    key={addon.id}
                    className="bg-white border border-[#E5E5E0] rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-baseline justify-between gap-2 mb-1.5">
                        <h4 className="text-sm font-semibold text-[#141413]">
                          {addon.name}
                        </h4>
                        <span className="font-mono text-sm font-medium text-[#1B4332] tabular-nums shrink-0">
                          +{formatCents(addon.basePriceCents)}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-[#6B6B65] tabular-nums mb-2">
                        +{addon.durationMinutes} min
                      </p>
                      <p className="text-xs text-[#52524E] leading-relaxed">
                        {addon.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onStartBooking({ serviceId: addon.id })}
                      className="w-full px-3 py-2 text-xs font-medium text-[#141413] bg-[#F5F5F2] border border-[#E5E5E0] rounded-lg hover:bg-[#1B4332] hover:text-white hover:border-[#1B4332] transition-colors"
                    >
                      Book with {addon.name}
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}
      </section>

      {/* Studio Stylists Section */}
      <section className="max-w-[1320px] mx-auto px-4 sm:px-8 py-12 lg:py-16 border-t border-[#E5E5E0]">
        <div className="mb-10">
          <p className="text-xs font-medium text-[#52524E] mb-2">
            Studio Stylists
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#141413] tracking-tight">
            Dedicated one-on-one handlers
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {groomers.map((groomer) => (
            <div
              key={groomer.id}
              className="bg-white border border-[#E5E5E0] rounded-xl p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center gap-4 mb-5">
                  <div className="w-16 h-16 rounded-full overflow-hidden border border-[#E5E5E0] bg-[#F1F1EC] shrink-0">
                    <SafeImage
                      src={groomer.portraitUrl}
                      alt={groomer.displayName}
                      fallbackTitle={groomer.displayName
                        .split(' ')
                        .map((n) => n[0])
                        .join('')}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-[#141413] truncate">
                      {groomer.displayName}
                    </h3>
                    <p className="text-xs text-[#52524E] mt-0.5">
                      {groomer.roleTitle} ·{' '}
                      <span className="tabular-nums">{groomer.yearsExperience} yrs</span>
                    </p>
                  </div>
                </div>
                <p className="text-xs font-medium text-[#1B4332] mb-2">
                  {groomer.specialty}
                </p>
                <p className="text-sm text-[#52524E] leading-relaxed mb-6">
                  {groomer.bio}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onStartBooking({ groomerId: groomer.id })}
                className="w-full px-4 py-2 text-sm font-medium text-[#141413] border border-[#E5E5E0] rounded-lg hover:bg-[#F5F5F2] transition-colors"
              >
                Book with {groomer.displayName.split(' ')[0]}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#E5E5E0] bg-white">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#6B6B65]">
          <div className="flex items-center gap-4">
            <span className="font-display text-sm font-semibold text-[#141413]">
              GroomXpress
            </span>
            <span aria-hidden="true">·</span>
            <span>420 Laurel Street, San Francisco</span>
          </div>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => onStartBooking()}
              className="hover:text-[#141413] transition-colors"
            >
              Book Appointment
            </button>
            <button
              type="button"
              onClick={onOpenDatabase}
              className="hover:text-[#141413] transition-colors"
            >
              Customer &amp; Dog Records
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
