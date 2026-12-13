import React, { useEffect, useRef, useState } from 'react';

export type ScrollRevealVariant = 'fade-up' | 'fade';
export type ScrollRevealDelay = 0 | 75 | 150 | 200 | 300;

interface UseIntersectionRevealOptions {
  threshold?: number;
  rootMargin?: string;
  once?: boolean;
  startVisibleIfAboveFold?: boolean;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useIntersectionReveal<T extends HTMLElement = HTMLDivElement>(
  options: UseIntersectionRevealOptions = {}
) {
  const {
    threshold = 0.06,
    rootMargin = '0px 0px -36px 0px',
    once = true,
    startVisibleIfAboveFold = false,
  } = options;

  const ref = useRef<T | null>(null);
  const [isVisible, setIsVisible] = useState<boolean>(() => {
    if (startVisibleIfAboveFold) return true;
    if (typeof window === 'undefined') return true;
    if (prefersReducedMotion()) return true;
    return typeof IntersectionObserver === 'undefined';
  });

  useEffect(() => {
    if (isVisible && once) return;
    const node = ref.current;
    if (!node) return;

    if (
      typeof window === 'undefined' ||
      prefersReducedMotion() ||
      typeof IntersectionObserver === 'undefined'
    ) {
      setIsVisible(true);
      return;
    }

    // Immediate viewport check avoids waiting for scroll if already on screen (e.g. anchor jump)
    const rect = node.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.96 && rect.bottom > 0) {
      setIsVisible(true);
      if (once) return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsVisible(true);
            if (once) {
              observer.unobserve(entry.target);
            }
          } else if (!once) {
            setIsVisible(false);
          }
        }
      },
      { threshold, rootMargin }
    );

    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, [isVisible, once, rootMargin, threshold]);

  return { ref, isVisible };
}

const DELAY_CLASS_MAP: Record<ScrollRevealDelay, string> = {
  0: 'delay-0',
  75: 'delay-75',
  150: 'delay-150',
  200: 'delay-200',
  300: 'delay-300',
};

interface ScrollRevealProps {
  children: React.ReactNode;
  className?: string;
  variant?: ScrollRevealVariant;
  delayMs?: ScrollRevealDelay;
  threshold?: number;
  rootMargin?: string;
  startVisibleIfAboveFold?: boolean;
  id?: string;
  'data-testid'?: string;
}

export const ScrollReveal: React.FC<ScrollRevealProps> = ({
  children,
  className = '',
  variant = 'fade-up',
  delayMs = 0,
  threshold = 0.06,
  rootMargin = '0px 0px -36px 0px',
  startVisibleIfAboveFold = false,
  id,
  'data-testid': dataTestId,
}) => {
  const { ref, isVisible } = useIntersectionReveal<HTMLDivElement>({
    threshold,
    rootMargin,
    once: true,
    startVisibleIfAboveFold,
  });

  const hiddenClass =
    variant === 'fade-up' ? 'opacity-0 translate-y-5' : 'opacity-0';
  const visibleClass =
    variant === 'fade-up' ? 'opacity-100 translate-y-0' : 'opacity-100';

  return (
    <div
      ref={ref}
      id={id}
      data-testid={dataTestId}
      data-scroll-reveal="true"
      data-revealed={isVisible ? 'true' : 'false'}
      className={`transition-[opacity,transform] duration-700 ease-out motion-reduce:transition-none motion-reduce:opacity-100 motion-reduce:translate-y-0 ${
        DELAY_CLASS_MAP[delayMs]
      } ${isVisible ? visibleClass : hiddenClass} ${className}`.trim()}
    >
      {children}
    </div>
  );
};
