import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Menu, X, MessageSquare } from 'lucide-react';
import { WHATSAPP_DISPLAY, buildDirectQuoteWhatsAppUrl } from '../utils/catalogLogic';
import { trackFunnelEvent } from '../utils/conversionAnalytics';

interface NavbarProps {
  onOpenQuote: () => void;
}

const NAV_ITEMS = [
  { href: '#inicio', id: 'inicio', label: 'Início' },
  { href: '#segmentos', id: 'segmentos', label: 'Segmentos' },
  { href: '#como-funciona', id: 'como-funciona', label: 'Como funciona' },
  { href: '#catalogo', id: 'catalogo', label: 'Orçamento' },
  { href: '#empresas', id: 'empresas', label: 'Empresas' },
  { href: '#sobre', id: 'sobre', label: 'Nossa Essência', title: 'Nossa Essência e Portfólio Completo' },
  { href: '#clientes', id: 'clientes', label: 'Principais Clientes', title: 'Principais Clientes Atendidos' },
] as const;

type NavSectionId = (typeof NAV_ITEMS)[number]['id'];

export const Navbar: React.FC<NavbarProps> = React.memo(({ onOpenQuote }) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<NavSectionId>('inicio');
  const [scrollProgress, setScrollProgress] = useState(0);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  // Simple, reliable Scrollspy + reading progress bar tracking
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let rafId = 0;

    const updateActiveSection = () => {
      rafId = 0;
      const scrollY =
        window.scrollY ||
        window.pageYOffset ||
        document.documentElement.scrollTop ||
        0;
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const nextProgress = Math.min(1, Math.max(0, scrollY / maxScroll));
      setScrollProgress(nextProgress);

      if (scrollY < 120) {
        setActiveSectionId('inicio');
        return;
      }

      const probeOffset = 140; // slightly below the sticky header
      let currentId: NavSectionId = 'inicio';

      for (const item of NAV_ITEMS) {
        const el = document.getElementById(item.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= probeOffset) {
          currentId = item.id;
        }
      }

      // If user reached the bottom of the page, ensure the last visible section is highlighted
      const nearPageBottom =
        window.innerHeight + scrollY >= document.documentElement.scrollHeight - 48;
      if (nearPageBottom && document.getElementById('clientes')) {
        currentId = 'clientes';
      }

      setActiveSectionId(currentId);
    };

    const handleScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateActiveSection);
    };

    updateActiveSection();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-2.5 xl:gap-6">
        {/* Zone 1: Clean single-line wordmark */}
        <a
          href="#inicio"
          onClick={() => setActiveSectionId('inicio')}
          className="font-display text-base sm:text-lg xl:text-xl font-extrabold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
          aria-label="Tem de Tudo Auto Peças e Serviços LTDA — Início"
        >
          TEM DE TUDO
        </a>

        {/* Zone 2: Concise single-line navigation links with Scrollspy active indicator */}
        <nav
          id="navigation"
          aria-label="Principal"
          className="hidden lg:flex items-center gap-3 xl:gap-5 text-[13px] xl:text-sm font-medium text-slate-600"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeSectionId === item.id;
            return (
              <a
                key={item.href}
                href={item.href}
                title={'title' in item ? item.title : undefined}
                aria-current={isActive ? 'location' : undefined}
                data-active={isActive ? 'true' : 'false'}
                onClick={() => setActiveSectionId(item.id)}
                className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-[#ea580c] font-semibold underline underline-offset-8 decoration-[#ea580c] decoration-2'
                    : 'text-slate-600 hover:text-slate-950 hover:underline underline-offset-8 decoration-[#ea580c]/70 decoration-2'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: WhatsApp + Pedir Orçamento */}
        <div className="flex items-center gap-2 sm:gap-2.5 xl:gap-3 shrink-0">
          <a
            href={buildDirectQuoteWhatsAppUrl('Menu Topo')}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              trackFunnelEvent('whatsapp_click', {
                source: 'navbar_whatsapp',
                channel: 'whatsapp',
              })
            }
            className="hidden sm:inline-flex min-h-[42px] items-center justify-center gap-1.5 xl:gap-2 px-3 xl:px-3.5 py-2 rounded-lg border border-emerald-700/25 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs xl:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>WhatsApp</span>
          </a>

          <a
            href="#catalogo"
            onClick={(e) => {
              e.preventDefault();
              setMobileOpen(false);
              setActiveSectionId('catalogo');
              trackFunnelEvent('quote_cta_click', {
                source: 'navbar_primary',
                channel: 'navigation',
              });
              onOpenQuote();
            }}
            data-cart
            className="min-h-[42px] inline-flex items-center justify-center px-3.5 sm:px-4 xl:px-5 py-2 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            Pedir Orçamento
          </a>

          <button
            ref={menuButtonRef}
            type="button"
            id="menu"
            aria-label={mobileOpen ? 'Fechar menu de navegação' : 'Abrir menu de navegação'}
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:text-slate-950 hover:border-slate-300 transition-colors cursor-pointer"
          >
            {mobileOpen ? (
              <X className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Menu className="w-5 h-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <nav
          id="mobile-navigation"
          aria-label="Menu Mobile"
          className="lg:hidden bg-white border-t border-slate-200 px-4 sm:px-6 py-4 shadow-lg flex flex-col gap-1"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeSectionId === item.id;
            return (
              <a
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'location' : undefined}
                data-active={isActive ? 'true' : 'false'}
                onClick={() => {
                  setActiveSectionId(item.id);
                  setMobileOpen(false);
                }}
                className={`min-h-[44px] px-2.5 rounded-lg flex items-center justify-between text-base border-b border-slate-100 transition-colors ${
                  isActive
                    ? 'font-semibold text-[#ea580c] bg-orange-50/70'
                    : 'font-medium text-slate-800 hover:text-[#ea580c]'
                }`}
              >
                <span>{item.label}</span>
                {isActive && (
                  <span
                    className="w-2 h-2 rounded-full bg-[#ea580c] shrink-0"
                    aria-hidden="true"
                  />
                )}
              </a>
            );
          })}

          <div className="pt-3 flex flex-col gap-2.5">
            <a
              href={buildDirectQuoteWhatsAppUrl('Menu Mobile')}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                setMobileOpen(false);
                trackFunnelEvent('whatsapp_click', {
                  source: 'navbar_mobile_whatsapp',
                  channel: 'whatsapp',
                });
              }}
              className="min-h-[46px] px-4 py-3 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>WhatsApp · {WHATSAPP_DISPLAY}</span>
            </a>
          </div>
        </nav>
      )}

      {/* Reading Progress Bar (compositor-only scaleX anchored to bottom of sticky header) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[3px] overflow-hidden transition-colors duration-200 ${
          scrollProgress > 0.002 ? 'bg-slate-200/75' : 'bg-transparent'
        }`}
      >
        <motion.div
          data-testid="reading-progress-bar"
          data-progress={Math.round(scrollProgress * 100)}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: scrollProgress }}
          transition={{ duration: 0.08, ease: 'linear' }}
          className="h-full w-full origin-left bg-gradient-to-r from-[#ea580c] via-orange-500 to-amber-500 shadow-[0_0_8px_rgba(234,88,12,0.45)]"
        />
      </div>
    </header>
  );
});
