import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Trash2,
  Plus,
  ArrowUpRight,
  CheckCircle2,
  FileDown,
  AlertTriangle,
  MessageSquare,
  RefreshCw,
  Loader2,
  Server,
  Clock,
} from 'lucide-react';
import {
  CartItem,
  OrderRecord,
  OrderSyncState,
  QuoteDeliveryStage,
  VehicleIdentification,
  WHATSAPP_DISPLAY,
  clampQuantity,
  validatePhone,
  formatVehicleIdentification,
  buildDirectQuoteWhatsAppUrl,
  generateUid,
} from '../utils/catalogLogic';
import { SolicitacaoOrcamentoInput, dataSync } from '../utils/dataSync';
import { QuoteSecurityError } from '../utils/quoteSecurity';
import {
  classifyQuoteErrorCategory,
  trackFunnelEvent,
} from '../utils/conversionAnalytics';

interface QuoteDialogProps {
  isOpen: boolean;
  focusManualInput: boolean;
  onClose: () => void;
  cart: CartItem[];
  onUpdateQuantity: (index: number, quantity: number) => void;
  onRemoveItem: (index: number) => void;
  onAddManualItem: (name: string) => void;
  onClearCart: () => void;
  onSaveOrder: (order: OrderRecord) => Promise<OrderRecord>;
  onSubmitSolicitacao: (input: SolicitacaoOrcamentoInput) => Promise<string>;
  onToast: (msg: string) => void;
  vehicleInfo: VehicleIdentification;
  onUpdateVehicleInfo: (info: VehicleIdentification) => void;
  onOpenPrivacyPolicy?: () => void;
}

export const QuoteDialog: React.FC<QuoteDialogProps> = ({
  isOpen,
  focusManualInput,
  onClose,
  cart,
  onUpdateQuantity,
  onRemoveItem,
  onAddManualItem,
  onClearCart,
  onSaveOrder,
  onSubmitSolicitacao,
  onToast,
  vehicleInfo,
  onUpdateVehicleInfo,
  onOpenPrivacyPolicy,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);

  const [manualName, setManualName] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [notes, setNotes] = useState('');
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

  const markDialogFormStarted = () => {
    if (formStartedRef.current) return;
    formStartedRef.current = true;
    trackFunnelEvent('quote_form_start', {
      source: 'quote_dialog_focus',
      channel: 'quote_dialog',
    });
  };
  const [lastSubmittedOrder, setLastSubmittedOrder] = useState<{
    order: OrderRecord;
    syncState: OrderSyncState;
    deliveryStage: QuoteDeliveryStage;
    persistedInDatabase: boolean;
    confirmedAt?: string;
    followUpWhatsappUrl: string;
    pecaResumo: string;
    solicitacaoId: string;
    errorCode?: string;
    errorMessage?: string;
  } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && !dialog.open) {
      dialog.showModal();
      document.body.style.overflow = 'hidden';
      if (focusManualInput) {
        setTimeout(() => manualInputRef.current?.focus(), 60);
      }
    } else if (!isOpen && dialog.open) {
      dialog.close();
      document.body.style.overflow = '';
    }
  }, [isOpen, focusManualInput]);

  useEffect(() => {
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  const handleManualAdd = () => {
    const trimmed = manualName.trim();
    if (!trimmed) {
      manualInputRef.current?.focus();
      onToast('Descreva a peça ou mangueira que você procura.');
      return;
    }
    onAddManualItem(trimmed);
    setManualName('');
    if (partError) setPartError('');
  };

  const buildEffectiveCart = (): CartItem[] => {
    if (cart.length > 0) return cart;
    const directPartText = notes.trim() || manualName.trim();
    if (!directPartText) return [];
    return [
      {
        id: `manual-${generateUid()}`,
        sku: 'SOB-DEMANDA',
        name: directPartText.slice(0, 180),
        oem: '',
        category: 'Cotação Sob Demanda',
        system: 'Solicitação Direta',
        application:
          formatVehicleIdentification(vehicleInfo) || 'Especificação informada pelo cliente',
        stock: 1,
        demo: false,
        quantity: 1,
        manual: true,
      },
    ];
  };

  const buildPecaSolicitadaString = (effectiveCart: CartItem[]): string => {
    const cartSummary =
      cart.length > 0
        ? cart
            .map(
              (item) =>
                `${item.name}${item.sku && item.sku !== 'MANUAL' ? ` [${item.sku}]` : ''} (Qtd: ${
                  item.quantity
                })`
            )
            .join('; ')
        : '';

    const extraNotes = notes.trim() || manualName.trim();
    const extraVehicleTags = [
      vehicleInfo.plate.trim() ? `Placa: ${vehicleInfo.plate.trim()}` : '',
      vehicleInfo.chassis.trim() ? `Chassi: ${vehicleInfo.chassis.trim()}` : '',
      city.trim() ? `Cidade/UF: ${city.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const segments = [
      cartSummary,
      extraNotes && extraNotes !== cartSummary ? extraNotes : '',
      extraVehicleTags,
    ].filter(Boolean);

    if (segments.length > 0) {
      return segments.join(' — ').slice(0, 2000);
    }

    return effectiveCart
      .map((item) => `${item.name} (Qtd: ${item.quantity})`)
      .join('; ')
      .slice(0, 2000);
  };

  const handleExportCurrentPdf = async () => {
    if (exportingPdf) return;

    if (cart.length === 0 && !notes.trim() && lastSubmittedOrder) {
      setExportingPdf(true);
      try {
        const { createOrderPdfPayload, exportQuoteToPdf } = await import('../utils/pdfExport');
        const filename = await exportQuoteToPdf(createOrderPdfPayload(lastSubmittedOrder.order));
        onToast(`PDF formal gerado: ${filename}`);
      } catch {
        onToast('Não foi possível gerar o PDF da cotação.');
      } finally {
        setExportingPdf(false);
      }
      return;
    }

    const effectiveCart = buildEffectiveCart();
    if (effectiveCart.length === 0) {
      onToast('Adicione ou descreva ao menos uma peça antes de exportar o PDF.');
      manualInputRef.current?.focus();
      return;
    }

    setExportingPdf(true);
    try {
      const { createDraftPdfPayload, exportQuoteToPdf } = await import('../utils/pdfExport');
      const payload = createDraftPdfPayload({
        cart: effectiveCart,
        customerName,
        phone,
        city: city.trim() || 'Atendimento Nacional',
        vehicle: formatVehicleIdentification(vehicleInfo),
        notes,
      });
      const filename = await exportQuoteToPdf(payload);
      onToast(`PDF formal gerado com sucesso (${filename})`);
    } catch {
      onToast('Não foi possível exportar o PDF no momento.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportOrderPdf = async (order: OrderRecord) => {
    try {
      const { createOrderPdfPayload, exportQuoteToPdf } = await import('../utils/pdfExport');
      const filename = await exportQuoteToPdf(createOrderPdfPayload(order));
      onToast(`PDF ${order.protocol} exportado (${filename})`);
    } catch {
      onToast('Erro ao gerar o PDF do pedido.');
    }
  };

  const handleRetryPendingOrder = async () => {
    if (!lastSubmittedOrder || retryingSync || inFlightRef.current) return;
    inFlightRef.current = true;
    setRetryingSync(true);
    setLiveDeliveryStage('processing');
    setNetworkError('');

    try {
      const outcome = await dataSync.retryPendingQuote(
        lastSubmittedOrder.solicitacaoId,
        (stage) => setLiveDeliveryStage(stage),
        lastSubmittedOrder.order
      );
      const confirmedInDb =
        outcome.persistedInDatabase === true && outcome.deliveryStage === 'confirmed_db';

      setLastSubmittedOrder({
        order: outcome.order,
        syncState: outcome.syncState,
        deliveryStage: outcome.deliveryStage,
        persistedInDatabase: confirmedInDb,
        confirmedAt: outcome.confirmedAt,
        followUpWhatsappUrl: outcome.followUpWhatsappUrl,
        pecaResumo: outcome.pecaSolicitada,
        solicitacaoId: outcome.requestId,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
      });

      if (confirmedInDb) {
        formStartedRef.current = false;
        trackFunnelEvent('quote_submit_confirmed', {
          source: 'quote_dialog_retry',
          channel: 'quote_dialog',
          itemsCount: outcome.order.items.length,
          hasVehicleDetails: Boolean(outcome.order.vehicle),
          deliveryStage: 'confirmed_db',
          deduplicated: Boolean(outcome.deduplicated),
        });
        setCustomerName('');
        setPhone('');
        setCity('');
        setNotes('');
        setManualName('');
        onUpdateVehicleInfo({ model: '', engine: '', year: '', plate: '', chassis: '' });
        onClearCart();
        onToast(`Orçamento ${outcome.protocol} confirmado no banco de dados / ERP!`);
      } else if (outcome.deliveryStage === 'failed') {
        const msg =
          outcome.errorMessage ||
          'Falha ao gravar no banco de dados. Seus dados permanecem preservados.';
        trackFunnelEvent('quote_submit_error', {
          source: 'quote_dialog_retry',
          channel: 'quote_dialog',
          deliveryStage: 'failed',
          errorCategory: classifyQuoteErrorCategory(msg, 'failed'),
        });
        setNetworkError(msg);
        onToast('Falha no reenvio. Dados preservados — você pode enviar pelo WhatsApp.');
      } else {
        trackFunnelEvent('quote_submit_error', {
          source: 'quote_dialog_retry',
          channel: 'quote_dialog',
          deliveryStage: 'local_pending',
          errorCategory: 'local_pending_fallback',
        });
        setNetworkError(
          outcome.errorMessage ||
            'Servidor indisponível. Seu pedido continua pendente apenas no navegador (Aguardando código — não recebido no ERP).'
        );
        onToast('Pedido mantido pendente no navegador (Aguardando código).');
      }
    } catch (err) {
      setLiveDeliveryStage('failed');
      const msg =
        err instanceof QuoteSecurityError
          ? err.message
          : 'Não foi possível concluir o reenvio agora. Seus dados foram preservados — tente novamente ou use o WhatsApp.';
      trackFunnelEvent('quote_submit_error', {
        source: 'quote_dialog_retry',
        channel: 'quote_dialog',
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

    if (customerName.trim().length < 2) {
      setNameError('Informe seu nome completo ou o nome da sua empresa/oficina.');
      trackFunnelEvent('quote_submit_error', {
        source: 'quote_dialog_validation',
        channel: 'quote_dialog',
        errorCategory: 'validation_error',
      });
      onToast('Preencha o nome do cliente ou empresa.');
      document.getElementById('customer')?.focus();
      return;
    }

    if (!validatePhone(phone)) {
      setPhoneError('Informe DDD + telefone válido com 10 ou 11 dígitos (ex: 71 98397-8870).');
      trackFunnelEvent('quote_submit_error', {
        source: 'quote_dialog_validation',
        channel: 'quote_dialog',
        errorCategory: 'validation_error',
      });
      onToast('Verifique o WhatsApp / Telefone com DDD.');
      document.getElementById('phone')?.focus();
      return;
    }

    if (!vehicleInfo.model.trim() || !vehicleInfo.year.trim()) {
      setVehicleError(
        'Informe obrigatoriamente a Marca/Modelo do veículo e o Ano.'
      );
      trackFunnelEvent('quote_submit_error', {
        source: 'quote_dialog_validation',
        channel: 'quote_dialog',
        errorCategory: 'validation_error',
      });
      onToast('Informe a Marca/Modelo e o Ano do veículo para enviar a cotação.');
      document
        .getElementById(!vehicleInfo.model.trim() ? 'vehicle' : 'vehicle-year')
        ?.focus();
      return;
    }

    const effectiveCart = buildEffectiveCart();
    const pecaSolicitada = buildPecaSolicitadaString(effectiveCart);

    if (!pecaSolicitada.trim() || effectiveCart.length === 0) {
      setPartError(
        'Descreva a peça solicitada (código original, medidas ou observações) ou adicione um item acima.'
      );
      trackFunnelEvent('quote_submit_error', {
        source: 'quote_dialog_validation',
        channel: 'quote_dialog',
        errorCategory: 'validation_error',
      });
      onToast('Informe a peça solicitada antes de enviar.');
      document.getElementById('notes')?.focus();
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setLiveDeliveryStage('processing');

    try {
      const outcome = await dataSync.processQuoteTransaction({
        customer: {
          name: customerName.trim(),
          phone: phone.trim(),
          city: city.trim() || 'Atendimento Nacional',
        },
        vehicleInfo,
        items: effectiveCart.map((item) => ({
          id: item.id,
          sku: item.sku,
          name: item.name,
          quantity: item.quantity,
          manual: Boolean(item.manual),
          demo: Boolean(item.demo),
        })),
        notes: cart.length > 0 ? notes.trim() : '',
        honeypot,
        onStageChange: (stage) => setLiveDeliveryStage(stage),
      });

      const confirmedInDb =
        outcome.persistedInDatabase === true && outcome.deliveryStage === 'confirmed_db';

      setLastSubmittedOrder({
        order: outcome.order,
        syncState: outcome.syncState,
        deliveryStage: outcome.deliveryStage,
        persistedInDatabase: confirmedInDb,
        confirmedAt: outcome.confirmedAt,
        followUpWhatsappUrl: outcome.followUpWhatsappUrl,
        pecaResumo: outcome.pecaSolicitada,
        solicitacaoId: outcome.requestId,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
      });

      if (confirmedInDb) {
        formStartedRef.current = false;
        trackFunnelEvent('quote_submit_confirmed', {
          source: 'quote_dialog_submit',
          channel: 'quote_dialog',
          itemsCount: effectiveCart.length,
          hasVehicleDetails: Boolean(vehicleInfo.model.trim() && vehicleInfo.year.trim()),
          deliveryStage: 'confirmed_db',
          deduplicated: Boolean(outcome.deduplicated),
        });
        setCustomerName('');
        setPhone('');
        setCity('');
        setNotes('');
        setManualName('');
        onUpdateVehicleInfo({ model: '', engine: '', year: '', plate: '', chassis: '' });
        onClearCart();

        onToast(
          outcome.deduplicated
            ? `Orçamento ${outcome.protocol} já confirmado no banco! Evitamos duplicidade.`
            : `Orçamento ${outcome.protocol} confirmado no banco de dados / ERP!`
        );
      } else if (outcome.deliveryStage === 'server_received') {
        onToast(
          'Orçamento recebido pelo servidor (Aguardando código); aguardando confirmação completa no banco.'
        );
      } else if (outcome.deliveryStage === 'failed') {
        trackFunnelEvent('quote_submit_error', {
          source: 'quote_dialog_submit',
          channel: 'quote_dialog',
          itemsCount: effectiveCart.length,
          deliveryStage: 'failed',
          errorCategory: classifyQuoteErrorCategory(outcome.errorMessage, 'failed'),
        });
        setNetworkError(
          outcome.errorMessage ||
            'Falha ao registrar no banco de dados. Todos os seus dados foram preservados; envie diretamente pelo WhatsApp.'
        );
        onToast('Falha no envio ao servidor. Dados preservados.');
      } else {
        trackFunnelEvent('quote_submit_error', {
          source: 'quote_dialog_submit',
          channel: 'quote_dialog',
          itemsCount: effectiveCart.length,
          deliveryStage: 'local_pending',
          errorCategory: 'local_pending_fallback',
        });
        setNetworkError(
          outcome.errorMessage ||
            'Servidor indisponível: salvamos um rascunho pendente apenas neste navegador (Aguardando código). Ele AINDA NÃO foi recebido no ERP. Tente reenviar ou use o WhatsApp abaixo.'
        );
        onToast('Pedido pendente no navegador (Aguardando código — não recebido no ERP).');
      }
    } catch (err) {
      setLiveDeliveryStage('failed');
      const msg =
        err instanceof QuoteSecurityError
          ? err.message
          : 'Falha no envio ao servidor no momento. Seus dados foram preservados — tente novamente ou envie seu orçamento diretamente pelo WhatsApp.';
      trackFunnelEvent('quote_submit_error', {
        source: 'quote_dialog_submit',
        channel: 'quote_dialog',
        itemsCount: effectiveCart.length,
        deliveryStage: 'failed',
        errorCategory: classifyQuoteErrorCategory(msg, 'failed'),
      });
      setNetworkError(msg);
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
    <dialog
      ref={dialogRef}
      id="quote-dialog"
      aria-labelledby="quote-title"
      onClose={onClose}
      className="m-0 ml-auto p-0 w-full max-w-[600px] h-dvh max-h-dvh bg-[#071122] text-white border-l border-white/20 shadow-2xl overflow-y-auto backdrop:bg-black/75"
    >
      {/* Sticky Drawer Header */}
      <div className="sticky top-0 z-10 bg-[#071122] px-6 py-5 border-b border-white/12 flex items-center justify-between gap-4">
        <div>
          <div className="font-mono text-xs text-[#ea580c] tracking-wider">
            Cotação Sob Demanda · WhatsApp {WHATSAPP_DISPLAY}
          </div>
          <h2 id="quote-title" className="font-display text-2xl font-bold text-white mt-1">
            Solicitar Cotação Rápida
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            id="header-export-pdf"
            onClick={handleExportCurrentPdf}
            title="Exportar cotação atual como documento PDF com logo"
            className="px-3 py-2 bg-[#0f1f38] hover:bg-[#162b4d] border border-[#ea580c]/50 text-white font-mono text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <FileDown className="w-4 h-4 text-[#ea580c]" />
            <span className="hidden sm:inline">Exportar PDF</span>
          </button>
          <button
            type="button"
            id="close-cart"
            aria-label="Fechar orçamento"
            onClick={onClose}
            className="p-2.5 border border-white/15 text-slate-300 hover:text-white hover:border-white/30 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="p-6 space-y-6">
        {/* Live Processing / Server Received Progress Banner */}
        {(submitting || retryingSync) &&
          (liveDeliveryStage === 'processing' || liveDeliveryStage === 'server_received') && (
            <div
              role="status"
              aria-live="polite"
              data-testid="quote-progress-banner"
              data-delivery-stage={liveDeliveryStage}
              className="p-4 bg-[#0a1d38] border border-[#60a5fa]/60 flex items-start gap-3 text-slate-100"
            >
              {liveDeliveryStage === 'server_received' ? (
                <Server className="w-5 h-5 text-[#60a5fa] shrink-0 mt-0.5 animate-pulse" />
              ) : (
                <Loader2 className="w-5 h-5 text-[#60a5fa] shrink-0 mt-0.5 animate-spin" />
              )}
              <div className="space-y-1 text-xs leading-relaxed">
                <div className="font-mono font-bold text-[#93c5fd]">
                  {liveDeliveryStage === 'server_received'
                    ? 'PEDIDO RECEBIDO PELO SERVIDOR — AGUARDANDO CONFIRMAÇÃO NO BANCO...'
                    : 'PEDIDO EM PROCESSAMENTO — VALIDANDO E ENVIANDO AO SERVIDOR...'}
                </div>
                <p className="text-slate-300">
                  Aguardando confirmação real de gravação no banco do ERP.
                </p>
              </div>
            </div>
          )}

        {/* Explicit 5-State Feedback Banner (Never Claims ERP Receipt on Local-Only Storage) */}
        {lastSubmittedOrder && (() => {
          const isConfirmedDb =
            lastSubmittedOrder.persistedInDatabase === true &&
            lastSubmittedOrder.deliveryStage === 'confirmed_db';
          const isServerReceived = lastSubmittedOrder.deliveryStage === 'server_received';
          const isFailed = lastSubmittedOrder.deliveryStage === 'failed';

          const cardTheme = isConfirmedDb
            ? 'bg-[#06281e] border-[#10b981]'
            : isServerReceived
              ? 'bg-[#0a1d38] border-[#60a5fa]'
              : isFailed
                ? 'bg-[#2c1215] border-red-500'
                : 'bg-[#2b1d07] border-amber-400';

          const titleColor = isConfirmedDb
            ? 'text-[#34d399]'
            : isServerReceived
              ? 'text-[#93c5fd]'
              : isFailed
                ? 'text-red-300'
                : 'text-amber-300';

          return (
            <div
              id="order-result"
              data-testid="quote-success-banner"
              data-sync-state={lastSubmittedOrder.syncState}
              data-delivery-stage={lastSubmittedOrder.deliveryStage}
              data-persisted-db={String(isConfirmedDb)}
              role="status"
              aria-live="polite"
              className={`p-5 border-2 space-y-3.5 ${cardTheme}`}
            >
              <div className={`flex items-center gap-2 font-mono text-xs font-bold ${titleColor}`}>
                {isConfirmedDb ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : isServerReceived ? (
                  <Server className="w-4 h-4 shrink-0" />
                ) : isFailed ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <Clock className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isConfirmedDb
                    ? `SOLICITAÇÃO CONFIRMADA NO BANCO (${lastSubmittedOrder.order.protocol})`
                    : isServerReceived
                      ? 'PEDIDO RECEBIDO PELO SERVIDOR (Aguardando código) — CONFIRMAÇÃO PARCIAL'
                      : isFailed
                        ? 'FALHA NO ENVIO (Aguardando código) — NÃO RECEBIDO NO ERP'
                        : 'PEDIDO PENDENTE NO NAVEGADOR (Aguardando código) — NÃO RECEBIDO NO ERP'}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">
                {isConfirmedDb ? (
                  <>
                    Olá <strong>{lastSubmittedOrder.order.customer.name}</strong>! Sua
                    solicitação foi <strong>confirmada persistentemente no banco de dados</strong>{' '}
                    e já está disponível no <strong>Sistema de Gestão (ERP)</strong> sob o
                    protocolo <strong>{lastSubmittedOrder.order.protocol}</strong> (ID:{' '}
                    <span className="font-mono">{lastSubmittedOrder.solicitacaoId}</span>).
                  </>
                ) : isServerReceived ? (
                  <>
                    Olá <strong>{lastSubmittedOrder.order.customer.name}</strong>! O servidor
                    recebeu sua solicitação (protocolo: <strong>Aguardando código</strong>), aguardando
                    confirmação definitiva em todas as coleções do banco.
                  </>
                ) : isFailed ? (
                  <>
                    Olá <strong>{lastSubmittedOrder.order.customer.name}</strong>! Ocorreu uma{' '}
                    <strong>falha no envio</strong> e este pedido{' '}
                    <strong>NÃO foi recebido no ERP</strong>. Todos os seus dados foram preservados.
                  </>
                ) : (
                  <>
                    Olá <strong>{lastSubmittedOrder.order.customer.name}</strong>! Seus dados
                    foram guardados como <strong>rascunho pendente apenas neste navegador</strong>{' '}
                    (protocolo: <strong>Aguardando código</strong>) e{' '}
                    <strong>AINDA NÃO foram recebidos no ERP</strong>.
                  </>
                )}
              </p>
              {!isConfirmedDb && (lastSubmittedOrder.errorMessage || lastSubmittedOrder.errorCode) && (
                <div
                  data-testid="quote-dialog-diagnostic-detail"
                  className="p-3 rounded bg-black/30 border border-white/15 text-[11px] font-mono text-amber-200 space-y-1 break-words"
                >
                  <div className="font-bold text-amber-300">
                    DIAGNÓSTICO TÉCNICO{lastSubmittedOrder.errorCode ? ` (${lastSubmittedOrder.errorCode})` : ''}:
                  </div>
                  {lastSubmittedOrder.errorMessage && <p>{lastSubmittedOrder.errorMessage}</p>}
                </div>
              )}
              <p className="text-xs text-slate-200 leading-relaxed">
                Para enviar os dados formatados diretamente à nossa equipe no WhatsApp{' '}
                <strong className="text-[#34d399]">{WHATSAPP_DISPLAY}</strong> ou baixar o PDF,
                utilize as opções abaixo:
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {!isConfirmedDb && (
                  <button
                    type="button"
                    disabled={retryingSync}
                    onClick={handleRetryPendingOrder}
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-mono text-xs font-bold transition-colors cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-4 h-4 shrink-0 ${retryingSync ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {retryingSync ? 'Reenviando...' : 'Reenviar Solicitação Agora'}
                    </span>
                  </button>
                )}
                <a
                  href={lastSubmittedOrder.followUpWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="whatsapp-dispatch-link"
                  onClick={() =>
                    trackFunnelEvent('whatsapp_click', {
                      source: isConfirmedDb
                        ? 'quote_dialog_confirmed_followup'
                        : 'quote_dialog_pending_followup',
                      channel: 'whatsapp',
                      deliveryStage: lastSubmittedOrder.deliveryStage,
                    })
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#10b981] text-[#03251b] font-mono text-xs font-bold hover:bg-[#34d399] transition-colors"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span>Falar com a equipe ({WHATSAPP_DISPLAY})</span>
                  <ArrowUpRight className="w-4 h-4 shrink-0" />
                </a>
                <button
                  type="button"
                  data-testid="submitted-order-pdf-btn"
                  onClick={() => handleExportOrderPdf(lastSubmittedOrder.order)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0b172b] border border-white/25 hover:border-[#ea580c] text-white font-mono text-xs font-bold transition-colors"
                >
                  <FileDown className="w-4 h-4 text-[#ea580c]" />
                  <span>
                    {isConfirmedDb
                      ? `Baixar Comprovante PDF (${lastSubmittedOrder.order.protocol})`
                      : 'Baixar Rascunho PDF (Aguardando código)'}
                  </span>
                </button>
              </div>
            </div>
          );
        })()}

        {/* Explicit Failure Alert with Preserved Customer Data & Pre-filled WhatsApp Fallback */}
        {networkError && (
          <div
            role="alert"
            data-testid="quote-error-banner"
            data-delivery-stage={liveDeliveryStage || 'failed'}
            className="p-4 bg-[#2c1215] border border-red-500/70 space-y-3 text-red-100"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs leading-relaxed">
                <div className="font-mono font-bold text-red-300">
                  FALHA NO ENVIO — SEUS DADOS FORAM PRESERVADOS (NÃO RECEBIDO NO ERP)
                </div>
                <p>{networkError}</p>
              </div>
            </div>
            <a
              href={
                lastSubmittedOrder?.followUpWhatsappUrl ||
                buildDirectQuoteWhatsAppUrl({
                  modelo: vehicleInfo.model,
                  ano: vehicleInfo.year,
                  peca: notes || manualName,
                  pecasLista: buildEffectiveCart().map(
                    (item) => `${item.name} (Qtd: ${item.quantity})`
                  ),
                })
              }
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackFunnelEvent('whatsapp_click', {
                  source: 'quote_dialog_error_fallback',
                  channel: 'whatsapp',
                  deliveryStage: liveDeliveryStage || 'failed',
                })
              }
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#10b981] hover:bg-[#34d399] text-[#03251b] font-mono text-xs font-bold transition-colors"
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              <span>Falar com a equipe no WhatsApp ({WHATSAPP_DISPLAY})</span>
              <ArrowUpRight className="w-4 h-4 shrink-0" />
            </a>
          </div>
        )}

        {/* Cart Items List + Linked Vehicle Summary */}
        <div id="cart-items" className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="font-mono text-xs text-slate-400">
              PEÇAS NA LISTA ({cart.reduce((acc, i) => acc + i.quantity, 0)})
            </div>
            <a
              href={buildDirectQuoteWhatsAppUrl('Atalho Modal de Orçamento')}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-[11px] text-[#34d399] hover:underline"
            >
              Prefere pedir direto no WhatsApp? ↗
            </a>
          </div>

          {/* Visual Vehicle Identification Summary Card in Cart */}
          {(cart.length > 0 ||
            Boolean(
              vehicleInfo.model.trim() ||
                (vehicleInfo.engine || '').trim() ||
                vehicleInfo.year.trim() ||
                vehicleInfo.plate.trim() ||
                vehicleInfo.chassis.trim()
            )) && (
            <div
              data-testid="cart-vehicle-summary"
              className="p-3.5 bg-[#091830] border border-[#ea580c]/40 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                <span className="font-mono text-[11px] text-[#ea580c] font-semibold tracking-wider">
                  DADOS DO VEÍCULO VINCULADO À COTAÇÃO
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const el = document.getElementById('vehicle');
                    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    el?.focus();
                  }}
                  className="font-mono text-[11px] text-[#60a5fa] hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  {vehicleInfo.model.trim() ? 'Editar dados ↓' : 'Preencher dados ↓'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono text-xs">
                <div className="bg-[#061020] border border-white/10 p-2">
                  <span className="block text-[10px] text-slate-400">MODELO</span>
                  <span
                    data-testid="cart-vehicle-model"
                    className="block text-white font-semibold truncate mt-0.5"
                    title={vehicleInfo.model.trim() || 'A informar abaixo'}
                  >
                    {vehicleInfo.model.trim() || 'A informar'}
                  </span>
                </div>

                <div className="bg-[#061020] border border-white/10 p-2">
                  <span className="block text-[10px] text-slate-400">MOTOR</span>
                  <span
                    data-testid="cart-vehicle-engine"
                    className="block text-white font-semibold truncate mt-0.5"
                    title={(vehicleInfo.engine || '').trim() || 'Opcional'}
                  >
                    {(vehicleInfo.engine || '').trim() || 'Opcional'}
                  </span>
                </div>

                <div className="bg-[#061020] border border-white/10 p-2">
                  <span className="block text-[10px] text-slate-400">ANO</span>
                  <span
                    data-testid="cart-vehicle-year"
                    className="block text-white font-semibold truncate mt-0.5"
                  >
                    {vehicleInfo.year.trim() || 'A informar'}
                  </span>
                </div>

                <div className="bg-[#061020] border border-white/10 p-2">
                  <span className="block text-[10px] text-slate-400">PLACA</span>
                  <span
                    data-testid="cart-vehicle-plate"
                    className="block text-[#34d399] font-semibold truncate mt-0.5 uppercase"
                  >
                    {vehicleInfo.plate.trim() || 'Opcional'}
                  </span>
                </div>

                <div className="bg-[#061020] border border-white/10 p-2 col-span-2 sm:col-span-1">
                  <span className="block text-[10px] text-slate-400">CHASSI / SÉRIE</span>
                  <span
                    data-testid="cart-vehicle-chassis"
                    className="block text-[#60a5fa] font-semibold truncate mt-0.5 uppercase"
                    title={vehicleInfo.chassis.trim() || 'Opcional'}
                  >
                    {vehicleInfo.chassis.trim() || 'Opcional'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {cart.length === 0 ? (
            <p className="text-sm text-slate-400 py-3 border-y border-white/10">
              Descreva a peça diretamente no formulário abaixo ou adicione múltiplos
              itens na caixa a seguir.
            </p>
          ) : (
            <div className="divide-y divide-white/10 border-y border-white/10">
              {cart.map((item, idx) => {
                const formattedVeh = formatVehicleIdentification(vehicleInfo);
                return (
                  <div
                    key={item.id}
                    className="py-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <strong className="block text-sm font-medium text-white truncate">
                        {item.name}
                      </strong>
                      <div className="font-mono text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-[#ea580c]">{item.sku}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#fdba74]">Cotação Sob Demanda</span>
                      </div>
                      {(formattedVeh || item.application) && (
                        <div
                          data-testid={`cart-item-vehicle-${idx}`}
                          className="font-mono text-[11px] text-slate-300 bg-[#0b182e] border border-white/10 px-2.5 py-1.5 leading-relaxed"
                        >
                          {formattedVeh ? (
                            <span>
                              <strong className="text-[#60a5fa]">Veículo:</strong> {formattedVeh}
                            </span>
                          ) : (
                            <span>
                              <strong className="text-slate-400">Aplicação:</strong>{' '}
                              {item.application}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pt-0.5">
                      <input
                        aria-label={`Quantidade no orçamento de ${item.name}`}
                        type="number"
                        min={1}
                        max={999}
                        value={item.quantity}
                        onChange={(e) => onUpdateQuantity(idx, clampQuantity(e.target.value))}
                        className="w-16 px-2.5 py-1.5 bg-[#0b172b] border border-white/20 text-xs font-mono text-center text-white"
                      />

                      <button
                        type="button"
                        aria-label={`Remover ${item.name}`}
                        onClick={() => onRemoveItem(idx)}
                        className="p-2 border border-white/15 text-slate-300 hover:text-red-400 hover:border-red-400/40 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Manual Item Addition */}
        <div className="bg-[#0a1830] border border-white/12 p-4">
          <label
            htmlFor="manual-name"
            className="block font-mono text-xs text-slate-300 mb-2"
          >
            INCLUIR MÚLTIPLAS PEÇAS NA LISTA (OPCIONAL)
          </label>
          <div className="flex gap-2">
            <input
              ref={manualInputRef}
              id="manual-name"
              type="text"
              maxLength={160}
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleManualAdd();
                }
              }}
              placeholder="Ex.: Mangueira hidráulica 2SN 1/2 pol, 2 metros com JIC 37°"
              className="flex-1 px-3.5 py-2.5 bg-[#0b172b] border border-white/20 text-xs sm:text-sm text-white placeholder:text-slate-400"
            />
            <button
              type="button"
              id="add-manual"
              aria-label="Adicionar peça manual"
              onClick={handleManualAdd}
              className="px-4 py-2.5 bg-[#ea580c] hover:bg-[#f97316] text-white font-mono text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Incluir</span>
            </button>
          </div>
        </div>

        {/* On-Demand Quote Submission Form */}
        <form
          id="quote-form"
          onFocus={markDialogFormStarted}
          onSubmit={handleSubmit}
          className="space-y-4"
        >
          <div className="sr-only" aria-hidden="true">
            <label htmlFor="dialog-company-website">Website</label>
            <input
              id="dialog-company-website"
              name="companyWebsite"
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
            />
          </div>
          <div>
            <label
              htmlFor="customer"
              className="block font-mono text-xs text-slate-300 mb-1.5"
            >
              NOME DO CLIENTE / EMPRESA OU OFICINA *
            </label>
            <input
              id="customer"
              name="customer"
              type="text"
              required
              minLength={2}
              maxLength={120}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'dialog-customer-error' : undefined}
              value={customerName}
              onChange={(e) => {
                setCustomerName(e.target.value);
                if (nameError) setNameError('');
              }}
              placeholder="Ex.: João Silva / Transportadora Bahia Diesel"
              className="w-full px-3.5 py-3 bg-[#0b172b] border border-white/20 text-sm text-white"
            />
            {nameError && (
              <p
                id="dialog-customer-error"
                role="alert"
                className="text-xs text-amber-400 font-mono mt-1"
              >
                {nameError}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="phone"
                className="block font-mono text-xs text-slate-300 mb-1.5"
              >
                WHATSAPP / TELEFONE COM DDD *
              </label>
              <input
                id="phone"
                name="phone"
                type="tel"
                inputMode="tel"
                required
                maxLength={22}
                aria-invalid={Boolean(phoneError)}
                aria-describedby={phoneError ? 'dialog-phone-error' : undefined}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (phoneError) setPhoneError('');
                }}
                placeholder="(71) 98397-8870"
                className="w-full px-3.5 py-3 bg-[#0b172b] border border-white/20 text-sm text-white"
              />
              {phoneError && (
                <p
                  id="dialog-phone-error"
                  role="alert"
                  className="text-xs text-amber-400 font-mono mt-1"
                >
                  {phoneError}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="city"
                className="block font-mono text-xs text-slate-300 mb-1.5"
              >
                CIDADE / ESTADO (OPCIONAL)
              </label>
              <input
                id="city"
                name="city"
                type="text"
                maxLength={100}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Salvador / BA"
                className="w-full px-3.5 py-3 bg-[#0b172b] border border-white/20 text-sm text-white"
              />
            </div>
          </div>

          {/* Structured Vehicle Identification (Marca/Modelo, Motor/Versão, Ano + Optional Placa, Chassi) */}
          <div className="p-4 bg-[#09162b] border border-white/15 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
              <span className="font-mono text-xs text-[#ea580c] font-semibold">
                VEÍCULO OU MÁQUINA *
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                Marca/Modelo e Ano obrigatórios
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-5">
                <label
                  htmlFor="vehicle"
                  className="block font-mono text-xs text-slate-300 mb-1.5"
                >
                  MARCA E MODELO *
                </label>
                <input
                  id="vehicle"
                  name="vehicle"
                  type="text"
                  required
                  maxLength={160}
                  aria-invalid={Boolean(vehicleError && !vehicleInfo.model.trim())}
                  aria-describedby={vehicleError ? 'dialog-vehicle-error' : undefined}
                  value={vehicleInfo.model}
                  onChange={(e) => {
                    onUpdateVehicleInfo({ ...vehicleInfo, model: e.target.value });
                    if (vehicleError) setVehicleError('');
                  }}
                  placeholder="Ex.: Scania R450, Hilux, CAT 416E"
                  className="w-full px-3.5 py-2.5 bg-[#0b172b] border border-white/20 text-sm text-white"
                />
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="vehicle-engine"
                  className="block font-mono text-xs text-slate-300 mb-1.5"
                >
                  MOTOR / VERSÃO
                </label>
                <input
                  id="vehicle-engine"
                  name="vehicleEngine"
                  type="text"
                  maxLength={120}
                  value={vehicleInfo.engine || ''}
                  onChange={(e) =>
                    onUpdateVehicleInfo({ ...vehicleInfo, engine: e.target.value })
                  }
                  placeholder="Ex.: DC13 450cv, 2.8 Diesel"
                  className="w-full px-3.5 py-2.5 bg-[#0b172b] border border-white/20 text-sm text-white"
                />
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="vehicle-year"
                  className="block font-mono text-xs text-slate-300 mb-1.5"
                >
                  ANO *
                </label>
                <input
                  id="vehicle-year"
                  name="vehicleYear"
                  type="text"
                  required
                  maxLength={20}
                  aria-invalid={Boolean(vehicleError && !vehicleInfo.year.trim())}
                  aria-describedby={vehicleError ? 'dialog-vehicle-error' : undefined}
                  value={vehicleInfo.year}
                  onChange={(e) => {
                    onUpdateVehicleInfo({ ...vehicleInfo, year: e.target.value });
                    if (vehicleError) setVehicleError('');
                  }}
                  placeholder="Ex.: 2022"
                  className="w-full px-3.5 py-2.5 bg-[#0b172b] border border-white/20 text-sm text-white"
                />
              </div>

              <div className="sm:col-span-5">
                <label
                  htmlFor="vehicle-plate"
                  className="block font-mono text-xs text-slate-300 mb-1.5"
                >
                  PLACA (OPCIONAL)
                </label>
                <input
                  id="vehicle-plate"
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
                  className="w-full px-3.5 py-2.5 bg-[#0b172b] border border-white/20 text-sm text-white font-mono uppercase"
                />
              </div>

              <div className="sm:col-span-7">
                <label
                  htmlFor="vehicle-chassis"
                  className="block font-mono text-xs text-slate-300 mb-1.5"
                >
                  CHASSI / Nº DE SÉRIE (OPCIONAL)
                </label>
                <input
                  id="vehicle-chassis"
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
                  className="w-full px-3.5 py-2.5 bg-[#0b172b] border border-white/20 text-sm text-white font-mono uppercase"
                />
              </div>
            </div>

            {vehicleError && (
              <p
                id="dialog-vehicle-error"
                role="alert"
                className="text-xs text-amber-400 font-mono"
              >
                {vehicleError}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="notes"
              className="block font-mono text-xs text-slate-300 mb-1.5"
            >
              PEÇA SOLICITADA (DESCRIÇÃO, CÓDIGO ORIGINAL OU OBSERVAÇÕES){' '}
              {cart.length === 0 ? '*' : '(COMPLEMENTAR)'}
            </label>
            <textarea
              id="notes"
              name="notes"
              required={cart.length === 0}
              maxLength={1200}
              rows={3}
              aria-invalid={Boolean(partError)}
              aria-describedby={partError ? 'dialog-notes-error' : undefined}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                if (partError) setPartError('');
              }}
              placeholder={
                cart.length > 0
                  ? 'Adicione observações, código OEM ou especificações adicionais para os itens selecionados...'
                  : 'Descreva a peça solicitada, código original OEM, medidas de rosca ou especificações técnicas...'
              }
              className="w-full px-3.5 py-3 bg-[#0b172b] border border-white/20 text-sm text-white resize-y"
            />
            {partError && (
              <p
                id="dialog-notes-error"
                role="alert"
                className="text-xs text-amber-400 font-mono mt-1"
              >
                {partError}
              </p>
            )}
          </div>

          <div className="text-xs text-slate-300 leading-relaxed font-mono bg-[#061020] border border-white/10 px-3.5 py-2.5 space-y-1.5">
            <p>
              <strong className="text-[#34d399]">TRANSPARÊNCIA E PRIVACIDADE (LGPD):</strong>{' '}
              Após confirmação do servidor, seu pedido é registrado no{' '}
              <strong className="text-white">Sistema de Gestão (ERP)</strong> e seus dados são usados exclusivamente para conferência técnica e retorno desta cotação pelo nosso WhatsApp oficial{' '}
              <strong className="text-white">{WHATSAPP_DISPLAY}</strong>.
            </p>
            <div>
              {onOpenPrivacyPolicy ? (
                <button
                  type="button"
                  data-testid="dialog-privacy-policy-btn"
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
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <button
              type="submit"
              id="submit-order"
              disabled={submitting}
              aria-busy={submitting}
              className="relative overflow-hidden w-full py-4 px-5 bg-[#10b981] hover:bg-[#34d399] disabled:bg-[#059669] disabled:opacity-95 disabled:cursor-wait text-[#03251b] font-mono text-xs font-bold tracking-wider inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {submitting && (
                <>
                  <span
                    aria-hidden="true"
                    className="quote-btn-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                  />
                  <span
                    aria-hidden="true"
                    className="quote-btn-progress pointer-events-none absolute bottom-0 left-0 h-1 w-2/5 rounded-full bg-[#03251b]/45"
                  />
                </>
              )}
              {submitting ? (
                <Loader2 className="relative z-10 w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : null}
              <span className="relative z-10">
                {submitting
                  ? liveDeliveryStage === 'server_received'
                    ? 'CONFIRMANDO NO BANCO DE DADOS...'
                    : 'PROCESSANDO E ENVIANDO AO SERVIDOR...'
                  : 'SOLICITAR ORÇAMENTO'}
              </span>
              {!submitting && (
                <ArrowUpRight className="relative z-10 w-4 h-4 shrink-0" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              id="export-quote-pdf"
              data-testid="export-quote-pdf-btn"
              disabled={exportingPdf}
              aria-busy={exportingPdf}
              onClick={handleExportCurrentPdf}
              className="w-full py-3.5 px-5 bg-[#0f1f38] hover:bg-[#162b4d] disabled:opacity-80 disabled:cursor-wait border border-[#ea580c]/70 text-white font-mono text-xs font-bold tracking-wider inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {exportingPdf ? (
                <Loader2 className="w-4 h-4 text-[#ea580c] animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <FileDown className="w-4 h-4 text-[#ea580c] shrink-0" aria-hidden="true" />
              )}
              <span>
                {exportingPdf
                  ? 'GERANDO DOCUMENTO PDF...'
                  : 'EXPORTAR COTAÇÃO EM PDF (TIMBRADO COM LOGO)'}
              </span>
            </button>

            <a
              href={buildDirectQuoteWhatsAppUrl({
                modelo: vehicleInfo.model,
                ano: vehicleInfo.year,
                peca: notes || manualName,
              })}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackFunnelEvent('whatsapp_click', {
                  source: 'quote_dialog_direct_whatsapp',
                  channel: 'whatsapp',
                })
              }
              className="w-full py-3.5 px-5 bg-[#0a1931] hover:bg-[#162a4a] border border-white/20 text-white font-mono text-xs font-semibold tracking-wider inline-flex items-center justify-center gap-2 transition-colors"
            >
              <MessageSquare className="w-4 h-4 text-[#10b981]" />
              <span>FALAR COM A EQUIPE NO WHATSAPP ({WHATSAPP_DISPLAY})</span>
            </a>
          </div>
        </form>
      </div>
    </dialog>
  );
};
