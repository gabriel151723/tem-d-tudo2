import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Building2,
  Clock,
  FileCheck2,
  MapPin,
  MessageSquare,
  Phone,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import {
  VehicleIdentification,
  VEHICLE_DRAFT_KEY,
  WHATSAPP_DISPLAY,
  SECONDARY_PHONE_DISPLAY,
  buildDirectQuoteWhatsAppUrl,
} from './utils/catalogLogic';
import { dataSync } from './utils/dataSync';
import { trackFunnelEvent } from './utils/conversionAnalytics';
import { normalizeAppRoute, syncDocumentSeoMetadata } from './utils/seoRuntime';
import { getBusinessHoursStatus } from './utils/businessHours';
import { HERO_MEDIA, QUOTE_SEGMENTS, QuoteSegmentId } from './data/segments';
import { FeaturedPartGalleryItem } from './data/featuredPartsGallery';
import { INSTITUTIONAL_IDENTITY } from './data/institutional';
import { Navbar } from './components/Navbar';
import { CatalogSection, PrefilledPartRequest } from './components/CatalogSection';
import { FeaturedPartsGallerySection } from './components/FeaturedPartsGallerySection';
import { ResilientImage } from './components/ResilientImage';
import { PrivacyPolicyModal, PrivacyPolicyPage } from './components/PrivacyPolicy';
import { ScrollReveal } from './components/ScrollReveal';
import { FaqSection, SupportedBrandsStrip } from './components/BrandsAndFaqSection';
import {
  InstitutionalClientsSection,
  InstitutionalPurposeBlock,
} from './components/InstitutionalClientsSection';

const HOW_IT_WORKS_STEPS = [
  {
    number: '01',
    title: 'Informe o veículo e a peça',
    description:
      'Preencha os dados básicos do veículo ou máquina no formulário rápido ou chame nossa equipe no WhatsApp.',
  },
  {
    number: '02',
    title: 'Nossa equipe confere a aplicação',
    description:
      'Validamos referências originais, medidas e compatibilidade para evitar erro e agilizar sua reposição.',
  },
  {
    number: '03',
    title: 'Orçamento no WhatsApp e envio nacional',
    description:
      'Você recebe valores, prazo e frete direto no WhatsApp e enviamos com Nota Fiscal (NF-e) para todo o Brasil.',
  },
] as const;

const INSTITUTIONAL_PILLARS = [
  {
    icon: Building2,
    title: 'Frotas e Empresas (PJ)',
    description:
      'Atendimento ágil para compras recorrentes, pedidos com vários itens e emissão de Nota Fiscal eletrônica (NF-e).',
  },
  {
    icon: Wrench,
    title: 'Oficinas e Mecânicos',
    description:
      'Conferência técnica por modelo, motor, placa ou chassi para entregar a peça certa e reduzir o tempo de oficina parada.',
  },
  {
    icon: FileCheck2,
    title: 'Órgãos Públicos e Licitações',
    description:
      'Empresa regularizada com documentação e certidões em dia, preparada para cotações institucionais e processos licitatórios.',
  },
  {
    icon: ShieldCheck,
    title: 'Procedência e Garantia Legal',
    description:
      'Peças de procedência selecionada acompanhadas de Nota Fiscal e garantia legal de 90 dias contra defeitos de fabricação.',
  },
] as const;

const HERO_STAGGER = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.08,
    },
  },
};

const HERO_ITEM = {
  hidden: { opacity: 0, y: 14 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] as const },
  },
};

export default function App() {
  const [activeRoute, setActiveRoute] = useState<'/' | '/privacidade'>(() =>
    typeof window !== 'undefined'
      ? normalizeAppRoute(window.location.pathname)
      : '/'
  );
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selectedSegmentId, setSelectedSegmentId] =
    useState<QuoteSegmentId | null>(null);
  const [segmentPulseKey, setSegmentPulseKey] = useState(0);
  const [prefilledPartRequest, setPrefilledPartRequest] =
    useState<PrefilledPartRequest | null>(null);
  const [heroInView, setHeroInView] = useState(true);
  const [catalogInView, setCatalogInView] = useState(false);
  const [isFormFieldFocused, setIsFormFieldFocused] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [footerBusinessHours, setFooterBusinessHours] = useState(() =>
    getBusinessHoursStatus()
  );

  const [vehicleInfo, setVehicleInfo] = useState<VehicleIdentification>(() => {
    try {
      const raw = localStorage.getItem(VEHICLE_DRAFT_KEY);
      if (!raw) return { model: '', engine: '', year: '', plate: '', chassis: '' };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        localStorage.removeItem(VEHICLE_DRAFT_KEY);
        return { model: '', engine: '', year: '', plate: '', chassis: '' };
      }
      return {
        model: String(parsed?.model || '').slice(0, 160),
        engine: String(parsed?.engine || '').slice(0, 120),
        year: String(parsed?.year || '').slice(0, 40),
        plate: String(parsed?.plate || '').slice(0, 12).toUpperCase(),
        chassis: String(parsed?.chassis || '').slice(0, 40).toUpperCase(),
      };
    } catch {
      try {
        localStorage.removeItem(VEHICLE_DRAFT_KEY);
      } catch {
        // Ignore storage errors
      }
      return { model: '', engine: '', year: '', plate: '', chassis: '' };
    }
  });

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 4200);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(VEHICLE_DRAFT_KEY, JSON.stringify(vehicleInfo));
      } catch {
        // Ignore storage quota errors
      }
    }, 280);
    return () => window.clearTimeout(t);
  }, [vehicleInfo]);

  useEffect(() => {
    dataSync.init();
    const onPopState = () => {
      setActiveRoute(normalizeAppRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    syncDocumentSeoMetadata(activeRoute);
  }, [activeRoute]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setFooterBusinessHours(getBusinessHoursStatus());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Observe Hero & Quote Form visibility to show/hide Mobile Sticky Conversion Bar cleanly
  useEffect(() => {
    if (activeRoute !== '/' || typeof window === 'undefined') return;
    const heroEl = document.getElementById('inicio');
    const catalogEl = document.getElementById('catalogo');
    if (!heroEl || !catalogEl || typeof IntersectionObserver === 'undefined') return;

    const heroObserver = new IntersectionObserver(
      (entries) => {
        setHeroInView(entries[0]?.isIntersecting ?? false);
      },
      { threshold: 0.05 }
    );

    const catalogObserver = new IntersectionObserver(
      (entries) => {
        setCatalogInView(entries[0]?.isIntersecting ?? false);
      },
      { threshold: 0.08 }
    );

    heroObserver.observe(heroEl);
    catalogObserver.observe(catalogEl);

    return () => {
      heroObserver.disconnect();
      catalogObserver.disconnect();
    };
  }, [activeRoute]);

  // Hide mobile sticky bar while user is typing in any input/select/textarea
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isEditable = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };
    const handleFocusIn = (e: FocusEvent) => {
      if (isEditable(e.target)) setIsFormFieldFocused(true);
    };
    const handleFocusOut = () => {
      window.setTimeout(() => {
        setIsFormFieldFocused(isEditable(document.activeElement));
      }, 60);
    };
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  const showMobileStickyBar = !heroInView && !catalogInView && !isFormFieldFocused;

  // Show 'Voltar ao topo' button only after scrolling more than 500px
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId = 0;

    const checkScrollOffset = () => {
      rafId = 0;
      const y = window.scrollY || window.pageYOffset || 0;
      setShowBackToTop(y > 500);
    };

    const handleScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(checkScrollOffset);
    };

    checkScrollOffset();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [activeRoute]);

  const handleScrollToTop = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const scrollToQuoteForm = useCallback((focusFieldId?: string) => {
    const section = document.getElementById('catalogo');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    window.setTimeout(() => {
      const target =
        (focusFieldId && document.getElementById(focusFieldId)) ||
        document.getElementById('section-customer');
      target?.focus({ preventScroll: true });
    }, 350);
  }, []);

  const handleSelectSegmentCard = useCallback(
    (segmentId: QuoteSegmentId, segmentTitle: string) => {
      setSelectedSegmentId(segmentId);
      setSegmentPulseKey((prev) => prev + 1);
      trackFunnelEvent('quote_cta_click', {
        source: `segment_card_${segmentId}`,
        channel: 'navigation',
        segment: segmentTitle,
      });
      scrollToQuoteForm('section-vehicle-model');
    },
    [scrollToQuoteForm]
  );

  const handleSelectBrand = useCallback(
    (brand: string, segmentId: QuoteSegmentId) => {
      setSelectedSegmentId(segmentId);
      setSegmentPulseKey((prev) => prev + 1);
      setVehicleInfo((prev) => ({
        ...prev,
        model: prev.model.trim() ? prev.model : `${brand} `,
      }));
      trackFunnelEvent('quote_cta_click', {
        source: `brand_strip_${brand.toLowerCase().replace(/\s+/g, '_')}`,
        channel: 'navigation',
        segment: brand,
      });
      scrollToQuoteForm('section-vehicle-model');
    },
    [scrollToQuoteForm]
  );

  const handleSelectGalleryPart = useCallback(
    (part: FeaturedPartGalleryItem) => {
      setSelectedSegmentId(part.segmentId);
      setSegmentPulseKey((prev) => prev + 1);
      setPrefilledPartRequest({
        token: Date.now(),
        description: part.quoteDescription,
        itemType: part.quoteItemType,
      });
      trackFunnelEvent('quote_cta_click', {
        source: `parts_gallery_${part.id}`,
        channel: 'navigation',
        segment: part.segmentLabel,
      });
      showToast(`Peça adicionada ao orçamento: ${part.title}`);
      scrollToQuoteForm('section-vehicle-model');
    },
    [scrollToQuoteForm, showToast]
  );

  const handleOpenPrivacyModal = useCallback(() => {
    setIsPrivacyOpen(true);
  }, []);

  const handleNavigateToPrivacyPage = useCallback(() => {
    setIsPrivacyOpen(false);
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/privacidade');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setActiveRoute('/privacidade');
  }, []);

  const handleNavigateHome = useCallback((scrollToQuote = false) => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', scrollToQuote ? '/#catalogo' : '/');
    }
    setActiveRoute('/');
    if (scrollToQuote) {
      window.setTimeout(() => {
        const section = document.getElementById('catalogo');
        section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } else if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  if (activeRoute === '/privacidade') {
    return <PrivacyPolicyPage onNavigateHome={handleNavigateHome} />;
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
        <a
          href="#catalogo"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-slate-950 focus:text-white text-sm font-medium"
        >
          Pular para o formulário de orçamento
        </a>

        {/* Clean Top Navigation */}
        <Navbar onOpenQuote={() => scrollToQuoteForm('section-customer')} />

        <main className="flex-1">
          {/* 1. HERO */}
          <section
            id="inicio"
            className="relative bg-slate-950 text-white overflow-hidden"
          >
            {/* Full-bleed Industrial Photography with Subtle Breathing Motion */}
            <div className="absolute inset-0">
              <motion.div
                className="w-full h-full will-change-transform"
                initial={{ scale: 1 }}
                animate={{ scale: [1, 1.045, 1] }}
                transition={{ duration: 24, repeat: Infinity, ease: 'easeInOut' }}
              >
                <ResilientImage
                  src={HERO_MEDIA.image}
                  alt={HERO_MEDIA.alt}
                  fallbackTitle={HERO_MEDIA.fallbackTitle}
                  loading="eager"
                  fetchPriority="high"
                  className="w-full h-full object-cover object-center sm:object-right"
                />
              </motion.div>
              <div
                className="absolute inset-0 bg-gradient-to-r from-slate-950/95 via-slate-950/82 to-slate-950/40"
                aria-hidden="true"
              />
              <div
                className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-slate-950/30 sm:hidden"
                aria-hidden="true"
              />
            </div>

            <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16 lg:pt-20 pb-10 sm:pb-12">
              <motion.div
                variants={HERO_STAGGER}
                initial="hidden"
                animate="visible"
                className="max-w-2xl space-y-5"
              >
                <motion.p
                  variants={HERO_ITEM}
                  className="inline-flex flex-wrap items-center gap-y-1 text-sm font-semibold text-orange-400"
                >
                  <span
                    aria-hidden="true"
                    className="hero-eyebrow-dot mr-2 inline-block w-2 h-2 rounded-full bg-orange-400 shrink-0"
                  />
                  <span>TEM DE TUDO Auto Peças e Serviços</span>
                  <span className="mx-2 text-slate-500" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-white">Peças Novas &amp; Seminovas</span>
                </motion.p>

                <motion.h1
                  variants={HERO_ITEM}
                  className="font-display text-[2.05rem] sm:text-5xl lg:text-[3.35rem] font-bold text-white leading-[1.08] text-balance"
                >
                  Peças para Linha Pesada, Máquinas e Mangueiras Hidráulicas Sob Medida
                </motion.h1>

                <motion.p
                  variants={HERO_ITEM}
                  className="text-base sm:text-lg text-slate-200 max-w-xl leading-relaxed"
                >
                  Atendimento para linha nacional, diesel, importados e motores
                  estacionários — com conferência técnica, retorno direto no
                  WhatsApp e entrega para todo o Brasil.
                </motion.p>

                {/* High-Impact Value Highlight: Peças Novas & Seminovas */}
                <motion.div
                  variants={HERO_ITEM}
                  data-testid="hero-parts-condition-highlight"
                  className="hero-info-card relative overflow-hidden max-w-xl rounded-xl bg-slate-900/80 border border-orange-500/35 backdrop-blur-sm grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/10 transition-colors duration-300"
                >
                  {/* Subtle periodic warm sheen sweep */}
                  <span
                    aria-hidden="true"
                    className="hero-info-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-orange-200/15 to-transparent"
                  />
                  {INSTITUTIONAL_IDENTITY.partsOfferings.map((offering) => (
                    <div
                      key={offering.id}
                      className="group/offering relative z-10 px-4 py-3 space-y-1 transition-colors duration-300 hover:bg-white/[0.04]"
                    >
                      <p className="font-display text-sm font-bold text-white tracking-tight flex items-baseline gap-2">
                        <span className="text-orange-400 group-hover/offering:text-orange-300 tabular-nums text-xs font-semibold transition-colors">
                          {offering.code}
                        </span>
                        <span className="group-hover/offering:text-orange-50 transition-colors">
                          {offering.title}
                        </span>
                      </p>
                      <p className="text-xs text-slate-300 leading-snug">
                        {offering.heroCaption}
                      </p>
                    </div>
                  ))}
                </motion.div>

                <motion.div
                  variants={HERO_ITEM}
                  className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
                >
                  <motion.a
                    href="#catalogo"
                    whileTap={{ scale: 0.98 }}
                    onClick={(e) => {
                      e.preventDefault();
                      trackFunnelEvent('quote_cta_click', {
                        source: 'hero_primary',
                        channel: 'navigation',
                      });
                      scrollToQuoteForm('section-customer');
                    }}
                    className="group min-h-[50px] px-6 py-3.5 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] text-white text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <span>Pedir Orçamento Agora</span>
                    <ArrowUpRight
                      className="w-4 h-4 shrink-0 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"
                      aria-hidden="true"
                    />
                  </motion.a>

                  <motion.a
                    href={buildDirectQuoteWhatsAppUrl('Hero Principal')}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="hero-whatsapp-cta"
                    whileTap={{ scale: 0.98 }}
                    onClick={() =>
                      trackFunnelEvent('whatsapp_click', {
                        source: 'hero_whatsapp',
                        channel: 'whatsapp',
                      })
                    }
                    className="min-h-[50px] px-6 py-3.5 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Falar no WhatsApp</span>
                  </motion.a>
                </motion.div>
              </motion.div>

              {/* Clean Credibility Bar with subtle sequential highlight wave */}
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.35 }}
                className="mt-10 sm:mt-16 pt-6 border-t border-white/15 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-x-5 gap-y-2.5 text-xs sm:text-sm text-slate-200"
              >
                <span className="hero-credibility-item hero-credibility-delay-0 inline-flex items-center gap-2 transition-colors hover:text-white">
                  <span
                    aria-hidden="true"
                    className="hero-credibility-dot hero-credibility-delay-0 w-1.5 h-1.5 rounded-full bg-orange-400/50 shrink-0"
                  />
                  <span>Salvador/BA</span>
                </span>
                <span className="hidden sm:inline text-slate-600" aria-hidden="true">·</span>
                <span className="hero-credibility-item hero-credibility-delay-1 inline-flex items-center gap-2 transition-colors hover:text-white">
                  <span
                    aria-hidden="true"
                    className="hero-credibility-dot hero-credibility-delay-1 w-1.5 h-1.5 rounded-full bg-orange-400/50 shrink-0"
                  />
                  <span>Envio para todo o Brasil</span>
                </span>
                <span className="hidden sm:inline text-slate-600" aria-hidden="true">·</span>
                <span className="hero-credibility-item hero-credibility-delay-2 inline-flex items-center gap-2 transition-colors hover:text-white">
                  <span
                    aria-hidden="true"
                    className="hero-credibility-dot hero-credibility-delay-2 w-1.5 h-1.5 rounded-full bg-orange-400/50 shrink-0"
                  />
                  <span>Nota Fiscal (NF-e)</span>
                </span>
                <span className="hidden sm:inline text-slate-600" aria-hidden="true">·</span>
                <span className="hero-credibility-item hero-credibility-delay-3 inline-flex items-center gap-2 transition-colors hover:text-white">
                  <span
                    aria-hidden="true"
                    className="hero-credibility-dot hero-credibility-delay-3 w-1.5 h-1.5 rounded-full bg-orange-400/50 shrink-0"
                  />
                  <span>Frotas, Oficinas e Órgãos Públicos</span>
                </span>
              </motion.div>
            </div>
          </section>

          {/* 2. SEGMENTOS ATENDIDOS */}
          <section
            id="segmentos"
            aria-labelledby="segments-heading"
            className="py-16 sm:py-20 lg:py-24 bg-white scroll-mt-16 sm:scroll-mt-20"
          >
            <ScrollReveal
              variant="fade-up"
              className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10 sm:space-y-12"
            >
              <div className="max-w-2xl space-y-3">
                <p className="text-sm font-semibold text-[#ea580c]">
                  Segmentos atendidos
                </p>
                <h2
                  id="segments-heading"
                  className="font-display text-3xl sm:text-4xl font-bold text-slate-950 leading-tight text-balance"
                >
                  Escolha a linha do seu veículo ou equipamento
                </h2>
                <p className="text-base text-slate-600 leading-relaxed">
                  Clique em qualquer segmento abaixo para ir direto ao formulário
                  já preparado para a sua cotação.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                {QUOTE_SEGMENTS.map((segment, idx) => {
                  const isSelected = selectedSegmentId === segment.id;
                  return (
                    <motion.button
                      key={segment.id}
                      type="button"
                      data-testid={`segment-card-${segment.id}`}
                      initial={{ opacity: 0, y: 18, scale: 0.97 }}
                      whileInView={{ opacity: 1, y: 0, scale: [0.97, 1.022, 1] }}
                      viewport={{ once: true, amount: 0.25 }}
                      transition={{
                        duration: 0.65,
                        delay: idx * 0.09,
                        times: [0, 0.62, 1],
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      whileHover={{
                        y: -6,
                        transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
                      }}
                      whileTap={{ scale: 0.985 }}
                      onClick={() => handleSelectSegmentCard(segment.id, segment.title)}
                      className={`group relative text-left rounded-xl overflow-hidden bg-white border transition-[box-shadow,border-color] duration-300 ease-out flex flex-col cursor-pointer will-change-transform focus-visible:outline-2 focus-visible:outline-[#ea580c] ${
                        isSelected
                          ? 'border-[#ea580c] ring-2 ring-[#ea580c]/20 shadow-[0_14px_30px_-10px_rgba(234,88,12,0.24)] hover:shadow-[0_20px_38px_-12px_rgba(234,88,12,0.3)]'
                          : 'border-slate-200 shadow-xs hover:border-[#ea580c] hover:shadow-[0_18px_36px_-12px_rgba(15,23,42,0.2),0_8px_18px_-8px_rgba(234,88,12,0.18)]'
                      }`}
                    >
                      {/* One-time subtle border glow pulse when scrolled into view */}
                      <motion.span
                        aria-hidden="true"
                        initial={{ opacity: 0 }}
                        whileInView={{ opacity: [0, 0.9, 0] }}
                        viewport={{ once: true, amount: 0.25 }}
                        transition={{
                          duration: 0.95,
                          delay: idx * 0.09 + 0.16,
                          ease: 'easeInOut',
                        }}
                        className="pointer-events-none absolute inset-0 z-20 rounded-xl ring-2 ring-inset ring-[#ea580c]/55 shadow-[inset_0_0_24px_rgba(234,88,12,0.16)]"
                      />
                      {/* One-time subtle light sheen sweep across the card */}
                      <motion.span
                        aria-hidden="true"
                        initial={{ x: '-140%', opacity: 0 }}
                        whileInView={{ x: ['-140%', '320%'], opacity: [0, 0.85, 0] }}
                        viewport={{ once: true, amount: 0.25 }}
                        transition={{
                          duration: 0.95,
                          delay: idx * 0.09 + 0.2,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        className="pointer-events-none absolute inset-y-0 left-0 z-20 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/55 to-transparent"
                      />

                      <div className="aspect-[4/3] w-full overflow-hidden bg-slate-900">
                        <ResilientImage
                          src={segment.image}
                          alt={segment.imageAlt}
                          fallbackTitle={segment.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                      </div>
                      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                        <div className="space-y-2">
                          <h3 className="font-display text-lg font-bold text-slate-950 group-hover:text-[#ea580c] transition-colors">
                            {segment.title}
                          </h3>
                          <p className="text-sm text-slate-600 leading-relaxed">
                            {segment.description}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#ea580c]">
                          <span>Cotar neste segmento</span>
                          <ArrowRight
                            className="w-4 h-4 group-hover:translate-x-1 transition-transform"
                            aria-hidden="true"
                          />
                        </span>
                      </div>
                    </motion.button>
                  );
                })}
              </div>

              {/* Montadoras e Linhas Atendidas */}
              <SupportedBrandsStrip onSelectBrand={handleSelectBrand} />
            </ScrollReveal>
          </section>

          {/* 2B. GALERIA VISUAL — PEÇAS MAIS COTADAS */}
          <FeaturedPartsGallerySection onQuotePart={handleSelectGalleryPart} />

          {/* 3. COMO FUNCIONA */}
          <section
            id="como-funciona"
            aria-labelledby="how-it-works-heading"
            className="py-16 sm:py-20 bg-slate-100/80 border-y border-slate-200 scroll-mt-16 sm:scroll-mt-20"
          >
            <ScrollReveal
              variant="fade-up"
              className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10"
            >
              <div className="max-w-2xl space-y-2.5">
                <p className="text-sm font-semibold text-[#ea580c]">
                  Como funciona
                </p>
                <h2
                  id="how-it-works-heading"
                  className="font-display text-3xl sm:text-4xl font-bold text-slate-950 leading-tight text-balance"
                >
                  Da solicitação à entrega, sem burocracia
                </h2>
              </div>

              <div className="relative">
                {/* Animated Horizontal Connector Line on Desktop */}
                <div
                  aria-hidden="true"
                  className="hidden md:block absolute top-10 left-[16%] right-[16%] h-px bg-slate-200 overflow-hidden pointer-events-none"
                >
                  <motion.div
                    initial={{ scaleX: 0 }}
                    whileInView={{ scaleX: 1 }}
                    viewport={{ once: true, amount: 0.4 }}
                    transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
                    className="h-full w-full bg-gradient-to-r from-[#ea580c] via-orange-400 to-[#ea580c] origin-left"
                  />
                </div>

                <ol className="relative z-10 grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
                  {HOW_IT_WORKS_STEPS.map((step, idx) => (
                    <motion.li
                      key={step.number}
                      initial={{ opacity: 0, y: 18 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true, amount: 0.2 }}
                      transition={{ duration: 0.4, delay: idx * 0.1 }}
                      className="rounded-xl bg-white border border-slate-200 p-6 space-y-3 shadow-xs hover:border-orange-300/80 hover:shadow-md hover:-translate-y-0.5 transition-all duration-300"
                    >
                      <span className="inline-flex items-center justify-center font-display text-2xl font-extrabold text-[#ea580c] tabular-nums">
                        {step.number}
                      </span>
                      <h3 className="font-display text-xl font-bold text-slate-950">
                        {step.title}
                      </h3>
                      <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                        {step.description}
                      </p>
                    </motion.li>
                  ))}
                </ol>
              </div>
            </ScrollReveal>
          </section>

          {/* 4. FORMULÁRIO DE ORÇAMENTO RÁPIDO (MULTI-VEÍCULO) */}
          <CatalogSection
            onToast={showToast}
            selectedSegmentId={selectedSegmentId}
            onSelectSegment={setSelectedSegmentId}
            vehicleInfo={vehicleInfo}
            onUpdateVehicleInfo={setVehicleInfo}
            onOpenPrivacyPolicy={handleOpenPrivacyModal}
            segmentPulseKey={segmentPulseKey}
            prefilledPartRequest={prefilledPartRequest}
          />

          {/* 5. CONFIANÇA, EMPRESAS & LICITAÇÕES PÚBLICAS */}
          <section
            id="empresas"
            aria-labelledby="trust-section-heading"
            className="py-16 sm:py-20 lg:py-24 bg-slate-900 text-slate-100 scroll-mt-16 sm:scroll-mt-20"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10 sm:space-y-12">
              <ScrollReveal variant="fade-up" className="space-y-10 sm:space-y-12">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                  <div className="max-w-2xl space-y-3">
                    <p className="text-sm font-semibold text-orange-400">
                      Empresas, frotas e órgãos públicos
                    </p>
                    <h2
                      id="trust-section-heading"
                      className="font-display text-3xl sm:text-4xl font-bold text-white leading-tight text-balance"
                    >
                      Estrutura comercial pronta para frotas, oficinas e licitações
                    </h2>
                    <p className="text-base text-slate-300 leading-relaxed">
                      De Salvador/BA para todo o Brasil, fornecemos com Nota Fiscal
                      (NF-e), documentação e certidões em dia e garantia legal de 90
                      dias em todas as peças.
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
                    <a
                      href="#catalogo"
                      onClick={(e) => {
                        e.preventDefault();
                        trackFunnelEvent('quote_cta_click', {
                          source: 'b2b_section_primary',
                          channel: 'navigation',
                        });
                        scrollToQuoteForm('section-customer');
                      }}
                      className="group min-h-[46px] px-5 py-3 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <span>Pedir Orçamento</span>
                      <ArrowUpRight
                        className="w-4 h-4 shrink-0 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"
                        aria-hidden="true"
                      />
                    </a>

                    <a
                      href={buildDirectQuoteWhatsAppUrl('Empresas e Licitações')}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="b2b-whatsapp-cta"
                      onClick={() =>
                        trackFunnelEvent('whatsapp_click', {
                          source: 'b2b_section_whatsapp',
                          channel: 'whatsapp',
                        })
                      }
                      className="min-h-[46px] px-5 py-3 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Falar no WhatsApp</span>
                    </a>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 lg:gap-6">
                  {INSTITUTIONAL_PILLARS.map((pillar, idx) => {
                    const Icon = pillar.icon;
                    return (
                      <motion.article
                        key={pillar.title}
                        initial={{ opacity: 0, y: 16 }}
                        whileInView={{ opacity: 1, y: 0 }}
                        viewport={{ once: true, amount: 0.2 }}
                        transition={{ duration: 0.4, delay: idx * 0.07 }}
                        className="rounded-xl bg-slate-800/70 border border-slate-700/80 p-6 flex items-start gap-4 hover:border-orange-500/45 hover:bg-slate-800/90 hover:-translate-y-0.5 transition-all duration-300"
                      >
                        <div className="w-11 h-11 rounded-lg bg-slate-900 border border-slate-700 flex items-center justify-center text-orange-400 shrink-0">
                          <Icon className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <div className="space-y-1.5">
                          <h3 className="font-display text-lg font-bold text-white">
                            {pillar.title}
                          </h3>
                          <p className="text-sm text-slate-300 leading-relaxed">
                            {pillar.description}
                          </p>
                        </div>
                      </motion.article>
                    );
                  })}
                </div>
              </ScrollReveal>

              {/* Missão, Visão, Valores & Peças Novas/Seminovas */}
              <InstitutionalPurposeBlock />
            </div>
          </section>

          {/* 6. PRINCIPAIS CLIENTES — VITRINE DE AUTORIDADE */}
          <InstitutionalClientsSection
            onOpenQuote={() => scrollToQuoteForm('section-customer')}
          />

          {/* 7. PERGUNTAS FREQUENTES (FAQ) */}
          <FaqSection onOpenQuote={() => scrollToQuoteForm('section-customer')} />
        </main>

        {/* 8. RODAPÉ LIMPO */}
        <footer className="bg-slate-950 text-slate-300 border-t border-slate-800 py-12 pb-24 md:pb-12">
          <ScrollReveal variant="fade-up" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pb-8 border-b border-slate-800/90">
              <div className="space-y-2.5">
                <a
                  href="#inicio"
                  className="font-display text-lg font-extrabold tracking-tight text-white"
                >
                  TEM DE TUDO
                </a>
                <p className="text-xs font-medium text-slate-400">
                  TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA
                </p>
                <p className="text-sm text-slate-300 flex items-center gap-2 pt-1">
                  <MapPin className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
                  <span>Salvador/BA · Envio para todo o Brasil</span>
                </p>
              </div>

              <div className="space-y-2.5">
                <h2 className="font-display text-sm font-semibold text-white">
                  Atendimento e Orçamentos
                </h2>
                <a
                  href={buildDirectQuoteWhatsAppUrl('Rodapé do Site')}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackFunnelEvent('whatsapp_click', {
                      source: 'footer_whatsapp',
                      channel: 'whatsapp',
                    })
                  }
                  className="flex items-center gap-2 text-sm text-emerald-400 hover:text-emerald-300 font-mono transition-colors"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>WhatsApp: {WHATSAPP_DISPLAY}</span>
                </a>
                <a
                  href="tel:+557189521165"
                  className="flex items-center gap-2 text-sm text-slate-300 hover:text-white font-mono transition-colors"
                >
                  <Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Telefone: {SECONDARY_PHONE_DISPLAY}</span>
                </a>
              </div>

              <div className="space-y-2.5">
                <h2 className="font-display text-sm font-semibold text-white">
                  Horário de Atendimento
                </h2>
                <p className="text-sm text-slate-300 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
                  <span>{footerBusinessHours.scheduleSummary}</span>
                </p>
                <p
                  className={`text-xs font-medium ${
                    footerBusinessHours.isOpen ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {footerBusinessHours.label}
                </p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Fornecimento com Nota Fiscal (NF-e) para frotas, oficinas,
                  empresas e órgãos públicos em todo o Brasil.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
              <span>
                © {new Date().getFullYear()} TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA
              </span>
              <a
                href="/privacidade"
                data-testid="footer-privacy-route-link"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavigateToPrivacyPage();
                }}
                className="text-slate-300 hover:text-white underline underline-offset-4 transition-colors"
              >
                Política de Privacidade
              </a>
            </div>
          </ScrollReveal>
        </footer>

        {/* Mobile Sticky Conversion Bar (appears after Hero, hides automatically on #catalogo) */}
        <AnimatePresence>
          {showMobileStickyBar && (
            <motion.div
              key="mobile-sticky-bar"
              data-testid="mobile-sticky-bar"
              initial={{ y: 76, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 76, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-slate-950/95 backdrop-blur-md border-t border-white/15 px-3 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-2xl"
            >
              <div className="grid grid-cols-2 gap-2.5 max-w-md mx-auto">
                <a
                  href="#catalogo"
                  data-testid="mobile-sticky-quote-btn"
                  onClick={(e) => {
                    e.preventDefault();
                    trackFunnelEvent('quote_cta_click', {
                      source: 'mobile_sticky_bar',
                      channel: 'navigation',
                    });
                    scrollToQuoteForm('section-customer');
                  }}
                  className="min-h-[42px] px-3 py-2 rounded-lg bg-[#ea580c] active:bg-[#c2410c] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <span>Pedir Orçamento</span>
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </a>

                <a
                  href={buildDirectQuoteWhatsAppUrl('Barra Fixa Mobile')}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="mobile-sticky-whatsapp-btn"
                  onClick={() =>
                    trackFunnelEvent('whatsapp_click', {
                      source: 'mobile_sticky_bar_whatsapp',
                      channel: 'whatsapp',
                    })
                  }
                  className="group min-h-[42px] px-3 py-2 rounded-lg bg-[#15803d] active:bg-[#166534] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <span
                    className="relative inline-flex items-center justify-center w-4 h-4 shrink-0"
                    aria-hidden="true"
                  >
                    <span className="whatsapp-ring-pulse pointer-events-none absolute inset-0 rounded-full bg-emerald-200/55" />
                    <MessageSquare className="whatsapp-icon-pulse relative z-10 w-3.5 h-3.5 shrink-0" />
                  </span>
                  <span>WhatsApp</span>
                </a>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating WhatsApp Quick-Action Button on Desktop */}
        <motion.a
          href={buildDirectQuoteWhatsAppUrl('Botão Flutuante Desktop')}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="floating-whatsapp-button"
          aria-label={`Falar com a equipe pelo WhatsApp (${WHATSAPP_DISPLAY})`}
          title={`Falar no WhatsApp · ${WHATSAPP_DISPLAY}`}
          initial={{ opacity: 0, y: 16, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.97 }}
          onClick={() =>
            trackFunnelEvent('whatsapp_click', {
              source: 'floating_whatsapp_desktop',
              channel: 'whatsapp',
            })
          }
          className="group fixed bottom-6 right-6 z-40 hidden md:inline-flex items-center gap-2.5 px-4 py-3 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white border border-emerald-400/25 shadow-lg shadow-emerald-950/20 hover:shadow-xl hover:shadow-emerald-950/25 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803d]"
        >
          <span
            className="relative inline-flex items-center justify-center w-5 h-5 shrink-0"
            aria-hidden="true"
          >
            <span className="whatsapp-ring-pulse pointer-events-none absolute inset-0 rounded-full bg-emerald-200/60" />
            <MessageSquare className="whatsapp-icon-pulse relative z-10 w-[18px] h-[18px] shrink-0" />
          </span>
          <span>WhatsApp</span>
        </motion.a>

        {/* Floating 'Voltar ao topo' Button (visible only when scrollY > 500px) */}
        <AnimatePresence>
          {showBackToTop && (
            <motion.button
              key="back-to-top-button"
              type="button"
              data-testid="back-to-top-button"
              aria-label="Voltar ao topo"
              title="Voltar ao topo"
              initial={{ opacity: 0, y: 18, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.92 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.96 }}
              onClick={handleScrollToTop}
              className={`fixed right-4 sm:right-6 z-40 inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900/95 hover:bg-[#ea580c] text-white border border-slate-700/80 hover:border-[#ea580c] shadow-lg backdrop-blur-sm text-xs sm:text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ea580c] ${
                showMobileStickyBar ? 'bottom-[74px] md:bottom-[82px]' : 'bottom-5 md:bottom-[82px]'
              }`}
            >
              <ArrowUp className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Voltar ao topo</span>
            </motion.button>
          )}
        </AnimatePresence>

        {/* Accessible LGPD Privacy Policy Modal */}
        <PrivacyPolicyModal
          isOpen={isPrivacyOpen}
          onClose={() => setIsPrivacyOpen(false)}
          onOpenFullPage={handleNavigateToPrivacyPage}
        />

        {/* Toast Notification */}
        {toastMessage && (
          <div
            id="toast"
            role="status"
            aria-live="polite"
            className="fixed bottom-20 md:bottom-5 left-1/2 -translate-x-1/2 z-50 w-[calc(100vw-2rem)] sm:w-auto max-w-md px-5 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm font-medium text-center shadow-xl"
          >
            {toastMessage}
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
