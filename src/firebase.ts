import {
  formatBatchQuoteCodes,
  type StructuredErpQuoteItemPayload,
  type StructuredErpVehiclePayload,
} from './utils/catalogLogic';

/**
 * Storefront Firestore helper:
 * - Primary path in production/Vercel (Blaze with Service Account): POST /api/quotes/submit (server Admin SDK).
 * - Seamless fallback in AI Studio preview & Starter Tier deployments (where server IAM is unavailable):
 *   lazy-loads the Firebase Web SDK using the provisioned applet config injected at
 *   build/dev time (import.meta.env.APPLET_FIREBASE_CONFIG), allocates #COT-0001 atomically
 *   via /erp_metadata/quote_counter, and writes structured ERP items governed by firestore.rules.
 */

const DEFAULT_ERP_PROJECT_ID = 'amazing-descent-8bvhw';
const DEFAULT_ERP_DATABASE_ID = 'ai-studio-mangueirasengenh-32e9732f-8e30-4eaf-bc45-b518026cd7f1';

export interface ClientFirebaseConfig {
  projectId: string;
  apiKey: string;
  appId: string;
  authDomain?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  throw new Error(buildSerializedFirestoreError(error, operationType, path));
}

function buildSerializedFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): string {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: null,
      email: null,
      emailVerified: null,
      isAnonymous: true,
      tenantId: null,
      providerInfo: [],
    },
    operationType,
    path,
  };
  return JSON.stringify(errInfo);
}

export function getClientFirebaseConfig(): ClientFirebaseConfig | null {
  try {
    const raw =
      typeof import.meta !== 'undefined' && import.meta.env
        ? (import.meta.env.APPLET_FIREBASE_CONFIG as ClientFirebaseConfig | null | undefined)
        : null;
    if (
      raw &&
      typeof raw === 'object' &&
      typeof raw.projectId === 'string' &&
      typeof raw.apiKey === 'string' &&
      typeof raw.appId === 'string'
    ) {
      return raw;
    }
  } catch {
    return null;
  }
  return null;
}

export function hasClientFirestoreConfig(): boolean {
  return getClientFirebaseConfig() !== null;
}

let firestoreClientPromise: Promise<{
  db: import('firebase/firestore').Firestore;
  doc: typeof import('firebase/firestore').doc;
  getDocFromServer: typeof import('firebase/firestore').getDocFromServer;
  setDoc: typeof import('firebase/firestore').setDoc;
  writeBatch: typeof import('firebase/firestore').writeBatch;
  runTransaction: typeof import('firebase/firestore').runTransaction;
  serverTimestamp: typeof import('firebase/firestore').serverTimestamp;
}> | null = null;

function isPermissionDeniedError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (code === 'permission-denied' || code === 'PERMISSION_DENIED') {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('permission-denied') ||
    msg.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('insufficient permissions')
  );
}

function isCollisionOrAbortError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (
    code === 'already-exists' ||
    code === 'ALREADY_EXISTS' ||
    code === 'aborted' ||
    code === 'ABORTED'
  ) {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('already exists') ||
    msg.includes('already-exists') ||
    msg.includes('already_exists')
  );
}

export interface ParsedClientFirestoreFailure {
  code: 'PERMISSION_DENIED' | 'DATABASE_UNAVAILABLE';
  deliveryStage: 'failed' | 'local_pending';
  message: string;
  rawError: string;
  path: string | null;
}

export function parseClientFirestoreErrorDetails(
  error: unknown
): ParsedClientFirestoreFailure {
  let rawError =
    error instanceof Error ? error.message : String(error || 'Erro desconhecido no Firestore');
  let path: string | null = null;

  if (typeof rawError === 'string' && rawError.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawError) as Partial<FirestoreErrorInfo>;
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        rawError = parsed.error.trim();
      }
      if (typeof parsed.path === 'string' && parsed.path.trim()) {
        path = parsed.path.trim();
      }
    } catch {
      // Keep original string if JSON parsing fails
    }
  }

  const lower = rawError.toLowerCase();
  const isPerm =
    isPermissionDeniedError(error) ||
    lower.includes('permission-denied') ||
    lower.includes('permission_denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('insufficient permissions');

  const pathSuffix = path ? ` (${path})` : '';

  if (isPerm) {
    return {
      code: 'PERMISSION_DENIED',
      deliveryStage: 'failed',
      message: `Regra ou permissão do Firestore recusou a gravação${pathSuffix}: ${rawError}`,
      rawError,
      path,
    };
  }

  if (
    lower.includes('quota exceeded') ||
    lower.includes('resource-exhausted') ||
    lower.includes('resource_exhausted')
  ) {
    return {
      code: 'DATABASE_UNAVAILABLE',
      deliveryStage: 'local_pending',
      message: `Limite diário de cota do Firestore atingido${pathSuffix}: ${rawError}`,
      rawError,
      path,
    };
  }

  if (
    lower.includes('the client is offline') ||
    lower.includes('unavailable') ||
    lower.includes('network')
  ) {
    return {
      code: 'DATABASE_UNAVAILABLE',
      deliveryStage: 'local_pending',
      message: `Firestore indisponível ou sem conexão no momento${pathSuffix}: ${rawError}`,
      rawError,
      path,
    };
  }

  return {
    code: 'DATABASE_UNAVAILABLE',
    deliveryStage: 'local_pending',
    message: `Falha ao gravar no Firestore${pathSuffix}: ${rawError}`,
    rawError,
    path,
  };
}

async function loadClientFirestore() {
  const config = getClientFirebaseConfig();
  if (!config) {
    throw new Error('Configuração cliente do Firebase indisponível neste ambiente.');
  }

  if (!firestoreClientPromise) {
    firestoreClientPromise = Promise.all([
      import('firebase/app'),
      import('firebase/firestore'),
    ]).then(([appMod, firestoreMod]) => {
      const appName = 'tem-d-tudo-client-fallback';
      const existing = appMod.getApps().find((a) => a.name === appName);
      const app = existing
        ? existing
        : appMod.initializeApp(
            {
              projectId: config.projectId,
              apiKey: config.apiKey,
              appId: config.appId,
              authDomain: config.authDomain,
              storageBucket: config.storageBucket,
              messagingSenderId: config.messagingSenderId,
            },
            appName
          );
      const configuredDbId = config.firestoreDatabaseId?.trim();
      const targetDbId =
        configuredDbId && configuredDbId !== '(default)'
          ? configuredDbId
          : config.projectId === DEFAULT_ERP_PROJECT_ID
            ? DEFAULT_ERP_DATABASE_ID
            : undefined;
      const db = targetDbId
        ? firestoreMod.getFirestore(app, targetDbId)
        : firestoreMod.getFirestore(app);
      return {
        db,
        doc: firestoreMod.doc,
        getDocFromServer: firestoreMod.getDocFromServer,
        setDoc: firestoreMod.setDoc,
        writeBatch: firestoreMod.writeBatch,
        runTransaction: firestoreMod.runTransaction,
        serverTimestamp: firestoreMod.serverTimestamp,
      };
    });
  }

  return firestoreClientPromise;
}

export async function testClientFirestoreConnection(): Promise<boolean> {
  if (!hasClientFirestoreConfig()) return false;
  try {
    const { db, doc, getDocFromServer } = await loadClientFirestore();
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch {
    return false;
  }
}

export interface ClientQuoteSolicitacaoPayload {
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
  canonicalStatus?: 'novo_pedido';
  origem?: string;
  origin?: 'site_landing';
  version?: 1;
  segmento?: string;
  cityState?: string;
  vehicle?: StructuredErpVehiclePayload;
  dados_veiculo?: string;
  modelo?: string;
  motor?: string;
  ano?: string;
  placa?: string;
  chassi?: string;
  items?: StructuredErpQuoteItemPayload[];
  itemsSummary?: string;
  itemsCount?: number;
}

export interface ClientQuoteOrderMirrorPayload {
  id: string;
  protocol: string;
  status: 'Pendente de Análise';
  canonicalStatus?: 'novo_pedido';
  origin?: 'site_landing';
  version?: 1;
  segmento?: string;
  customerName: string;
  customerPhone: string;
  customerCity: string;
  vehicle: string;
  vehicleInfo?: StructuredErpVehiclePayload;
  notes: string;
  items?: StructuredErpQuoteItemPayload[];
  itemsCount: number;
  itemsSummary: string;
  createdAt: string;
}

export interface ClientQuoteVehicleEntry {
  solicitacao: ClientQuoteSolicitacaoPayload;
  orderMirror: ClientQuoteOrderMirrorPayload;
}

export interface ClientQuoteBatchParams {
  requestId: string;
  idempotencyKey: string;
  protocol: string;
  solicitacao: ClientQuoteSolicitacaoPayload;
  orderMirror: ClientQuoteOrderMirrorPayload;
  entries?: ClientQuoteVehicleEntry[];
}

export interface ClientQuoteBatchEntryResult {
  requestId: string;
  protocol: string;
  batchIndex?: number;
  vehicleSummary: string;
  itemsSummary: string;
  pecaSolicitada: string;
}

export interface ClientQuoteBatchResult {
  persisted: true;
  requestId: string;
  protocol: string;
  confirmedAt: string;
  isBatch?: boolean;
  batchId?: string;
  batchCode?: string;
  batchTotal?: number;
  entries?: ClientQuoteBatchEntryResult[];
}

/**
 * Persists a validated quote (1 vehicle or multi-vehicle batch) atomically via Firestore client Web SDK:
 * 1. Reads and increments /erp_metadata/quote_counter (+1 ONCE) with { lastCode, updatedAt, source: 'site_landing' }.
 * 2. For 1 vehicle: writes /solicitacoes_orcamento/COT-0001 (+ optional /orders/COT-0001).
 * 3. For 2+ vehicles: writes /solicitacoes_orcamento/COT-0001-V{i} (+ optional /orders/COT-0001-V{i})
 *    with batchId ("COT-0001"), batchCode ("#COT-0001"), batchIndex, batchTotal, isBatch: true,
 *    version: 1, origin: 'site_landing', canonicalStatus: 'novo_pedido'.
 * 4. Advances to the next sequential code automatically on ID collision before surfacing failure.
 */
export async function persistQuoteViaClientFirestoreBatch(
  params: ClientQuoteBatchParams
): Promise<ClientQuoteBatchResult> {
  const { db, doc, runTransaction, serverTimestamp } = await loadClientFirestore();

  const vehicleEntries: ClientQuoteVehicleEntry[] =
    Array.isArray(params.entries) && params.entries.length > 0
      ? params.entries
      : [{ solicitacao: params.solicitacao, orderMirror: params.orderMirror }];

  const buildSolicitacaoDoc = (
    entry: ClientQuoteVehicleEntry,
    docId: string,
    docProtocol: string,
    batchFields: Record<string, unknown>
  ): Record<string, unknown> => ({
    id: docId,
    canonicalId: docId,
    cliente: {
      nome: entry.solicitacao.cliente.nome,
      telefone: entry.solicitacao.cliente.telefone,
    },
    veiculo: {
      modelo: entry.solicitacao.veiculo.modelo,
      ano: entry.solicitacao.veiculo.ano,
    },
    peca_solicitada: entry.solicitacao.peca_solicitada,
    status: 'pendente' as const,
    canonicalStatus: 'novo_pedido' as const,
    protocolo: docProtocol,
    protocol: docProtocol,
    origem: entry.solicitacao.origem || 'site_landing',
    origin: 'site_landing' as const,
    version: 1 as const,
    ...(entry.solicitacao.segmento ? { segmento: entry.solicitacao.segmento } : {}),
    ...(entry.solicitacao.cityState ? { cityState: entry.solicitacao.cityState } : {}),
    ...(entry.solicitacao.vehicle ? { vehicle: entry.solicitacao.vehicle } : {}),
    ...(entry.solicitacao.dados_veiculo ? { dados_veiculo: entry.solicitacao.dados_veiculo } : {}),
    ...(entry.solicitacao.modelo ? { modelo: entry.solicitacao.modelo } : {}),
    ...(entry.solicitacao.motor ? { motor: entry.solicitacao.motor } : {}),
    ...(entry.solicitacao.ano ? { ano: entry.solicitacao.ano } : {}),
    ...(entry.solicitacao.placa ? { placa: entry.solicitacao.placa } : {}),
    ...(entry.solicitacao.chassi ? { chassi: entry.solicitacao.chassi } : {}),
    ...(entry.solicitacao.items && entry.solicitacao.items.length > 0
      ? { items: entry.solicitacao.items }
      : {}),
    ...(entry.solicitacao.itemsSummary ? { itemsSummary: entry.solicitacao.itemsSummary } : {}),
    ...(typeof entry.solicitacao.itemsCount === 'number'
      ? { itemsCount: entry.solicitacao.itemsCount }
      : {}),
    idempotencyKey: params.idempotencyKey,
    ...batchFields,
    data_criacao: serverTimestamp(),
  });

  const buildOrderDoc = (
    entry: ClientQuoteVehicleEntry,
    docId: string,
    docProtocol: string,
    batchFields: Record<string, unknown>
  ): Record<string, unknown> => ({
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
    ...(entry.orderMirror.vehicleInfo ? { vehicleInfo: entry.orderMirror.vehicleInfo } : {}),
    notes: entry.orderMirror.notes,
    ...(entry.orderMirror.items && entry.orderMirror.items.length > 0
      ? { items: entry.orderMirror.items }
      : {}),
    itemsCount: Math.max(
      1,
      Number(entry.orderMirror.itemsCount) || entry.orderMirror.items?.length || 1
    ),
    itemsSummary: entry.orderMirror.itemsSummary,
    createdAt: entry.orderMirror.createdAt,
    ...batchFields,
  });

  const runAttempt = async (
    minCodeHint: number,
    includeOrdersMirror: boolean
  ): Promise<{ result?: ClientQuoteBatchResult; activePath: string; error?: unknown }> => {
    let activePath = 'erp_metadata/quote_counter';
    const attemptIso = new Date().toISOString();

    try {
      const txResult = await runTransaction(db, async (tx) => {
        activePath = 'erp_metadata/quote_counter';
        const counterRef = doc(db, 'erp_metadata', 'quote_counter');
        const counterSnap = await tx.get(counterRef);
        const rawLastCode = counterSnap.exists() ? Number(counterSnap.data()?.lastCode) : 0;
        const currentLastCode =
          Number.isFinite(rawLastCode) && rawLastCode >= 0 ? Math.floor(rawLastCode) : 0;
        const nextCode = Math.max(currentLastCode + 1, minCodeHint);
        const batchCodes = formatBatchQuoteCodes(nextCode, vehicleEntries.length);

        const counterPayload = {
          lastCode: nextCode,
          updatedAt: attemptIso,
          source: 'site_landing' as const,
        };
        if (counterSnap.exists()) {
          tx.update(counterRef, counterPayload);
        } else {
          tx.set(counterRef, counterPayload);
        }

        const resultEntries: ClientQuoteBatchEntryResult[] = [];
        const writtenPaths: string[] = ['erp_metadata/quote_counter'];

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

          const solicitacaoRef = doc(db, 'solicitacoes_orcamento', docId);
          tx.set(solicitacaoRef, buildSolicitacaoDoc(entry, docId, docProtocol, batchFields));
          writtenPaths.push(`solicitacoes_orcamento/${docId}`);

          if (includeOrdersMirror) {
            const orderRef = doc(db, 'orders', docId);
            tx.set(orderRef, buildOrderDoc(entry, docId, docProtocol, batchFields));
            writtenPaths.push(`orders/${docId}`);
          }

          resultEntries.push({
            requestId: docId,
            protocol: docProtocol,
            ...(codeSlot.batchIndex !== undefined ? { batchIndex: codeSlot.batchIndex } : {}),
            vehicleSummary: entry.orderMirror.vehicle,
            itemsSummary: entry.orderMirror.itemsSummary,
            pecaSolicitada: entry.solicitacao.peca_solicitada,
          });
        }

        activePath = writtenPaths.join(', ');

        return {
          persisted: true as const,
          requestId: batchCodes.baseId,
          protocol: batchCodes.baseProtocol,
          confirmedAt: attemptIso,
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

      return { result: txResult, activePath };
    } catch (txError) {
      return { activePath, error: txError };
    }
  };

  const tryAdvanceCounterOnCollision = async (): Promise<boolean> => {
    const probeIso = new Date().toISOString();
    try {
      await runTransaction(db, async (tx) => {
        const counterRef = doc(db, 'erp_metadata', 'quote_counter');
        const counterSnap = await tx.get(counterRef);
        const rawLastCode = counterSnap.exists() ? Number(counterSnap.data()?.lastCode) : 0;
        const currentLastCode =
          Number.isFinite(rawLastCode) && rawLastCode >= 0 ? Math.floor(rawLastCode) : 0;
        const nextCode = currentLastCode + 1;
        const payload = {
          lastCode: nextCode,
          updatedAt: probeIso,
          source: 'site_landing' as const,
        };
        if (counterSnap.exists()) {
          tx.update(counterRef, payload);
        } else {
          tx.set(counterRef, payload);
        }
      });
      return true;
    } catch {
      return false;
    }
  };

  let minCodeHint = 1;
  let includeOrdersMirror = true;
  let collisionAdvances = 0;

  for (let attempt = 0; attempt < 6; attempt++) {
    const outcome = await runAttempt(minCodeHint, includeOrdersMirror);
    if (outcome.result) {
      return outcome.result;
    }

    const err = outcome.error;

    if (isCollisionOrAbortError(err) && collisionAdvances < 5) {
      collisionAdvances += 1;
      await tryAdvanceCounterOnCollision();
      minCodeHint += 1;
      continue;
    }

    if (isPermissionDeniedError(err)) {
      // If optional orders mirror caused rejection, retry once without orders mirror
      if (includeOrdersMirror) {
        includeOrdersMirror = false;
        const primaryOnlyOutcome = await runAttempt(minCodeHint, false);
        if (primaryOnlyOutcome.result) {
          return primaryOnlyOutcome.result;
        }
      }

      // Probe counter alone: if counter advances cleanly, previous rejection was a docId collision
      if (collisionAdvances < 2) {
        const counterAdvanced = await tryAdvanceCounterOnCollision();
        if (!counterAdvanced) {
          throw new Error(
            buildSerializedFirestoreError(
              err,
              OperationType.WRITE,
              'erp_metadata/quote_counter'
            )
          );
        }
        collisionAdvances += 1;
        minCodeHint += 1;
        includeOrdersMirror = true;
        continue;
      }
    }

    throw new Error(
      buildSerializedFirestoreError(err, OperationType.WRITE, outcome.activePath)
    );
  }

  throw new Error(
    buildSerializedFirestoreError(
      new Error('Não foi possível alocar um código sequencial disponível após tentativas consecutivas.'),
      OperationType.WRITE,
      'erp_metadata/quote_counter'
    )
  );
}
