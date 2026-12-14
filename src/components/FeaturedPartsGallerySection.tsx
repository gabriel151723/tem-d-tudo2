import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Expand,
  MessageSquare,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  FEATURED_PARTS_GALLERY,
  FeaturedPartGalleryItem,
  GalleryFilterId,
  PART_GALLERY_FILTERS,
} from '../data/featuredPartsGallery';
import { buildDirectQuoteWhatsAppUrl } from '../utils/catalogLogic';
import { trackFunnelEvent } from '../utils/conversionAnalytics';
import { ResilientImage } from './ResilientImage';
import { ScrollReveal } from './ScrollReveal';

interface FeaturedPartsGallerySectionProps {
  onQuotePart: (part: FeaturedPartGalleryItem) => void;
}

export const FeaturedPartsGallerySection: React.FC<FeaturedPartsGallerySectionProps> =
  React.memo(({ onQuotePart }) => {
    const [activeFilter, setActiveFilter] = useState<GalleryFilterId>('all');
    const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
    const closeButtonRef = useRef<HTMLButtonElement | null>(null);

    const visibleParts = useMemo(() => {
      if (activeFilter === 'all') return FEATURED_PARTS_GALLERY;
      return FEATURED_PARTS_GALLERY.filter(
        (item) => item.segmentId === activeFilter
      );
    }, [activeFilter]);

    const activeLightboxItem =
      lightboxIndex !== null ? visibleParts[lightboxIndex] ?? null : null;

    useEffect(() => {
      if (lightboxIndex === null) return;
      if (lightboxIndex >= visibleParts.length) {
        setLightboxIndex(null);
      }
    }, [visibleParts.length, lightboxIndex]);

    useEffect(() => {
      if (!activeLightboxItem) return;
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      const timer = window.setTimeout(() => {
        closeButtonRef.current?.focus();
      }, 40);

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setLightboxIndex(null);
        } else if (e.key === 'ArrowRight' && visibleParts.length > 1) {
          e.preventDefault();
          setLightboxIndex((prev) =>
            prev === null ? 0 : (prev + 1) % visibleParts.length
          );
        } else if (e.key === 'ArrowLeft' && visibleParts.length > 1) {
          e.preventDefault();
          setLightboxIndex((prev) =>
            prev === null
              ? 0
              : (prev - 1 + visibleParts.length) % visibleParts.length
          );
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.clearTimeout(timer);
        document.body.style.overflow = previousOverflow;
        window.removeEventListener('keydown', handleKeyDown);
      };
    }, [activeLightboxItem, visibleParts.length]);

    const handleFilterChange = (filterId: GalleryFilterId) => {
      setActiveFilter(filterId);
      setLightboxIndex(null);
    };

    const handleQuoteFromCard = (part: FeaturedPartGalleryItem) => {
      setLightboxIndex(null);
      onQuotePart(part);
    };

    const lightboxModal = activeLightboxItem ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="part-lightbox-title"
        data-testid="part-gallery-lightbox"
        onClick={() => setLightboxIndex(null)}
        className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="relative w-full max-w-4xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden my-auto"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-4 px-5 sm:px-6 py-4 border-b border-slate-200">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 truncate">
                {activeLightboxItem.segmentLabel}
                <span className="mx-1.5 text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#ea580c] font-semibold">
                  {activeLightboxItem.conditionLabel}
                </span>
                <span className="mx-1.5 text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">
                  {(lightboxIndex ?? 0) + 1}/{visibleParts.length}
                </span>
              </p>
              <h3
                id="part-lightbox-title"
                className="font-display text-lg sm:text-xl font-bold text-slate-950 truncate"
              >
                {activeLightboxItem.title}
              </h3>
            </div>

            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => setLightboxIndex(null)}
              aria-label="Fechar visualização ampliada da peça"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:text-slate-950 hover:border-slate-300 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Image + Details Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-7 relative bg-slate-950 flex items-center justify-center aspect-[4/3] lg:aspect-auto">
              <ResilientImage
                src={activeLightboxItem.image}
                alt={activeLightboxItem.imageAlt}
                fallbackTitle={activeLightboxItem.title}
                loading="eager"
                className="w-full h-full object-cover"
              />

              {visibleParts.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIndex((prev) =>
                        prev === null
                          ? 0
                          : (prev - 1 + visibleParts.length) % visibleParts.length
                      )
                    }
                    aria-label="Peça anterior"
                    className="absolute left-3 top-1/2 -translate-y-1/2 min-h-[42px] min-w-[42px] rounded-full bg-slate-950/75 hover:bg-slate-950 text-white border border-white/20 inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIndex((prev) =>
                        prev === null ? 0 : (prev + 1) % visibleParts.length
                      )
                    }
                    aria-label="Próxima peça"
                    className="absolute right-3 top-1/2 -translate-y-1/2 min-h-[42px] min-w-[42px] rounded-full bg-slate-950/75 hover:bg-slate-950 text-white border border-white/20 inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-5 h-5" aria-hidden="true" />
                  </button>
                </>
              )}
            </div>

            <div className="lg:col-span-5 p-5 sm:p-6 flex flex-col justify-between gap-6 bg-white">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-500">
                    Aplicação principal
                  </p>
                  <p className="text-sm text-slate-800 leading-relaxed">
                    {activeLightboxItem.applications}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-100 space-y-1.5">
                  <p className="text-xs font-semibold text-slate-500">
                    Conferência técnica
                  </p>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {activeLightboxItem.technicalNote}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-100 flex items-start gap-2.5 text-xs text-slate-600">
                  <ShieldCheck
                    className="w-4 h-4 text-[#ea580c] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Fornecimento com Nota Fiscal (NF-e), conferência por código
                    OEM, placa ou chassi e garantia legal de 90 dias.
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={() => handleQuoteFromCard(activeLightboxItem)}
                  className="w-full min-h-[46px] px-5 py-3 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Cotar esta peça agora</span>
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>

                <a
                  href={buildDirectQuoteWhatsAppUrl(
                    `Galeria — ${activeLightboxItem.title}`
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackFunnelEvent('whatsapp_click', {
                      source: `gallery_lightbox_${activeLightboxItem.id}`,
                      channel: 'whatsapp',
                    })
                  }
                  className="w-full min-h-[44px] px-5 py-2.5 rounded-lg border border-emerald-700/25 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Tirar dúvida no WhatsApp</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    ) : null;

    return (
      <section
        id="galeria"
        aria-labelledby="parts-gallery-heading"
        data-testid="featured-parts-gallery-section"
        className="py-16 sm:py-20 lg:py-24 bg-slate-50 border-t border-slate-200/80 scroll-mt-16 sm:scroll-mt-20"
      >
        <ScrollReveal
          variant="fade-up"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8 sm:space-y-10"
        >
          {/* Section Header + Interactive Segment Filter Tabs */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <p className="text-sm font-semibold text-[#ea580c]">
                Vitrine real de bancada
              </p>
              <h2
                id="parts-gallery-heading"
                className="font-display text-3xl sm:text-4xl font-bold text-slate-950 leading-tight text-balance"
              >
                Peças mais cotadas no dia a dia da nossa equipe
              </h2>
              <p className="text-base text-slate-600 leading-relaxed">
                Confira exemplos reais dos conjuntos que mais entregamos para
                frotas, oficinas e máquinas. Clique em qualquer item para ampliar
                os detalhes ou enviar direto para o orçamento.
              </p>
            </div>

            {/* Clean Interactive Filter Segmented Control */}
            <div
              role="tablist"
              aria-label="Filtrar galeria de peças por segmento"
              className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/75 rounded-xl self-start lg:self-end"
            >
              {PART_GALLERY_FILTERS.map((filter) => {
                const isActive = activeFilter === filter.id;
                const count =
                  filter.id === 'all'
                    ? FEATURED_PARTS_GALLERY.length
                    : FEATURED_PARTS_GALLERY.filter(
                        (item) => item.segmentId === filter.id
                      ).length;

                return (
                  <button
                    key={filter.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`gallery-filter-${filter.id}`}
                    onClick={() => handleFilterChange(filter.id)}
                    className={`min-h-[38px] px-3 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-white text-slate-950 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    <span>{filter.label}</span>
                    <span className="ml-1.5 text-[11px] text-slate-400 tabular-nums">
                      ({count})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3-Column Photo Gallery Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {visibleParts.map((part, idx) => (
              <motion.article
                key={part.id}
                data-testid={`gallery-part-card-${part.id}`}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.15 }}
                transition={{
                  duration: 0.4,
                  delay: Math.min(idx * 0.06, 0.24),
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="group rounded-xl overflow-hidden bg-white border border-slate-200 hover:border-[#ea580c]/70 hover:shadow-lg transition-all duration-300 flex flex-col"
              >
                {/* Photo Frame + Fullscreen Zoom Affordance */}
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setLightboxIndex(idx)}
                    aria-label={`Ampliar foto de ${part.title}`}
                    className="block w-full h-full cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#ea580c]"
                  >
                    <ResilientImage
                      src={part.image}
                      alt={part.imageAlt}
                      fallbackTitle={part.title}
                      loading="lazy"
                      fetchPriority="low"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950/65 via-slate-950/20 to-transparent"
                    />
                    <span className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-950/80 text-white text-xs font-medium backdrop-blur-xs opacity-90 group-hover:opacity-100 group-hover:bg-[#ea580c] transition-colors">
                      <Expand className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Ampliar</span>
                    </span>
                  </button>
                </div>

                {/* Unboxed Metadata + Copy + Actions */}
                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-medium text-slate-700">
                        {part.segmentLabel}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-semibold text-[#ea580c]">
                        {part.conditionLabel}
                      </span>
                    </p>

                    <h3 className="font-display text-lg font-bold text-slate-950 leading-snug group-hover:text-[#ea580c] transition-colors">
                      {part.title}
                    </h3>

                    <p className="text-sm text-slate-600 leading-relaxed">
                      {part.technicalNote}
                    </p>

                    <p className="text-xs text-slate-500 leading-relaxed pt-1">
                      <span className="font-semibold text-slate-700">
                        Aplicações:
                      </span>{' '}
                      {part.applications}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      data-testid={`gallery-quote-btn-${part.id}`}
                      onClick={() => handleQuoteFromCard(part)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 text-sm font-semibold text-[#ea580c] hover:text-[#c2410c] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>Cotar esta peça</span>
                      <ArrowRight
                        className="w-4 h-4 shrink-0 group-hover:translate-x-0.5 transition-transform"
                        aria-hidden="true"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => setLightboxIndex(idx)}
                      className="min-h-[40px] px-2.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Ver detalhes
                    </button>
                  </div>
                </div>
              </motion.article>
            ))}
          </div>

          {/* Quiet Trust Note Below Grid */}
          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-slate-600 border-t border-slate-200/80">
            <p>
              Procura outra peça fora da vitrine? Trabalhamos com linha nacional,
              importada, diesel, agrícola e embarcações — novas e seminovas com
              Nota Fiscal (NF-e).
            </p>
            <a
              href={buildDirectQuoteWhatsAppUrl('Galeria de Peças — Outra peça')}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackFunnelEvent('whatsapp_click', {
                  source: 'gallery_footer_whatsapp',
                  channel: 'whatsapp',
                })
              }
              className="font-semibold text-emerald-700 hover:text-emerald-800 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Enviar foto da peça no WhatsApp
            </a>
          </div>
        </ScrollReveal>

        {typeof document !== 'undefined' && lightboxModal
          ? createPortal(lightboxModal, document.body)
          : lightboxModal}
      </section>
    );
  });
