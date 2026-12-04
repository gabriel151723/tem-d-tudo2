/**
 * Storefront Firestore helper:
 * - Primary path in production/Vercel: POST /api/quotes/submit (server Admin SDK).
 * - Seamless fallback in AI Studio preview (where preview container IAM is not granted):
 *   lazy-loads the Firebase Web SDK using the provisioned applet config injected at
 *   build/dev time (__APPLET_FIREBASE_CONFIG__), requiring ZERO manual .env keys.
 */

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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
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
      const dbId = config.firestoreDatabaseId?.trim();
      const db =
        dbId && dbId !== '(default)'
          ? firestoreMod.getFirestore(app, dbId)
          : firestoreMod.getFirestore(app);
      return {
        db,
        doc: firestoreMod.doc,
        getDocFromServer: firestoreMod.getDocFromServer,
        setDoc: firestoreMod.setDoc,
        writeBatch: firestoreMod.writeBatch,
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
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return false;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

export interface ClientQuoteBatchParams {
  requestId: string;
  idempotencyKey: string;
  protocol: string;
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

/**
 * Persists a validated quote into `solicitacoes_orcamento` and `orders`.
 * Attempts the atomic `writeBatch` with extended metadata first; if the shared
 * ERP Firestore rules only permit the canonical 5-field `solicitacoes_orcamento`
 * document for unauthenticated clients, falls back seamlessly to that exact
 * canonical payload plus best-effort `orders` write.
 */
export async function persistQuoteViaClientFirestoreBatch(
  params: ClientQuoteBatchParams
): Promise<{
  persisted: true;
  requestId: string;
  protocol: string;
  confirmedAt: string;
}> {
  const { db, doc, setDoc, writeBatch, serverTimestamp } = await loadClientFirestore();
  const batch = writeBatch(db);

  const solicitacaoRef = doc(db, 'solicitacoes_orcamento', params.requestId);
  const orderRef = doc(db, 'orders', params.requestId);

  const canonicalSolicitacaoPayload = {
    cliente: {
      nome: params.solicitacao.cliente.nome,
      telefone: params.solicitacao.cliente.telefone,
    },
    veiculo: {
      modelo: params.solicitacao.veiculo.modelo,
      ano: params.solicitacao.veiculo.ano,
    },
    peca_solicitada: params.solicitacao.peca_solicitada,
    status: 'pendente' as const,
    data_criacao: serverTimestamp(),
  };

  const orderMirrorPayload = {
    id: params.orderMirror.id,
    protocol: params.orderMirror.protocol,
    status: 'Pendente de Cotação' as const,
    customerName: params.orderMirror.customerName,
    customerPhone: params.orderMirror.customerPhone,
    customerCity: params.orderMirror.customerCity,
    vehicle: params.orderMirror.vehicle,
    notes: params.orderMirror.notes,
    itemsCount: params.orderMirror.itemsCount,
    itemsSummary: params.orderMirror.itemsSummary,
    createdAt: params.orderMirror.createdAt,
  };

  batch.set(solicitacaoRef, {
    ...canonicalSolicitacaoPayload,
    protocolo: params.protocol,
    origem: 'site-tem-d-tudo',
    idempotencyKey: params.idempotencyKey,
  });

  batch.set(orderRef, orderMirrorPayload);

  try {
    await batch.commit();
  } catch (error) {
    if (!isPermissionDeniedError(error)) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `solicitacoes_orcamento/${params.requestId}`
      );
    }

    try {
      await setDoc(solicitacaoRef, canonicalSolicitacaoPayload);
    } catch (canonicalError) {
      handleFirestoreError(
        canonicalError,
        OperationType.WRITE,
        `solicitacoes_orcamento/${params.requestId}`
      );
    }

    try {
      await setDoc(orderRef, orderMirrorPayload);
    } catch {
      // Shared ERP rules may restrict unauthenticated writes on `orders`;
      // primary `solicitacoes_orcamento` document is already persisted.
    }
  }

  return {
    persisted: true,
    requestId: params.requestId,
    protocol: params.protocol,
    confirmedAt: new Date().toISOString(),
  };
}
