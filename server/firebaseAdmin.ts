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

export interface PersistQuoteAtomicParams {
  idempotencyKey: string;
  payloadHash: string;
  requestId: string;
  protocol: string;
  createdAtIso: string;
  solicitacao: {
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
    protocolo: string;
    origem: string;
    idempotencyKey: string;
  };
  orderMirror: {
    id: string;
    protocol: string;
    status: 'Pendente de Cotação';
    customerName: string;
    customerPhone: string;
    customerCity: string;
    vehicle: string;
    notes: string;
    itemsCount: number;
    itemsSummary: string;
    createdAt: string;
  };
}

export interface PersistQuoteAtomicResult {
  persisted: true;
  deduplicated: boolean;
  requestId: string;
  protocol: string;
  confirmedAt: string;
  collections: readonly ['solicitacoes_orcamento', 'orders'];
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
  } else if (!isVercel && Boolean(env.GOOGLE_APPLICATION_CREDENTIALS || localConfig?.projectId)) {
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

    try {
      return await db.runTransaction(async (tx) => {
        const idempotencyRef = db
          .collection('quote_idempotency')
          .doc(params.idempotencyKey);
        const idempotencySnap = await tx.get(idempotencyRef);

        if (idempotencySnap.exists) {
          const existing = idempotencySnap.data() || {};
          const existingRequestId = String(existing.requestId || '');
          const existingProtocol = String(existing.protocol || '');
          const existingConfirmedAt =
            typeof existing.confirmedAt === 'string' && existing.confirmedAt
              ? existing.confirmedAt
              : confirmedAt;

          if (existingRequestId && existingProtocol) {
            return {
              persisted: true as const,
              deduplicated: true,
              requestId: existingRequestId,
              protocol: existingProtocol,
              confirmedAt: existingConfirmedAt,
              collections: ['solicitacoes_orcamento', 'orders'] as const,
            };
          }
        }

        const solicitacaoRef = db
          .collection('solicitacoes_orcamento')
          .doc(params.requestId);
        const orderRef = db.collection('orders').doc(params.requestId);

        const [solSnap, ordSnap] = await Promise.all([
          tx.get(solicitacaoRef),
          tx.get(orderRef),
        ]);

        if (solSnap.exists && ordSnap.exists) {
          const existingProtocol = String(
            ordSnap.data()?.protocol || solSnap.data()?.protocolo || params.protocol
          );
          tx.set(idempotencyRef, {
            requestId: params.requestId,
            protocol: existingProtocol,
            payloadHash: params.payloadHash,
            confirmedAt,
            createdAt: FieldValue.serverTimestamp(),
            expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000),
          });
          return {
            persisted: true as const,
            deduplicated: true,
            requestId: params.requestId,
            protocol: existingProtocol,
            confirmedAt,
            collections: ['solicitacoes_orcamento', 'orders'] as const,
          };
        }

        tx.set(solicitacaoRef, {
          cliente: params.solicitacao.cliente,
          veiculo: params.solicitacao.veiculo,
          peca_solicitada: params.solicitacao.peca_solicitada,
          status: 'pendente' as const,
          protocolo: params.solicitacao.protocolo,
          origem: params.solicitacao.origem,
          idempotencyKey: params.solicitacao.idempotencyKey,
          data_criacao: FieldValue.serverTimestamp(),
        });

        tx.set(orderRef, params.orderMirror);

        tx.set(idempotencyRef, {
          requestId: params.requestId,
          protocol: params.protocol,
          payloadHash: params.payloadHash,
          confirmedAt,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000),
        });

        return {
          persisted: true as const,
          deduplicated: false,
          requestId: params.requestId,
          protocol: params.protocol,
          confirmedAt,
          collections: ['solicitacoes_orcamento', 'orders'] as const,
        };
      });
    } catch (err) {
      throw classifyFirestoreBackendError(err);
    }
  }
}
