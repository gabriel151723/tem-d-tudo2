import type { QuoteDeliveryStage } from './catalogLogic';

export type FunnelEventName =
  | 'quote_cta_click'
  | 'quote_form_start'
  | 'quote_submit_confirmed'
  | 'whatsapp_click'
  | 'quote_submit_error';

export type FunnelErrorCategory =
  | 'validation_error'
  | 'network_unavailable'
  | 'server_rejected'
  | 'rate_limited'
  | 'permission_denied'
  | 'local_pending_fallback'
  | 'unknown_error';

export interface FunnelEventInput {
  source: string;
  channel?: 'site_form' | 'quote_dialog' | 'whatsapp' | 'navigation';
  segment?: string;
  itemsCount?: number;
  hasVehicleDetails?: boolean;
  deliveryStage?: QuoteDeliveryStage;
  errorCategory?: FunnelErrorCategory;
  deduplicated?: boolean;
  pagePath?: string;
}

export interface SafeFunnelPayload {
  event: FunnelEventName;
  app: 'tem-d-tudo';
  source: string;
  channel?: 'site_form' | 'quote_dialog' | 'whatsapp' | 'navigation';
  segment?: string;
  itemsCount?: number;
  hasVehicleDetails?: boolean;
  deliveryStage?: QuoteDeliveryStage;
  errorCategory?: FunnelErrorCategory;
  deduplicated?: boolean;
  pagePath: string;
  timestamp: string;
}

export const FUNNEL_CUSTOM_EVENT_NAME = 'temdtudo:funnel';

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
  }
}

const SAFE_TOKEN_REGEX = /^[a-z0-9_-]{1,64}$/i;
const ALLOWED_CHANNELS = new Set([
  'site_form',
  'quote_dialog',
  'whatsapp',
  'navigation',
]);
const ALLOWED_STAGES = new Set<QuoteDeliveryStage>([
  'processing',
  'server_received',
  'confirmed_db',
  'local_pending',
  'failed',
]);
const ALLOWED_ERROR_CATEGORIES = new Set<FunnelErrorCategory>([
  'validation_error',
  'network_unavailable',
  'server_rejected',
  'rate_limited',
  'permission_denied',
  'local_pending_fallback',
  'unknown_error',
]);

function sanitizeToken(raw: unknown, fallback = 'unknown'): string {
  if (typeof raw !== 'string') return fallback;
  const normalized = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);

  if (!normalized || !SAFE_TOKEN_REGEX.test(normalized)) {
    return fallback;
  }
  return normalized;
}

function sanitizePath(raw?: string): string {
  const candidate =
    typeof raw === 'string' && raw.trim()
      ? raw.trim()
      : typeof window !== 'undefined' && window.location?.pathname
        ? window.location.pathname
        : '/';
  const pathnameOnly = candidate.split('?')[0].split('#')[0];
  if (pathnameOnly === '/privacidade') return '/privacidade';
  return '/';
}

/**
 * Classifies an error into a coarse, non-PII category for conversion diagnostics.
 */
export function classifyQuoteErrorCategory(
  reason?: string,
  deliveryStage?: QuoteDeliveryStage
): FunnelErrorCategory {
  if (deliveryStage === 'local_pending') return 'local_pending_fallback';
  const text = (reason || '').toLowerCase();
  if (text.includes('limite') || text.includes('rate') || text.includes('429')) {
    return 'rate_limited';
  }
  if (text.includes('permiss') || text.includes('permission') || text.includes('403')) {
    return 'permission_denied';
  }
  if (
    text.includes('conex') ||
    text.includes('rede') ||
    text.includes('indispon') ||
    text.includes('timeout') ||
    text.includes('offline')
  ) {
    return 'network_unavailable';
  }
  if (text.includes('valid') || text.includes('campo') || text.includes('400')) {
    return 'validation_error';
  }
  if (text.includes('servidor') || text.includes('banco') || text.includes('500')) {
    return 'server_rejected';
  }
  return 'unknown_error';
}

/**
 * Builds an allowlisted, structurally PII-free funnel payload.
 * Never accepts customer names, phones, plates, chassis, emails, protocols or free text.
 */
export function buildSafeFunnelPayload(
  event: FunnelEventName,
  input: FunnelEventInput
): SafeFunnelPayload {
  const payload: SafeFunnelPayload = {
    event,
    app: 'tem-d-tudo',
    source: sanitizeToken(input.source, 'site'),
    pagePath: sanitizePath(input.pagePath),
    timestamp: new Date().toISOString(),
  };

  if (input.channel && ALLOWED_CHANNELS.has(input.channel)) {
    payload.channel = input.channel;
  }

  if (input.segment) {
    payload.segment = sanitizeToken(input.segment, 'geral');
  }

  if (typeof input.itemsCount === 'number' && Number.isFinite(input.itemsCount)) {
    payload.itemsCount = Math.max(0, Math.min(999, Math.trunc(input.itemsCount)));
  }

  if (typeof input.hasVehicleDetails === 'boolean') {
    payload.hasVehicleDetails = input.hasVehicleDetails;
  }

  if (input.deliveryStage && ALLOWED_STAGES.has(input.deliveryStage)) {
    payload.deliveryStage = input.deliveryStage;
  }

  if (input.errorCategory && ALLOWED_ERROR_CATEGORIES.has(input.errorCategory)) {
    payload.errorCategory = input.errorCategory;
  }

  if (typeof input.deduplicated === 'boolean') {
    payload.deduplicated = input.deduplicated;
  }

  return payload;
}

/**
 * Emits a privacy-first conversion event to both window.dataLayer and
 * CustomEvent('temdtudo:funnel') without coupling to any third-party SDK.
 */
export function trackFunnelEvent(
  event: FunnelEventName,
  input: FunnelEventInput
): SafeFunnelPayload {
  const payload = buildSafeFunnelPayload(event, input);

  if (typeof window !== 'undefined') {
    try {
      if (!Array.isArray(window.dataLayer)) {
        window.dataLayer = [];
      }
      window.dataLayer.push({ ...payload });
    } catch {
      // Ignore frozen or restricted window.dataLayer implementations
    }

    try {
      if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent<SafeFunnelPayload>(FUNNEL_CUSTOM_EVENT_NAME, {
            detail: payload,
          })
        );
      }
    } catch {
      // Ignore event dispatch restrictions in headless runtimes
    }
  }

  return payload;
}
