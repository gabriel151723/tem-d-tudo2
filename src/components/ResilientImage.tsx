import React, { useEffect, useRef, useState } from 'react';
import { Wrench } from 'lucide-react';

interface ResilientImageProps {
  src: string;
  alt: string;
  fallbackTitle: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
}

export const ResilientImage: React.FC<ResilientImageProps> = ({
  src,
  alt,
  fallbackTitle,
  className = '',
  loading = 'lazy',
  fetchPriority = 'auto',
}) => {
  const isImmediate = fetchPriority === 'high';
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(isImmediate);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setFailed(false);
    if (isImmediate) {
      setLoaded(true);
      return;
    }
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src, isImmediate]);

  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 text-slate-300 p-6 text-center ${className}`}
      >
        <Wrench className="w-8 h-8 text-[#ea580c]" aria-hidden="true" />
        <span className="font-display text-sm font-semibold text-white">
          {fallbackTitle}
        </span>
      </div>
    );
  }

  return (
    <img
      ref={imgRef}
      src={src}
      alt={alt}
      loading={loading}
      decoding={isImmediate ? 'sync' : 'async'}
      fetchPriority={fetchPriority}
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      className={`${className}${
        isImmediate
          ? ''
          : ` transition-[opacity,transform,filter] duration-300 ease-out ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`
      }`}
    />
  );
};
