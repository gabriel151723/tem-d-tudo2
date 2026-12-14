import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  ChevronDown,
  LayoutGrid,
  MessageSquare,
  Search,
  X,
} from 'lucide-react';
import { QuoteSegmentId } from '../data/segments';
import {
  BRAND_CATEGORY_FILTERS,
  BrandCategoryId,
  SUPPORTED_BRANDS,
  SupportedBrandItem,
} from '../data/brands';
import { buildDirectQuoteWhatsAppUrl } from '../utils/catalogLogic';
import { trackFunnelEvent } from '../utils/conversionAnalytics';
import { ResilientImage } from './ResilientImage';
import { ScrollReveal } from './ScrollReveal';

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: 'linhas-atendidas',
    question: 'Quais linhas de veículos e equipamentos a TEM DE TUDO atende?',
    answer:
      'Atendemos linha pesada e diesel (caminhões e ônibus), linha amarela e máquinas agrícolas (tratores, escavadeiras, guindastes e motoniveladoras), mangueiras hidráulicas de alta pressão prensadas sob medida (2SN/4SH), utilitários, pick-ups, linha leve multimarcas, motores estacionários e embarcações.',
  },
  {
    id: 'informacoes-orcamento',
    question: 'Quais informações devo enviar para solicitar um orçamento técnico?',
    answer:
      'Informe seu nome ou empresa, WhatsApp com DDD, marca/modelo, motor e ano do veículo ou máquina, além da descrição da peça (ou código original OEM). Placa e chassi são opcionais e ajudam nossa equipe na conferência exata da aplicação.',
  },
  {
    id: 'nota-fiscal-garantia',
    question: 'As peças possuem Nota Fiscal (NF-e) e garantia legal?',
    answer:
      'Sim. Todas as peças comercializadas acompanham Nota Fiscal eletrônica (NF-e) e contam com garantia legal mínima de 90 dias contra defeitos de fabricação, conforme o art. 26, inciso II do Código de Defesa do Consumidor (Lei nº 8.078/1990).',
  },
  {
    id: 'novas-e-seminovas',
    question: 'Vocês trabalham com peças novas e seminovas? Qual a diferença?',
    answer:
      'Sim. Oferecemos peças novas (originais e de reposição de primeira linha) e também peças seminovas genuínas, inspecionadas tecnicamente, ideais para reduzir custos ou atender veículos e máquinas com itens fora de linha — sempre com procedência e nota fiscal.',
  },
  {
    id: 'envio-nacional-prazo',
    question: 'Vocês enviam para outros estados? Como recebo o retorno?',
    answer:
      'Nossa base fica em Salvador/BA e despachamos via transportadoras e Correios para todo o Brasil. Assim que você envia o pedido pelo site, nossa equipe confere a compatibilidade e retorna diretamente no seu WhatsApp com valores, prazo e opções de frete.',
  },
  {
    id: 'multi-veiculo-orgaos-publicos',
    question:
      'Posso cotar vários veículos de uma vez ou atender órgãos públicos e licitações?',
    answer:
      'Sim. No próprio formulário do site você pode clicar em "Adicionar outro veículo" para enviar toda a frota de uma só vez, recebendo 1 orçamento organizado por veículo. Para empresas e órgãos públicos, somos regularizados com documentação e certidões em dia.',
  },
] as const;

interface SupportedBrandsStripProps {
  onSelectBrand: (brand: string, segmentId: QuoteSegmentId) => void;
}

export const SupportedBrandsStrip: React.FC<SupportedBrandsStripProps> = React.memo(
  ({ onSelectBrand }) => {
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [activeCategory, setActiveCategory] = useState<BrandCategoryId>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [highlightedBrandId, setHighlightedBrandId] = useState<string | null>(null);

    useEffect(() => {
      if (!isModalOpen) return;
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setIsModalOpen(false);
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => {
        document.body.style.overflow = previousOverflow;
        window.removeEventListener('keydown', handleKeyDown);
      };
    }, [isModalOpen]);

    const featuredBrands = useMemo(
      () => SUPPORTED_BRANDS.filter((brand) => brand.featured),
      []
    );

    const secondaryMarqueeBrands = useMemo(
      () => SUPPORTED_BRANDS.filter((brand) => !brand.featured),
      []
    );

    const filteredBrands = useMemo(() => {
      const normalized = searchQuery.trim().toLowerCase();
      return SUPPORTED_BRANDS.filter((brand) => {
        if (activeCategory !== 'all' && brand.category !== activeCategory) {
          return false;
        }
        if (!normalized) return true;
        return (
          brand.name.toLowerCase().includes(normalized) ||
          brand.summary.toLowerCase().includes(normalized)
        );
      });
    }, [activeCategory, searchQuery]);

    const handleOpenAllBrandsModal = (brand?: SupportedBrandItem) => {
      if (brand) {
        setHighlightedBrandId(brand.id);
        setActiveCategory('all');
        setSearchQuery('');
      } else {
        setHighlightedBrandId(null);
      }
      setIsModalOpen(true);
    };

    const handleQuoteBrandFromModal = (brand: SupportedBrandItem) => {
      setIsModalOpen(false);
      onSelectBrand(brand.name, brand.segmentId);
    };

    const brandsModalContent = (
      <AnimatePresence>
        {isModalOpen && (
          <motion.div
            key="all-brands-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setIsModalOpen(false)}
            className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="all-brands-modal-title"
              data-testid="all-brands-modal"
              initial={{ opacity: 0, y: 16, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-5xl max-h-[88vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
            >
                {/* Modal Header */}
                <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[#ea580c]">
                      Montadoras e linhas atendidas
                    </p>
                    <h3
                      id="all-brands-modal-title"
                      className="font-display text-xl sm:text-2xl font-bold text-slate-950 leading-tight"
                    >
                      Todas as {SUPPORTED_BRANDS.length} marcas com que trabalhamos
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-600">
                      Clique em qualquer marca para iniciar o orçamento já com o veículo selecionado.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Fechar janela de marcas"
                    onClick={() => setIsModalOpen(false)}
                    className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 text-slate-600 hover:text-slate-950 hover:border-slate-300 inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-5 h-5" aria-hidden="true" />
                  </button>
                </div>

                {/* Filter + Search Toolbar */}
                <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
                  <div
                    role="group"
                    aria-label="Filtrar marcas por linha"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {BRAND_CATEGORY_FILTERS.map((tab) => {
                      const isActive = activeCategory === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => setActiveCategory(tab.id)}
                          className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                            isActive
                              ? 'bg-slate-900 text-white'
                              : 'bg-white border border-slate-200 text-slate-700 hover:border-[#ea580c] hover:text-[#ea580c]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="relative w-full lg:w-64">
                    <Search
                      className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar marca (ex.: Scania, CAT...)"
                      aria-label="Buscar marca atendida"
                      className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Modal Body: Grid of all 23 Brand Cards */}
                <div className="p-5 sm:p-6 overflow-y-auto flex-1">
                  {filteredBrands.length === 0 ? (
                    <div className="py-12 text-center space-y-2">
                      <p className="text-sm font-medium text-slate-700">
                        Nenhuma marca encontrada para "{searchQuery}".
                      </p>
                      <p className="text-xs text-slate-500">
                        Atendemos também outras marcas sob demanda — solicite diretamente no formulário ou WhatsApp.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
                      {filteredBrands.map((brand) => {
                        const isHighlighted = highlightedBrandId === brand.id;
                        return (
                          <button
                            key={brand.id}
                            type="button"
                            data-testid={`brand-modal-card-${brand.id}`}
                            onClick={() => handleQuoteBrandFromModal(brand)}
                            className={`group rounded-xl bg-white border p-3.5 flex flex-col justify-between gap-2.5 text-left transition-all duration-200 cursor-pointer hover:border-[#ea580c] hover:shadow-md ${
                              isHighlighted
                                ? 'border-[#ea580c] ring-2 ring-[#ea580c]/20 shadow-sm'
                                : 'border-slate-200'
                            }`}
                          >
                            <div className="h-16 sm:h-20 w-full flex items-center justify-center rounded-lg bg-white px-2 py-1 overflow-hidden">
                              <ResilientImage
                                src={brand.image}
                                alt={`Logotipo oficial — ${brand.name}`}
                                fallbackTitle={brand.name}
                                className="max-h-full max-w-full w-auto h-auto object-contain transition-transform duration-200 group-hover:scale-[1.04]"
                              />
                            </div>
                            <div className="pt-2 border-t border-slate-100 space-y-1">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-display text-sm font-bold text-slate-950 group-hover:text-[#ea580c] transition-colors truncate">
                                  {brand.name}
                                </span>
                                <ArrowUpRight
                                  className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#ea580c] shrink-0 transition-colors"
                                  aria-hidden="true"
                                />
                              </div>
                              <p className="text-[11px] text-slate-500 leading-snug line-clamp-2">
                                {brand.summary}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Modal Footer */}
                <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 text-xs text-slate-600">
                  <span>
                    Não encontrou sua marca? Trabalhamos sob demanda para linha nacional, importada e motores estacionários.
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Fechar
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
      </AnimatePresence>
    );

    return (
      <>
        <div
          data-testid="supported-brands-strip"
          className="pt-10 sm:pt-12 border-t border-slate-200 space-y-6"
        >
          {/* Header + CTA */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#ea580c]">
                Montadoras e linhas atendidas
              </p>
              <h3 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 leading-tight">
                Principais marcas nacionais e importadas
              </h3>
            </div>

            <button
              type="button"
              data-testid="open-all-brands-modal-btn"
              onClick={() => handleOpenAllBrandsModal()}
              className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:border-[#ea580c] hover:text-[#ea580c] text-slate-800 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 self-start sm:self-end cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4 shrink-0 text-[#ea580c]" aria-hidden="true" />
              <span>Ver todas as {SUPPORTED_BRANDS.length} marcas</span>
            </button>
          </div>

          {/* 6 Most Famous Featured Brands Grid (mirrors Clients' featured showcase) */}
          <div
            data-testid="featured-brands-grid"
            className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5 sm:gap-4"
          >
            {featuredBrands.map((brand) => (
              <div key={brand.id} className="group/brand relative">
                {/* Floating Tooltip on Hover / Keyboard Focus */}
                <div
                  role="tooltip"
                  data-testid={`featured-brand-tooltip-${brand.id}`}
                  className="pointer-events-none absolute -top-2.5 left-1/2 -translate-x-1/2 -translate-y-full z-30 w-max max-w-[210px] px-2.5 py-1.5 rounded-lg bg-slate-950 text-white text-[11px] font-medium text-center leading-tight shadow-lg opacity-0 scale-95 translate-y-1 group-hover/brand:opacity-100 group-hover/brand:scale-100 group-hover/brand:translate-y-0 group-focus-within/brand:opacity-100 group-focus-within/brand:scale-100 group-focus-within/brand:translate-y-0 transition-all duration-200 ease-out"
                >
                  <span>Clique para cotar peças desta marca</span>
                  <span
                    aria-hidden="true"
                    className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 w-2 h-2 rotate-45 bg-slate-950"
                  />
                </div>

                <button
                  type="button"
                  data-testid={`featured-brand-card-${brand.id}`}
                  onClick={() => onSelectBrand(brand.name, brand.segmentId)}
                  aria-label={`Clique para cotar peças da marca ${brand.name}`}
                  className="group relative w-full overflow-hidden rounded-xl bg-white border border-slate-200 hover:border-[#ea580c] p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 shadow-xs hover:shadow-[0_12px_28px_-8px_rgba(234,88,12,0.28)] hover:ring-1 hover:ring-[#ea580c]/25 hover:scale-[1.03] hover:-translate-y-1 transition-all duration-300 ease-out cursor-pointer text-left will-change-transform"
                >
                  {/* Soft hover sheen & warm glow */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-gradient-to-br from-orange-50/0 via-orange-50/0 to-orange-100/50 opacity-0 group-hover:opacity-100 transition-opacity duration-300 ease-out"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/75 to-transparent -translate-x-full group-hover:translate-x-[360%] transition-transform duration-700 ease-out"
                  />

                  <div className="relative z-10 h-16 sm:h-20 w-full flex items-center justify-center rounded-lg overflow-hidden bg-white/95 px-2 py-1 transition-all duration-300 ease-out group-hover:brightness-105">
                    <ResilientImage
                      src={brand.image}
                      alt={`Logotipo oficial — ${brand.name}`}
                      fallbackTitle={brand.name}
                      loading="lazy"
                      fetchPriority="low"
                      className="max-h-full max-w-full w-auto h-auto object-contain transition-[transform,filter] duration-300 ease-out group-hover:scale-110 group-hover:brightness-105 group-hover:contrast-105"
                    />
                  </div>
                  <span
                    title={brand.name}
                    className="relative z-10 w-full pt-2 border-t border-slate-100 group-hover:border-orange-200/80 text-center text-xs sm:text-sm font-semibold text-slate-800 group-hover:text-[#ea580c] leading-tight truncate transition-colors duration-300"
                  >
                    {brand.name}
                  </span>
                </button>
              </div>
            ))}
          </div>

          {/* Continuous Horizontal Infinite-Scrolling Marquee for the other 17 Brands */}
          <div
            data-testid="brands-marquee"
            aria-label="Outras montadoras e marcas atendidas"
            className="space-y-2.5 pt-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
              <p className="font-medium text-slate-700">
                Também atendemos outras {secondaryMarqueeBrands.length} montadoras e fabricantes
              </p>
              <span className="hidden sm:inline text-slate-500">
                Passe o cursor para pausar · Clique para ver todas as {SUPPORTED_BRANDS.length} marcas
              </span>
            </div>

            <div className="brands-marquee-viewport relative w-full overflow-hidden py-2">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-10 sm:w-20 bg-gradient-to-r from-white via-white/85 to-transparent z-10"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-10 sm:w-20 bg-gradient-to-l from-white via-white/85 to-transparent z-10"
              />

              <div data-testid="brands-marquee-track" className="brands-marquee-track">
                {[0, 1].map((loopIndex) => (
                  <div
                    key={loopIndex}
                    aria-hidden={loopIndex === 1 ? true : undefined}
                    className="flex flex-nowrap items-stretch gap-3 sm:gap-3.5 pr-3 sm:pr-3.5 shrink-0"
                  >
                    {secondaryMarqueeBrands.map((brand) => (
                      <button
                        key={`${loopIndex}-${brand.id}`}
                        type="button"
                        tabIndex={loopIndex === 1 ? -1 : 0}
                        onClick={() => handleOpenAllBrandsModal(brand)}
                        aria-label={`Ver catálogo de marcas com destaque em ${brand.name}`}
                        className="group w-[148px] sm:w-[164px] shrink-0 rounded-lg bg-white border border-slate-200 hover:border-[#ea580c] p-2.5 flex flex-col justify-between gap-2 shadow-2xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 cursor-pointer text-left"
                      >
                        <div className="h-12 sm:h-14 w-full flex items-center justify-center rounded-md overflow-hidden bg-white px-2 py-0.5">
                          <ResilientImage
                            src={brand.image}
                            alt={loopIndex === 0 ? `Logotipo oficial — ${brand.name}` : ''}
                            fallbackTitle={brand.name}
                            loading="lazy"
                            fetchPriority="low"
                            className="max-h-full max-w-full w-auto h-auto object-contain transition-transform duration-200 group-hover:scale-[1.04]"
                          />
                        </div>
                        <span
                          title={brand.name}
                          className="w-full pt-1.5 border-t border-slate-100 text-center text-[11px] font-semibold text-slate-600 group-hover:text-[#ea580c] leading-tight truncate transition-colors"
                        >
                          {brand.name}
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Portal-rendered Modal so ancestor ScrollReveal transforms never clip fixed positioning */}
        {typeof document !== 'undefined'
          ? createPortal(brandsModalContent, document.body)
          : brandsModalContent}
      </>
    );
  }
);

interface FaqSectionProps {
  onOpenQuote: () => void;
}

export const FaqSection: React.FC<FaqSectionProps> = React.memo(({ onOpenQuote }) => {
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0].id);

  return (
    <section
      id="duvidas"
      data-testid="faq-section"
      aria-labelledby="faq-section-heading"
      className="py-16 sm:py-20 bg-white border-t border-slate-200 scroll-mt-16 sm:scroll-mt-20"
    >
      <ScrollReveal
        variant="fade-up"
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Left Column: Heading + Direct Contact */}
          <div className="lg:col-span-4 space-y-5">
            <div className="space-y-3">
              <p className="text-sm font-semibold text-[#ea580c]">
                Dúvidas frequentes
              </p>
              <h2
                id="faq-section-heading"
                className="font-display text-3xl sm:text-4xl font-bold text-slate-950 leading-tight text-balance"
              >
                Respostas diretas antes do seu pedido
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Tudo o que compradores, oficinas e órgãos públicos costumam confirmar
                sobre nota fiscal, peças novas/seminovas e envio nacional.
              </p>
            </div>

            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row lg:flex-col items-stretch gap-2.5">
              <a
                href="#catalogo"
                onClick={(e) => {
                  e.preventDefault();
                  trackFunnelEvent('quote_cta_click', {
                    source: 'faq_section_primary',
                    channel: 'navigation',
                  });
                  onOpenQuote();
                }}
                className="min-h-[46px] px-5 py-3 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <span>Pedir Orçamento Agora</span>
                <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </a>

              <a
                href={buildDirectQuoteWhatsAppUrl('Seção Dúvidas Frequentes')}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  trackFunnelEvent('whatsapp_click', {
                    source: 'faq_section_whatsapp',
                    channel: 'whatsapp',
                  })
                }
                className="min-h-[46px] px-5 py-3 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Tirar dúvida no WhatsApp</span>
              </a>
            </div>
          </div>

          {/* Right Column: Accessible Accordion */}
          <div className="lg:col-span-8 divide-y divide-slate-200 border-y border-slate-200">
            {FAQ_ITEMS.map((item) => {
              const isOpen = openId === item.id;
              const panelId = `faq-panel-${item.id}`;
              const buttonId = `faq-trigger-${item.id}`;

              return (
                <div key={item.id} className="py-1">
                  <h3 className="m-0">
                    <button
                      id={buttonId}
                      type="button"
                      data-testid={`faq-trigger-${item.id}`}
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenId(isOpen ? null : item.id)}
                      className="w-full min-h-[56px] py-4 text-left flex items-center justify-between gap-4 text-slate-950 hover:text-[#ea580c] transition-colors cursor-pointer"
                    >
                      <span className="font-display text-base sm:text-lg font-semibold leading-snug">
                        {item.question}
                      </span>
                      <ChevronDown
                        className={`w-5 h-5 shrink-0 text-slate-500 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-[#ea580c]' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </h3>

                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        id={panelId}
                        role="region"
                        aria-labelledby={buttonId}
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.18, ease: 'easeOut' }}
                        className="pb-5 pr-8 text-sm sm:text-base text-slate-600 leading-relaxed"
                      >
                        {item.answer}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </ScrollReveal>
    </section>
  );
});
