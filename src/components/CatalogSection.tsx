import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  FileDown,
  MessageSquare,
  Plus,
  RefreshCw,
  Trash2,
  Loader2,
  Server,
  Clock,
} from 'lucide-react';
import {
  OrderRecord,
  OrderSyncState,
  QuoteDeliveryStage,
  SubsystemId,
  VehicleIdentification,
  WHATSAPP_DISPLAY,
  SECONDARY_PHONE_DISPLAY,
  clampQuantity,
  validatePhone,
  formatVehicleIdentification,
  buildDirectQuoteWhatsAppUrl,
  buildFollowUpWhatsAppUrl,
  generateUid,
} from '../utils/catalogLogic';
import { dataSync } from '../utils/dataSync';
import { QuoteSecurityError } from '../utils/quoteSecurity';
import {
  classifyQuoteErrorCategory,
  trackFunnelEvent,
} from '../utils/conversionAnalytics';

interface AdditionalPartEntry {
  id: string;
  description: string;
  quantity: number;
}

interface CatalogSectionProps {
  onSaveOrder?: (order: OrderRecord) => Promise<OrderRecord>;
  onToast: (msg: string) => void;
  onFocusSubsystem: (sub: SubsystemId) => void;
  focusedSubsystem: SubsystemId;
  vehicleInfo: VehicleIdentification;
  onUpdateVehicleInfo: (info: VehicleIdentification) => void;
  onOpenPrivacyPolicy?: () => void;
}

export const CatalogSection: React.FC<CatalogSectionProps> = React.memo(({
  onSaveOrder,
  onToast,
  onFocusSubsystem,
  focusedSubsystem,
  vehicleInfo,
  onUpdateVehicleInfo,
  onOpenPrivacyPolicy,
}) => {
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [partDescription, setPartDescription] = useState('');
  const [partQuantity, setPartQuantity] = useState<number>(1);
  const [additionalParts, setAdditionalParts] = useState<AdditionalPartEntry[]>([]);
  const [honeypot, setHoneypot] = useState('');

  const [nameError, setNameError] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [vehicleError, setVehicleError] = useState('');
  const [partError, setPartError] = useState('');
  const [networkError, setNetworkError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [retryingSync, setRetryingSync] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [liveDeliveryStage, setLiveDeliveryStage] = useState<QuoteDeliveryStage | null>(null);
  const inFlightRef = useRef(false);
  const formStartedRef = useRef(false);
  const selectedSegmentRef = useRef<string | undefined>(undefined);

  const markFormStarted = (source: string) => {
    if (formStartedRef.current) return;
    formStartedRef.current = true;
    trackFunnelEvent('quote_form_start', {
      source,
      channel: 'site_form',
      segment: selectedSegmentRef.current,
    });
  };

  const [submittedQuote, setSubmittedQuote] = useState<{
    docId: string;
    order: OrderRecord;
    syncState: OrderSyncState;
    deliveryStage: QuoteDeliveryStage;
    persistedInDatabase: boolean;
    confirmedAt?: string;
    followUpWhatsappUrl: string;
    pecaResumo: string;
    errorMessage?: string;
  } | null>(null);

  // Recover any unsynced local_pending, failed, or partial_sync order on mount
  useEffect(() => {
    const pendingList = dataSync.getPendingOrders();
    if (pendingList.length > 0) {
      const latest = pendingList[0];
      const pecaResumo = latest.pecaSolicitada || latest.notes || 'Peça sob consulta';
      const pecasListaVertical = latest.items.map(
        (p) => `${p.name} (Qtd: ${p.quantity})`
      );
      const recoveredStage: QuoteDeliveryStage =
        latest.deliveryStage === 'failed'
          ? 'failed'
          : latest.cloudState === 'partial_sync'
            ? 'server_received'
            : 'local_pending';

      setSubmittedQuote((prev) =>
        prev ?? {
          docId: latest.id,
          order: latest,
          syncState: latest.cloudState,
          deliveryStage: recoveredStage,
          persistedInDatabase: false,
          followUpWhatsappUrl: buildFollowUpWhatsAppUrl({
            protocol: latest.protocol,
            nome: latest.customer.name,
            telefone: latest.customer.phone,
            veiculo: latest.vehicle,
            peca: pecaResumo,
            pecasLista: pecasListaVertical,
          }),
          pecaResumo,
          errorMessage: latest.lastSyncError,
        }
      );
    }
  }, []);

  const handleAddAnotherPart = () => {
    setAdditionalParts((prev) => [
      ...prev,
      {
        id: `part-${generateUid()}`,
        description: '',
        quantity: 1,
      },
    ]);
    if (partError) setPartError('');
  };

  const handleUpdateAdditionalPart = (
    id: string,
    patch: Partial<Pick<AdditionalPartEntry, 'description' | 'quantity'>>
  ) => {
    setAdditionalParts((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
    if (partError) setPartError('');
  };

  const handleRemoveAdditionalPart = (id: string) => {
    setAdditionalParts((prev) => prev.filter((item) => item.id !== id));
  };

  const collectValidParts = (): { description: string; quantity: number }[] => {
    const list: { description: string; quantity: number }[] = [];
    if (partDescription.trim()) {
      list.push({
        description: partDescription.trim(),
        quantity: clampQuantity(partQuantity),
      });
    }
    for (const extra of additionalParts) {
      if (extra.description.trim()) {
        list.push({
          description: extra.description.trim(),
          quantity: clampQuantity(extra.quantity),
        });
      }
    }
    return list;
  };

  const buildCompletePartDescription = (): string => {
    const validParts = collectValidParts();
    const partsText =
      validParts.length === 1
        ? validParts[0].quantity > 1
          ? `${validParts[0].description} (Qtd: ${validParts[0].quantity})`
          : validParts[0].description
        : validParts
            .map((p, idx) => `${idx + 1}. ${p.description} (Qtd: ${p.quantity})`)
            .join(' | ');

    const extraTags = [
      vehicleInfo.plate.trim() ? `Placa: ${vehicleInfo.plate.trim()}` : '',
      vehicleInfo.chassis.trim() ? `Chassi: ${vehicleInfo.chassis.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    if (!extraTags) return partsText.slice(0, 2000);
    return `${partsText} (${extraTags})`.slice(0, 2000);
  };

  const handleExportPdf = async () => {
    if (exportingPdf) return;

    const validParts = collectValidParts();

    if (validParts.length === 0 && submittedQuote) {
      setExportingPdf(true);
      try {
        const { createOrderPdfPayload, exportQuoteToPdf } = await import('../utils/pdfExport');
        const filename = await exportQuoteToPdf(createOrderPdfPayload(submittedQuote.order));
        onToast(`PDF formal gerado: ${filename}`);
      } catch {
        onToast('Não foi possível gerar o PDF da cotação.');
      } finally {
        setExportingPdf(false);
      }
      return;
    }

    if (validParts.length === 0) {
      setPartError('Descreva a peça solicitada antes de gerar o PDF.');
      onToast('Preencha a descrição da peça para exportar o PDF.');
      return;
    }

    setExportingPdf(true);
    try {
      const { createDraftPdfPayload, exportQuoteToPdf } = await import('../utils/pdfExport');
      const payload = createDraftPdfPayload({
        cart: validParts.map((item) => ({
          id: `ondemand-${generateUid()}`,
          sku: 'SOB-DEMANDA',
          name: item.description.slice(0, 180),
          oem: '',
          category: 'Cotação Sob Demanda',
          system: 'Solicitação Direta',
          application:
            formatVehicleIdentification(vehicleInfo) ||
            'Especificação informada pelo cliente',
          stock: 1,
          demo: false,
          quantity: item.quantity,
          manual: true,
        })),
        customerName: customerName.trim() || 'Cliente',
        phone: phone.trim() || WHATSAPP_DISPLAY,
        city: 'Atendimento Nacional',
        vehicle: formatVehicleIdentification(vehicleInfo),
        notes: buildCompletePartDescription(),
      });
      const filename = await exportQuoteToPdf(payload);
      onToast(`PDF timbrado gerado com sucesso (${filename})`);
    } catch {
      onToast('Não foi possível exportar o PDF no momento.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleRetryPendingQuote = async () => {
    if (!submittedQuote || retryingSync || inFlightRef.current) return;
    inFlightRef.current = true;
    setRetryingSync(true);
    setLiveDeliveryStage('processing');
    setNetworkError('');

    try {
      const outcome = await dataSync.retryPendingQuote(
        submittedQuote.docId,
        (stage) => setLiveDeliveryStage(stage)
      );
      const confirmedInDb =
        outcome.persistedInDatabase === true && outcome.deliveryStage === 'confirmed_db';

      setSubmittedQuote({
        docId: outcome.requestId,
        order: outcome.order,
        syncState: outcome.syncState,
        deliveryStage: outcome.deliveryStage,
        persistedInDatabase: confirmedInDb,
        confirmedAt: outcome.confirmedAt,
        followUpWhatsappUrl: outcome.followUpWhatsappUrl,
        pecaResumo: outcome.pecaSolicitada,
        errorMessage: outcome.errorMessage,
      });

      if (confirmedInDb) {
        formStartedRef.current = false;
        trackFunnelEvent('quote_submit_confirmed', {
          source: 'site_form_retry',
          channel: 'site_form',
          segment: selectedSegmentRef.current,
          itemsCount: outcome.order.items.length,
          hasVehicleDetails: Boolean(outcome.order.vehicle),
          deliveryStage: 'confirmed_db',
          deduplicated: Boolean(outcome.deduplicated),
        });
        setCustomerName('');
        setPhone('');
        setPartDescription('');
        setPartQuantity(1);
        setAdditionalParts([]);
        onUpdateVehicleInfo({ model: '', year: '', plate: '', chassis: '' });
        onToast(`Solicitação ${outcome.protocol} confirmada no banco de dados / ERP!`);
      } else if (outcome.deliveryStage === 'failed') {
        const reason =
          outcome.errorMessage ||
          'O servidor não conseguiu confirmar o registro no banco de dados. Seus dados foram preservados.';
        trackFunnelEvent('quote_submit_error', {
          source: 'site_form_retry',
          channel: 'site_form',
          deliveryStage: 'failed',
          errorCategory: classifyQuoteErrorCategory(reason, 'failed'),
        });
        setNetworkError(reason);
        onToast('Falha no envio. Dados preservados — você pode enviar pelo WhatsApp.');
      } else if (outcome.deliveryStage === 'server_received') {
        onToast(
          `Pedido ${outcome.protocol} recebido pelo servidor, aguardando confirmação completa no banco.`
        );
      } else {
        trackFunnelEvent('quote_submit_error', {
          source: 'site_form_retry',
          channel: 'site_form',
          deliveryStage: 'local_pending',
          errorCategory: 'local_pending_fallback',
        });
        setNetworkError(
          outcome.errorMessage ||
            `Servidor indisponível no momento. O pedido ${outcome.protocol} continua pendente apenas no navegador (não recebido no ERP).`
        );
        onToast('Servidor indisponível. Pedido mantido pendente no navegador.');
      }
    } catch (err) {
      setLiveDeliveryStage('failed');
      const msg =
        err instanceof QuoteSecurityError
          ? err.message
          : 'Falha no envio ao servidor. Seus dados permanecem preservados — tente novamente ou use o WhatsApp.';
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_retry',
        channel: 'site_form',
        deliveryStage: 'failed',
        errorCategory: classifyQuoteErrorCategory(msg, 'failed'),
      });
      setNetworkError(msg);
      onToast(msg);
    } finally {
      inFlightRef.current = false;
      setRetryingSync(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || inFlightRef.current) return;

    setNameError('');
    setPhoneError('');
    setVehicleError('');
    setPartError('');
    setNetworkError('');

    const cleanNome = customerName.trim();
    const cleanPhone = phone.trim();
    const cleanModelo = vehicleInfo.model.trim();
    const cleanAno = vehicleInfo.year.trim();
    const validParts = collectValidParts();

    if (cleanNome.length < 2) {
      setNameError('Informe seu nome completo ou o nome da sua empresa/oficina.');
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_validation',
        channel: 'site_form',
        errorCategory: 'validation_error',
      });
      onToast('Preencha o nome do cliente.');
      document.getElementById('section-customer')?.focus();
      return;
    }

    if (!validatePhone(cleanPhone)) {
      setPhoneError(
        'Informe um WhatsApp / Telefone válido com DDD (ex: 71 98397-8870).'
      );
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_validation',
        channel: 'site_form',
        errorCategory: 'validation_error',
      });
      onToast('Verifique o WhatsApp com DDD.');
      document.getElementById('section-phone')?.focus();
      return;
    }

    if (!cleanModelo || !cleanAno) {
      setVehicleError(
        'Preencha obrigatoriamente a Marca/Modelo/Motor e o Ano do veículo ou máquina.'
      );
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_validation',
        channel: 'site_form',
        errorCategory: 'validation_error',
      });
      onToast('Informe o Modelo/Motor e o Ano do veículo.');
      document
        .getElementById(!cleanModelo ? 'section-vehicle-model' : 'section-vehicle-year')
        ?.focus();
      return;
    }

    if (validParts.length === 0 || validParts[0].description.length < 2) {
      setPartError(
        'Descreva a peça solicitada, código original OEM, medidas ou observações.'
      );
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_validation',
        channel: 'site_form',
        errorCategory: 'validation_error',
      });
      onToast('Descreva a peça que você precisa.');
      document.getElementById('section-notes')?.focus();
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setLiveDeliveryStage('processing');

    try {
      const outcome = await dataSync.processQuoteTransaction({
        customer: {
          name: cleanNome,
          phone: cleanPhone,
          city: 'Atendimento Nacional',
        },
        vehicleInfo,
        items: validParts.map((item) => ({
          sku: 'SOB-DEMANDA',
          name: item.description.slice(0, 180),
          quantity: item.quantity,
          manual: true,
          demo: false,
        })),
        notes: '',
        honeypot,
        onStageChange: (stage) => setLiveDeliveryStage(stage),
      });

      const confirmedInDb =
        outcome.persistedInDatabase === true && outcome.deliveryStage === 'confirmed_db';

      setSubmittedQuote({
        docId: outcome.requestId,
        order: outcome.order,
        syncState: outcome.syncState,
        deliveryStage: outcome.deliveryStage,
        persistedInDatabase: confirmedInDb,
        confirmedAt: outcome.confirmedAt,
        followUpWhatsappUrl: outcome.followUpWhatsappUrl,
        pecaResumo: outcome.pecaSolicitada,
        errorMessage: outcome.errorMessage,
      });

      if (confirmedInDb) {
        formStartedRef.current = false;
        trackFunnelEvent('quote_submit_confirmed', {
          source: 'site_form_submit',
          channel: 'site_form',
          segment: selectedSegmentRef.current,
          itemsCount: validParts.length,
          hasVehicleDetails: Boolean(cleanModelo && cleanAno),
          deliveryStage: 'confirmed_db',
          deduplicated: Boolean(outcome.deduplicated),
        });

        // Clear all form inputs ONLY after confirmed real database persistence
        setCustomerName('');
        setPhone('');
        setPartDescription('');
        setPartQuantity(1);
        setAdditionalParts([]);
        onUpdateVehicleInfo({ model: '', year: '', plate: '', chassis: '' });

        onToast(
          outcome.deduplicated
            ? `Solicitação ${outcome.protocol} já confirmada no banco! Evitamos duplicidade.`
            : `Solicitação ${outcome.protocol} confirmada no banco de dados / ERP!`
        );
      } else if (outcome.deliveryStage === 'server_received') {
        onToast(
          `Pedido ${outcome.protocol} recebido pelo servidor; aguardando confirmação completa no banco.`
        );
      } else if (outcome.deliveryStage === 'failed') {
        trackFunnelEvent('quote_submit_error', {
          source: 'site_form_submit',
          channel: 'site_form',
          segment: selectedSegmentRef.current,
          itemsCount: validParts.length,
          deliveryStage: 'failed',
          errorCategory: classifyQuoteErrorCategory(outcome.errorMessage, 'failed'),
        });
        // Preserve all form fields and report explicit failure
        setNetworkError(
          outcome.errorMessage ||
            'Falha ao confirmar a gravação no banco de dados. Todos os seus dados foram preservados; envie diretamente pelo WhatsApp.'
        );
        onToast('Falha no envio ao servidor. Seus dados foram preservados.');
      } else {
        trackFunnelEvent('quote_submit_error', {
          source: 'site_form_submit',
          channel: 'site_form',
          segment: selectedSegmentRef.current,
          itemsCount: validParts.length,
          deliveryStage: 'local_pending',
          errorCategory: 'local_pending_fallback',
        });
        // local_pending: preserve form data and state clearly it is NOT in the ERP
        setNetworkError(
          outcome.errorMessage ||
            `Servidor indisponível no momento. Seu rascunho (${outcome.protocol}) ficou pendente apenas no navegador e AINDA NÃO foi recebido no ERP. Tente reenviar ou utilize o WhatsApp.`
        );
        onToast(
          `Pedido ${outcome.protocol} pendente no navegador (não recebido no ERP).`
        );
      }
    } catch (err) {
      setLiveDeliveryStage('failed');
      const errMsg =
        err instanceof QuoteSecurityError
          ? err.message
          : 'Falha no envio pelo site no momento. Todos os dados preenchidos foram preservados — tente novamente ou envie sua cotação diretamente pelo WhatsApp.';
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_submit',
        channel: 'site_form',
        segment: selectedSegmentRef.current,
        itemsCount: validParts.length,
        deliveryStage: 'failed',
        errorCategory: classifyQuoteErrorCategory(errMsg, 'failed'),
      });
      setNetworkError(errMsg);
      onToast(
        err instanceof QuoteSecurityError
          ? err.message
          : 'Falha no envio. Dados preservados — use o WhatsApp se preferir.'
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <section id="catalogo" className="relative z-10 py-16 sm:py-24 lg:py-28 scroll-mt-16 sm:scroll-mt-20">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-10 items-start">
          {/* Left Column: Sticky Editorial Side Card */}
          <div className="liquid-glass lg:col-span-4 lg:sticky lg:top-28 space-y-5 sm:space-y-6 border border-white/18 p-5 sm:p-7">
            <div className="font-mono text-xs text-[#ea580c] tracking-wider">
              02. Cotação & Orçamento Sob Demanda
            </div>
            <h2 className="font-display text-2xl sm:text-4xl font-bold text-white leading-tight text-balance">
              A peça certa.{' '}
              <span className="text-[#60a5fa]">Sem rodeios.</span>
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Na <strong>Tem de Tudo Auto Peças e Serviços LTDA</strong>, você
              digita exatamente a peça que precisa para o seu veículo ou máquina.
              Seu pedido cai direto no nosso <strong>Sistema de Gestão</strong> e
              nossa equipe envia a proposta com valores e frete para o seu WhatsApp.
            </p>

            {/* Commercial Trust Highlight */}
            <div className="pt-3 border-t border-white/10 font-mono text-xs text-slate-300 flex items-start sm:items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#10b981] shrink-0 mt-0.5 sm:mt-0" />
              <span>Peças sob demanda com garantia e envio para todo o Brasil</span>
            </div>

            {/* Direct WhatsApp CTA inside Side Card */}
            <div className="pt-4 border-t border-white/10 space-y-2.5">
              <div className="font-mono text-xs text-slate-300">
                Prefere fazer o orçamento direto no WhatsApp?
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Se preferir falar diretamente com um especialista ou enviar foto da
                peça, clique abaixo:
              </p>
              <a
                href={buildDirectQuoteWhatsAppUrl('Card Lateral - Cotação Sob Demanda')}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="sidecard-whatsapp-cta"
                onClick={() =>
                  trackFunnelEvent('whatsapp_click', {
                    source: 'sidecard_whatsapp',
                    channel: 'whatsapp',
                  })
                }
                className="animate-whatsapp-pulse w-full min-h-[44px] py-3 px-4 bg-[#10b981] hover:bg-[#34d399] text-[#03251b] font-mono text-xs font-bold tracking-wider inline-flex items-center justify-center gap-2 text-center transition-colors"
              >
                <MessageSquare className="w-4 h-4 shrink-0" />
                <span>FALAR COM A EQUIPE NO WHATSAPP</span>
                <ArrowUpRight className="w-4 h-4 shrink-0" />
              </a>
            </div>

            {/* Interactive 3D Subsystem Camera Focus */}
            <div className="pt-4 border-t border-white/10 space-y-2.5">
              <div className="font-mono text-xs text-slate-400">
                Ângulo 3D do Subsistema em Foco:
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
                {(
                  [
                    ['all', 'Conjunto Completo'],
                    ['brake', 'Freios & Pinça'],
                    ['engine', 'Motor Diesel'],
                    ['spring', 'Suspensão & 2SN'],
                  ] as [SubsystemId, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onFocusSubsystem(id)}
                    className={`min-h-[40px] px-3 py-2 font-mono text-xs text-left border transition-colors whitespace-nowrap truncate cursor-pointer ${
                      focusedSubsystem === id
                        ? 'bg-[#ea580c] text-white border-[#ea580c] font-semibold'
                        : 'bg-[#0a1931]/80 text-slate-300 border-white/12 hover:border-white/30'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Streamlined On-Demand Quote Form */}
          <div className="liquid-glass lg:col-span-8 border border-white/18 p-4 sm:p-8 space-y-5 sm:space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 pb-4 sm:pb-5 border-b border-white/12">
              <div>
                <div className="font-mono text-[11px] sm:text-xs text-[#ea580c] tracking-wider break-words">
                  TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA · WHATSAPP {WHATSAPP_DISPLAY}
                </div>
                <h3 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1">
                  Solicitar Orçamento Rápido
                </h3>
              </div>

              <button
                type="button"
                onClick={handleExportPdf}
                disabled={exportingPdf}
                title="Exportar cotação como PDF formal"
                className="w-full sm:w-auto min-h-[42px] px-3.5 py-2.5 bg-[#0f1f38] hover:bg-[#162b4d] border border-[#ea580c]/50 text-white font-mono text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <FileDown className="w-4 h-4 text-[#ea580c] shrink-0" />
                <span>Exportar PDF</span>
              </button>
            </div>

            {/* Explicit Failure Alert with Preserved Data & Pre-filled WhatsApp Fallback */}
            {networkError && (
              <div
                role="alert"
                data-testid="section-quote-error"
                data-delivery-stage={liveDeliveryStage || 'failed'}
                className="p-5 bg-[#2c1215] border border-red-500/70 space-y-3 text-red-100"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs sm:text-sm leading-relaxed">
                    <div className="font-mono font-bold text-red-300">
                      FALHA NO ENVIO — SEUS DADOS FORAM PRESERVADOS (NÃO RECEBIDO NO ERP)
                    </div>
                    <p>{networkError}</p>
                  </div>
                </div>
                <div className="pt-1 flex flex-wrap items-center gap-2.5">
                  <a
                    href={
                      submittedQuote?.followUpWhatsappUrl ||
                      buildDirectQuoteWhatsAppUrl({
                        modelo: vehicleInfo.model,
                        ano: vehicleInfo.year,
                        peca: buildCompletePartDescription() || partDescription,
                        pecasLista: collectValidParts().map(
                          (p) => `${p.description} (Qtd: ${p.quantity})`
                        ),
                      })
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="section-error-whatsapp-cta"
                    onClick={() =>
                      trackFunnelEvent('whatsapp_click', {
                        source: 'site_form_error_fallback',
                        channel: 'whatsapp',
                        deliveryStage: liveDeliveryStage || 'failed',
                      })
                    }
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#10b981] hover:bg-[#34d399] text-[#03251b] font-mono text-xs font-bold transition-colors"
                  >
                    <MessageSquare className="w-4 h-4 shrink-0" />
                    <span>Falar com a equipe no WhatsApp ({WHATSAPP_DISPLAY})</span>
                    <ArrowUpRight className="w-4 h-4 shrink-0" />
                  </a>
                </div>
              </div>
            )}

            {/* Live Processing / Server Received Progress Banner */}
            {(submitting || retryingSync) &&
              (liveDeliveryStage === 'processing' || liveDeliveryStage === 'server_received') && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="section-quote-progress"
                  data-delivery-stage={liveDeliveryStage}
                  className="p-4 sm:p-5 bg-[#0a1d38] border border-[#60a5fa]/60 flex items-start gap-3 text-slate-100"
                >
                  {liveDeliveryStage === 'server_received' ? (
                    <Server className="w-5 h-5 text-[#60a5fa] shrink-0 mt-0.5 animate-pulse" />
                  ) : (
                    <Loader2 className="w-5 h-5 text-[#60a5fa] shrink-0 mt-0.5 animate-spin" />
                  )}
                  <div className="space-y-1">
                    <div className="font-mono text-xs sm:text-sm font-bold text-[#93c5fd]">
                      {liveDeliveryStage === 'server_received'
                        ? 'PEDIDO RECEBIDO PELO SERVIDOR — AGUARDANDO CONFIRMAÇÃO NO BANCO...'
                        : 'PEDIDO EM PROCESSAMENTO — VALIDANDO E ENVIANDO AO SERVIDOR...'}
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Aguarde enquanto confirmamos a gravação definitiva no banco de dados do ERP.
                      Nenhuma confirmação será exibida antes da conclusão real.
                    </p>
                  </div>
                </div>
              )}

            {/* Intuitive On-Demand Quote Form */}
            <form
              id="main-quote-form"
              data-testid="on-demand-quote-section-form"
              onFocus={() => markFormStarted('site_form_focus')}
              onSubmit={handleSubmit}
              className="space-y-5"
            >
              {/* Anti-bot Honeypot Field (Invisible to human visitors) */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="section-company-website">Website</label>
                <input
                  id="section-company-website"
                  name="companyWebsite"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                />
              </div>

              {/* 1. Dados de Contato (Nome e WhatsApp) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="section-customer"
                    className="block font-mono text-xs text-slate-300 mb-1.5"
                  >
                    1. NOME DO CLIENTE / EMPRESA *
                  </label>
                  <input
                    id="section-customer"
                    name="customer"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    aria-invalid={Boolean(nameError)}
                    aria-describedby={nameError ? 'section-customer-error' : undefined}
                    value={customerName}
                    onChange={(e) => {
                      setCustomerName(e.target.value);
                      if (nameError) setNameError('');
                    }}
                    placeholder="Ex.: João Silva / Transportadora Bahia Diesel"
                    className="liquid-glass-input w-full px-3.5 py-3 border border-white/20 text-sm text-white placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                  />
                  {nameError && (
                    <p
                      id="section-customer-error"
                      role="alert"
                      className="text-xs text-amber-400 font-mono mt-1"
                    >
                      {nameError}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="section-phone"
                    className="block font-mono text-xs text-slate-300 mb-1.5"
                  >
                    2. WHATSAPP / TELEFONE COM DDD *
                  </label>
                  <input
                    id="section-phone"
                    name="phone"
                    type="tel"
                    inputMode="tel"
                    required
                    maxLength={22}
                    aria-invalid={Boolean(phoneError)}
                    aria-describedby={phoneError ? 'section-phone-error' : undefined}
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (phoneError) setPhoneError('');
                    }}
                    placeholder="(71) 98397-8870"
                    className="liquid-glass-input w-full px-3.5 py-3 border border-white/20 text-sm text-white placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                  />
                  {phoneError && (
                    <p
                      id="section-phone-error"
                      role="alert"
                      className="text-xs text-amber-400 font-mono mt-1"
                    >
                      {phoneError}
                    </p>
                  )}
                </div>
              </div>

              {/* 2. Dados do Veículo / Máquina */}
              <div className="liquid-glass-sub p-4 sm:p-5 border border-white/16 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                  <span className="font-mono text-xs text-[#ea580c] font-semibold">
                    3. DADOS DO VEÍCULO / MÁQUINA (MARCA, MODELO, MOTOR E ANO) *
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    Placa e Chassi opcionais para conferência técnica
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                  <div className="sm:col-span-8">
                    <label
                      htmlFor="section-vehicle-model"
                      className="block font-mono text-xs text-slate-300 mb-1.5"
                    >
                      MARCA, MODELO E MOTOR DO VEÍCULO / MÁQUINA *
                    </label>
                    <input
                      id="section-vehicle-model"
                      name="vehicle"
                      type="text"
                      required
                      maxLength={160}
                      aria-invalid={Boolean(vehicleError && !vehicleInfo.model.trim())}
                      aria-describedby={vehicleError ? 'section-vehicle-error' : undefined}
                      value={vehicleInfo.model}
                      onChange={(e) => {
                        onUpdateVehicleInfo({
                          ...vehicleInfo,
                          model: e.target.value,
                        });
                        if (vehicleError) setVehicleError('');
                      }}
                      placeholder="Ex.: Mercedes-Benz Atego 2426 Motor OM 926 / Trator Valtra BH180 / Hilux 2.8"
                      className="liquid-glass-input w-full px-3.5 py-2.5 border border-white/20 text-sm text-white placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label
                      htmlFor="section-vehicle-year"
                      className="block font-mono text-xs text-slate-300 mb-1.5"
                    >
                      ANO *
                    </label>
                    <input
                      id="section-vehicle-year"
                      name="vehicleYear"
                      type="text"
                      required
                      maxLength={20}
                      aria-invalid={Boolean(vehicleError && !vehicleInfo.year.trim())}
                      aria-describedby={vehicleError ? 'section-vehicle-error' : undefined}
                      value={vehicleInfo.year}
                      onChange={(e) => {
                        onUpdateVehicleInfo({
                          ...vehicleInfo,
                          year: e.target.value,
                        });
                        if (vehicleError) setVehicleError('');
                      }}
                      placeholder="Ex.: 2021/2022"
                      className="liquid-glass-input w-full px-3.5 py-2.5 border border-white/20 text-sm text-white placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-5">
                    <label
                      htmlFor="section-vehicle-plate"
                      className="block font-mono text-xs text-slate-300 mb-1.5"
                    >
                      PLACA (OPCIONAL)
                    </label>
                    <input
                      id="section-vehicle-plate"
                      name="vehiclePlate"
                      type="text"
                      maxLength={12}
                      value={vehicleInfo.plate}
                      onChange={(e) =>
                        onUpdateVehicleInfo({
                          ...vehicleInfo,
                          plate: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="Ex.: ABC1D23"
                      className="liquid-glass-input w-full px-3.5 py-2.5 border border-white/20 text-sm text-white font-mono uppercase placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-7">
                    <label
                      htmlFor="section-vehicle-chassis"
                      className="block font-mono text-xs text-slate-300 mb-1.5"
                    >
                      CHASSI / Nº DE SÉRIE (OPCIONAL)
                    </label>
                    <input
                      id="section-vehicle-chassis"
                      name="vehicleChassis"
                      type="text"
                      maxLength={40}
                      value={vehicleInfo.chassis}
                      onChange={(e) =>
                        onUpdateVehicleInfo({
                          ...vehicleInfo,
                          chassis: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="Ex.: 9BM958... (para conferência exata da aplicação)"
                      className="liquid-glass-input w-full px-3.5 py-2.5 border border-white/20 text-sm text-white font-mono uppercase placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                    />
                  </div>
                </div>

                {vehicleError && (
                  <p
                    id="section-vehicle-error"
                    role="alert"
                    className="text-xs text-amber-400 font-mono"
                  >
                    {vehicleError}
                  </p>
                )}
              </div>

              {/* 4. Descrição da Peça Solicitada + Botão "+ Incluir outra peça" + Card Verde de Sucesso */}
              <div className="liquid-glass-sub p-4 sm:p-5 border border-white/16 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/10 pb-3">
                  <label
                    htmlFor="section-notes"
                    className="font-mono text-xs text-[#ea580c] font-semibold leading-relaxed"
                  >
                    4. DESCRIÇÃO DA PEÇA SOLICITADA (CÓDIGO ORIGINAL, MEDIDAS OU OBSERVAÇÕES) *
                  </label>
                  <button
                    type="button"
                    data-testid="add-another-part-btn"
                    onClick={handleAddAnotherPart}
                    className="w-full sm:w-auto min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[#0f2442] hover:bg-[#ea580c] text-white border border-[#ea580c]/60 font-mono text-xs font-bold transition-colors cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>+ Incluir outra peça</span>
                  </button>
                </div>

                {/* Quick B2B Application & Segment Helper Chips */}
                <div className="space-y-1.5">
                  <span className="block font-mono text-[11px] text-slate-400">
                    ATALHOS DE SEGMENTO / APLICAÇÃO (CLIQUE PARA PREENCHER RAPIDAMENTE):
                  </span>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Atalhos de segmento de aplicação">
                    {[
                      { label: 'Linha Pesada / Diesel', prefix: '[Linha Pesada / Diesel] ' },
                      { label: 'Máquinas Agrícolas', prefix: '[Máquinas Agrícolas] ' },
                      { label: 'Mangueira Hidráulica 2SN/4SH', prefix: '[Mangueira Hidráulica Alta Pressão] ' },
                      { label: 'Utilitários / Pick-ups', prefix: '[Utilitários / Pick-ups] ' },
                      { label: 'Linha Leve', prefix: '[Linha Leve] ' },
                      { label: 'Embarcações', prefix: '[Embarcações / Marítimo] ' },
                    ].map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          selectedSegmentRef.current = chip.label;
                          markFormStarted('site_form_segment_chip');
                          setPartDescription((prev) =>
                            prev.includes(chip.prefix.trim())
                              ? prev
                              : `${chip.prefix}${prev}`.trimStart()
                          );
                          if (partError) setPartError('');
                          document.getElementById('section-notes')?.focus();
                        }}
                        className="px-2.5 py-1.5 bg-[#09162b] hover:bg-[#162a4a] border border-white/15 hover:border-[#ea580c] text-slate-200 hover:text-white font-mono text-[11px] transition-colors cursor-pointer"
                      >
                        + {chip.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Primary Part Input + Quantity */}
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                    <div className="sm:col-span-9">
                      <textarea
                        id="section-notes"
                        name="peca_solicitada"
                        required
                        maxLength={1200}
                        rows={3}
                        aria-invalid={Boolean(partError)}
                        aria-describedby={partError ? 'section-notes-error' : undefined}
                        value={partDescription}
                        onChange={(e) => {
                          setPartDescription(e.target.value);
                          if (partError) setPartError('');
                        }}
                        placeholder="Descreva a peça ou mangueira que você precisa, código original OEM (se tiver), medidas ou especificações técnicas..."
                        className="liquid-glass-input w-full px-3.5 py-2.5 border border-white/20 text-sm text-white placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none resize-y"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label
                        htmlFor="section-part-qty"
                        className="block font-mono text-[11px] text-slate-400 mb-1"
                      >
                        QUANTIDADE
                      </label>
                      <div className="liquid-glass-input flex items-center border border-white/20 min-h-[42px]">
                        <button
                          type="button"
                          aria-label="Diminuir quantidade da peça principal"
                          onClick={() =>
                            setPartQuantity((prev) => clampQuantity(prev - 1))
                          }
                          className="min-w-[40px] min-h-[40px] px-3 py-2 text-slate-300 hover:text-white font-mono text-sm cursor-pointer"
                        >
                          -
                        </button>
                        <input
                          id="section-part-qty"
                          type="number"
                          min={1}
                          max={999}
                          value={partQuantity}
                          onChange={(e) =>
                            setPartQuantity(clampQuantity(e.target.value))
                          }
                          className="w-full text-center bg-transparent text-white font-mono text-sm py-2 focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label="Aumentar quantidade da peça principal"
                          onClick={() =>
                            setPartQuantity((prev) => clampQuantity(prev + 1))
                          }
                          className="min-w-[40px] min-h-[40px] px-3 py-2 text-slate-300 hover:text-white font-mono text-sm cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Additional Parts Dynamically Added */}
                  {additionalParts.length > 0 && (
                    <div className="space-y-3 pt-2 border-t border-white/10">
                      <div className="font-mono text-xs text-slate-300">
                        PEÇAS ADICIONAIS PARA O MESMO VEÍCULO ({additionalParts.length}):
                      </div>
                      {additionalParts.map((item, idx) => (
                        <div
                          key={item.id}
                          data-testid={`additional-part-row-${idx}`}
                          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end p-3 liquid-glass-sub"
                        >
                          <div className="sm:col-span-8">
                            <label
                              htmlFor={`extra-part-desc-${item.id}`}
                              className="block font-mono text-[11px] text-[#60a5fa] mb-1"
                            >
                              PEÇA #{idx + 2} (NOME, CÓDIGO OEM OU MEDIDA)
                            </label>
                            <input
                              id={`extra-part-desc-${item.id}`}
                              type="text"
                              maxLength={300}
                              value={item.description}
                              onChange={(e) =>
                                handleUpdateAdditionalPart(item.id, {
                                  description: e.target.value,
                                })
                              }
                              placeholder={`Ex.: Peça adicional #${idx + 2} (filtro, válvula, mangueira, retentor...)`}
                              className="w-full min-h-[42px] px-3 py-2 liquid-glass-input border border-white/20 text-sm text-white placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                            />
                          </div>

                          <div className="sm:col-span-4 flex items-end gap-2">
                            <div className="flex-1">
                              <label
                                htmlFor={`extra-part-qty-${item.id}`}
                                className="block font-mono text-[11px] text-slate-400 mb-1"
                              >
                                QTD
                              </label>
                              <div className="flex items-center liquid-glass-input border border-white/20 min-h-[42px]">
                                <button
                                  type="button"
                                  aria-label={`Diminuir quantidade da peça ${idx + 2}`}
                                  onClick={() =>
                                    handleUpdateAdditionalPart(item.id, {
                                      quantity: clampQuantity(item.quantity - 1),
                                    })
                                  }
                                  className="min-w-[36px] min-h-[40px] px-2.5 py-1.5 text-slate-300 hover:text-white font-mono text-xs cursor-pointer"
                                >
                                  -
                                </button>
                                <input
                                  id={`extra-part-qty-${item.id}`}
                                  type="number"
                                  min={1}
                                  max={999}
                                  value={item.quantity}
                                  onChange={(e) =>
                                    handleUpdateAdditionalPart(item.id, {
                                      quantity: clampQuantity(e.target.value),
                                    })
                                  }
                                  className="w-full text-center bg-transparent text-white font-mono text-xs py-1.5 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  aria-label={`Aumentar quantidade da peça ${idx + 2}`}
                                  onClick={() =>
                                    handleUpdateAdditionalPart(item.id, {
                                      quantity: clampQuantity(item.quantity + 1),
                                    })
                                  }
                                  className="min-w-[36px] min-h-[40px] px-2.5 py-1.5 text-slate-300 hover:text-white font-mono text-xs cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                            </div>

                            <button
                              type="button"
                              aria-label={`Remover peça adicional ${idx + 2}`}
                              onClick={() => handleRemoveAdditionalPart(item.id)}
                              className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center p-2.5 text-slate-300 hover:text-red-400 border border-white/15 hover:border-red-400/50 transition-colors cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleAddAnotherPart}
                      className="inline-flex items-center gap-1.5 font-mono text-xs text-[#60a5fa] hover:text-white underline underline-offset-4 cursor-pointer text-left"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#ea580c] shrink-0" />
                      <span>+ Incluir outra peça ao mesmo orçamento</span>
                    </button>
                    {additionalParts.length > 0 && (
                      <span className="font-mono text-[11px] text-slate-400">
                        Total de itens no pedido: {1 + additionalParts.length}
                      </span>
                    )}
                  </div>
                </div>

                {partError && (
                  <p
                    id="section-notes-error"
                    role="alert"
                    className="text-xs text-amber-400 font-mono mt-1"
                  >
                    {partError}
                  </p>
                )}

                {/* Explicit 5-State Status Feedback Card (No False Confirmations) */}
                {submittedQuote && (() => {
                  const isConfirmedDb =
                    submittedQuote.persistedInDatabase === true &&
                    submittedQuote.deliveryStage === 'confirmed_db';
                  const isServerReceived = submittedQuote.deliveryStage === 'server_received';
                  const isFailed = submittedQuote.deliveryStage === 'failed';

                  const cardTheme = isConfirmedDb
                    ? 'bg-[#06281e] border-[#10b981]'
                    : isServerReceived
                      ? 'bg-[#0a1d38] border-[#60a5fa]'
                      : isFailed
                        ? 'bg-[#2c1215] border-red-500'
                        : 'bg-[#2b1d07] border-amber-400';

                  const borderSub = isConfirmedDb
                    ? 'border-[#10b981]/30'
                    : isServerReceived
                      ? 'border-[#60a5fa]/30'
                      : isFailed
                        ? 'border-red-500/40'
                        : 'border-amber-400/30';

                  const titleColor = isConfirmedDb
                    ? 'text-[#34d399]'
                    : isServerReceived
                      ? 'text-[#93c5fd]'
                      : isFailed
                        ? 'text-red-300'
                        : 'text-amber-300';

                  const badgeStyle = isConfirmedDb
                    ? 'bg-[#03251b] border-[#10b981]/50 text-[#34d399]'
                    : isServerReceived
                      ? 'bg-[#07152a] border-[#60a5fa]/50 text-[#93c5fd]'
                      : isFailed
                        ? 'bg-[#1f0a0c] border-red-500/50 text-red-300'
                        : 'bg-[#1f1404] border-amber-400/50 text-amber-300';

                  const boxTheme = isConfirmedDb
                    ? 'bg-[#041d15] border-[#10b981]/30'
                    : isServerReceived
                      ? 'bg-[#07152a] border-[#60a5fa]/30'
                      : isFailed
                        ? 'bg-[#1f0a0c] border-red-500/30'
                        : 'bg-[#1b1204] border-amber-400/30';

                  return (
                    <div
                      id="section-order-result"
                      data-testid="section-quote-success"
                      data-sync-state={submittedQuote.syncState}
                      data-delivery-stage={submittedQuote.deliveryStage}
                      data-persisted-db={String(isConfirmedDb)}
                      role="status"
                      aria-live="polite"
                      className={`mt-4 p-4 sm:p-6 border-2 space-y-4 shadow-2xl ${cardTheme}`}
                    >
                      <div
                        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3 ${borderSub}`}
                      >
                        <div
                          className={`flex items-start sm:items-center gap-2 font-mono text-xs sm:text-sm font-bold ${titleColor}`}
                        >
                          {isConfirmedDb ? (
                            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
                          ) : isServerReceived ? (
                            <Server className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
                          ) : isFailed ? (
                            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
                          ) : (
                            <Clock className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
                          )}
                          <span className="break-words">
                            {isConfirmedDb
                              ? `SOLICITAÇÃO CONFIRMADA NO BANCO (${submittedQuote.order.protocol})`
                              : isServerReceived
                                ? `PEDIDO RECEBIDO PELO SERVIDOR (${submittedQuote.order.protocol}) — CONFIRMAÇÃO PARCIAL`
                                : isFailed
                                  ? `FALHA NO ENVIO (${submittedQuote.order.protocol}) — NÃO RECEBIDO NO ERP`
                                  : `PEDIDO PENDENTE NO NAVEGADOR (${submittedQuote.order.protocol}) — NÃO RECEBIDO NO ERP`}
                          </span>
                        </div>
                        <span
                          className={`self-start sm:self-auto px-2.5 py-1 font-mono text-[11px] whitespace-nowrap border ${badgeStyle}`}
                        >
                          {isConfirmedDb
                            ? 'CONFIRMADO NO BANCO / ERP'
                            : isServerReceived
                              ? 'RECEBIDO PELO SERVIDOR'
                              : isFailed
                                ? 'FALHA NO ENVIO'
                                : 'PENDENTE NO NAVEGADOR'}
                        </span>
                      </div>

                      <div className="space-y-2 text-xs sm:text-sm text-slate-100 leading-relaxed">
                        {isConfirmedDb ? (
                          <>
                            <p>
                              Olá <strong>{submittedQuote.order.customer.name}</strong>! Sua
                              solicitação foi <strong>confirmada persistentemente no banco de dados</strong>{' '}
                              e já está disponível no <strong>Sistema de Gestão (ERP)</strong> da{' '}
                              <strong>Tem de Tudo Auto Peças e Serviços LTDA</strong>.
                            </p>
                            <p className="text-slate-200">
                              <strong className="text-[#34d399]">Próximo passo do atendimento:</strong>{' '}
                              nossa equipe técnica confere a compatibilidade da peça e retorna com
                              valores, disponibilidade e frete no seu WhatsApp (
                              <strong>{submittedQuote.order.customer.phone}</strong>) em horário
                              comercial (Seg–Sex, 08:00 às 18:00). Se quiser enviar fotos da peça ou
                              agilizar agora no WhatsApp <strong>{WHATSAPP_DISPLAY}</strong>, use os
                              botões abaixo:
                            </p>
                          </>
                        ) : isServerReceived ? (
                          <p>
                            Olá <strong>{submittedQuote.order.customer.name}</strong>! O servidor recebeu
                            seu pedido ({submittedQuote.order.protocol}), mas a confirmação final em todas
                            as coleções do banco ainda não terminou. Clique em{' '}
                            <strong>Reenviar Solicitação Agora</strong> ou fale no WhatsApp abaixo.
                          </p>
                        ) : isFailed ? (
                          <>
                            <p>
                              Olá <strong>{submittedQuote.order.customer.name}</strong>! Ocorreu uma{' '}
                              <strong>falha ao enviar sua solicitação ao servidor</strong>. Este pedido{' '}
                              <strong>NÃO foi recebido no ERP</strong>, mas todos os dados preenchidos
                              foram preservados.
                            </p>
                            {submittedQuote.errorMessage && (
                              <p className="text-red-200 font-mono text-xs">
                                Detalhe: {submittedQuote.errorMessage}
                              </p>
                            )}
                            <p className="text-slate-200">
                              Você pode tentar reenviar abaixo ou concluir imediatamente pelo nosso
                              WhatsApp <strong>{WHATSAPP_DISPLAY}</strong> com todos os dados preenchidos:
                            </p>
                          </>
                        ) : (
                          <>
                            <p>
                              Olá <strong>{submittedQuote.order.customer.name}</strong>! Como o servidor
                              estava indisponível, guardamos um{' '}
                              <strong>rascunho pendente apenas neste navegador</strong> (referência local{' '}
                              <strong>{submittedQuote.order.protocol}</strong>). Atenção: este pedido{' '}
                              <strong>AINDA NÃO foi recebido no ERP</strong>.
                            </p>
                            <p className="text-slate-200">
                              Clique em <strong>Reenviar Solicitação Agora</strong> para gravar no banco
                              sem duplicar seu pedido, ou envie diretamente pelo nosso WhatsApp{' '}
                              <strong>{WHATSAPP_DISPLAY}</strong> com todos os itens preenchidos:
                            </p>
                          </>
                        )}
                      </div>

                      <div
                        className={`p-3.5 font-mono text-xs text-slate-200 space-y-1.5 break-words border ${boxTheme}`}
                      >
                        <div>
                          <span className="text-slate-400">
                            {isConfirmedDb
                              ? 'PROTOCOLO CONFIRMADO / ID NO BANCO:'
                              : 'REFERÊNCIA LOCAL TEMPORÁRIA (NÃO CONFIRMADA NO ERP):'}
                          </span>{' '}
                          <strong className="text-white">
                            {submittedQuote.order.protocol}
                          </strong>
                          {isConfirmedDb && (
                            <span className="text-slate-400"> · ID: {submittedQuote.docId}</span>
                          )}
                        </div>
                        {isConfirmedDb && submittedQuote.confirmedAt && (
                          <div>
                            <span className="text-slate-400">CONFIRMAÇÃO NO BANCO:</span>{' '}
                            <strong className="text-[#34d399]">
                              {new Date(submittedQuote.confirmedAt).toLocaleString('pt-BR')}
                            </strong>
                          </div>
                        )}
                        <div>
                          <span className="text-slate-400">VEÍCULO / MÁQUINA:</span>{' '}
                          <strong className="text-white">
                            {submittedQuote.order.vehicle}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-400">PEÇA(S) SOLICITADA(S):</span>{' '}
                          <strong className={titleColor}>
                            {submittedQuote.pecaResumo}
                          </strong>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-1">
                        {!isConfirmedDb && (
                          <button
                            type="button"
                            data-testid="retry-pending-quote-btn"
                            disabled={retryingSync}
                            onClick={handleRetryPendingQuote}
                            className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-3.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-mono text-xs font-bold tracking-wider transition-colors cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-4 h-4 shrink-0 ${
                                retryingSync ? 'animate-spin' : ''
                              }`}
                            />
                            <span>
                              {retryingSync
                                ? 'REENVIANDO SOLICITAÇÃO...'
                                : 'REENVIAR SOLICITAÇÃO AGORA'}
                            </span>
                          </button>
                        )}

                        <a
                          href={submittedQuote.followUpWhatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="section-followup-whatsapp-link"
                          onClick={() =>
                            trackFunnelEvent('whatsapp_click', {
                              source: isConfirmedDb
                                ? 'site_form_confirmed_followup'
                                : 'site_form_pending_followup',
                              channel: 'whatsapp',
                              deliveryStage: submittedQuote.deliveryStage,
                            })
                          }
                          className="animate-whatsapp-pulse w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-3.5 bg-[#10b981] hover:bg-[#34d399] text-[#03251b] font-mono text-xs font-bold tracking-wider text-center transition-colors"
                        >
                          <MessageSquare className="w-4 h-4 shrink-0" />
                          <span>
                            FALAR COM A EQUIPE NO WHATSAPP ({WHATSAPP_DISPLAY})
                          </span>
                          <ArrowUpRight className="w-4 h-4 shrink-0" />
                        </a>

                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const { createOrderPdfPayload, exportQuoteToPdf } =
                                await import('../utils/pdfExport');
                              const filename = await exportQuoteToPdf(
                                createOrderPdfPayload(submittedQuote.order)
                              );
                              onToast(
                                `PDF ${submittedQuote.order.protocol} gerado (${filename})`
                              );
                            } catch {
                              onToast('Erro ao gerar o PDF do pedido.');
                            }
                          }}
                          className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-3.5 bg-[#0b172b] border border-white/25 hover:border-[#ea580c] text-white font-mono text-xs font-bold transition-colors cursor-pointer"
                        >
                          <FileDown className="w-4 h-4 text-[#ea580c] shrink-0" />
                          <span>
                            {isConfirmedDb
                              ? 'Baixar Comprovante em PDF'
                              : 'Baixar Rascunho Local em PDF'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Submit & Alternative Actions */}
              <div className="space-y-3 pt-2">
                <div className="text-xs text-slate-300 leading-relaxed font-mono bg-[#061020] border border-white/10 px-3.5 py-2.5 space-y-1.5">
                  <p>
                    <strong className="text-[#34d399]">TRANSPARÊNCIA E PRIVACIDADE (LGPD):</strong>{' '}
                    Seus dados são utilizados exclusivamente para conferência técnica de compatibilidade e retorno comercial desta cotação pelo nosso WhatsApp oficial ({WHATSAPP_DISPLAY}) ou Central ({SECONDARY_PHONE_DISPLAY}).
                  </p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    {onOpenPrivacyPolicy ? (
                      <button
                        type="button"
                        data-testid="section-privacy-policy-btn"
                        onClick={onOpenPrivacyPolicy}
                        className="text-[#60a5fa] hover:text-white underline underline-offset-4 cursor-pointer"
                      >
                        Ler Política de Privacidade (LGPD)
                      </button>
                    ) : (
                      <a
                        href="/privacidade"
                        className="text-[#60a5fa] hover:text-white underline underline-offset-4"
                      >
                        Ler Política de Privacidade (LGPD)
                      </a>
                    )}
                    <span className="text-slate-400">
                      Sem envio de dados pessoais para analytics.
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  data-testid="quick-quote-submit-btn"
                  disabled={submitting}
                  className="w-full py-4 px-6 bg-[#10b981] hover:bg-[#34d399] text-[#03251b] font-mono text-xs sm:text-sm font-bold tracking-wider inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                >
                  <span>
                    {submitting
                      ? liveDeliveryStage === 'server_received'
                        ? 'CONFIRMANDO NO BANCO DE DADOS...'
                        : 'PROCESSANDO E ENVIANDO AO SERVIDOR...'
                      : 'SOLICITAR ORÇAMENTO'}
                  </span>
                  <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    disabled={exportingPdf}
                    className="w-full py-3.5 px-4 bg-[#0f1f38] hover:bg-[#162b4d] border border-[#ea580c]/70 text-white font-mono text-xs font-bold tracking-wider inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <FileDown className="w-4 h-4 text-[#ea580c] shrink-0" />
                    <span>
                      {exportingPdf
                        ? 'GERANDO PDF...'
                        : 'BAIXAR COTAÇÃO EM PDF TIMBRADO'}
                    </span>
                  </button>

                  <a
                    href={buildDirectQuoteWhatsAppUrl({
                      modelo: vehicleInfo.model,
                      ano: vehicleInfo.year,
                      peca: buildCompletePartDescription() || partDescription,
                      pecasLista: collectValidParts().map(
                        (p) => `${p.description} (Qtd: ${p.quantity})`
                      ),
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="direct-whatsapp-fallback-btn"
                    onClick={() =>
                      trackFunnelEvent('whatsapp_click', {
                        source: 'site_form_direct_whatsapp',
                        channel: 'whatsapp',
                        segment: selectedSegmentRef.current,
                      })
                    }
                    className="animate-whatsapp-pulse w-full py-3.5 px-4 bg-[#0a1931] hover:bg-[#162a4a] border border-[#10b981]/60 text-white font-mono text-xs font-bold tracking-wider inline-flex items-center justify-center gap-2 transition-colors text-center"
                  >
                    <MessageSquare className="w-4 h-4 text-[#10b981] shrink-0" />
                    <span>FALAR COM A EQUIPE NO WHATSAPP</span>
                  </a>
                </div>
              </div>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
});
