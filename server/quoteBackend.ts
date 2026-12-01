import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import {
  buildProtocolFromId,
  clampQuantity,
  computeQuoteFingerprint,
  formatVehicleIdentification,
  generateUid,
  type VehicleIdentification,
} from '../src/utils/catalogLogic';
import {
  QuoteSecurityError,
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_MIN_INTERVAL_MS,
  RATE_LIMIT_WINDOW_MS,
  sanitizePlainText,
  validateAndSanitizeQuoteInput,
  type SanitizedQuotePayload,
} from '../src/utils/quoteSecurity';
import {
  FirestoreAdminQuoteRepository,
  QuoteBackendError,
  type PersistQuoteAtomicParams,
  type PersistQuoteAtomicResult,
  type QuoteBackendRepository,
  type RateLimitCheckParams,
  type RateLimitCheckResult,
  type ServerEnvLike,
} from './firebaseAdmin';

export const MAX_QUOTE_JSON_BYTES = 32 * 1024;
export const PHONE_RATE_LIMIT_MAX_REQUESTS = 8;
export const PHONE_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

export interface HttpRequestLike {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  ip?: string;
  socket?: { remoteAddress?: string | undefined };
}

export interface HttpResponseLike {
  statusCode: number;
  setHeader(name: string, value: string | string[]): unknown;
  end(chunk?: string): unknown;
  status?: (code: number) => HttpResponseLike;
  json?: (payload: unknown) => unknown;
}

export interface QuoteBackendDeps {
  repository?: QuoteBackendRepository;
  env?: ServerEnvLike;
  now?: () => number;
}

export interface ValidatedServerQuoteSubmission {
  sanitized: SanitizedQuotePayload;
  requestId: string;
  protocol: string;
  idempotencyKey: string;
  payloadHash: string;
  createdAtIso: string;
  customerCity: string;
  vehicleFormatted: string;
  notes: string;
  itemsCount: number;
  itemsSummary: string;
}

const PROCESS_FALLBACK_SALT = crypto.randomBytes(32).toString('hex');

const ALLOWED_SUBMIT_ROOT_KEYS = new Set([
  'cliente',
  'veiculo',
  'peca_solicitada',
  'honeypot',
  'idempotencyKey',
  'requestId',
  'customerCity',
  'vehicleFormatted',
  'vehicleDetails',
  'notes',
  'items',
]);

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const lower = name.toLowerCase();
  const value = headers[lower] ?? headers[name];
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeIpString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/**
 * Extracts client IP safely without blindly trusting client-spoofable X-Forwarded-For headers.
 * - On Vercel: trusts platform-injected edge headers (`x-vercel-forwarded-for`, `x-real-ip`).
 * - Outside Vercel: trusts socket remoteAddress unless `TRUST_PROXY_HOPS` explicitly configures
 *   the exact number of trusted reverse proxies sitting in front of Node.
 */
export function extractTrustedClientIp(
  req: Pick<HttpRequestLike, 'headers' | 'ip' | 'socket'>,
  env: ServerEnvLike = process.env
): string {
  const isVercel = env.VERCEL === '1' || env.VERCEL === 'true';

  if (isVercel) {
    const vercelForwarded = readHeader(req.headers, 'x-vercel-forwarded-for');
    if (vercelForwarded) {
      const hops = vercelForwarded
        .split(',')
        .map(normalizeIpString)
        .filter(Boolean);
      if (hops.length > 0) {
        return hops[hops.length - 1];
      }
    }
    const realIp = normalizeIpString(readHeader(req.headers, 'x-real-ip'));
    if (realIp) return realIp;
  }

  const trustHops = Number.parseInt(String(env.TRUST_PROXY_HOPS || '0'), 10);
  if (Number.isInteger(trustHops) && trustHops > 0) {
    const xff = readHeader(req.headers, 'x-forwarded-for');
    if (xff) {
      const hops = xff
        .split(',')
        .map(normalizeIpString)
        .filter(Boolean);
      if (hops.length > 0) {
        const trustedIndex = Math.max(0, hops.length - trustHops);
        return hops[trustedIndex];
      }
    }
  }

  const socketIp = normalizeIpString(String(req.socket?.remoteAddress || ''));
  if (socketIp) return socketIp;

  const frameworkIp = normalizeIpString(String(req.ip || ''));
  return frameworkIp || 'unknown-client';
}

export function hashRateLimitIdentifier(
  prefix: 'ip' | 'phone',
  value: string,
  env: ServerEnvLike = process.env
): string {
  const salt = (env.QUOTE_RATE_LIMIT_SALT || '').trim() || PROCESS_FALLBACK_SALT;
  const digest = crypto
    .createHash('sha256')
    .update(`${salt}:${prefix}:${value}`)
    .digest('hex')
    .slice(0, 32);
  return `${prefix}_${digest}`;
}

export function normalizeSafeId(raw: unknown, fallbackPrefix = 'REQ'): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 128);
  if (clean.length >= 6) return clean;
  return `${fallbackPrefix}-${generateUid()}`.slice(0, 128);
}

export function computeServerPayloadHash(params: {
  nome: string;
  telefoneDigits: string;
  modelo: string;
  ano: string;
  peca: string;
}): string {
  const canonical = [
    params.nome.toLowerCase().replace(/\s+/g, ' ').trim(),
    params.telefoneDigits,
    params.modelo.toLowerCase().replace(/\s+/g, ' ').trim(),
    params.ano.toLowerCase().replace(/\s+/g, ' ').trim(),
    params.peca.toLowerCase().replace(/\s+/g, ' ').trim(),
  ].join('||');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function validateAndPrepareQuoteSubmission(
  rawBody: unknown,
  headerIdempotencyKey?: string,
  nowMs: number = Date.now()
): ValidatedServerQuoteSubmission {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new QuoteSecurityError(
      'SHADOW_FIELD_REJECTED',
      'Formato de requisição inválido.',
      422
    );
  }

  const body = rawBody as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (!ALLOWED_SUBMIT_ROOT_KEYS.has(key)) {
      throw new QuoteSecurityError(
        'SHADOW_FIELD_REJECTED',
        `Campo não autorizado na solicitação: ${key}`,
        422
      );
    }
  }

  const sanitized = validateAndSanitizeQuoteInput({
    cliente: body.cliente,
    veiculo: body.veiculo,
    peca_solicitada: body.peca_solicitada,
    honeypot: typeof body.honeypot === 'string' ? body.honeypot : '',
  });

  const customerCityRaw = sanitizePlainText(
    body.customerCity || 'Atendimento Nacional',
    100
  );
  const customerCity =
    customerCityRaw.length >= 2 ? customerCityRaw : 'Atendimento Nacional';

  let itemsSummary = '';
  let itemsCount = 1;
  const normalizedItemsForFingerprint: Array<{
    sku: string;
    name: string;
    quantity: number;
  }> = [];

  if (Array.isArray(body.items)) {
    if (body.items.length < 1 || body.items.length > 100) {
      throw new QuoteSecurityError(
        'INVALID_PART_DESCRIPTION',
        'A lista de itens deve conter entre 1 e 100 peças.',
        422
      );
    }
    const cleanItems = body.items
      .map((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return null;
        }
        const itemObj = entry as Record<string, unknown>;
        const name = sanitizePlainText(itemObj.name || '', 180);
        if (name.length < 2) return null;
        const sku = sanitizePlainText(itemObj.sku || 'SOB-DEMANDA', 40) || 'SOB-DEMANDA';
        const quantity = clampQuantity(itemObj.quantity);
        return { sku, name, quantity };
      })
      .filter((x): x is { sku: string; name: string; quantity: number } => Boolean(x));

    if (cleanItems.length === 0) {
      throw new QuoteSecurityError(
        'INVALID_PART_DESCRIPTION',
        'Informe ao menos uma peça válida na solicitação.',
        422
      );
    }

    itemsCount = cleanItems.length;
    itemsSummary = sanitizePlainText(
      cleanItems
        .map((item, idx) => `${idx + 1}. [${item.sku}] ${item.name} (Qtd: ${item.quantity})`)
        .join(' | '),
      4000
    );
    normalizedItemsForFingerprint.push(...cleanItems);
  } else {
    itemsSummary = sanitizePlainText(
      `1. [SOB-DEMANDA] ${sanitized.peca_solicitada.slice(0, 180)} (Qtd: 1)`,
      4000
    );
    normalizedItemsForFingerprint.push({
      sku: 'SOB-DEMANDA',
      name: sanitized.peca_solicitada.slice(0, 180),
      quantity: 1,
    });
  }

  const rawVehicleDetails =
    body.vehicleDetails &&
    typeof body.vehicleDetails === 'object' &&
    !Array.isArray(body.vehicleDetails)
      ? (body.vehicleDetails as Record<string, unknown>)
      : null;

  const vehicleInfo: VehicleIdentification = {
    model: sanitized.veiculo.modelo,
    year: sanitized.veiculo.ano,
    plate: sanitizePlainText(rawVehicleDetails?.plate || '', 12).toUpperCase(),
    chassis: sanitizePlainText(rawVehicleDetails?.chassis || '', 40).toUpperCase(),
  };

  const vehicleFormatted = sanitizePlainText(
    body.vehicleFormatted || formatVehicleIdentification(vehicleInfo),
    240
  );
  const notes = sanitizePlainText(body.notes || sanitized.peca_solicitada, 4000);

  const telefoneDigits = sanitized.cliente.telefone.replace(/\D/g, '');
  const payloadHash = computeServerPayloadHash({
    nome: sanitized.cliente.nome,
    telefoneDigits,
    modelo: sanitized.veiculo.modelo,
    ano: sanitized.veiculo.ano,
    peca: sanitized.peca_solicitada,
  });

  // Persistent idempotency key: prefer explicit safe client key, or derive canonical fingerprint
  // across tabs/devices from the normalized business payload (bucketed by UTC day so identical
  // multi-tab/multi-device submissions never create duplicate ERP records).
  const candidateKey =
    typeof headerIdempotencyKey === 'string' && headerIdempotencyKey.trim()
      ? headerIdempotencyKey.trim()
      : typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim()
        : '';

  const utcDay = new Date(nowMs).toISOString().slice(0, 10);
  const canonicalFingerprint = computeQuoteFingerprint({
    customerName: sanitized.cliente.nome,
    phone: sanitized.cliente.telefone,
    city: customerCity,
    vehicleInfo,
    items: normalizedItemsForFingerprint,
    notes: '',
  });

  const rawIdempotencyKey =
    candidateKey && /^[a-zA-Z0-9_-]{8,120}$/.test(candidateKey)
      ? candidateKey
      : `IDEM-${utcDay}-${payloadHash.slice(0, 24)}-${canonicalFingerprint}`;
  const idempotencyKey = rawIdempotencyKey
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);

  const requestId =
    typeof body.requestId === 'string' && /^[a-zA-Z0-9_-]{6,128}$/.test(body.requestId.trim())
      ? body.requestId.trim()
      : `COT-${generateUid()}`.slice(0, 128);

  const createdAtIso = new Date(nowMs).toISOString();
  const protocol = buildProtocolFromId(requestId, createdAtIso);

  return {
    sanitized,
    requestId,
    protocol,
    idempotencyKey,
    payloadHash,
    createdAtIso,
    customerCity,
    vehicleFormatted,
    notes,
    itemsCount,
    itemsSummary,
  };
}

function sendJson(res: HttpResponseLike, statusCode: number, payload: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const next = res.status(statusCode);
    if (typeof next.json === 'function') {
      next.json(payload);
      return;
    }
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

export async function readJsonBodySafe(
  req: HttpRequestLike & Partial<IncomingMessage>,
  maxBytes: number = MAX_QUOTE_JSON_BYTES
): Promise<unknown> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
        throw new QuoteSecurityError(
          'SHADOW_FIELD_REJECTED',
          'Payload acima do limite permitido.',
          413
        );
      }
      try {
        return JSON.parse(req.body);
      } catch {
        throw new QuoteSecurityError(
          'SHADOW_FIELD_REJECTED',
          'JSON inválido na requisição.',
          400
        );
      }
    }
    return req.body;
  }

  if (typeof req.on !== 'function') {
    return null;
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on!('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        reject(
          new QuoteSecurityError(
            'SHADOW_FIELD_REJECTED',
            'Payload acima do limite permitido.',
            413
          )
        );
        return;
      }
      chunks.push(buf);
    });

    req.on!('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(
          new QuoteSecurityError(
            'SHADOW_FIELD_REJECTED',
            'JSON inválido na requisição.',
            400
          )
        );
      }
    });

    req.on!('error', () => {
      reject(
        new QuoteSecurityError(
          'SHADOW_FIELD_REJECTED',
          'Erro ao ler o corpo da requisição.',
          400
        )
      );
    });
  });
}

function getRepository(deps: QuoteBackendDeps): QuoteBackendRepository {
  return deps.repository || new FirestoreAdminQuoteRepository(deps.env || process.env);
}

export async function handleHealthHttp(
  req: HttpRequestLike,
  res: HttpResponseLike,
  deps: QuoteBackendDeps = {}
): Promise<void> {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendJson(res, 405, { ok: false, error: 'Método não permitido.' });
    return;
  }

  const env = deps.env || process.env;
  const repo = getRepository(deps);
  const details = repo.getHealthDetails();
  const isVercel = env.VERCEL === '1' || env.VERCEL === 'true';

  const isProductionVercel = env.VERCEL_ENV === 'production';

  sendJson(res, 200, {
    status: details.firebaseConfigured ? 'ok' : 'degraded',
    securityGateway: 'active',
    persistenceBackend: details.firebaseConfigured ? 'firestore-admin' : 'unconfigured',
    firebaseConfigured: details.firebaseConfigured,
    databaseMode: details.databaseMode,
    runtime: isVercel ? 'vercel' : 'node',
    ...(isProductionVercel
      ? { missingServerVarsCount: details.missingServerVars.length }
      : { missingServerVars: details.missingServerVars }),
  });
}

export async function handleQuoteValidateHttp(
  req: HttpRequestLike & Partial<IncomingMessage>,
  res: HttpResponseLike,
  deps: QuoteBackendDeps = {}
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use POST para validar solicitações.',
    });
    return;
  }

  const contentType = readHeader(req.headers, 'content-type').toLowerCase();
  if (contentType && !contentType.includes('application/json')) {
    sendJson(res, 415, {
      ok: false,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error: 'Content-Type deve ser application/json.',
    });
    return;
  }

  const env = deps.env || process.env;
  const nowMs = deps.now ? deps.now() : Date.now();
  const repo = getRepository(deps);

  try {
    const body = await readJsonBodySafe(req);
    const sanitized = validateAndSanitizeQuoteInput(body);

    if (!repo.isConfigured()) {
      sendJson(res, 503, {
        ok: false,
        code: 'FIREBASE_NOT_CONFIGURED',
        error: 'Backend de persistência não configurado no servidor.',
      });
      return;
    }

    const clientIp = extractTrustedClientIp(req, env);
    const phoneDigits = sanitized.cliente.telefone.replace(/\D/g, '');
    const rateStatus = await repo.checkAndConsumeRateLimit({
      nowMs,
      keys: [
        {
          id: hashRateLimitIdentifier('ip', clientIp, env),
          maxRequests: RATE_LIMIT_MAX_REQUESTS,
          windowMs: RATE_LIMIT_WINDOW_MS,
          minIntervalMs: RATE_LIMIT_MIN_INTERVAL_MS,
        },
        {
          id: hashRateLimitIdentifier('phone', phoneDigits, env),
          maxRequests: PHONE_RATE_LIMIT_MAX_REQUESTS,
          windowMs: PHONE_RATE_LIMIT_WINDOW_MS,
          minIntervalMs: RATE_LIMIT_MIN_INTERVAL_MS,
        },
      ],
    });

    res.setHeader('X-RateLimit-Remaining', String(rateStatus.remaining));
    if (!rateStatus.allowed) {
      res.setHeader('Retry-After', String(rateStatus.retryAfterSeconds));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: rateStatus.retryAfterSeconds,
        error: `Limite de envios atingido. Aguarde ${rateStatus.retryAfterSeconds}s antes de tentar novamente.`,
      });
      return;
    }

    sendJson(res, 200, {
      ok: true,
      persisted: false,
      sanitized,
    });
  } catch (err) {
    if (err instanceof QuoteSecurityError) {
      sendJson(res, err.status, {
        ok: false,
        code: err.code,
        error: err.message,
      });
      return;
    }
    if (err instanceof QuoteBackendError) {
      sendJson(res, err.status, {
        ok: false,
        code: err.code,
        error: err.message,
      });
      return;
    }
    sendJson(res, 422, {
      ok: false,
      code: 'SHADOW_FIELD_REJECTED',
      error: 'Não foi possível validar os dados informados.',
    });
  }
}

export async function handleQuoteSubmitHttp(
  req: HttpRequestLike & Partial<IncomingMessage>,
  res: HttpResponseLike,
  deps: QuoteBackendDeps = {}
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, {
      ok: false,
      persisted: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use POST para enviar solicitações de orçamento.',
    });
    return;
  }

  const contentType = readHeader(req.headers, 'content-type').toLowerCase();
  if (contentType && !contentType.includes('application/json')) {
    sendJson(res, 415, {
      ok: false,
      persisted: false,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error: 'Content-Type deve ser application/json.',
    });
    return;
  }

  const env = deps.env || process.env;
  const nowMs = deps.now ? deps.now() : Date.now();
  const repo = getRepository(deps);

  try {
    const body = await readJsonBodySafe(req);
    const headerIdem = readHeader(req.headers, 'idempotency-key');
    const prepared = validateAndPrepareQuoteSubmission(body, headerIdem, nowMs);

    if (!repo.isConfigured()) {
      sendJson(res, 503, {
        ok: false,
        persisted: false,
        stage: 'failed',
        code: 'FIREBASE_NOT_CONFIGURED',
        error:
          'O servidor de orçamentos ainda não está conectado ao banco de dados. Seus dados foram preservados; envie diretamente pelo WhatsApp.',
      });
      return;
    }

    const clientIp = extractTrustedClientIp(req, env);
    const phoneDigits = prepared.sanitized.cliente.telefone.replace(/\D/g, '');
    const rateStatus = await repo.checkAndConsumeRateLimit({
      nowMs,
      keys: [
        {
          id: hashRateLimitIdentifier('ip', clientIp, env),
          maxRequests: RATE_LIMIT_MAX_REQUESTS,
          windowMs: RATE_LIMIT_WINDOW_MS,
          minIntervalMs: RATE_LIMIT_MIN_INTERVAL_MS,
        },
        {
          id: hashRateLimitIdentifier('phone', phoneDigits, env),
          maxRequests: PHONE_RATE_LIMIT_MAX_REQUESTS,
          windowMs: PHONE_RATE_LIMIT_WINDOW_MS,
          minIntervalMs: RATE_LIMIT_MIN_INTERVAL_MS,
        },
      ],
    });

    res.setHeader('X-RateLimit-Remaining', String(rateStatus.remaining));
    if (!rateStatus.allowed) {
      res.setHeader('Retry-After', String(rateStatus.retryAfterSeconds));
      sendJson(res, 429, {
        ok: false,
        persisted: false,
        stage: 'failed',
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: rateStatus.retryAfterSeconds,
        error: `Limite de envios atingido. Aguarde ${rateStatus.retryAfterSeconds}s ou envie diretamente pelo WhatsApp.`,
      });
      return;
    }

    const persistedResult = await repo.persistQuoteAtomically({
      idempotencyKey: prepared.idempotencyKey,
      payloadHash: prepared.payloadHash,
      requestId: prepared.requestId,
      protocol: prepared.protocol,
      createdAtIso: prepared.createdAtIso,
      solicitacao: {
        cliente: prepared.sanitized.cliente,
        veiculo: prepared.sanitized.veiculo,
        peca_solicitada: prepared.sanitized.peca_solicitada,
        status: 'pendente',
        protocolo: prepared.protocol,
        origem: 'site-tem-d-tudo',
        idempotencyKey: prepared.idempotencyKey,
      },
      orderMirror: {
        id: prepared.requestId,
        protocol: prepared.protocol,
        status: 'Pendente de Cotação',
        customerName: prepared.sanitized.cliente.nome,
        customerPhone: prepared.sanitized.cliente.telefone,
        customerCity: prepared.customerCity,
        vehicle: prepared.vehicleFormatted,
        notes: prepared.notes,
        itemsCount: prepared.itemsCount,
        itemsSummary: prepared.itemsSummary,
        createdAt: prepared.createdAtIso,
      },
    });

    // Only return persisted: true AFTER repository transaction resolves cleanly
    sendJson(res, persistedResult.deduplicated ? 200 : 201, {
      ok: true,
      persisted: true,
      stage: 'confirmed_db',
      deduplicated: persistedResult.deduplicated,
      requestId: persistedResult.requestId,
      protocol: persistedResult.protocol,
      confirmedAt: persistedResult.confirmedAt,
      collections: persistedResult.collections,
      sanitized: prepared.sanitized,
    });
  } catch (err) {
    if (err instanceof QuoteSecurityError) {
      sendJson(res, err.status, {
        ok: false,
        persisted: false,
        stage: 'failed',
        code: err.code,
        error: err.message,
      });
      return;
    }
    if (err instanceof QuoteBackendError) {
      sendJson(res, err.status, {
        ok: false,
        persisted: false,
        stage: 'failed',
        code: err.code,
        error: err.message,
      });
      return;
    }
    sendJson(res, 500, {
      ok: false,
      persisted: false,
      stage: 'failed',
      code: 'INTERNAL_SERVER_ERROR',
      error:
        'Erro interno ao registrar sua solicitação. Seus dados foram preservados; tente novamente ou use o WhatsApp.',
    });
  }
}

/**
 * Isolated in-memory repository implementing the exact transactional semantics of
 * FirestoreAdminQuoteRepository for automated test suites (never touches production DB).
 */
export class InMemoryTestQuoteRepository implements QuoteBackendRepository {
  configured = true;
  databaseMode: 'named' | 'default' | 'unconfigured' = 'named';
  failPersistWith: QuoteBackendError | null = null;
  failRateLimitWith: QuoteBackendError | null = null;

  readonly solicitacoesOrcamento = new Map<
    string,
    PersistQuoteAtomicParams['solicitacao'] & { data_criacao: string }
  >();
  readonly orders = new Map<string, PersistQuoteAtomicParams['orderMirror']>();
  readonly idempotency = new Map<
    string,
    { requestId: string; protocol: string; payloadHash: string; confirmedAt: string }
  >();
  readonly rateLimits = new Map<string, number[]>();

  isConfigured(): boolean {
    return this.configured;
  }

  getHealthDetails() {
    return {
      firebaseConfigured: this.configured,
      databaseMode: this.configured ? this.databaseMode : ('unconfigured' as const),
      credentialSource: this.configured ? ('service_account_json' as const) : ('none' as const),
      missingServerVars: this.configured
        ? []
        : ['FIREBASE_PROJECT_ID', 'FIREBASE_SERVICE_ACCOUNT_JSON'],
    };
  }

  async checkAndConsumeRateLimit(
    params: RateLimitCheckParams
  ): Promise<RateLimitCheckResult> {
    if (this.failRateLimitWith) {
      throw this.failRateLimitWith;
    }
    if (!this.configured) {
      throw new QuoteBackendError(
        'FIREBASE_NOT_CONFIGURED',
        'Firebase Admin não configurado.',
        503
      );
    }

    const nowMs = params.nowMs ?? Date.now();
    let minRemaining = Number.POSITIVE_INFINITY;
    const pendingUpdates: Array<{ id: string; nextList: number[] }> = [];

    for (const entry of params.keys) {
      const cutoff = nowMs - entry.windowMs;
      const list = (this.rateLimits.get(entry.id) || []).filter((t) => t > cutoff);
      list.sort((a, b) => a - b);

      if (list.length > 0 && nowMs - list[list.length - 1] < entry.minIntervalMs) {
        const retryMs = entry.minIntervalMs - (nowMs - list[list.length - 1]);
        return {
          allowed: false,
          remaining: Math.max(0, entry.maxRequests - list.length),
          retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
          limitedByKey: entry.id,
        };
      }

      if (list.length >= entry.maxRequests) {
        const retryMs = list[0] + entry.windowMs - nowMs;
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
          limitedByKey: entry.id,
        };
      }

      const nextList = [...list, nowMs];
      minRemaining = Math.min(minRemaining, Math.max(0, entry.maxRequests - nextList.length));
      pendingUpdates.push({ id: entry.id, nextList });
    }

    for (const update of pendingUpdates) {
      this.rateLimits.set(update.id, update.nextList);
    }

    return {
      allowed: true,
      remaining: Number.isFinite(minRemaining) ? minRemaining : 0,
      retryAfterSeconds: 0,
    };
  }

  async persistQuoteAtomically(
    params: PersistQuoteAtomicParams
  ): Promise<PersistQuoteAtomicResult> {
    if (!this.configured) {
      throw new QuoteBackendError(
        'FIREBASE_NOT_CONFIGURED',
        'Firebase Admin não configurado.',
        503
      );
    }
    if (this.failPersistWith) {
      throw this.failPersistWith;
    }

    const existingIdem = this.idempotency.get(params.idempotencyKey);
    if (existingIdem) {
      return {
        persisted: true,
        deduplicated: true,
        requestId: existingIdem.requestId,
        protocol: existingIdem.protocol,
        confirmedAt: existingIdem.confirmedAt,
        collections: ['solicitacoes_orcamento', 'orders'],
      };
    }

    const confirmedAt = params.createdAtIso;
    this.solicitacoesOrcamento.set(params.requestId, {
      ...params.solicitacao,
      data_criacao: confirmedAt,
    });
    this.orders.set(params.requestId, { ...params.orderMirror });
    this.idempotency.set(params.idempotencyKey, {
      requestId: params.requestId,
      protocol: params.protocol,
      payloadHash: params.payloadHash,
      confirmedAt,
    });

    return {
      persisted: true,
      deduplicated: false,
      requestId: params.requestId,
      protocol: params.protocol,
      confirmedAt,
      collections: ['solicitacoes_orcamento', 'orders'],
    };
  }
}
