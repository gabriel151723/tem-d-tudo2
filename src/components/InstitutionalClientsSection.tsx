import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  MessageSquare,
  Search,
  X,
} from 'lucide-react';
import {
  CLIENT_CATEGORY_FILTERS,
  ClientCategory,
  MAJOR_CLIENTS,
} from '../data/clients';
import { INSTITUTIONAL_IDENTITY } from '../data/institutional';
import {
  selectVisibleClients,
  selectSecondaryMarqueeClients,
} from '../utils/clientsFilter';
import { buildDirectQuoteWhatsAppUrl } from '../utils/catalogLogic';
import { trackFunnelEvent } from '../utils/conversionAnalytics';
import { ResilientImage } from './ResilientImage';
import { ScrollReveal } from './ScrollReveal';

interface InstitutionalClientsSectionProps {
  onOpenQuote: () => void;
}

export const InstitutionalPurposeBlock: React.FC = React.memo(() => {
  return (
    <ScrollReveal
      id="sobre"
      data-testid="institutional-purpose-block"
      variant="fade-up"
      className="pt-10 sm:pt-12 border-t border-slate-800 space-y-8 scroll-mt-20 sm:scroll-mt-24"
    >
      <div className="max-w-3xl space-y-2.5">
        <p className="text-sm font-semibold text-orange-400">
          Nossa essência · Portfólio completo
        </p>
        <h3 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight text-balance">
          {INSTITUTIONAL_IDENTITY.headline}
        </h3>
        <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
          {INSTITUTIONAL_IDENTITY.portfolioSummary}
        </p>
      </div>

      {/* Destaque Institucional: Peças Novas & Seminovas */}
      <div
        data-testid="institutional-parts-highlight"
        className="rounded-xl bg-slate-950/75 border border-orange-500/30 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800"
      >
        {INSTITUTIONAL_IDENTITY.partsOfferings.map((offering) => (
          <div key={offering.id} className="p-5 sm:p-6 space-y-2">
            <div className="flex items-baseline gap-2.5">
              <span className="font-display text-xs font-bold text-orange-400 tabular-nums">
                {offering.code}
              </span>
              <h4 className="font-display text-lg sm:text-xl font-bold text-white">
                {offering.title}
              </h4>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              {offering.institutionalDescription}
            </p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 lg:gap-12 pt-1">
        <div className="space-y-2">
          <h4 className="font-display text-lg font-bold text-white">Missão</h4>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
            {INSTITUTIONAL_IDENTITY.mission}
          </p>
        </div>

        <div className="space-y-2">
          <h4 className="font-display text-lg font-bold text-white">Visão</h4>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
            {INSTITUTIONAL_IDENTITY.vision}
          </p>
        </div>
      </div>

      <div className="pt-5 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-baseline gap-2 sm:gap-4 text-sm">
        <span className="font-display font-bold text-white shrink-0">Valores</span>
        <p
          data-testid="institutional-values-list"
          className="text-slate-300 leading-relaxed"
        >
          {INSTITUTIONAL_IDENTITY.values.map((val, idx) => (
            <React.Fragment key={val}>
              {idx > 0 && (
                <span className="mx-2 text-slate-600" aria-hidden="true">
                  ·
                </span>
              )}
              <span className="text-slate-200 font-medium">{val}</span>
            </React.Fragment>
          ))}
        </p>
      </div>
    </ScrollReveal>
  );
});

export const InstitutionalClientsSection: React.FC<InstitutionalClientsSectionProps> =
  React.memo(({ onOpenQuote }) => {
    const [activeCategory, setActiveCategory] = useState<ClientCategory>('all');
    const [showAllClients, setShowAllClients] = useState(false);

    // Interactive All-Clients Modal state (opens on marquee click or modal trigger)
    const [isClientsModalOpen, setIsClientsModalOpen] = useState(false);
    const [modalCategory, setModalCategory] = useState<ClientCategory>('all');
    const [modalSearch, setModalSearch] = useState('');
    const [highlightedClientId, setHighlightedClientId] = useState<string | null>(null);

    useEffect(() => {
      if (!isClientsModalOpen) return;
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setIsClientsModalOpen(false);
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => {
        document.body.style.overflow = previousOverflow;
        window.removeEventListener('keydown', handleKeyDown);
      };
    }, [isClientsModalOpen]);

    const visibleClients = useMemo(
      () => selectVisibleClients(MAJOR_CLIENTS, activeCategory, showAllClients),
      [activeCategory, showAllClients]
    );

    const secondaryMarqueeClients = useMemo(
      () =>
        selectSecondaryMarqueeClients(
          MAJOR_CLIENTS,
          activeCategory,
          showAllClients
        ),
      [activeCategory, showAllClients]
    );

    const modalFilteredClients = useMemo(() => {
      const normalized = modalSearch.trim().toLowerCase();
      return MAJOR_CLIENTS.filter((client) => {
        if (modalCategory !== 'all' && client.category !== modalCategory) {
          return false;
        }
        if (!normalized) return true;
        return client.name.toLowerCase().includes(normalized);
      });
    }, [modalCategory, modalSearch]);

    const featuredCount = useMemo(
      () => MAJOR_CLIENTS.filter((c) => c.featured).length,
      []
    );

    const handleOpenClientsModal = (clientId?: string) => {
      setHighlightedClientId(clientId ?? null);
      setModalCategory('all');
      setModalSearch('');
      setIsClientsModalOpen(true);
    };

    return (
      <>
        <section
          id="clientes"
          data-testid="major-clients-section"
          aria-labelledby="clients-showcase-heading"
          className="py-16 sm:py-20 lg:py-24 bg-slate-950 text-slate-100 border-t border-slate-800/90 scroll-mt-16 sm:scroll-mt-20"
        >
          <ScrollReveal
            variant="fade-up"
            className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10"
          >
            {/* Header + Category Filter */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-xl space-y-3">
                <p className="text-sm font-semibold text-orange-400">
                  Principais clientes
                </p>
                <h2
                  id="clients-showcase-heading"
                  className="font-display text-3xl sm:text-4xl font-bold text-white leading-tight text-balance"
                >
                  Órgãos públicos, forças armadas e grandes frotas que confiam na Tem de Tudo
                </h2>
                <p className="text-base text-slate-300 leading-relaxed">
                  Mais de 30 instituições federais, estaduais, prefeituras e grandes
                  operações privadas já atendidas com peças novas, seminovas e Nota
                  Fiscal em todo o Brasil.
                </p>
              </div>

              {/* Clean Interactive Segmented Filter */}
              <div
                role="group"
                aria-label="Filtrar principais clientes por segmento"
                className="inline-flex flex-wrap lg:flex-nowrap shrink-0 items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 self-start lg:self-end"
              >
                {CLIENT_CATEGORY_FILTERS.map((tab) => {
                  const isActive = activeCategory === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={`clients-filter-${tab.id}`}
                      aria-pressed={isActive}
                      onClick={() => setActiveCategory(tab.id)}
                      className={`min-h-[40px] px-3 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-white text-slate-950 font-semibold shadow-sm'
                          : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Crisp White Logo Cards on Deep Dark Canvas */}
            <div
              data-testid="major-clients-grid"
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4 lg:gap-5"
            >
              {visibleClients.map((client) => (
                <div key={client.id} className="group/client relative">
                  {/* Floating Tooltip on Hover / Keyboard Focus */}
                  <div
                    role="tooltip"
                    data-testid={`client-card-tooltip-${client.id}`}
                    className="pointer-events-none absolute -top-2.5 left-1/2 -translate-x-1/2 -translate-y-full z-30 w-max max-w-[210px] px-2.5 py-1.5 rounded-lg bg-white text-slate-950 border border-slate-200 text-[11px] font-semibold text-center leading-tight shadow-xl opacity-0 scale-95 translate-y-1 group-hover/client:opacity-100 group-hover/client:scale-100 group-hover/client:translate-y-0 group-focus-within/client:opacity-100 group-focus-within/client:scale-100 group-focus-within/client:translate-y-0 transition-all duration-200 ease-out"
                  >
                    <span>Clique para ver todos os clientes</span>
                    <span
                      aria-hidden="true"
                      className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 w-2 h-2 rotate-45 bg-white border-r border-b border-slate-200"
                    />
                  </div>

                  <button
                    type="button"
                    data-testid={`client-logo-card-${client.id}`}
                    onClick={() => handleOpenClientsModal(client.id)}
                    aria-label={`Clique para ver todos os clientes — destaque ${client.name}`}
                    className="group relative w-full overflow-hidden rounded-xl bg-white border border-white/15 hover:border-orange-400 p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 shadow-sm hover:shadow-[0_14px_30px_-8px_rgba(234,88,12,0.38)] hover:ring-1 hover:ring-orange-400/40 hover:scale-[1.03] hover:-translate-y-1 transition-all duration-300 ease-out cursor-pointer text-left will-change-transform"
                  >
                    {/* Soft hover sheen & warm glow */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-br from-orange-50/0 via-orange-50/0 to-orange-100/45 opacity-0 group-hover:opacity-100 transition-opacity duration-300 ease-out"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/75 to-transparent -translate-x-full group-hover:translate-x-[360%] transition-transform duration-700 ease-out"
                    />

                    <div className="relative z-10 h-20 sm:h-24 w-full flex items-center justify-center rounded-lg overflow-hidden bg-white px-2 py-1 transition-all duration-300 ease-out group-hover:brightness-105">
                      <ResilientImage
                        src={client.image}
                        alt={`Logotipo oficial — ${client.name}`}
                        fallbackTitle={client.name}
                        loading="lazy"
                        fetchPriority="low"
                        className={`max-h-full max-w-full w-auto h-auto object-contain transition-[transform,filter] duration-300 ease-out group-hover:scale-110 group-hover:brightness-105 group-hover:contrast-105 ${
                          client.surfaceTone === 'dark' ? 'rounded-md' : ''
                        }`}
                      />
                    </div>
                    <span
                      title={client.name}
                      className="relative z-10 w-full pt-2 border-t border-slate-100 group-hover:border-orange-200/80 text-center text-xs font-semibold text-slate-700 group-hover:text-[#ea580c] leading-snug truncate transition-colors duration-300"
                    >
                      {client.name}
                    </span>
                  </button>
                </div>
              ))}
            </div>

            {/* Subtle Horizontal Infinite-Scrolling Marquee for Secondary Clients (Clickable -> Opens Full Modal) */}
            {secondaryMarqueeClients.length > 0 && (
              <div
                data-testid="secondary-clients-marquee"
                aria-label="Outros órgãos, prefeituras e empresas atendidas"
                className="space-y-3 pt-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
                  <p className="font-medium text-slate-300">
                    Também atendemos outros {secondaryMarqueeClients.length} órgãos, prefeituras e empresas
                  </p>
                  <span className="hidden sm:inline text-slate-500">
                    Passe o cursor para pausar · Clique para ver todos os {MAJOR_CLIENTS.length} clientes
                  </span>
                </div>

                <div className="clients-marquee-viewport relative overflow-hidden py-1">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-10 sm:w-20 bg-gradient-to-r from-slate-950 via-slate-950/85 to-transparent z-10"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 w-10 sm:w-20 bg-gradient-to-l from-slate-950 via-slate-950/85 to-transparent z-10"
                  />

                  <div
                    data-testid="secondary-clients-marquee-track"
                    className="clients-marquee-track"
                  >
                    {[0, 1].map((loopIndex) => (
                      <div
                        key={loopIndex}
                        aria-hidden={loopIndex === 1 ? true : undefined}
                        data-testid={
                          loopIndex === 0 ? 'secondary-marquee-primary-set' : undefined
                        }
                        className="flex flex-nowrap items-stretch gap-3 sm:gap-3.5 pr-3 sm:pr-3.5 shrink-0"
                      >
                        {secondaryMarqueeClients.map((client) => (
                          <button
                            key={`${loopIndex}-${client.id}`}
                            type="button"
                            tabIndex={loopIndex === 1 ? -1 : 0}
                            onClick={() => handleOpenClientsModal(client.id)}
                            aria-label={`Ver todos os clientes atendidos — destaque ${client.name}`}
                            className="group w-[148px] sm:w-[164px] shrink-0 rounded-lg bg-white border border-white/10 hover:border-orange-400 p-2.5 flex flex-col justify-between gap-2 opacity-[0.88] hover:opacity-100 hover:-translate-y-0.5 transition-all duration-200 cursor-pointer text-left"
                          >
                            <div className="h-12 sm:h-14 w-full flex items-center justify-center rounded-md overflow-hidden px-2 py-0.5">
                              <ResilientImage
                                src={client.image}
                                alt={
                                  loopIndex === 0
                                    ? `Logotipo oficial — ${client.name}`
                                    : ''
                                }
                                fallbackTitle={client.name}
                                loading="lazy"
                                fetchPriority="low"
                                className={`max-h-full max-w-full w-auto h-auto object-contain transition-transform duration-200 group-hover:scale-[1.04] ${
                                  client.surfaceTone === 'dark' ? 'rounded-sm' : ''
                                }`}
                              />
                            </div>
                            <span
                              title={client.name}
                              className="w-full pt-1.5 border-t border-slate-100 text-center text-[11px] font-medium text-slate-600 group-hover:text-[#ea580c] leading-tight truncate transition-colors"
                            >
                              {client.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Progressive Expansion Toggle + Open Full Modal Button */}
            <div className="flex flex-col sm:flex-row flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                data-testid="open-all-clients-modal-btn"
                onClick={() => handleOpenClientsModal()}
                className="min-h-[46px] px-6 py-3 rounded-lg bg-white hover:bg-slate-100 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <LayoutGrid className="w-4 h-4 shrink-0 text-[#ea580c]" aria-hidden="true" />
                <span>Abrir catálogo com todos os {MAJOR_CLIENTS.length} clientes</span>
              </button>

              {activeCategory === 'all' && (
                <button
                  type="button"
                  data-testid="toggle-all-clients-btn"
                  aria-expanded={showAllClients}
                  onClick={() => setShowAllClients((prev) => !prev)}
                  className="min-h-[46px] px-5 py-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-orange-500/70 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <span>
                    {showAllClients
                      ? `Mostrar apenas os ${featuredCount} destaques`
                      : `Expandir os ${MAJOR_CLIENTS.length} aqui na página`}
                  </span>
                  {showAllClients ? (
                    <ChevronUp className="w-4 h-4 shrink-0 text-orange-400" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4 shrink-0 text-orange-400" aria-hidden="true" />
                  )}
                </button>
              )}
            </div>

            {/* Direct Closing Commercial Strip */}
            <div className="pt-8 border-t border-slate-800/90 flex flex-col md:flex-row md:items-center justify-between gap-5">
              <div className="space-y-1">
                <p className="font-display text-lg sm:text-xl font-bold text-white">
                  Sua empresa, frota ou órgão público precisa de cotação?
                </p>
                <p className="text-sm text-slate-300">
                  Envie sua lista de peças novas ou seminovas pelo formulário ou fale direto com nossa equipe no WhatsApp.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
                <a
                  href="#catalogo"
                  onClick={(e) => {
                    e.preventDefault();
                    trackFunnelEvent('quote_cta_click', {
                      source: 'clients_section_primary',
                      channel: 'navigation',
                    });
                    onOpenQuote();
                  }}
                  className="min-h-[46px] px-5 py-3 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <span>Pedir Orçamento</span>
                  <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </a>
                <a
                  href={buildDirectQuoteWhatsAppUrl('Mural Principais Clientes')}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="clients-whatsapp-cta"
                  onClick={() =>
                    trackFunnelEvent('whatsapp_click', {
                      source: 'clients_section_whatsapp',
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
          </ScrollReveal>
        </section>

        {/* Modal: All 32 Institutional Clients (portal-rendered to document.body) */}
        {(() => {
          const modalNode = (
            <AnimatePresence>
              {isClientsModalOpen && (
            <motion.div
              key="all-clients-modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setIsClientsModalOpen(false)}
              className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="all-clients-modal-title"
                data-testid="all-clients-modal"
                initial={{ opacity: 0, y: 16, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.98 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-5xl max-h-[88vh] rounded-2xl bg-slate-950 border border-slate-800 shadow-2xl flex flex-col overflow-hidden text-slate-100"
              >
                {/* Modal Header */}
                <div className="px-5 sm:px-6 py-4 border-b border-slate-800 flex items-start justify-between gap-4 shrink-0">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-orange-400">
                      Principais clientes atendidos
                    </p>
                    <h3
                      id="all-clients-modal-title"
                      className="font-display text-xl sm:text-2xl font-bold text-white leading-tight"
                    >
                      Todos os {MAJOR_CLIENTS.length} órgãos públicos, forças armadas e empresas
                    </h3>
                  </div>
                  <button
                    type="button"
                    aria-label="Fechar janela de clientes"
                    onClick={() => setIsClientsModalOpen(false)}
                    className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-5 h-5" aria-hidden="true" />
                  </button>
                </div>

                {/* Filter + Search Toolbar */}
                <div className="px-5 sm:px-6 py-3.5 bg-slate-900/80 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
                  <div
                    role="group"
                    aria-label="Filtrar todos os clientes por categoria"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {CLIENT_CATEGORY_FILTERS.map((tab) => {
                      const isActive = modalCategory === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => setModalCategory(tab.id)}
                          className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                            isActive
                              ? 'bg-white text-slate-950'
                              : 'bg-slate-900 border border-slate-700 text-slate-300 hover:border-orange-400 hover:text-white'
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
                      value={modalSearch}
                      onChange={(e) => setModalSearch(e.target.value)}
                      placeholder="Buscar cliente ou órgão..."
                      aria-label="Buscar cliente atendido"
                      className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white placeholder:text-slate-400 focus:border-orange-400 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Modal Body: All 32 Clients Grid */}
                <div className="p-5 sm:p-6 overflow-y-auto flex-1">
                  {modalFilteredClients.length === 0 ? (
                    <div className="py-12 text-center text-sm text-slate-400">
                      Nenhum cliente encontrado para "{modalSearch}".
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
                      {modalFilteredClients.map((client) => {
                        const isHighlighted = highlightedClientId === client.id;
                        return (
                          <figure
                            key={client.id}
                            data-testid={`client-modal-card-${client.id}`}
                            className={`rounded-xl bg-white border p-3.5 flex flex-col justify-between gap-2.5 transition-all ${
                              isHighlighted
                                ? 'border-[#ea580c] ring-2 ring-[#ea580c]/40 shadow-lg'
                                : 'border-white/15'
                            }`}
                          >
                            <div className="h-20 w-full flex items-center justify-center rounded-lg overflow-hidden bg-white px-2 py-1">
                              <ResilientImage
                                src={client.image}
                                alt={`Logotipo oficial — ${client.name}`}
                                fallbackTitle={client.name}
                                className={`max-h-full max-w-full w-auto h-auto object-contain ${
                                  client.surfaceTone === 'dark' ? 'rounded-md' : ''
                                }`}
                              />
                            </div>
                            <figcaption
                              title={client.name}
                              className="pt-2 border-t border-slate-100 text-center text-xs font-semibold text-slate-800 leading-snug truncate"
                            >
                              {client.name}
                            </figcaption>
                          </figure>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Modal Footer */}
                <div className="px-5 sm:px-6 py-3.5 bg-slate-900 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                  <span className="text-xs text-slate-400 tabular-nums">
                    Exibindo {modalFilteredClients.length} de {MAJOR_CLIENTS.length} clientes atendidos com Nota Fiscal (NF-e)
                  </span>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsClientsModalOpen(false);
                        onOpenQuote();
                      }}
                      className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <span>Pedir Orçamento</span>
                      <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsClientsModalOpen(false)}
                      className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Fechar
                    </button>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
          );
          return typeof document !== 'undefined'
            ? createPortal(modalNode, document.body)
            : modalNode;
        })()}
      </>
    );
  });
