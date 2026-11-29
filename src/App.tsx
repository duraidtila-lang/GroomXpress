import React, { useState } from 'react';
import { X } from 'lucide-react';
import { CustomerDogDatabase } from './components/CustomerDogDatabase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar, type AppView } from './components/Navbar';
import { OnlineBooking } from './components/OnlineBooking';
import { ScheduleView } from './components/ScheduleView';
import { StudioControls } from './components/StudioControls';
import { StudioLanding } from './components/StudioLanding';
import { SalonProvider, useSalon } from './context/SalonContext';

interface BookingPreset {
  serviceId?: string;
  groomerId?: string;
  customerId?: string;
  dogId?: string;
}

function StudioShell() {
  const { authError, clearAuthError } = useSalon();
  const [activeView, setActiveView] = useState<AppView>('studio');
  const [bookingPreset, setBookingPreset] = useState<BookingPreset>({});

  const navigateToBooking = (preset: BookingPreset = {}) => {
    setBookingPreset(preset);
    setActiveView('booking');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNavigate = (view: AppView) => {
    if (view !== 'booking') {
      setBookingPreset({});
    }
    setActiveView(view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#141413]">
      <Navbar activeView={activeView} onNavigate={handleNavigate} />

      {authError && (
        <div className="max-w-[1320px] w-full mx-auto px-4 sm:px-8 pt-4">
          <div className="flex items-center justify-between gap-4 px-4 py-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
            <span>{authError}</span>
            <button
              type="button"
              onClick={clearAuthError}
              aria-label="Dismiss auth notice"
              className="p-1 hover:bg-[#FEE2E2] rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeView === 'studio' && (
          <StudioLanding
            onStartBooking={(opts) => navigateToBooking(opts)}
            onOpenDatabase={() => handleNavigate('database')}
          />
        )}

        {activeView === 'booking' && (
          <OnlineBooking
            initialServiceId={bookingPreset.serviceId}
            initialGroomerId={bookingPreset.groomerId}
            initialCustomerId={bookingPreset.customerId}
            initialDogId={bookingPreset.dogId}
            onBookingComplete={() => handleNavigate('schedule')}
          />
        )}

        {activeView === 'database' && (
          <CustomerDogDatabase
            onBookForDog={(customerId, dogId) =>
              navigateToBooking({ customerId, dogId })
            }
          />
        )}

        {activeView === 'schedule' && (
          <ScheduleView onNewBooking={() => navigateToBooking()} />
        )}

        {activeView === 'controls' && <StudioControls />}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SalonProvider>
        <StudioShell />
      </SalonProvider>
    </ErrorBoundary>
  );
}
