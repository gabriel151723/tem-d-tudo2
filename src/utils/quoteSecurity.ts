import { validatePhone } from './catalogLogic';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'gabriel.gold1709@gmail.com';

export const RATE_LIMIT_MAX_REQUESTS = 6;
export const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const RATE_LIMIT_MIN_INTERVAL_MS = 1200; // 1.2s anti-burst cooldown

export type QuoteSecurityErrorCode =
  | 'SPAM_HONEYPOT_TRIGGERED'
  | 'RATE_LIMIT_EXCEEDED'
  | 'SHADOW_FIELD_REJECTED'
  | 'INVALID_CUSTOMER_NAME'
  | 'INVALID_CUSTOMER_PHONE'
  | 'INVALID_VEHICLE_MODEL'
  | 'INVALID_VEHICLE_YEAR'
  | 'INVALID_PART_DESCRIPTION'
  | 'GATEWAY_UNAVAILABLE'
  | 'FIREBASE_NOT_CONFIGURED'
  | 'PERMISSION_DENIED'
  | 'DATABASE_UNAVAILABLE'
  | 'NETWORK_ERROR';

export class QuoteSecurityError extends Error {
  readonly code: QuoteSecurityErrorCode;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: QuoteSecurityErrorCode,
    message: string,
    status: number = 400,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'QuoteSecurityError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface RawQuoteSubmissionInput {
  cliente: {
    nome: string;
    telefone: string;
    [key: string]: unknown;
  };
  veiculo: {
    modelo: string;
    ano: string;
    [key: string]: unknown;
  };
  peca_solicitada: string;
  honeypot?: string;
  [key: string]: unknown;
}

export interface SanitizedQuotePayload {
  cliente: {
    nome: string;
    telefone: string;
  };
  veiculo: {
    modelo: string;
    ano: string;
  };
  peca_solicitada: string;
  status: 'pendente';
}

export function sanitizePlainText(value: unknown, maxLength: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLength);
}

const ALLOWED_ROOT_KEYS = new Set([
  'cliente',
  'veiculo',
  'peca_solicitada',
  'honeypot',
]);
const ALLOWED_CLIENTE_KEYS = new Set(['nome', 'telefone']);
const ALLOWED_VEICULO_KEYS = new Set(['modelo', 'ano']);

export function validateAndSanitizeQuoteInput(
  raw: unknown
): SanitizedQuotePayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new QuoteSecurityError(
      'SHADOW_FIELD_REJECTED',
      'Formato de requisição inválido.',
      422
    );
  }

  const input = raw as Record<string, unknown>;

  // 1. Reject Honeypot (Bot trap)
  if (typeof input.honeypot === 'string' && input.honeypot.trim().length > 0) {
    throw new QuoteSecurityError(
      'SPAM_HONEYPOT_TRIGGERED',
      'Solicitação bloqueada pelo filtro anti-spam.',
      400
    );
  }

  // 2. Reject unexpected root shadow fields (e.g., isAdmin, role, status override)
  for (const key of Object.keys(input)) {
    if (!ALLOWED_ROOT_KEYS.has(key)) {
      throw new QuoteSecurityError(
        'SHADOW_FIELD_REJECTED',
        `Campo não autorizado na solicitação: ${key}`,
        422
      );
    }
  }

  if (
    !input.cliente ||
    typeof input.cliente !== 'object' ||
    Array.isArray(input.cliente)
  ) {
    throw new QuoteSecurityError(
      'INVALID_CUSTOMER_NAME',
      'Dados do cliente ausentes ou inválidos.',
      422
    );
  }

  if (
    !input.veiculo ||
    typeof input.veiculo !== 'object' ||
    Array.isArray(input.veiculo)
  ) {
    throw new QuoteSecurityError(
      'INVALID_VEHICLE_MODEL',
      'Dados do veículo ausentes ou inválidos.',
      422
    );
  }

  const rawCliente = input.cliente as Record<string, unknown>;
  const rawVeiculo = input.veiculo as Record<string, unknown>;

  for (const key of Object.keys(rawCliente)) {
    if (!ALLOWED_CLIENTE_KEYS.has(key)) {
      throw new QuoteSecurityError(
        'SHADOW_FIELD_REJECTED',
        `Campo não autorizado em cliente: ${key}`,
        422
      );
    }
  }

  for (const key of Object.keys(rawVeiculo)) {
    if (!ALLOWED_VEICULO_KEYS.has(key)) {
      throw new QuoteSecurityError(
        'SHADOW_FIELD_REJECTED',
        `Campo não autorizado em veiculo: ${key}`,
        422
      );
    }
  }

  // 3. Validate bounds before truncation to catch oversized DoW payloads
  const rawNomeStr = String(rawCliente.nome ?? '').trim();
  const rawTelefoneStr = String(rawCliente.telefone ?? '').trim();
  const rawModeloStr = String(rawVeiculo.modelo ?? '').trim();
  const rawAnoStr = String(rawVeiculo.ano ?? '').trim();
  const rawPecaStr = String(input.peca_solicitada ?? '').trim();

  if (rawNomeStr.length < 2 || rawNomeStr.length > 120) {
    throw new QuoteSecurityError(
      'INVALID_CUSTOMER_NAME',
      'O nome do cliente deve ter entre 2 e 120 caracteres.',
      422
    );
  }

  if (
    rawTelefoneStr.length < 8 ||
    rawTelefoneStr.length > 40 ||
    !validatePhone(rawTelefoneStr)
  ) {
    throw new QuoteSecurityError(
      'INVALID_CUSTOMER_PHONE',
      'Informe um WhatsApp / Telefone válido com DDD.',
      422
    );
  }

  if (rawModeloStr.length < 1 || rawModeloStr.length > 160) {
    throw new QuoteSecurityError(
      'INVALID_VEHICLE_MODEL',
      'Informe a Marca, Modelo e Motor do veículo (máx. 160 caracteres).',
      422
    );
  }

  if (rawAnoStr.length < 1 || rawAnoStr.length > 40) {
    throw new QuoteSecurityError(
      'INVALID_VEHICLE_YEAR',
      'Informe o Ano do veículo ou máquina (máx. 40 caracteres).',
      422
    );
  }

  if (rawPecaStr.length < 2 || rawPecaStr.length > 4000) {
    throw new QuoteSecurityError(
      'INVALID_PART_DESCRIPTION',
      'A descrição da peça solicitada deve ter entre 2 e 4000 caracteres.',
      422
    );
  }

  const nome = sanitizePlainText(rawNomeStr, 120);
  const telefone = sanitizePlainText(rawTelefoneStr, 40);
  const modelo = sanitizePlainText(rawModeloStr, 160);
  const ano = sanitizePlainText(rawAnoStr, 40);
  const peca_solicitada = sanitizePlainText(rawPecaStr, 4000);

  if (nome.length < 2) {
    throw new QuoteSecurityError(
      'INVALID_CUSTOMER_NAME',
      'Nome do cliente inválido.',
      422
    );
  }

  if (peca_solicitada.length < 2) {
    throw new QuoteSecurityError(
      'INVALID_PART_DESCRIPTION',
      'Descrição da peça inválida.',
      422
    );
  }

  return {
    cliente: { nome, telefone },
    veiculo: { modelo, ano },
    peca_solicitada,
    status: 'pendente',
  };
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly minIntervalMs: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(
    maxRequests: number = RATE_LIMIT_MAX_REQUESTS,
    windowMs: number = RATE_LIMIT_WINDOW_MS,
    minIntervalMs: number = RATE_LIMIT_MIN_INTERVAL_MS
  ) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.minIntervalMs = minIntervalMs;
  }

  checkAndRecord(clientKey: string, nowMs: number = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  } {
    const key = (clientKey || 'anonymous').slice(0, 128);
    const cutoff = nowMs - this.windowMs;
    const prevTimestamps = (this.buckets.get(key) || []).filter((t) => t > cutoff);

    if (prevTimestamps.length > 0) {
      const lastTimestamp = prevTimestamps[prevTimestamps.length - 1];
      if (nowMs - lastTimestamp < this.minIntervalMs) {
        const retryMs = this.minIntervalMs - (nowMs - lastTimestamp);
        return {
          allowed: false,
          remaining: Math.max(0, this.maxRequests - prevTimestamps.length),
          retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
        };
      }
    }

    if (prevTimestamps.length >= this.maxRequests) {
      const oldestInWindow = prevTimestamps[0];
      const retryMs = oldestInWindow + this.windowMs - nowMs;
      this.buckets.set(key, prevTimestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
      };
    }

    prevTimestamps.push(nowMs);
    this.buckets.set(key, prevTimestamps);

    // Periodic cleanup to avoid unbounded map growth
    if (this.buckets.size > 2000) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.every((t) => t <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - prevTimestamps.length),
      retryAfterSeconds: 0,
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export const clientRateLimiter = new SlidingWindowRateLimiter();

export interface GatewayFetchOptions {
  endpointUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ServerQuoteSubmissionPayload {
  requestId?: string;
  idempotencyKey: string;
  cliente: {
    nome: string;
    telefone: string;
  };
  veiculo: {
    modelo: string;
    ano: string;
  };
  peca_solicitada: string;
  honeypot?: string;
  customerCity?: string;
  vehicleFormatted?: string;
  vehicleDetails?: {
    model: string;
    year: string;
    plate?: string;
    chassis?: string;
  };
  notes?: string;
  items?: Array<{
    sku?: string;
    name: string;
    quantity: number;
  }>;
}

export interface ServerQuoteSubmissionConfirmed {
  ok: true;
  persisted: true;
  stage: 'confirmed_db';
  deduplicated: boolean;
  requestId: string;
  protocol: string;
  confirmedAt: string;
  collections: string[];
  sanitized: SanitizedQuotePayload;
}

function resolveFetchImpl(customFetch?: typeof fetch): typeof fetch | null {
  if (customFetch) return customFetch;
  if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
    return window.fetch.bind(window);
  }
  if (typeof globalThis.fetch === 'function') {
    return globalThis.fetch.bind(globalThis);
  }
  return null;
}

function mapHttpErrorToQuoteSecurityError(
  status: number,
  body: {
    code?: string;
    error?: string;
    retryAfterSeconds?: number;
  } | null,
  retryAfterHeader?: string | null
): QuoteSecurityError {
  const parsedRetry =
    typeof body?.retryAfterSeconds === 'number'
      ? body.retryAfterSeconds
      : retryAfterHeader
        ? Number.parseInt(retryAfterHeader, 10) || undefined
        : undefined;

  if (status === 429) {
    return new QuoteSecurityError(
      'RATE_LIMIT_EXCEEDED',
      body?.error ||
        `Limite de envios atingido. Aguarde ${parsedRetry || 60}s ou utilize o WhatsApp.`,
      429,
      parsedRetry
    );
  }

  if (status === 403 || body?.code === 'PERMISSION_DENIED') {
    return new QuoteSecurityError(
      'PERMISSION_DENIED',
      body?.error ||
        'O servidor não possui permissão de escrita no banco de dados configurado. Utilize o WhatsApp para atendimento imediato.',
      403
    );
  }

  if (status === 404 || status === 405) {
    return new QuoteSecurityError(
      'GATEWAY_UNAVAILABLE',
      'O endpoint seguro de orçamentos não está disponível nesta publicação. Seus dados foram preservados; envie diretamente pelo WhatsApp.',
      status
    );
  }

  if (body?.code === 'FIREBASE_NOT_CONFIGURED') {
    return new QuoteSecurityError(
      'FIREBASE_NOT_CONFIGURED',
      body.error ||
        'O banco de dados do servidor ainda não está configurado. Seus dados foram preservados; utilize o WhatsApp.',
      503
    );
  }

  if (status >= 500) {
    return new QuoteSecurityError(
      body?.code === 'DATABASE_UNAVAILABLE'
        ? 'DATABASE_UNAVAILABLE'
        : 'GATEWAY_UNAVAILABLE',
      body?.error ||
        'Servidor temporariamente indisponível para confirmar o orçamento. Seus dados foram preservados; tente novamente ou use o WhatsApp.',
      status
    );
  }

  const allowedClientCodes = new Set<QuoteSecurityErrorCode>([
    'SPAM_HONEYPOT_TRIGGERED',
    'RATE_LIMIT_EXCEEDED',
    'SHADOW_FIELD_REJECTED',
    'INVALID_CUSTOMER_NAME',
    'INVALID_CUSTOMER_PHONE',
    'INVALID_VEHICLE_MODEL',
    'INVALID_VEHICLE_YEAR',
    'INVALID_PART_DESCRIPTION',
  ]);
  const code =
    body?.code && allowedClientCodes.has(body.code as QuoteSecurityErrorCode)
      ? (body.code as QuoteSecurityErrorCode)
      : 'SHADOW_FIELD_REJECTED';

  return new QuoteSecurityError(
    code,
    body?.error || 'Solicitação rejeitada pela validação do servidor.',
    status || 422
  );
}

/**
 * Validates a quote payload strictly against the server gateway (/api/quotes/validate).
 * NEVER falls back silently to client-side-only approval when the gateway is unavailable.
 */
export async function verifyPublicQuoteViaGateway(
  input: RawQuoteSubmissionInput,
  options: GatewayFetchOptions = {}
): Promise<SanitizedQuotePayload> {
  // 1. Fast client-side UX sanity check (never replaces server verification)
  const sanitized = validateAndSanitizeQuoteInput(input);

  const fetchImpl = resolveFetchImpl(options.fetchImpl);
  if (!fetchImpl) {
    throw new QuoteSecurityError(
      'GATEWAY_UNAVAILABLE',
      'Cliente HTTP indisponível para validar a solicitação no servidor.',
      503
    );
  }

  const endpointUrl = options.endpointUrl || '/api/quotes/validate';
  const timeoutMs = options.timeoutMs ?? 8000;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        cliente: sanitized.cliente,
        veiculo: sanitized.veiculo,
        peca_solicitada: sanitized.peca_solicitada,
        honeypot: input.honeypot || '',
      }),
      signal: controller.signal,
    });

    const parsedBody = (await response.json().catch(() => null)) as {
      ok?: boolean;
      code?: string;
      error?: string;
      retryAfterSeconds?: number;
      sanitized?: SanitizedQuotePayload;
    } | null;

    if (!response.ok) {
      throw mapHttpErrorToQuoteSecurityError(
        response.status,
        parsedBody,
        response.headers?.get?.('retry-after')
      );
    }

    if (!parsedBody?.ok || !parsedBody.sanitized) {
      throw new QuoteSecurityError(
        'GATEWAY_UNAVAILABLE',
        'Resposta inválida do gateway de segurança. O orçamento não foi confirmado.',
        502
      );
    }

    return parsedBody.sanitized;
  } catch (err) {
    if (err instanceof QuoteSecurityError) {
      throw err;
    }
    throw new QuoteSecurityError(
      'NETWORK_ERROR',
      'Não foi possível contatar o servidor de validação. Verifique sua conexão ou utilize o WhatsApp.',
      503
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Submits a quote to the authoritative backend endpoint (/api/quotes/submit).
 * Only resolves when the server explicitly confirms real database persistence (persisted === true).
 */
export async function submitQuoteToServerBackend(
  payload: ServerQuoteSubmissionPayload,
  options: GatewayFetchOptions = {}
): Promise<ServerQuoteSubmissionConfirmed> {
  // Fast local check before network roundtrip (server still enforces full validation)
  validateAndSanitizeQuoteInput({
    cliente: payload.cliente,
    veiculo: payload.veiculo,
    peca_solicitada: payload.peca_solicitada,
    honeypot: payload.honeypot || '',
  });

  const fetchImpl = resolveFetchImpl(options.fetchImpl);
  if (!fetchImpl) {
    throw new QuoteSecurityError(
      'GATEWAY_UNAVAILABLE',
      'Cliente HTTP indisponível para registrar a solicitação no servidor.',
      503
    );
  }

  const endpointUrl = options.endpointUrl || '/api/quotes/submit';
  const timeoutMs = options.timeoutMs ?? 12000;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Idempotency-Key': payload.idempotencyKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const parsedBody = (await response.json().catch(() => null)) as {
      ok?: boolean;
      persisted?: boolean;
      stage?: string;
      deduplicated?: boolean;
      requestId?: string;
      protocol?: string;
      confirmedAt?: string;
      collections?: string[];
      sanitized?: SanitizedQuotePayload;
      code?: string;
      error?: string;
      retryAfterSeconds?: number;
    } | null;

    if (!response.ok) {
      throw mapHttpErrorToQuoteSecurityError(
        response.status,
        parsedBody,
        response.headers?.get?.('retry-after')
      );
    }

    if (
      !parsedBody ||
      parsedBody.ok !== true ||
      parsedBody.persisted !== true ||
      typeof parsedBody.requestId !== 'string' ||
      !parsedBody.requestId.trim() ||
      typeof parsedBody.protocol !== 'string' ||
      !parsedBody.protocol.trim() ||
      !parsedBody.sanitized
    ) {
      throw new QuoteSecurityError(
        'DATABASE_UNAVAILABLE',
        'O servidor não retornou confirmação definitiva de gravação no banco. O pedido não foi marcado como recebido no ERP.',
        502
      );
    }

    return {
      ok: true,
      persisted: true,
      stage: 'confirmed_db',
      deduplicated: Boolean(parsedBody.deduplicated),
      requestId: parsedBody.requestId,
      protocol: parsedBody.protocol,
      confirmedAt: parsedBody.confirmedAt || new Date().toISOString(),
      collections: Array.isArray(parsedBody.collections)
        ? parsedBody.collections
        : ['solicitacoes_orcamento', 'orders'],
      sanitized: parsedBody.sanitized,
    };
  } catch (err) {
    if (err instanceof QuoteSecurityError) {
      throw err;
    }
    throw new QuoteSecurityError(
      'NETWORK_ERROR',
      'Falha de conexão ao tentar gravar o orçamento no servidor. Seus dados foram preservados localmente; tente novamente ou envie pelo WhatsApp.',
      503
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

// ============================================================================
// Firestore Security Rules Evaluator (Mirrors firestore.rules for Automated TDD)
// ============================================================================

export interface RuleAuthContext {
  uid: string;
  token: {
    email?: string;
    email_verified?: boolean;
  };
}

export interface RuleEvaluationRequest {
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string; // e.g. "/solicitacoes_orcamento/DOC-1"
  auth: RuleAuthContext | null;
  requestTimeIso?: string;
  incomingData?: Record<string, unknown> | null;
  existingData?: Record<string, unknown> | null;
  adminUidsInDb?: Set<string>;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

function isValidIdRule(id: unknown): boolean {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= 128 &&
    VALID_ID_REGEX.test(id)
  );
}

function hasAllKeys(obj: Record<string, unknown>, required: string[]): boolean {
  const keys = Object.keys(obj);
  return required.every((k) => keys.includes(k));
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).every((k) => allowedSet.has(k));
}

function affectedKeysBetween(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown>
): string[] {
  const allKeys = new Set([...Object.keys(incoming), ...Object.keys(existing)]);
  const changed: string[] = [];
  for (const key of allKeys) {
    const a = JSON.stringify(incoming[key]);
    const b = JSON.stringify(existing[key]);
    if (a !== b) {
      changed.push(key);
    }
  }
  return changed;
}

function isPlainMap(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function isTimestampValue(val: unknown): val is { __type: 'timestamp'; iso: string } {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val as { __type?: string }).__type === 'timestamp' &&
      typeof (val as { iso?: string }).iso === 'string'
  );
}

export function makeRuleTimestamp(iso: string = '2026-11-16T16:00:00.000Z'): {
  __type: 'timestamp';
  iso: string;
} {
  return { __type: 'timestamp', iso };
}

function isAdminRule(
  auth: RuleAuthContext | null,
  adminUidsInDb: Set<string> = new Set()
): boolean {
  if (!auth) return false;
  if (auth.token?.email_verified !== true) return false;
  return (
    auth.token.email === BOOTSTRAPPED_ADMIN_EMAIL || adminUidsInDb.has(auth.uid)
  );
}

function isValidAdminRule(data: unknown): boolean {
  if (!isPlainMap(data)) return false;
  const req = ['uid', 'email', 'role', 'createdAt'];
  if (!hasAllKeys(data, req) || !hasOnlyKeys(data, req)) return false;
  return (
    isValidIdRule(data.uid) &&
    typeof data.email === 'string' &&
    data.email.length >= 3 &&
    data.email.length <= 160 &&
    typeof data.role === 'string' &&
    data.role.length <= 32 &&
    (data.role === 'admin' || data.role === 'super_admin') &&
    isTimestampValue(data.createdAt)
  );
}

function isValidProductRule(data: unknown): boolean {
  if (!isPlainMap(data)) return false;
  const req = ['id', 'sku', 'name', 'category', 'system', 'stock', 'demo'];
  const allowed = [
    'id',
    'sku',
    'name',
    'oem',
    'category',
    'system',
    'application',
    'stock',
    'demo',
  ];
  if (!hasAllKeys(data, req) || !hasOnlyKeys(data, allowed)) return false;
  return (
    isValidIdRule(data.id) &&
    typeof data.sku === 'string' &&
    data.sku.length >= 1 &&
    data.sku.length <= 64 &&
    typeof data.name === 'string' &&
    data.name.length >= 1 &&
    data.name.length <= 200 &&
    (!('oem' in data) || (typeof data.oem === 'string' && data.oem.length <= 120)) &&
    typeof data.category === 'string' &&
    data.category.length >= 1 &&
    data.category.length <= 160 &&
    typeof data.system === 'string' &&
    data.system.length >= 1 &&
    data.system.length <= 120 &&
    (!('application' in data) ||
      (typeof data.application === 'string' && data.application.length <= 600)) &&
    typeof data.stock === 'number' &&
    data.stock >= 0 &&
    data.stock <= 1000000 &&
    typeof data.demo === 'boolean'
  );
}

function isValidOrderRule(data: unknown): boolean {
  if (!isPlainMap(data)) return false;
  const req = [
    'id',
    'protocol',
    'status',
    'customerName',
    'customerPhone',
    'customerCity',
    'itemsCount',
    'itemsSummary',
    'createdAt',
  ];
  const allowed = [
    'id',
    'protocol',
    'status',
    'customerName',
    'customerPhone',
    'customerCity',
    'vehicle',
    'notes',
    'itemsCount',
    'itemsSummary',
    'createdAt',
    'totalValue',
    'proposalSentAt',
    'approvedAt',
    'saleId',
    'updatedAt',
  ];
  if (!hasAllKeys(data, req) || !hasOnlyKeys(data, allowed)) return false;
  const validStatuses = new Set([
    'Pendente de Cotação',
    'Em Atendimento',
    'Proposta Enviada',
    'Aprovado',
    'Concluído',
    'Cancelado',
  ]);
  return (
    isValidIdRule(data.id) &&
    typeof data.protocol === 'string' &&
    data.protocol.length >= 4 &&
    data.protocol.length <= 40 &&
    typeof data.status === 'string' &&
    data.status.length <= 40 &&
    validStatuses.has(data.status) &&
    typeof data.customerName === 'string' &&
    data.customerName.length >= 2 &&
    data.customerName.length <= 120 &&
    typeof data.customerPhone === 'string' &&
    data.customerPhone.length >= 8 &&
    data.customerPhone.length <= 40 &&
    typeof data.customerCity === 'string' &&
    data.customerCity.length >= 2 &&
    data.customerCity.length <= 100 &&
    (!('vehicle' in data) ||
      (typeof data.vehicle === 'string' && data.vehicle.length <= 240)) &&
    (!('notes' in data) ||
      (typeof data.notes === 'string' && data.notes.length <= 4000)) &&
    typeof data.itemsCount === 'number' &&
    data.itemsCount >= 1 &&
    data.itemsCount <= 100 &&
    typeof data.itemsSummary === 'string' &&
    data.itemsSummary.length >= 1 &&
    data.itemsSummary.length <= 4000 &&
    typeof data.createdAt === 'string' &&
    data.createdAt.length >= 10 &&
    data.createdAt.length <= 64 &&
    (!('totalValue' in data) ||
      (typeof data.totalValue === 'number' &&
        data.totalValue >= 0 &&
        data.totalValue <= 100_000_000)) &&
    (!('proposalSentAt' in data) ||
      (typeof data.proposalSentAt === 'string' && data.proposalSentAt.length <= 64)) &&
    (!('approvedAt' in data) ||
      (typeof data.approvedAt === 'string' && data.approvedAt.length <= 64)) &&
    (!('saleId' in data) || isValidIdRule(data.saleId)) &&
    (!('updatedAt' in data) ||
      (typeof data.updatedAt === 'string' && data.updatedAt.length <= 64))
  );
}

function isValidSolicitacaoOrcamentoRule(data: unknown): boolean {
  if (!isPlainMap(data)) return false;
  const req = ['cliente', 'veiculo', 'peca_solicitada', 'status', 'data_criacao'];
  const allowed = [
    'cliente',
    'veiculo',
    'peca_solicitada',
    'status',
    'data_criacao',
    'protocolo',
    'proposta',
    'observacoes',
    'origem',
    'idempotencyKey',
    'valor_total',
    'proposta_enviada_em',
    'proposta_enviada_canal',
    'aprovado_em',
    'venda_id',
    'updatedAt',
  ];
  if (!hasAllKeys(data, req) || !hasOnlyKeys(data, allowed)) return false;

  if (!isPlainMap(data.cliente) || !isPlainMap(data.veiculo)) return false;
  if (
    !hasAllKeys(data.cliente, ['nome', 'telefone']) ||
    !hasOnlyKeys(data.cliente, ['nome', 'telefone'])
  ) {
    return false;
  }
  if (
    !hasAllKeys(data.veiculo, ['modelo', 'ano']) ||
    !hasOnlyKeys(data.veiculo, ['modelo', 'ano'])
  ) {
    return false;
  }

  const validStatuses = new Set([
    'pendente',
    'em_atendimento',
    'proposta_enviada',
    'aprovado',
    'concluido',
    'cancelado',
  ]);
  const validChannels = new Set(['whatsapp', 'email', 'telefone', 'presencial']);

  return (
    typeof data.cliente.nome === 'string' &&
    data.cliente.nome.length >= 2 &&
    data.cliente.nome.length <= 120 &&
    typeof data.cliente.telefone === 'string' &&
    data.cliente.telefone.length >= 8 &&
    data.cliente.telefone.length <= 40 &&
    typeof data.veiculo.modelo === 'string' &&
    data.veiculo.modelo.length >= 1 &&
    data.veiculo.modelo.length <= 160 &&
    typeof data.veiculo.ano === 'string' &&
    data.veiculo.ano.length >= 1 &&
    data.veiculo.ano.length <= 40 &&
    typeof data.peca_solicitada === 'string' &&
    data.peca_solicitada.length >= 2 &&
    data.peca_solicitada.length <= 4000 &&
    typeof data.status === 'string' &&
    data.status.length >= 1 &&
    data.status.length <= 40 &&
    validStatuses.has(data.status) &&
    isTimestampValue(data.data_criacao) &&
    (!('protocolo' in data) ||
      (typeof data.protocolo === 'string' && data.protocolo.length <= 40)) &&
    (!('proposta' in data) ||
      (typeof data.proposta === 'string' && data.proposta.length <= 2000)) &&
    (!('observacoes' in data) ||
      (typeof data.observacoes === 'string' && data.observacoes.length <= 2000)) &&
    (!('origem' in data) ||
      (typeof data.origem === 'string' && data.origem.length <= 64)) &&
    (!('idempotencyKey' in data) ||
      (typeof data.idempotencyKey === 'string' && data.idempotencyKey.length <= 128)) &&
    (!('valor_total' in data) ||
      (typeof data.valor_total === 'number' &&
        data.valor_total >= 0 &&
        data.valor_total <= 100_000_000)) &&
    (!('proposta_enviada_em' in data) ||
      (typeof data.proposta_enviada_em === 'string' &&
        data.proposta_enviada_em.length <= 64)) &&
    (!('proposta_enviada_canal' in data) ||
      (typeof data.proposta_enviada_canal === 'string' &&
        data.proposta_enviada_canal.length <= 32 &&
        validChannels.has(data.proposta_enviada_canal))) &&
    (!('aprovado_em' in data) ||
      (typeof data.aprovado_em === 'string' && data.aprovado_em.length <= 64)) &&
    (!('venda_id' in data) || isValidIdRule(data.venda_id)) &&
    (!('updatedAt' in data) ||
      (typeof data.updatedAt === 'string' && data.updatedAt.length <= 64))
  );
}

export function evaluateFirestoreSecurityRule(
  req: RuleEvaluationRequest
): boolean {
  const cleanPath = req.path.replace(/^\/+/, '');
  const segments = cleanPath.split('/');
  if (segments.length !== 2) {
    // Global default-deny catch-all: match /{document=**} { allow read, write: if false; }
    return false;
  }

  const [collectionName, docId] = segments;
  const admin = isAdminRule(req.auth, req.adminUidsInDb);
  const signedIn = req.auth != null;
  const requestTimeIso = req.requestTimeIso || '2026-11-16T16:00:00.000Z';
  const incoming = req.incomingData || {};
  const existing = req.existingData || {};

  if (collectionName === 'admins') {
    if (req.operation === 'get') {
      return isValidIdRule(docId) && ((signedIn && req.auth?.uid === docId) || admin);
    }
    if (req.operation === 'list') {
      return admin && typeof existing.role === 'string';
    }
    if (req.operation === 'create') {
      return (
        admin &&
        isValidIdRule(docId) &&
        isValidAdminRule(incoming) &&
        incoming.uid === docId &&
        isTimestampValue(incoming.createdAt) &&
        incoming.createdAt.iso === requestTimeIso
      );
    }
    if (req.operation === 'update') {
      const diff = affectedKeysBetween(incoming, existing);
      return (
        admin &&
        isValidIdRule(docId) &&
        isValidAdminRule(incoming) &&
        incoming.uid === existing.uid &&
        JSON.stringify(incoming.createdAt) === JSON.stringify(existing.createdAt) &&
        diff.every((k) => k === 'email' || k === 'role')
      );
    }
    if (req.operation === 'delete') {
      return admin && isValidIdRule(docId);
    }
    return false;
  }

  if (collectionName === 'products') {
    if (req.operation === 'get') {
      return isValidIdRule(docId);
    }
    if (req.operation === 'list') {
      return true;
    }
    if (req.operation === 'create') {
      return (
        admin &&
        isValidIdRule(docId) &&
        isValidProductRule(incoming) &&
        incoming.id === docId
      );
    }
    if (req.operation === 'update') {
      const allowedDiff = new Set([
        'sku',
        'name',
        'oem',
        'category',
        'system',
        'application',
        'stock',
        'demo',
      ]);
      const diff = affectedKeysBetween(incoming, existing);
      return (
        admin &&
        isValidIdRule(docId) &&
        isValidProductRule(incoming) &&
        incoming.id === existing.id &&
        diff.every((k) => allowedDiff.has(k))
      );
    }
    if (req.operation === 'delete') {
      return admin && isValidIdRule(docId) && existing.stock === 0;
    }
    return false;
  }

  if (collectionName === 'orders') {
    if (req.operation === 'get') {
      return admin && isValidIdRule(docId);
    }
    if (req.operation === 'list') {
      return admin;
    }
    if (req.operation === 'create') {
      return (
        isValidIdRule(docId) &&
        isValidOrderRule(incoming) &&
        incoming.id === docId &&
        incoming.status === 'Pendente de Cotação' &&
        !('totalValue' in incoming) &&
        !('proposalSentAt' in incoming) &&
        !('approvedAt' in incoming) &&
        !('saleId' in incoming) &&
        !('updatedAt' in incoming)
      );
    }
    if (req.operation === 'update') {
      const allowedDiff = new Set([
        'status',
        'notes',
        'totalValue',
        'proposalSentAt',
        'approvedAt',
        'saleId',
        'updatedAt',
      ]);
      const diff = affectedKeysBetween(incoming, existing);
      return (
        admin &&
        isValidIdRule(docId) &&
        isValidOrderRule(incoming) &&
        incoming.id === existing.id &&
        incoming.protocol === existing.protocol &&
        incoming.createdAt === existing.createdAt &&
        existing.status !== 'Concluído' &&
        existing.status !== 'Cancelado' &&
        diff.every((k) => allowedDiff.has(k))
      );
    }
    if (req.operation === 'delete') {
      return false;
    }
    return false;
  }

  if (collectionName === 'solicitacoes_orcamento') {
    if (req.operation === 'get') {
      return admin && isValidIdRule(docId);
    }
    if (req.operation === 'list') {
      return admin;
    }
    if (req.operation === 'create') {
      return (
        isValidIdRule(docId) &&
        isValidSolicitacaoOrcamentoRule(incoming) &&
        hasOnlyKeys(incoming, [
          'cliente',
          'veiculo',
          'peca_solicitada',
          'status',
          'data_criacao',
          'protocolo',
          'origem',
          'idempotencyKey',
        ]) &&
        incoming.status === 'pendente' &&
        isTimestampValue(incoming.data_criacao) &&
        incoming.data_criacao.iso === requestTimeIso
      );
    }
    if (req.operation === 'update') {
      const allowedDiff = new Set([
        'status',
        'peca_solicitada',
        'cliente',
        'veiculo',
        'protocolo',
        'proposta',
        'observacoes',
        'valor_total',
        'proposta_enviada_em',
        'proposta_enviada_canal',
        'aprovado_em',
        'venda_id',
        'updatedAt',
      ]);
      const diff = affectedKeysBetween(incoming, existing);
      return (
        admin &&
        isValidIdRule(docId) &&
        isValidSolicitacaoOrcamentoRule(incoming) &&
        JSON.stringify(incoming.data_criacao) === JSON.stringify(existing.data_criacao) &&
        (!('origem' in existing) || incoming.origem === existing.origem) &&
        (!('idempotencyKey' in existing) ||
          incoming.idempotencyKey === existing.idempotencyKey) &&
        existing.status !== 'concluido' &&
        existing.status !== 'cancelado' &&
        diff.every((k) => allowedDiff.has(k))
      );
    }
    if (req.operation === 'delete') {
      return false;
    }
    return false;
  }

  if (collectionName === 'quote_idempotency' || collectionName === 'quote_rate_limits') {
    // Strictly server-only internal collections accessed exclusively via Firebase Admin SDK
    return false;
  }

  if (collectionName === 'test') {
    if (req.operation === 'get') {
      return docId === 'connection';
    }
    return false;
  }

  return false;
}
