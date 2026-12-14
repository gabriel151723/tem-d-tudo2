import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCheck2,
  Loader2,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import type { QuoteDeliveryStage } from '../utils/catalogLogic';

export interface QuoteTrackerSubmissionInfo {
  docId: string;
  protocol: string;
  isConfirmed: boolean;
  isBatch: boolean;
  vehicleCount: number;
  followUpWhatsappUrl: string;
}

interface QuoteStatusTrackerProps {
  submitting: boolean;
  liveDeliveryStage: QuoteDeliveryStage | null;
  isFormReady: boolean;
  completedStepCount: number;
  nextMissingStepLabel: string;
  onFocusNextMissingField: () => void;
  submitted: QuoteTrackerSubmissionInfo | null;
  whatsappOpened: boolean;
  copiedProtocol: boolean;
  retryingSync: boolean;
  onCopyProtocol: (code: string) => void;
  onOpenWhatsApp: (source: string) => void;
  onRetrySync: () => void;
}

export const QuoteStatusTracker: React.FC<QuoteStatusTrackerProps> = React.memo(
  ({
    submitting,
    liveDeliveryStage,
    isFormReady,
    completedStepCount,
    nextMissingStepLabel,
    onFocusNextMissingField,
    submitted,
    whatsappOpened,
    copiedProtocol,
    retryingSync,
    onCopyProtocol,
    onOpenWhatsApp,
    onRetrySync,
  }) => {
    const [expandedDetails, setExpandedDetails] = useState(false);

    const hasSubmission = Boolean(submitted);
    const isConfirmed = Boolean(submitted?.isConfirmed);
    const isFallbackPending = hasSubmission && !isConfirmed;
    const protocolDisplay = submitted
      ? submitted.isConfirmed
        ? submitted.protocol
        : 'Aguardando código'
      : submitting
        ? 'Gerando código...'
        : 'Gerado ao enviar';

    // Compute progress ratio honestly from real state (0..1)
    let progressRatio = 0.08;
    if (whatsappOpened && hasSubmission) {
      progressRatio = 1;
    } else if (isConfirmed) {
      progressRatio = 0.72;
    } else if (isFallbackPending) {
      progressRatio = 0.62;
    } else if (submitting) {
      progressRatio = liveDeliveryStage === 'server_received' ? 0.56 : 0.44;
    } else if (isFormReady) {
      progressRatio = 0.34;
    } else {
      progressRatio = Math.max(0.08, (completedStepCount / 3) * 0.28);
    }

    // Status label & tone
    let statusTitle = 'Aguardando preenchimento para envio';
    let statusSubtitle = `Próximo passo: preencher ${nextMissingStepLabel.toLowerCase()}.`;
    let containerTone = 'bg-slate-50/90 border-slate-200';
    let progressBarTone = 'bg-[#ea580c]';

    if (submitting) {
      statusTitle =
        liveDeliveryStage === 'server_received'
          ? 'Confirmando registro e número do protocolo...'
          : 'Registrando pedido e preparando WhatsApp...';
      statusSubtitle = 'Aguarde alguns instantes enquanto validamos seu orçamento.';
      containerTone = 'bg-orange-50/75 border-orange-200';
      progressBarTone = 'bg-[#ea580c]';
    } else if (hasSubmission && whatsappOpened) {
      statusTitle = 'WhatsApp aberto com resumo do orçamento';
      statusSubtitle = isConfirmed
        ? 'Protocolo confirmado — conclua o envio da mensagem no aplicativo do WhatsApp.'
        : 'Resumo encaminhado para o WhatsApp. Você também pode reenviar no sistema abaixo.';
      containerTone = 'bg-emerald-50/80 border-emerald-300';
      progressBarTone = 'bg-emerald-600';
    } else if (isConfirmed) {
      statusTitle = 'Protocolo gerado · Pronto para abrir no WhatsApp';
      statusSubtitle =
        'Seu pedido já está na fila da equipe. Clique em abrir WhatsApp para acompanhar direto.';
      containerTone = 'bg-emerald-50/65 border-emerald-200';
      progressBarTone = 'bg-emerald-600';
    } else if (isFallbackPending) {
      statusTitle = 'Resumo pronto para envio direto no WhatsApp';
      statusSubtitle =
        'Sem confirmação automática no sistema agora — envie pelo WhatsApp ou tente sincronizar novamente.';
      containerTone = 'bg-amber-50/80 border-amber-300';
      progressBarTone = 'bg-amber-500';
    } else if (isFormReady) {
      statusTitle = 'Pedido pronto para gerar protocolo e enviar';
      statusSubtitle =
        'Todos os campos obrigatórios estão preenchidos. Clique em "Pedir Orçamento Agora".';
      containerTone = 'bg-emerald-50/45 border-emerald-200/80';
      progressBarTone = 'bg-emerald-600';
    }

    const stage1Done = isFormReady || submitting || hasSubmission;
    const stage2Done = isConfirmed;
    const stage2Active = submitting || isFallbackPending;
    const stage3Done = hasSubmission && whatsappOpened;
    const stage3Ready = hasSubmission && !whatsappOpened;

    return (
      <div
        data-testid="quote-whatsapp-status-tracker"
        data-whatsapp-status={
          submitting
            ? 'submitting'
            : hasSubmission && whatsappOpened
              ? 'whatsapp_opened'
              : isConfirmed
                ? 'ready_for_whatsapp'
                : isFallbackPending
                  ? 'fallback_ready'
                  : isFormReady
                    ? 'form_ready'
                    : 'draft'
        }
        aria-live="polite"
        className={`rounded-xl border p-3.5 sm:p-4 space-y-3 transition-colors duration-300 ${containerTone}`}
      >
        {/* Top Row: Live WhatsApp Dispatch Status + Generated Protocol Readout */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="mt-0.5 shrink-0" aria-hidden="true">
              {submitting ? (
                <Loader2 className="w-4 h-4 text-[#ea580c] animate-spin" />
              ) : hasSubmission && whatsappOpened ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
              ) : isConfirmed ? (
                <MessageSquare className="w-4 h-4 text-emerald-700" />
              ) : isFallbackPending ? (
                <AlertTriangle className="w-4 h-4 text-amber-700" />
              ) : isFormReady ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
              ) : (
                <MessageSquare className="w-4 h-4 text-slate-500" />
              )}
            </span>

            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-slate-950 leading-snug">
                {statusTitle}
              </p>
              <p className="text-[11px] sm:text-xs text-slate-600 leading-snug mt-0.5">
                {statusSubtitle}
              </p>
            </div>
          </div>

          {/* Interactive Protocol Display & 1-Click Copy */}
          <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pl-6 sm:pl-0">
            <div className="text-left sm:text-right">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {submitted?.isBatch ? 'Lote gerado' : 'Protocolo'}
              </span>
              {submitted && isConfirmed ? (
                <button
                  type="button"
                  data-testid="tracker-copy-protocol-btn"
                  onClick={() => onCopyProtocol(submitted.protocol)}
                  title="Clique para copiar o número do protocolo"
                  className="group inline-flex items-center gap-1.5 font-mono text-xs sm:text-sm font-bold text-slate-950 hover:text-[#ea580c] tabular-nums transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span data-testid="tracker-protocol-value">{protocolDisplay}</span>
                  {copiedProtocol ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                  ) : (
                    <Copy
                      className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#ea580c] shrink-0 transition-colors"
                      aria-hidden="true"
                    />
                  )}
                </button>
              ) : (
                <span
                  data-testid="tracker-protocol-value"
                  className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                    isFallbackPending
                      ? 'text-amber-800'
                      : submitting
                        ? 'text-[#ea580c]'
                        : 'text-slate-500'
                  }`}
                >
                  {protocolDisplay}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setExpandedDetails((prev) => !prev)}
              aria-expanded={expandedDetails}
              aria-label={
                expandedDetails
                  ? 'Recolher detalhes das etapas do envio'
                  : 'Expandir detalhes das etapas do envio'
              }
              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-200/90 bg-white/80 hover:bg-white text-slate-600 hover:text-slate-950 transition-colors cursor-pointer shrink-0"
            >
              {expandedDetails ? (
                <ChevronUp className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Compositor-Only Smooth Progress Bar */}
        <div
          aria-hidden="true"
          className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden"
        >
          <motion.div
            initial={false}
            animate={{ scaleX: progressRatio }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className={`h-full w-full origin-left rounded-full ${progressBarTone}`}
          />
        </div>

        {/* 3 Interactive Pipeline Steps */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {/* Step 1: Dados do pedido */}
          <button
            type="button"
            disabled={hasSubmission || submitting}
            onClick={onFocusNextMissingField}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-left flex items-center gap-2 transition-colors ${
              stage1Done
                ? 'bg-white/90 border-emerald-200 text-emerald-900'
                : 'bg-white border-slate-200 hover:border-[#ea580c] text-slate-700 cursor-pointer'
            } disabled:cursor-default`}
          >
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 ${
                stage1Done
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#ea580c] text-white'
              }`}
              aria-hidden="true"
            >
              {stage1Done ? <Check className="w-3 h-3" /> : '1'}
            </span>
            <span className="min-w-0 truncate text-xs font-medium">
              {stage1Done ? 'Dados prontos' : `Preencher ${nextMissingStepLabel}`}
            </span>
          </button>

          {/* Step 2: Protocolo */}
          {isFallbackPending ? (
            <button
              type="button"
              disabled={retryingSync}
              onClick={onRetrySync}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white hover:border-amber-500 text-amber-950 text-left flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-75"
            >
              <RefreshCw
                className={`w-4 h-4 text-amber-700 shrink-0 ${retryingSync ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="min-w-0 truncate text-xs font-semibold">
                {retryingSync ? 'Gerando protocolo...' : 'Tentar gerar protocolo'}
              </span>
            </button>
          ) : (
            <div
              className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border flex items-center gap-2 ${
                stage2Done
                  ? 'bg-white/90 border-emerald-200 text-emerald-900'
                  : stage2Active
                    ? 'bg-white border-orange-300 text-orange-950'
                    : 'bg-white/60 border-slate-200/80 text-slate-500'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 ${
                  stage2Done
                    ? 'bg-emerald-600 text-white'
                    : stage2Active
                      ? 'bg-[#ea580c] text-white'
                      : 'bg-slate-200 text-slate-600'
                }`}
                aria-hidden="true"
              >
                {stage2Done ? (
                  <FileCheck2 className="w-3 h-3" />
                ) : stage2Active ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  '2'
                )}
              </span>
              <span className="min-w-0 truncate text-xs font-medium">
                {stage2Done
                  ? `Protocolo ${submitted?.protocol}`
                  : stage2Active
                    ? 'Gerando protocolo...'
                    : 'Gerar protocolo'}
              </span>
            </div>
          )}

          {/* Step 3: Envio WhatsApp (Interactive once submitted!) */}
          {submitted ? (
            <a
              href={submitted.followUpWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="tracker-whatsapp-action-link"
              onClick={() => onOpenWhatsApp('status_tracker_bar')}
              className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-1.5 transition-colors whitespace-nowrap ${
                stage3Done
                  ? 'bg-emerald-700 hover:bg-emerald-800 border-emerald-700 text-white'
                  : 'bg-[#15803d] hover:bg-[#166534] border-[#15803d] text-white shadow-xs'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-xs font-semibold">
                {stage3Done ? (
                  <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">
                  {stage3Done ? 'Aberto · Reabrir WhatsApp' : 'Enviar no WhatsApp'}
                </span>
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </a>
          ) : (
            <div
              className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border flex items-center gap-2 ${
                stage3Ready
                  ? 'bg-white border-emerald-300 text-emerald-900'
                  : 'bg-white/60 border-slate-200/80 text-slate-500'
              }`}
            >
              <span
                className="w-5 h-5 rounded-full bg-slate-200 text-slate-600 text-[11px] font-bold inline-flex items-center justify-center shrink-0"
                aria-hidden="true"
              >
                3
              </span>
              <span className="min-w-0 truncate text-xs font-medium">
                Envio no WhatsApp
              </span>
            </div>
          )}
        </div>

        {/* Expandable Interactive Explanation */}
        {expandedDetails && (
          <div className="pt-2.5 border-t border-slate-200/70 text-xs text-slate-600 space-y-1.5">
            <p className="leading-relaxed">
              <strong className="text-slate-900">Como funciona o protocolo:</strong>{' '}
              ao enviar o formulário, sua solicitação recebe um número único de
              rastreio vinculado ao sistema da loja e abre a mensagem pronta no
              WhatsApp com todos os itens do pedido.
            </p>
            {submitted && isConfirmed && (
              <p className="leading-relaxed">
                <strong className="text-slate-900">Status atual:</strong>{' '}
                {whatsappOpened
                  ? `Protocolo ${submitted.protocol} registrado e resumo aberto no WhatsApp.`
                  : `Protocolo ${submitted.protocol} confirmado. Clique no botão verde acima ou abaixo para abrir a conversa no WhatsApp.`}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }
);
