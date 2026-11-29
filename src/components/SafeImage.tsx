import React, { useState } from 'react';
import { Scissors } from 'lucide-react';

interface SafeImageProps {
  src?: string;
  alt: string;
  fallbackTitle: string;
  fallbackSubtitle?: string;
  className?: string;
}

export function SafeImage({
  src,
  alt,
  fallbackTitle,
  fallbackSubtitle,
  className = '',
}: SafeImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-[#F1F1EC] border border-[#E5E5E0] text-center p-6 ${className}`}
      >
        <div className="w-11 h-11 rounded-full bg-white border border-[#E5E5E0] flex items-center justify-center mb-3 text-[#1B4332]">
          <Scissors className="w-5 h-5" aria-hidden="true" />
        </div>
        <p className="font-display text-lg font-medium text-[#141413]">
          {fallbackTitle}
        </p>
        {fallbackSubtitle && (
          <p className="text-xs text-[#6B6B65] mt-1">{fallbackSubtitle}</p>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
