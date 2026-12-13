import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import {
  buildProtocolFromId,
  computeBatchQuoteFingerprint,
  formatBatchQuoteCodes,
  formatVehicleIdentification,
  generateUid,
  type QuoteItemType,
  type VehicleIdentification,
} from '../src/utils/catalogLogic';
import {
  ALLOWED_SUBMIT_ITEM_KEYS,
  ALLOWED_VEHICLE_DETAILS_KEYS,
  assertValidQuoteSubmissionKeys,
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
  type PersistQuoteAtomicEntryResult,
  type PersistQuoteAtomicParams,
  type PersistQuoteAtomicResult,
  type PersistQuoteAtomicVehicleEntry,
  type PersistQuoteOrderMirrorPayload,
  type PersistQuoteSolicitacaoPayload,
  type QuoteBackendRepository,
  type RateLimitCheckParams,
  type RateLimitCheckResult,
  type ServerEnvLike,
  type StructuredErpQuoteItem,
  type StructuredErpVehicle,
} from './firebaseAdmin';

export const MAX_QUOTE_JSON_BYTES = 64 * 1024;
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

export interface PreparedVehicleQuoteEntry {
  sanitized: SanitizedQuotePayload;
  vehicleInfo: VehicleIdentification;
  vehicleFormatted: string;
  vehicleStructured: StructuredErpVehicle;
  structuredItems: StructuredErpQuoteItem[];
  notes: string;
  itemsCount: number;
  itemsSummary: string;
}

export interface ValidatedServerQuoteSubmission {
  sanitized: SanitizedQuotePayload;
  requestId: string;
  protocol: string;
  idempotencyKey: string;
  payloadHash: string;
  createdAtIso: string;
  customerCity: string;
  segmento?: string;
  vehicleFormatted: string;
  vehicleStructured: StructuredErpVehicle;
  structuredItems: StructuredErpQuoteItem[];
  notes: string;
  itemsCount: number;
  itemsSummary: string;
  isBatch: boolean;
  vehicles: PreparedVehicleQuoteEntry[];
}

const PROCESS_FALLBACK_SALT = crypto.randomBytes(32).toString('hex');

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

function prepareSingleVehicleEntry(params: {
  cliente: unknown;
  honeypot: string;
  veiculo: unknown;
  peca_solicitada: unknown;
  vehicleDetails?: unknown;
  vehicleFormatted?: unknown;
  notes?: unknown;
  items?: unknown;
}): {
  entry: PreparedVehicleQuoteEntry;
  fingerprintItems: Array<{
    sku: string;
    name: string;
    description?: string;
    itemType: QuoteItemType;
    quantity: number;
  }>;
} {
  const sanitized = validateAndSanitizeQuoteInput({
    cliente: params.cliente,
    veiculo: params.veiculo,
    peca_solicitada: params.peca_solicitada,
    honeypot: params.honeypot,
  });

  let itemsSummary = '';
  let itemsCount = 1;
  const structuredItems: StructuredErpQuoteItem[] = [];
  const fingerprintItems: Array<{
    sku: string;
    name: string;
    description?: string;
    itemType: QuoteItemType;
    quantity: number;
  }> = [];

  if (params.items !== undefined) {
    if (!Array.isArray(params.items) || params.items.length < 1 || params.items.length > 100) {
      throw new QuoteSecurityError(
        'INVALID_PART_DESCRIPTION',
        'A lista de itens deve conter entre 1 e 100 peças ou serviços.',
        422
      );
    }

    let partSeq = 0;
    let serviceSeq = 0;

    for (let i = 0; i < params.items.length; i++) {
      const rawEntry = params.items[i];
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
        throw new QuoteSecurityError(
          'SHADOW_FIELD_REJECTED',
          'Formato inválido em um dos itens da solicitação.',
          422
        );
      }

      const itemObj = rawEntry as Record<string, unknown>;
      for (const itemKey of Object.keys(itemObj)) {
        if (!ALLOWED_SUBMIT_ITEM_KEYS.has(itemKey)) {
          throw new QuoteSecurityError(
            'SHADOW_FIELD_REJECTED',
            `Campo não autorizado no item: ${itemKey}`,
            422
          );
        }
      }

      let itemType: QuoteItemType = 'part';
      if (itemObj.itemType !== undefined) {
        if (itemObj.itemType !== 'part' && itemObj.itemType !== 'service') {
          throw new QuoteSecurityError(
            'SHADOW_FIELD_REJECTED',
            'Tipo de item inválido. Use "part" ou "service".',
            422
          );
        }
        itemType = itemObj.itemType;
      }

      if (typeof itemObj.name !== 'string') {
        throw new QuoteSecurityError(
          'INVALID_PART_DESCRIPTION',
          'Informe o nome da peça ou serviço solicitado.',
          422
        );
      }
      const rawName = itemObj.name.trim();
      if (rawName.length < 2 || rawName.length > 200) {
        throw new QuoteSecurityError(
          'INVALID_PART_DESCRIPTION',
          'O nome da peça ou serviço deve ter entre 2 e 200 caracteres.',
          422
        );
      }
      const name = sanitizePlainText(rawName, 200);
      if (name.length < 2) {
        throw new QuoteSecurityError(
          'INVALID_PART_DESCRIPTION',
          'Nome da peça ou serviço inválido.',
          422
        );
      }

      let description: string | undefined;
      if (itemObj.description !== undefined && itemObj.description !== null) {
        if (typeof itemObj.description !== 'string') {
          throw new QuoteSecurityError(
            'INVALID_PART_DESCRIPTION',
            'Observação técnica do item inválida.',
            422
          );
        }
        const rawDesc = itemObj.description.trim();
        if (rawDesc.length > 500) {
          throw new QuoteSecurityError(
            'INVALID_PART_DESCRIPTION',
            'A observação técnica do item deve ter no máximo 500 caracteres.',
            422
          );
        }
        const cleanDesc = sanitizePlainText(rawDesc, 500);
        if (cleanDesc.length > 0) {
          description = cleanDesc;
        }
      }

      let quantity = 1;
      if (itemObj.quantity !== undefined) {
        if (
          typeof itemObj.quantity !== 'number' ||
          !Number.isInteger(itemObj.quantity) ||
          itemObj.quantity < 1 ||
          itemObj.quantity > 999
        ) {
          throw new QuoteSecurityError(
            'INVALID_PART_DESCRIPTION',
            'A quantidade de cada item deve ser um número inteiro entre 1 e 999.',
            422
          );
        }
        quantity = itemObj.quantity;
      }

      const lineId = `line-${structuredItems.length + 1}`;
      let sku: string;
      if (itemType === 'service') {
        serviceSeq += 1;
        sku = `SVR-AV-${String(serviceSeq).padStart(2, '0')}`;
      } else {
        partSeq += 1;
        sku = `PC-AV-${String(partSeq).padStart(2, '0')}`;
      }

      const structuredItem: StructuredErpQuoteItem = {
        lineId,
        itemType,
        sku,
        name,
        ...(description ? { description } : {}),
        quantity,
        unitPrice: 0,
        madeToOrder: itemType === 'service',
      };
      structuredItems.push(structuredItem);
      fingerprintItems.push({
        sku,
        name,
        ...(description ? { description } : {}),
        itemType,
        quantity,
      });
    }

    if (structuredItems.length === 0) {
      throw new QuoteSecurityError(
        'INVALID_PART_DESCRIPTION',
        'Informe ao menos uma peça ou serviço válido na solicitação.',
        422
      );
    }

    itemsCount = structuredItems.length;
    itemsSummary = sanitizePlainText(
      structuredItems
        .map(
          (item, idx) =>
            `${idx + 1}. [${item.sku}] ${item.name}${item.description ? ` — ${item.description}` : ''} (Qtd: ${item.quantity})`
        )
        .join(' | '),
      4000
    );
  } else {
    const fallbackName = sanitizePlainText(sanitized.peca_solicitada, 200);
    const defaultItem: StructuredErpQuoteItem = {
      lineId: 'line-1',
      itemType: 'part',
      sku: 'PC-AV-01',
      name: fallbackName,
      quantity: 1,
      unitPrice: 0,
      madeToOrder: false,
    };
    structuredItems.push(defaultItem);
    itemsSummary = sanitizePlainText(
      `1. [PC-AV-01] ${fallbackName} (Qtd: 1)`,
      4000
    );
    fingerprintItems.push({
      sku: 'PC-AV-01',
      name: fallbackName,
      itemType: 'part',
      quantity: 1,
    });
  }

  let rawVehicleDetails: Record<string, unknown> | null = null;
  if (params.vehicleDetails !== undefined && params.vehicleDetails !== null) {
    if (typeof params.vehicleDetails !== 'object' || Array.isArray(params.vehicleDetails)) {
      throw new QuoteSecurityError(
        'SHADOW_FIELD_REJECTED',
        'Formato inválido em vehicleDetails.',
        422
      );
    }
    rawVehicleDetails = params.vehicleDetails as Record<string, unknown>;
    for (const vKey of Object.keys(rawVehicleDetails)) {
      if (!ALLOWED_VEHICLE_DETAILS_KEYS.has(vKey)) {
        throw new QuoteSecurityError(
          'SHADOW_FIELD_REJECTED',
          `Campo não autorizado em vehicleDetails: ${vKey}`,
          422
        );
      }
      const vVal = rawVehicleDetails[vKey];
      if (vVal !== undefined && vVal !== null && typeof vVal !== 'string') {
        throw new QuoteSecurityError(
          'SHADOW_FIELD_REJECTED',
          `Tipo inválido em vehicleDetails.${vKey}.`,
          422
        );
      }
    }
  }

  const engine = sanitizePlainText(rawVehicleDetails?.engine || '', 120);
  const plate = sanitizePlainText(rawVehicleDetails?.plate || '', 20).toUpperCase();
  const chassis = sanitizePlainText(rawVehicleDetails?.chassis || '', 40).toUpperCase();

  const vehicleInfo: VehicleIdentification = {
    model: sanitized.veiculo.modelo,
    ...(engine ? { engine } : {}),
    year: sanitized.veiculo.ano,
    plate,
    chassis,
  };

  const vehicleFormatted = sanitizePlainText(
    params.vehicleFormatted || formatVehicleIdentification(vehicleInfo),
    240
  );

  const vehicleStructured: StructuredErpVehicle = {
    summary: vehicleFormatted,
    model: sanitized.veiculo.modelo,
    ...(engine ? { engine } : {}),
    year: sanitized.veiculo.ano,
    ...(plate ? { licensePlate: plate } : {}),
    ...(chassis ? { chassis } : {}),
  };

  const notes = sanitizePlainText(params.notes || sanitized.peca_solicitada, 4000);

  return {
    entry: {
      sanitized,
      vehicleInfo,
      vehicleFormatted,
      vehicleStructured,
      structuredItems,
      notes,
      itemsCount,
      itemsSummary,
    },
    fingerprintItems,
  };
}

export function validateAndPrepareQuoteSubmission(
  rawBody: unknown,
  headerIdempotencyKey?: string,
  nowMs: number = Date.now()
): ValidatedServerQuoteSubmission {
  const body = assertValidQuoteSubmissionKeys(rawBody);
  const honeypot = typeof body.honeypot === 'string' ? body.honeypot : '';

  const customerCityRaw = sanitizePlainText(
    body.customerCity || 'Atendimento Nacional',
    100
  );
  const customerCity =
    customerCityRaw.length >= 2 ? customerCityRaw : 'Atendimento Nacional';
  const segmentoRaw = sanitizePlainText(body.segmento || '', 120);
  const segmento = segmentoRaw.length >= 2 ? segmentoRaw : undefined;

  const preparedVehicles: PreparedVehicleQuoteEntry[] = [];
  const fingerprintVehicles: Array<{
    vehicleInfo: VehicleIdentification;
    items: Array<{
      sku: string;
      name: string;
      description?: string;
      itemType: QuoteItemType;
      quantity: number;
    }>;
    notes: string;
  }> = [];

  if (Array.isArray(body.vehicles) && body.vehicles.length > 0) {
    for (const rawVehicleEntry of body.vehicles) {
      const vObj = rawVehicleEntry as Record<string, unknown>;
      const { entry, fingerprintItems } = prepareSingleVehicleEntry({
        cliente: body.cliente,
        honeypot,
        veiculo: vObj.veiculo,
        peca_solicitada: vObj.peca_solicitada,
        vehicleDetails: vObj.vehicleDetails,
        vehicleFormatted: vObj.vehicleFormatted,
        notes: vObj.notes,
        items: vObj.items,
      });
      preparedVehicles.push(entry);
      fingerprintVehicles.push({
        vehicleInfo: entry.vehicleInfo,
        items: fingerprintItems,
        notes: '',
      });
    }
  } else {
    const { entry, fingerprintItems } = prepareSingleVehicleEntry({
      cliente: body.cliente,
      honeypot,
      veiculo: body.veiculo,
      peca_solicitada: body.peca_solicitada,
      vehicleDetails: body.vehicleDetails,
      vehicleFormatted: body.vehicleFormatted,
      notes: body.notes,
      items: body.items,
    });
    preparedVehicles.push(entry);
    fingerprintVehicles.push({
      vehicleInfo: entry.vehicleInfo,
      items: fingerprintItems,
      notes: '',
    });
  }

  const primary = preparedVehicles[0];
  const isBatch = preparedVehicles.length >= 2;

  const telefoneDigits = primary.sanitized.cliente.telefone.replace(/\D/g, '');
  const payloadHash = isBatch
    ? crypto
        .createHash('sha256')
        .update(
          preparedVehicles
            .map((v, idx) =>
              `${idx + 1}:${computeServerPayloadHash({
                nome: v.sanitized.cliente.nome,
                telefoneDigits,
                modelo: v.vehicleStructured.engine
                  ? `${v.sanitized.veiculo.modelo} ${v.vehicleStructured.engine}`
                  : v.sanitized.veiculo.modelo,
                ano: v.sanitized.veiculo.ano,
                peca: v.sanitized.peca_solicitada,
              })}`
            )
            .join('::')
        )
        .digest('hex')
    : computeServerPayloadHash({
        nome: primary.sanitized.cliente.nome,
        telefoneDigits,
        modelo: primary.vehicleStructured.engine
          ? `${primary.sanitized.veiculo.modelo} ${primary.vehicleStructured.engine}`
          : primary.sanitized.veiculo.modelo,
        ano: primary.sanitized.veiculo.ano,
        peca: primary.sanitized.peca_solicitada,
      });

  const candidateKey =
    typeof headerIdempotencyKey === 'string' && headerIdempotencyKey.trim()
      ? headerIdempotencyKey.trim()
      : typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim()
        : '';

  const utcDay = new Date(nowMs).toISOString().slice(0, 10);
  const canonicalFingerprint = computeBatchQuoteFingerprint({
    customerName: primary.sanitized.cliente.nome,
    phone: primary.sanitized.cliente.telefone,
    city: customerCity,
    vehicles: fingerprintVehicles,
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
    sanitized: primary.sanitized,
    requestId,
    protocol,
    idempotencyKey,
    payloadHash,
    createdAtIso,
    customerCity,
    ...(segmento ? { segmento } : {}),
    vehicleFormatted: primary.vehicleFormatted,
    vehicleStructured: primary.vehicleStructured,
    structuredItems: primary.structuredItems,
    notes: primary.notes,
    itemsCount: primary.itemsCount,
    itemsSummary: primary.itemsSummary,
    isBatch,
    vehicles: preparedVehicles,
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

    const atomicEntries: PersistQuoteAtomicVehicleEntry[] = prepared.vehicles.map((v) => ({
      solicitacao: {
        id: prepared.requestId,
        canonicalId: prepared.requestId,
        cliente: v.sanitized.cliente,
        veiculo: v.sanitized.veiculo,
        peca_solicitada: v.sanitized.peca_solicitada,
        status: 'pendente' as const,
        canonicalStatus: 'novo_pedido' as const,
        protocolo: prepared.protocol,
        protocol: prepared.protocol,
        origem: 'site_landing',
        origin: 'site_landing' as const,
        version: 1 as const,
        ...(prepared.segmento ? { segmento: prepared.segmento } : {}),
        cityState: prepared.customerCity,
        vehicle: v.vehicleStructured,
        dados_veiculo: v.vehicleFormatted,
        modelo: v.vehicleStructured.model,
        ...(v.vehicleStructured.engine ? { motor: v.vehicleStructured.engine } : {}),
        ano: v.vehicleStructured.year,
        ...(v.vehicleStructured.licensePlate ? { placa: v.vehicleStructured.licensePlate } : {}),
        ...(v.vehicleStructured.chassis ? { chassi: v.vehicleStructured.chassis } : {}),
        items: v.structuredItems,
        itemsSummary: v.itemsSummary,
        itemsCount: v.itemsCount,
        idempotencyKey: prepared.idempotencyKey,
      },
      orderMirror: {
        id: prepared.requestId,
        canonicalId: prepared.requestId,
        protocol: prepared.protocol,
        status: 'Pendente de Análise' as const,
        canonicalStatus: 'novo_pedido' as const,
        origin: 'site_landing' as const,
        version: 1 as const,
        ...(prepared.segmento ? { segmento: prepared.segmento } : {}),
        customerName: v.sanitized.cliente.nome,
        customerPhone: v.sanitized.cliente.telefone,
        customerCity: prepared.customerCity,
        vehicle: v.vehicleFormatted,
        vehicleInfo: v.vehicleStructured,
        notes: v.notes,
        items: v.structuredItems,
        itemsCount: v.itemsCount,
        itemsSummary: v.itemsSummary,
        createdAt: prepared.createdAtIso,
      },
    }));

    const persistedResult = await repo.persistQuoteAtomically({
      idempotencyKey: prepared.idempotencyKey,
      payloadHash: prepared.payloadHash,
      requestId: prepared.requestId,
      protocol: prepared.protocol,
      createdAtIso: prepared.createdAtIso,
      solicitacao: atomicEntries[0].solicitacao,
      orderMirror: atomicEntries[0].orderMirror,
      entries: atomicEntries,
    });

    const responseEntries = (persistedResult.entries || []).map((entry, idx) => ({
      ...entry,
      sanitized: prepared.vehicles[idx]?.sanitized || prepared.sanitized,
    }));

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
      ...(persistedResult.isBatch
        ? {
            isBatch: true,
            batchId: persistedResult.batchId,
            batchCode: persistedResult.batchCode,
            batchTotal: persistedResult.batchTotal,
          }
        : {}),
      entries: responseEntries,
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
    PersistQuoteSolicitacaoPayload & { data_criacao: string }
  >();
  readonly orders = new Map<string, PersistQuoteOrderMirrorPayload>();
  readonly idempotency = new Map<
    string,
    {
      requestId: string;
      protocol: string;
      payloadHash: string;
      confirmedAt: string;
      isBatch?: boolean;
      batchId?: string;
      batchCode?: string;
      batchTotal?: number;
      entries?: PersistQuoteAtomicEntryResult[];
    }
  >();
  readonly rateLimits = new Map<string, number[]>();
  quoteCounter: { lastCode: number; updatedAt: string; source?: string } = {
    lastCode: 0,
    updatedAt: '',
  };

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
        ...(existingIdem.isBatch
          ? {
              isBatch: true,
              batchId: existingIdem.batchId,
              batchCode: existingIdem.batchCode,
              batchTotal: existingIdem.batchTotal,
            }
          : {}),
        ...(existingIdem.entries ? { entries: existingIdem.entries } : {}),
      };
    }

    const vehicleEntries: PersistQuoteAtomicVehicleEntry[] =
      Array.isArray(params.entries) && params.entries.length > 0
        ? params.entries
        : [{ solicitacao: params.solicitacao, orderMirror: params.orderMirror }];

    const confirmedAt = params.createdAtIso;
    const nextCode = Math.max(0, Math.floor(this.quoteCounter.lastCode || 0)) + 1;
    const batchCodes = formatBatchQuoteCodes(nextCode, vehicleEntries.length);

    this.quoteCounter = {
      lastCode: nextCode,
      updatedAt: confirmedAt,
      source: 'site_landing',
    };

    const resultEntries: PersistQuoteAtomicEntryResult[] = [];

    for (let i = 0; i < vehicleEntries.length; i++) {
      const entry = vehicleEntries[i];
      const codeSlot = batchCodes.entries[i];
      const docId = codeSlot.requestId;
      const docProtocol = codeSlot.protocol;
      const batchFields = batchCodes.isBatch
        ? {
            isBatch: true as const,
            batchId: batchCodes.batchId!,
            batchCode: batchCodes.batchCode!,
            batchIndex: codeSlot.batchIndex!,
            batchTotal: batchCodes.batchTotal!,
          }
        : {};

      this.solicitacoesOrcamento.set(docId, {
        ...entry.solicitacao,
        id: docId,
        canonicalId: docId,
        protocolo: docProtocol,
        protocol: docProtocol,
        ...batchFields,
        data_criacao: confirmedAt,
      });

      this.orders.set(docId, {
        ...entry.orderMirror,
        id: docId,
        canonicalId: docId,
        protocol: docProtocol,
        ...batchFields,
      });

      resultEntries.push({
        requestId: docId,
        protocol: docProtocol,
        ...(codeSlot.batchIndex !== undefined ? { batchIndex: codeSlot.batchIndex } : {}),
        vehicleSummary: entry.orderMirror.vehicle,
        itemsSummary: entry.orderMirror.itemsSummary,
        pecaSolicitada: entry.solicitacao.peca_solicitada,
      });
    }

    this.idempotency.set(params.idempotencyKey, {
      requestId: batchCodes.baseId,
      protocol: batchCodes.baseProtocol,
      payloadHash: params.payloadHash,
      confirmedAt,
      ...(batchCodes.isBatch
        ? {
            isBatch: true,
            batchId: batchCodes.batchId,
            batchCode: batchCodes.batchCode,
            batchTotal: batchCodes.batchTotal,
          }
        : {}),
      entries: resultEntries,
    });

    return {
      persisted: true,
      deduplicated: false,
      requestId: batchCodes.baseId,
      protocol: batchCodes.baseProtocol,
      confirmedAt,
      collections: ['solicitacoes_orcamento', 'orders'],
      ...(batchCodes.isBatch
        ? {
            isBatch: true,
            batchId: batchCodes.batchId,
            batchCode: batchCodes.batchCode,
            batchTotal: batchCodes.batchTotal,
          }
        : {}),
      entries: resultEntries,
    };
  }
}
