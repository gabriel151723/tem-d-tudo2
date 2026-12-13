import fs from 'fs';
import path from 'path';
import {
  App,
  applicationDefault,
  cert,
  getApp,
  getApps,
  initializeApp,
  type ServiceAccount,
} from 'firebase-admin/app';
import {
  FieldValue,
  Firestore,
  Timestamp,
  getFirestore,
} from 'firebase-admin/firestore';
import {
  formatBatchQuoteCodes,
  type QuoteItemType,
} from '../src/utils/catalogLogic';

export const SERVER_FIREBASE_CONFIG_KEYS = [
  'FIREBASE_PROJECT_ID',
  'FIREBASE_DATABASE_ID',
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
] as const;

export interface ServerFirebaseConfigResolution {
  isConfigured: boolean;
  projectId: string | null;
  databaseId: string | null;
  credentialSource: 'service_account_json' | 'client_email_private_key' | 'adc' | 'none';
  missingKeys: string[];
  configSource: 'env' | 'local_applet_config' | 'none';
}

export interface ServerEnvLike {
  [key: string]: string | undefined;
}

export interface RateLimitCheckParams {
  keys: Array<{
    id: string;
    maxRequests: number;
    windowMs: number;
    minIntervalMs: number;
  }>;
  nowMs?: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  limitedByKey?: string;
}

export interface StructuredErpQuoteItem {
  lineId: string;
  itemType: QuoteItemType;
  sku: string;
  name: string;
  description?: string;
  quantity: number;
  unitPrice: 0;
  madeToOrder: boolean;
}

export interface StructuredErpVehicle {
  summary: string;
  model: string;
  engine?: string;
  year: string;
  licensePlate?: string;
  chassis?: string;
}

export interface PersistQuoteSolicitacaoPayload {
  id?: string;
  canonicalId?: string;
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
  canonicalStatus: 'novo_pedido';
  protocolo: string;
  protocol: string;
  origem: string;
  origin: 'site_landing';
  version: 1;
  segmento?: string;
  cityState: string;
  vehicle: StructuredErpVehicle;
  dados_veiculo: string;
  modelo: string;
  motor?: string;
  ano: string;
  placa?: string;
  chassi?: string;
  items: StructuredErpQuoteItem[];
  itemsSummary: string;
  itemsCount: number;
  idempotencyKey: string;
  isBatch?: boolean;
  batchId?: string;
  batchCode?: string;
  batchIndex?: number;
  batchTotal?: number;
}

export interface PersistQuoteOrderMirrorPayload {
  id: string;
  canonicalId: string;
  protocol: string;
  status: 'Pendente de Análise';
  canonicalStatus: 'novo_pedido';
  origin: 'site_landing';
  version: 1;
  segmento?: string;
  customerName: string;
  customerPhone: string;
  customerCity: string;
  vehicle: string;
  vehicleInfo: StructuredErpVehicle;
  notes: string;
  items: StructuredErpQuoteItem[];
  itemsCount: number;
  itemsSummary: string;
  createdAt: string;
  isBatch?: boolean;
  batchId?: string;
  batchCode?: string;
  batchIndex?: number;
  batchTotal?: number;
}

export interface PersistQuoteAtomicVehicleEntry {
  solicitacao: PersistQuoteSolicitacaoPayload;
  orderMirror: PersistQuoteOrderMirrorPayload;
}

export interface PersistQuoteAtomicParams {
  idempotencyKey: string;
  payloadHash: string;
  requestId: string;
  protocol: string;
  createdAtIso: string;
  solicitacao: PersistQuoteSolicitacaoPayload;
  orderMirror: PersistQuoteOrderMirrorPayload;
  entries?: PersistQuoteAtomicVehicleEntry[];
}

export interface PersistQuoteAtomicEntryResult {
  requestId: string;
  protocol: string;
  batchIndex?: number;
  vehicleSummary: string;
  itemsSummary: string;
  pecaSolicitada: string;
}

export interface PersistQuoteAtomicResult {
  persisted: true;
  deduplicated: boolean;
  requestId: string;
  protocol: string;
  confirmedAt: string;
  collections: readonly ['solicitacoes_orcamento', 'orders'];
  isBatch?: boolean;
  batchId?: string;
  batchCode?: string;
  batchTotal?: number;
  entries?: PersistQuoteAtomicEntryResult[];
}

export interface QuoteBackendRepository {
  isConfigured(): boolean;
  getHealthDetails(): {
    firebaseConfigured: boolean;
    databaseMode: 'named' | 'default' | 'unconfigured';
    credentialSource: ServerFirebaseConfigResolution['credentialSource'];
    missingServerVars: string[];
  };
  checkAndConsumeRateLimit(params: RateLimitCheckParams): Promise<RateLimitCheckResult>;
  persistQuoteAtomically(params: PersistQuoteAtomicParams): Promise<PersistQuoteAtomicResult>;
}

export type QuoteBackendErrorCode =
  | 'FIREBASE_NOT_CONFIGURED'
  | 'PERMISSION_DENIED'
  | 'DATABASE_UNAVAILABLE'
  | 'IDEMPOTENCY_CONFLICT';

export class QuoteBackendError extends Error {
  readonly code: QuoteBackendErrorCode;
  readonly status: number;

  constructor(code: QuoteBackendErrorCode, message: string, status: number) {
    super(message);
    this.name = 'QuoteBackendError';
    this.code = code;
    this.status = status;
  }
}

interface LocalAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function readLocalAppletConfig(cwd: string = process.cwd()): LocalAppletConfig | null {
  const filePath = path.join(cwd, 'firebase-applet-config.json');
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
    const projectId =
      typeof parsed.projectId === 'string' && !parsed.projectId.startsWith('remixed-')
        ? parsed.projectId.trim()
        : undefined;
    const firestoreDatabaseId =
      typeof parsed.firestoreDatabaseId === 'string' &&
      !parsed.firestoreDatabaseId.startsWith('remixed-')
        ? parsed.firestoreDatabaseId.trim()
        : undefined;
    return { projectId, firestoreDatabaseId };
  } catch {
    return null;
  }
}

function parseServiceAccountJson(raw: string): ServiceAccount | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const projectId =
      typeof parsed.project_id === 'string'
        ? parsed.project_id.trim()
        : typeof parsed.projectId === 'string'
          ? parsed.projectId.trim()
          : '';
    const clientEmail =
      typeof parsed.client_email === 'string'
        ? parsed.client_email.trim()
        : typeof parsed.clientEmail === 'string'
          ? parsed.clientEmail.trim()
          : '';
    const privateKeyRaw =
      typeof parsed.private_key === 'string'
        ? parsed.private_key
        : typeof parsed.privateKey === 'string'
          ? parsed.privateKey
          : '';
    const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();
    if (!projectId || !clientEmail || !privateKey) return null;
    return {
      projectId,
      clientEmail,
      privateKey,
    };
  } catch {
    return null;
  }
}

export function resolveServerFirebaseConfig(
  env: ServerEnvLike = process.env,
  options: { allowLocalAppletFallback?: boolean; cwd?: string } = {}
): ServerFirebaseConfigResolution {
  const isVercel = env.VERCEL === '1' || env.VERCEL === 'true';
  const allowLocalFallback = options.allowLocalAppletFallback ?? !isVercel;
  const localConfig = allowLocalFallback ? readLocalAppletConfig(options.cwd) : null;

  const rawJson = (env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const parsedJsonAccount = rawJson ? parseServiceAccountJson(rawJson) : null;

  const clientEmail = (env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();

  const envProjectId = (
    env.FIREBASE_PROJECT_ID ||
    parsedJsonAccount?.projectId ||
    env.GOOGLE_CLOUD_PROJECT ||
    env.GCLOUD_PROJECT ||
    ''
  ).trim();
  const projectId = envProjectId || localConfig?.projectId || null;
  const configSource: ServerFirebaseConfigResolution['configSource'] = envProjectId
    ? 'env'
    : localConfig?.projectId
      ? 'local_applet_config'
      : 'none';

  const rawDatabaseId = (
    env.FIREBASE_DATABASE_ID ||
    localConfig?.firestoreDatabaseId ||
    ''
  ).trim();
  const databaseId =
    rawDatabaseId && rawDatabaseId !== '(default)' ? rawDatabaseId : null;

  let credentialSource: ServerFirebaseConfigResolution['credentialSource'] = 'none';
  if (parsedJsonAccount) {
    credentialSource = 'service_account_json';
  } else if (clientEmail && privateKey) {
    credentialSource = 'client_email_private_key';
  } else if (!isVercel && Boolean(env.GOOGLE_APPLICATION_CREDENTIALS)) {
    credentialSource = 'adc';
  } else if (isVercel && Boolean(env.GOOGLE_APPLICATION_CREDENTIALS)) {
    credentialSource = 'adc';
  }

  const missingKeys: string[] = [];
  if (!projectId) {
    missingKeys.push('FIREBASE_PROJECT_ID');
  }
  if (credentialSource === 'none') {
    missingKeys.push('FIREBASE_SERVICE_ACCOUNT_JSON (ou FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY)');
  }

  return {
    isConfigured: Boolean(projectId && credentialSource !== 'none'),
    projectId,
    databaseId,
    credentialSource,
    missingKeys,
    configSource,
  };
}

let cachedAdminApp: App | null = null;
let cachedAdminDb: Firestore | null = null;
let cachedAdminSignature: string | null = null;

function getAdminFirestoreInstance(env: ServerEnvLike = process.env): Firestore {
  const resolution = resolveServerFirebaseConfig(env);
  if (!resolution.isConfigured || !resolution.projectId) {
    throw new QuoteBackendError(
      'FIREBASE_NOT_CONFIGURED',
      'Serviço de persistência de orçamentos não está configurado no servidor.',
      503
    );
  }

  const signature = `${resolution.projectId}::${resolution.databaseId || '(default)'}::${resolution.credentialSource}`;
  if (cachedAdminDb && cachedAdminSignature === signature) {
    return cachedAdminDb;
  }

  const appName = 'tem-d-tudo-quote-admin';
  const existingApp = getApps().find((candidate) => candidate.name === appName);
  if (existingApp) {
    cachedAdminApp = existingApp;
  } else {
    const rawJson = (env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
    const parsedJson = rawJson ? parseServiceAccountJson(rawJson) : null;

    if (resolution.credentialSource === 'service_account_json' && parsedJson) {
      cachedAdminApp = initializeApp(
        {
          credential: cert(parsedJson),
          projectId: resolution.projectId,
        },
        appName
      );
    } else if (resolution.credentialSource === 'client_email_private_key') {
      cachedAdminApp = initializeApp(
        {
          credential: cert({
            projectId: resolution.projectId,
            clientEmail: (env.FIREBASE_CLIENT_EMAIL || '').trim(),
            privateKey: (env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim(),
          }),
          projectId: resolution.projectId,
        },
        appName
      );
    } else {
      // Application Default Credentials (GCP / Cloud Run / AI Studio)
      cachedAdminApp = getApps().length
        ? getApp()
        : initializeApp(
            {
              credential: applicationDefault(),
              projectId: resolution.projectId,
            },
            appName
          );
    }
  }

  cachedAdminDb = resolution.databaseId
    ? getFirestore(cachedAdminApp, resolution.databaseId)
    : getFirestore(cachedAdminApp);
  cachedAdminSignature = signature;

  return cachedAdminDb;
}

export function classifyFirestoreBackendError(err: unknown): QuoteBackendError {
  if (err instanceof QuoteBackendError) return err;

  const codeVal = (err as { code?: unknown })?.code;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (
    codeVal === 7 ||
    codeVal === 'permission-denied' ||
    codeVal === 'PERMISSION_DENIED' ||
    lower.includes('permission_denied') ||
    lower.includes('permission denied') ||
    lower.includes('insufficient permissions') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('403')
  ) {
    return new QuoteBackendError(
      'PERMISSION_DENIED',
      'O servidor não possui permissão de escrita no banco de dados configurado. Utilize o WhatsApp enquanto o administrador ajusta o acesso IAM.',
      403
    );
  }

  if (
    lower.includes('could not load the default credentials') ||
    lower.includes('unable to detect a project id') ||
    lower.includes('invalid_grant')
  ) {
    return new QuoteBackendError(
      'FIREBASE_NOT_CONFIGURED',
      'Credenciais administrativas do Firebase ausentes ou inválidas no servidor.',
      503
    );
  }

  return new QuoteBackendError(
    'DATABASE_UNAVAILABLE',
    'Não foi possível confirmar a gravação da solicitação no banco de dados neste momento.',
    503
  );
}

export class FirestoreAdminQuoteRepository implements QuoteBackendRepository {
  private readonly env: ServerEnvLike;

  constructor(env: ServerEnvLike = process.env) {
    this.env = env;
  }

  isConfigured(): boolean {
    return resolveServerFirebaseConfig(this.env).isConfigured;
  }

  getHealthDetails() {
    const res = resolveServerFirebaseConfig(this.env);
    return {
      firebaseConfigured: res.isConfigured,
      databaseMode: !res.isConfigured
        ? ('unconfigured' as const)
        : res.databaseId
          ? ('named' as const)
          : ('default' as const),
      credentialSource: res.credentialSource,
      missingServerVars: res.missingKeys,
    };
  }

  async checkAndConsumeRateLimit(
    params: RateLimitCheckParams
  ): Promise<RateLimitCheckResult> {
    const db = getAdminFirestoreInstance(this.env);
    const nowMs = params.nowMs ?? Date.now();

    try {
      return await db.runTransaction(async (tx) => {
        const refs = params.keys.map((entry) => ({
          entry,
          ref: db.collection('quote_rate_limits').doc(entry.id),
        }));

        const snaps = await Promise.all(refs.map(({ ref }) => tx.get(ref)));

        let minRemaining = Number.POSITIVE_INFINITY;
        const updates: Array<{
          ref: FirebaseFirestore.DocumentReference;
          timestamps: number[];
          windowMs: number;
        }> = [];

        for (let i = 0; i < refs.length; i++) {
          const { entry, ref } = refs[i];
          const snap = snaps[i];
          const cutoff = nowMs - entry.windowMs;
          const rawList = snap.exists && Array.isArray(snap.data()?.timestamps)
            ? (snap.data()?.timestamps as unknown[]).filter(
                (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > cutoff
              )
            : [];
          rawList.sort((a, b) => a - b);

          if (rawList.length > 0) {
            const lastMs = rawList[rawList.length - 1];
            if (nowMs - lastMs < entry.minIntervalMs) {
              const retryMs = entry.minIntervalMs - (nowMs - lastMs);
              return {
                allowed: false,
                remaining: Math.max(0, entry.maxRequests - rawList.length),
                retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
                limitedByKey: entry.id,
              };
            }
          }

          if (rawList.length >= entry.maxRequests) {
            const retryMs = rawList[0] + entry.windowMs - nowMs;
            return {
              allowed: false,
              remaining: 0,
              retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
              limitedByKey: entry.id,
            };
          }

          const nextList = [...rawList, nowMs];
          const remaining = Math.max(0, entry.maxRequests - nextList.length);
          minRemaining = Math.min(minRemaining, remaining);
          updates.push({ ref, timestamps: nextList, windowMs: entry.windowMs });
        }

        for (const item of updates) {
          tx.set(item.ref, {
            timestamps: item.timestamps,
            updatedAt: FieldValue.serverTimestamp(),
            expiresAt: Timestamp.fromMillis(nowMs + item.windowMs),
          });
        }

        return {
          allowed: true,
          remaining: Number.isFinite(minRemaining) ? minRemaining : 0,
          retryAfterSeconds: 0,
        };
      });
    } catch (err) {
      throw classifyFirestoreBackendError(err);
    }
  }

  async persistQuoteAtomically(
    params: PersistQuoteAtomicParams
  ): Promise<PersistQuoteAtomicResult> {
    const db = getAdminFirestoreInstance(this.env);
    const confirmedAt = new Date().toISOString();
    const vehicleEntries: PersistQuoteAtomicVehicleEntry[] =
      Array.isArray(params.entries) && params.entries.length > 0
        ? params.entries
        : [{ solicitacao: params.solicitacao, orderMirror: params.orderMirror }];

    try {
      return await db.runTransaction(async (tx) => {
        const idempotencyRef = db
          .collection('quote_idempotency')
          .doc(params.idempotencyKey);
        const idempotencySnap = await tx.get(idempotencyRef);

        // Preserve strict idempotency: return original requestId/protocol WITHOUT incrementing counter
        if (idempotencySnap.exists) {
          const existing = idempotencySnap.data() || {};
          const existingRequestId = String(existing.requestId || '');
          const existingProtocol = String(existing.protocol || '');
          const existingConfirmedAt =
            typeof existing.confirmedAt === 'string' && existing.confirmedAt
              ? existing.confirmedAt
              : confirmedAt;

          if (existingRequestId && existingProtocol) {
            const existingEntries = Array.isArray(existing.entries)
              ? (existing.entries as PersistQuoteAtomicEntryResult[])
              : undefined;
            return {
              persisted: true as const,
              deduplicated: true,
              requestId: existingRequestId,
              protocol: existingProtocol,
              confirmedAt: existingConfirmedAt,
              collections: ['solicitacoes_orcamento', 'orders'] as const,
              ...(existing.isBatch ? { isBatch: true } : {}),
              ...(typeof existing.batchId === 'string' ? { batchId: existing.batchId } : {}),
              ...(typeof existing.batchCode === 'string' ? { batchCode: existing.batchCode } : {}),
              ...(typeof existing.batchTotal === 'number'
                ? { batchTotal: existing.batchTotal }
                : {}),
              ...(existingEntries ? { entries: existingEntries } : {}),
            };
          }
        }

        // Read & increment shared ERP quote counter atomically ONCE per request (/erp_metadata/quote_counter)
        const counterRef = db.collection('erp_metadata').doc('quote_counter');
        const counterSnap = await tx.get(counterRef);
        const rawLastCode = counterSnap.exists ? Number(counterSnap.data()?.lastCode) : 0;
        const currentLastCode =
          Number.isFinite(rawLastCode) && rawLastCode >= 0 ? Math.floor(rawLastCode) : 0;
        const nextCode = currentLastCode + 1;

        const batchCodes = formatBatchQuoteCodes(nextCode, vehicleEntries.length);

        tx.set(
          counterRef,
          {
            lastCode: nextCode,
            updatedAt: confirmedAt,
            source: 'site_landing',
          },
          { merge: true }
        );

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

          const solicitacaoRef = db.collection('solicitacoes_orcamento').doc(docId);
          const orderRef = db.collection('orders').doc(docId);

          const solPayload: Record<string, unknown> = {
            id: docId,
            canonicalId: docId,
            cliente: entry.solicitacao.cliente,
            veiculo: entry.solicitacao.veiculo,
            peca_solicitada: entry.solicitacao.peca_solicitada,
            status: 'pendente' as const,
            canonicalStatus: 'novo_pedido' as const,
            protocolo: docProtocol,
            protocol: docProtocol,
            origem: entry.solicitacao.origem || 'site_landing',
            origin: 'site_landing' as const,
            version: 1 as const,
            ...(entry.solicitacao.segmento ? { segmento: entry.solicitacao.segmento } : {}),
            cityState: entry.solicitacao.cityState,
            vehicle: entry.solicitacao.vehicle,
            dados_veiculo: entry.solicitacao.dados_veiculo,
            modelo: entry.solicitacao.modelo,
            ...(entry.solicitacao.motor ? { motor: entry.solicitacao.motor } : {}),
            ano: entry.solicitacao.ano,
            ...(entry.solicitacao.placa ? { placa: entry.solicitacao.placa } : {}),
            ...(entry.solicitacao.chassi ? { chassi: entry.solicitacao.chassi } : {}),
            items: entry.solicitacao.items,
            itemsSummary: entry.solicitacao.itemsSummary,
            itemsCount: entry.solicitacao.itemsCount,
            idempotencyKey: entry.solicitacao.idempotencyKey,
            ...batchFields,
            data_criacao: FieldValue.serverTimestamp(),
          };

          const orderPayload: Record<string, unknown> = {
            id: docId,
            canonicalId: docId,
            protocol: docProtocol,
            status: 'Pendente de Análise' as const,
            canonicalStatus: 'novo_pedido' as const,
            origin: 'site_landing' as const,
            version: 1 as const,
            ...(entry.orderMirror.segmento ? { segmento: entry.orderMirror.segmento } : {}),
            customerName: entry.orderMirror.customerName,
            customerPhone: entry.orderMirror.customerPhone,
            customerCity: entry.orderMirror.customerCity,
            vehicle: entry.orderMirror.vehicle,
            vehicleInfo: entry.orderMirror.vehicleInfo,
            notes: entry.orderMirror.notes,
            items: entry.orderMirror.items,
            itemsCount: entry.orderMirror.itemsCount,
            itemsSummary: entry.orderMirror.itemsSummary,
            createdAt: entry.orderMirror.createdAt,
            ...batchFields,
          };

          tx.set(solicitacaoRef, solPayload);
          tx.set(orderRef, orderPayload);

          resultEntries.push({
            requestId: docId,
            protocol: docProtocol,
            ...(codeSlot.batchIndex !== undefined ? { batchIndex: codeSlot.batchIndex } : {}),
            vehicleSummary: entry.orderMirror.vehicle,
            itemsSummary: entry.orderMirror.itemsSummary,
            pecaSolicitada: entry.solicitacao.peca_solicitada,
          });
        }

        tx.set(idempotencyRef, {
          requestId: batchCodes.baseId,
          protocol: batchCodes.baseProtocol,
          ...(batchCodes.isBatch
            ? {
                isBatch: true,
                batchId: batchCodes.batchId,
                batchCode: batchCodes.batchCode,
                batchTotal: batchCodes.batchTotal,
              }
            : {}),
          entries: resultEntries,
          payloadHash: params.payloadHash,
          confirmedAt,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000),
        });

        return {
          persisted: true as const,
          deduplicated: false,
          requestId: batchCodes.baseId,
          protocol: batchCodes.baseProtocol,
          confirmedAt,
          collections: ['solicitacoes_orcamento', 'orders'] as const,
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
      });
    } catch (err) {
      throw classifyFirestoreBackendError(err);
    }
  }
}
