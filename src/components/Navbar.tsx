import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, LogOut, Menu, X } from 'lucide-react';
import { useSalon } from '../context/SalonContext';

export type AppView = 'studio' | 'booking' | 'database' | 'schedule' | 'controls';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
}

export function Navbar({ activeView, onNavigate }: NavbarProps) {
  const { user, isAdmin, signInWithGoogle, signOutUser } = useSalon();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const navItems: { id: AppView; label: string }[] = [
    { id: 'studio', label: 'Studio' },
    { id: 'booking', label: 'Book Online' },
    { id: 'database', label: isAdmin ? 'Customers & Dogs' : 'My Dogs' },
    { id: 'schedule', label: isAdmin ? 'Schedule' : 'My Bookings' },
    ...(isAdmin ? [{ id: 'controls' as AppView, label: 'Manage' }] : []),
  ];

  const handleLinkClick = (view: AppView) => {
    onNavigate(view);
    setMobileNavOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 bg-[#FAFAFA]/95 backdrop-blur-sm border-b border-[#E5E5E0]">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleLinkClick('studio')}
          className="font-display text-xl font-semibold tracking-tight text-[#141413] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1B4332] rounded"
        >
          GroomXpress
        </button>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleLinkClick(item.id)}
                className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1B4332] ${
                  isActive
                    ? 'border-[#1B4332] text-[#141413]'
                    : 'border-transparent text-[#52524E] hover:text-[#141413] hover:border-[#D4D4CE]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action / Account Menu */}
        <div className="flex items-center gap-3 shrink-0">
          {!user ? (
            <button
              type="button"
              onClick={signInWithGoogle}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-lg hover:bg-[#143326] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#1B4332]"
            >
              Sign In
            </button>
          ) : (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-[#141413] bg-white border border-[#E5E5E0] rounded-lg hover:bg-[#F3F3F0] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1B4332]"
              >
                <span className="max-w-[140px] truncate">
                  {user.displayName || user.email}
                </span>
                <ChevronDown className="w-4 h-4 text-[#52524E]" aria-hidden="true" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 mt-2 w-60 bg-white border border-[#E5E5E0] rounded-xl shadow-sm py-2 z-50">
                  <div className="px-4 py-2 border-b border-[#E5E5E0]">
                    <p className="text-xs font-medium text-[#141413] truncate">
                      {user.displayName || 'Studio Member'}
                    </p>
                    <p className="text-xs text-[#6B6B65] truncate">{user.email}</p>
                    <p className="text-xs text-[#1B4332] mt-1 font-medium">
                      {isAdmin ? 'Salon Administrator' : 'Pet Parent Account'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      handleLinkClick('booking');
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#141413] hover:bg-[#F5F5F2] transition-colors"
                  >
                    New Appointment
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      handleLinkClick('database');
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#141413] hover:bg-[#F5F5F2] transition-colors"
                  >
                    {isAdmin ? 'Customer & Dog Database' : 'My Profile & Dogs'}
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        handleLinkClick('controls');
                      }}
                      className="w-full text-left px-4 py-2 text-sm text-[#141413] hover:bg-[#F5F5F2] transition-colors"
                    >
                      Studio Controls
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      setMenuOpen(false);
                      await signOutUser();
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors flex items-center gap-2 border-t border-[#E5E5E0] mt-1 pt-2"
                  >
                    <LogOut className="w-4 h-4" aria-hidden="true" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            aria-label="Toggle navigation menu"
            onClick={() => setMobileNavOpen((v) => !v)}
            className="md:hidden p-2 text-[#141413] border border-[#E5E5E0] rounded-lg bg-white"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-[#E5E5E0] bg-white px-4 py-3 flex flex-col gap-1"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleLinkClick(item.id)}
                className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-[#1B4332]/10 text-[#1B4332]'
                    : 'text-[#52524E] hover:bg-[#F5F5F2]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
}
