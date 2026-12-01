import React, { useEffect, useRef } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Clock,
  ExternalLink,
  MessageSquare,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  SECONDARY_PHONE_DISPLAY,
  WHATSAPP_DISPLAY,
  buildDirectQuoteWhatsAppUrl,
} from '../utils/catalogLogic';
import { trackFunnelEvent } from '../utils/conversionAnalytics';

export const PRIVACY_POLICY_LAST_UPDATED = '2026-04-01';

const PrivacyPolicyContent: React.FC = () => (
  <div className="space-y-6 text-sm text-slate-200 leading-relaxed">
    <section className="space-y-2 border-b border-white/10 pb-5">
      <div className="font-mono text-xs text-[#ea580c] tracking-wider">
        01. Controlador e Escopo
      </div>
      <h3 className="font-display text-lg sm:text-xl font-bold text-white">
        TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA
      </h3>
      <p className="text-slate-300">
        Esta Política de Privacidade descreve como a{' '}
        <strong className="text-white">
          TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA
        </strong>{' '}
        trata os dados pessoais fornecidos voluntariamente por clientes, oficinas,
        frotistas e compradores comerciais ao solicitar orçamentos sob demanda em
        nosso portal, em conformidade com a Lei Geral de Proteção de Dados Pessoais
        (LGPD — Lei nº 13.709/2018).
      </p>
    </section>

    <section className="space-y-2.5 border-b border-white/10 pb-5">
      <div className="font-mono text-xs text-[#ea580c] tracking-wider">
        02. Dados Efetivamente Coletados
      </div>
      <p className="text-slate-300">
        Coletamos apenas os dados estritamente necessários para identificar a
        compatibilidade técnica da peça e retornar o orçamento solicitado:
      </p>
      <ul className="list-disc pl-5 space-y-1.5 text-slate-300">
        <li>
          <strong className="text-white">Identificação e contato:</strong> nome do
          solicitante ou razão social da empresa/oficina e número de WhatsApp ou
          telefone com DDD.
        </li>
        <li>
          <strong className="text-white">Dados do veículo ou equipamento:</strong>{' '}
          marca, modelo, motorização e ano (obrigatórios), além de placa e número de
          chassi ou série (opcionais, informados apenas quando o cliente deseja
          conferência exata em catálogo técnico).
        </li>
        <li>
          <strong className="text-white">Especificação da solicitação:</strong>{' '}
          descrição das peças, códigos OEM, medidas de mangueiras hidráulicas e
          quantidades.
        </li>
      </ul>
    </section>

    <section className="space-y-2.5 border-b border-white/10 pb-5">
      <div className="font-mono text-xs text-[#ea580c] tracking-wider">
        03. Finalidade e Base Legal (LGPD)
      </div>
      <p className="text-slate-300">
        Os dados são utilizados exclusivamente para: (a) conferir compatibilidade
        técnica da peça com o veículo ou máquina informados; (b) registrar a
        solicitação no sistema de gestão (ERP) com número de protocolo rastreável;
        (c) enviar proposta de preço, prazo e frete pelos canais oficiais da empresa;
        e (d) proteger o serviço contra envios automatizados abusivos e duplicidade
        acidental.
      </p>
      <p className="text-slate-300">
        O tratamento fundamenta-se na execução de procedimentos preliminares
        relacionados a contrato a pedido do titular (art. 7º, V, da LGPD) e no
        legítimo interesse para prevenção a fraudes e segurança da operação
        (art. 7º, IX). Não comercializamos nem cedemos dados pessoais a terceiros
        para fins publicitários.
      </p>
    </section>

    <section className="space-y-2.5 border-b border-white/10 pb-5">
      <div className="font-mono text-xs text-[#ea580c] tracking-wider">
        04. Armazenamento, Recuperação Local e Segurança
      </div>
      <ul className="list-disc pl-5 space-y-1.5 text-slate-300">
        <li>
          <strong className="text-white">Banco de dados do atendimento:</strong>{' '}
          solicitações confirmadas pelo servidor são gravadas em infraestrutura em
          nuvem (Firebase / Google Cloud Firestore) com regras restritivas de acesso,
          controle de taxa persistente e idempotência para evitar pedidos duplicados.
        </li>
        <li>
          <strong className="text-white">Rascunho temporário no navegador:</strong>{' '}
          para evitar perda de dados durante preenchimento ou falha temporária de
          rede, o navegador pode guardar rascunhos localmente (
          <code className="font-mono text-xs text-[#60a5fa]">localStorage</code>).
          Rascunhos locais não representam confirmação no ERP e podem ser apagados a
          qualquer momento nas configurações do navegador.
        </li>
        <li>
          <strong className="text-white">Medição de conversão sem dados pessoais:</strong>{' '}
          os eventos técnicos de funil de navegação registram apenas métricas
          anônimas de interação (como clique em botão, início do formulário ou
          confirmação do envio). Nenhum nome, telefone, placa, chassi ou texto livre
          de peça é enviado para ferramentas de analytics.
        </li>
      </ul>
    </section>

    <section className="space-y-2.5 border-b border-white/10 pb-5">
      <div className="font-mono text-xs text-[#ea580c] tracking-wider">
        05. Retenção e Direitos do Titular (Art. 18 da LGPD)
      </div>
      <p className="text-slate-300">
        Mantemos os registros de orçamento pelo período necessário ao atendimento
        comercial, suporte pós-venda, garantia legal (CDC Art. 26, II — 90 dias) e
        cumprimento de obrigações fiscais/regulatórias aplicáveis.
      </p>
      <p className="text-slate-300">
        Você pode solicitar, a qualquer momento, confirmação da existência de
        tratamento, acesso, correção de dados incompletos ou eliminação de dados
        desnecessários pelos nossos canais oficiais de atendimento.
      </p>
    </section>

    <section className="space-y-3">
      <div className="font-mono text-xs text-[#ea580c] tracking-wider">
        06. Canais Oficiais para Solicitações de Privacidade
      </div>
      <div className="p-4 bg-[#071429] border border-white/15 space-y-2 font-mono text-xs">
        <div className="text-slate-200">
          WhatsApp Oficial:{' '}
          <a
            href={buildDirectQuoteWhatsAppUrl('Dúvida sobre Privacidade / LGPD')}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              trackFunnelEvent('whatsapp_click', {
                source: 'privacy_policy_contact',
                channel: 'whatsapp',
              })
            }
            className="text-[#34d399] hover:underline font-bold"
          >
            {WHATSAPP_DISPLAY} ↗
          </a>
        </div>
        <div className="text-slate-300">
          Central Telefônica:{' '}
          <a href="tel:+557189521165" className="text-white hover:underline">
            {SECONDARY_PHONE_DISPLAY}
          </a>
        </div>
        <div className="text-slate-400 flex items-center gap-2 pt-1">
          <Clock className="w-3.5 h-3.5 text-[#ea580c] shrink-0" aria-hidden="true" />
          <span>Segunda a Sexta, das 08:00 às 18:00 · Atualizada em {PRIVACY_POLICY_LAST_UPDATED}</span>
        </div>
      </div>
    </section>
  </div>
);

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenFullPage?: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
  onOpenFullPage,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && !dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', 'true');
      }
      document.body.style.overflow = 'hidden';
      window.setTimeout(() => closeBtnRef.current?.focus(), 40);
    } else if (!isOpen && dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
      document.body.style.overflow = '';
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  if (!isOpen) return null;

  return (
    <dialog
      ref={dialogRef}
      id="privacy-policy-dialog"
      data-testid="privacy-policy-modal"
      aria-labelledby="privacy-modal-title"
      aria-modal="true"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
      className="m-auto p-0 w-[calc(100vw-1.5rem)] max-w-3xl max-h-[88dvh] bg-[#071122] text-white border border-white/25 shadow-2xl overflow-hidden backdrop:bg-black/80"
    >
      <div className="flex flex-col max-h-[88dvh]">
        <div className="px-5 sm:px-6 py-4 bg-[#09172e] border-b border-white/15 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-[#10b981] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-mono text-[11px] text-[#34d399] tracking-wider">
                LGPD · LEI Nº 13.709/2018
              </div>
              <h2
                id="privacy-modal-title"
                className="font-display text-lg sm:text-xl font-bold text-white truncate"
              >
                Política de Privacidade e Tratamento de Dados
              </h2>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            data-testid="privacy-modal-close"
            aria-label="Fechar Política de Privacidade"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 border border-white/20 text-slate-200 hover:text-white hover:border-[#ea580c] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto flex-1">
          <PrivacyPolicyContent />
        </div>

        <div className="px-5 sm:px-6 py-4 bg-[#050d1c] border-t border-white/15 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shrink-0">
          <a
            href="/privacidade"
            onClick={(e) => {
              if (onOpenFullPage) {
                e.preventDefault();
                onOpenFullPage();
              }
            }}
            data-testid="privacy-modal-fullpage-link"
            className="min-h-[40px] inline-flex items-center justify-center sm:justify-start gap-2 font-mono text-xs text-[#60a5fa] hover:text-white underline underline-offset-4"
          >
            <span>Abrir página dedicada (/privacidade)</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </a>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2.5 bg-[#10b981] hover:bg-[#34d399] text-[#03251b] font-mono text-xs font-bold tracking-wider transition-colors cursor-pointer"
          >
            ENTENDIDO · VOLTAR AO SITE
          </button>
        </div>
      </div>
    </dialog>
  );
};

interface PrivacyPolicyPageProps {
  onNavigateHome: (scrollToQuote?: boolean) => void;
}

export const PrivacyPolicyPage: React.FC<PrivacyPolicyPageProps> = ({
  onNavigateHome,
}) => {
  return (
    <div
      className="min-h-screen bg-[#030614] text-slate-100 flex flex-col"
      data-testid="privacy-policy-page"
    >
      <header className="sticky top-0 z-30 bg-[#050c1d]/95 backdrop-blur-md border-b border-white/15">
        <div className="max-w-[1040px] mx-auto px-4 sm:px-6 h-16 sm:h-20 flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onNavigateHome(false);
            }}
            className="font-display text-base sm:text-xl font-bold tracking-tight text-white whitespace-nowrap"
          >
            TEM DE TUDO
          </a>

          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigateHome(false);
              }}
              data-testid="privacy-page-back-home"
              className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 bg-[#0a1931] hover:bg-[#162a4a] border border-white/20 text-white font-mono text-xs font-semibold transition-colors"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Voltar ao Site</span>
            </a>

            <a
              href="/#catalogo"
              onClick={(e) => {
                e.preventDefault();
                trackFunnelEvent('quote_cta_click', {
                  source: 'privacy_page_header',
                  channel: 'navigation',
                  pagePath: '/privacidade',
                });
                onNavigateHome(true);
              }}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#10b981] hover:bg-[#34d399] text-[#03251b] font-mono text-xs font-bold transition-colors whitespace-nowrap"
            >
              <span>Solicitar orçamento</span>
              <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1040px] w-full mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-8">
        <div className="space-y-3 border-b border-white/15 pb-6">
          <div className="inline-flex items-center gap-2 font-mono text-xs text-[#34d399] tracking-wider">
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>TRANSPARÊNCIA E PRIVACIDADE · LGPD (LEI Nº 13.709/2018)</span>
          </div>
          <h1 className="font-display text-3xl sm:text-5xl font-bold text-white leading-tight">
            Política de Privacidade
          </h1>
          <p className="text-sm sm:text-base text-slate-300 max-w-2xl">
            Documento operacional da TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA sobre
            coleta mínima, finalidade comercial, segurança e direitos dos titulares
            de dados nas solicitações de orçamento.
          </p>
        </div>

        <article className="bg-[#071122] border border-white/18 p-5 sm:p-8">
          <PrivacyPolicyContent />
        </article>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={() => {
              trackFunnelEvent('quote_cta_click', {
                source: 'privacy_page_footer',
                channel: 'navigation',
                pagePath: '/privacidade',
              });
              onNavigateHome(true);
            }}
            className="min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-3.5 bg-[#10b981] hover:bg-[#34d399] text-[#03251b] font-mono text-xs font-bold tracking-wider transition-colors cursor-pointer"
          >
            <span>SOLICITAR ORÇAMENTO</span>
            <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          <a
            href={buildDirectQuoteWhatsAppUrl('Página Política de Privacidade')}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              trackFunnelEvent('whatsapp_click', {
                source: 'privacy_page_whatsapp',
                channel: 'whatsapp',
                pagePath: '/privacidade',
              })
            }
            className="min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-3.5 bg-[#0a1931] hover:bg-[#162a4a] border border-[#10b981]/60 text-white font-mono text-xs font-semibold tracking-wider transition-colors"
          >
            <MessageSquare className="w-4 h-4 text-[#10b981] shrink-0" aria-hidden="true" />
            <span>FALAR COM A EQUIPE ({WHATSAPP_DISPLAY})</span>
          </a>
        </div>
      </main>

      <footer className="bg-[#020510] border-t border-white/12 py-8">
        <div className="max-w-[1040px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 font-mono text-xs text-slate-400">
          <span>© {new Date().getFullYear()} TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA</span>
          <span>Atendimento Nacional · Seg–Sex 08:00 às 18:00</span>
        </div>
      </footer>
    </div>
  );
};
