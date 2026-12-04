import {
  Product,
  OrderRecord,
  OrderItemPayload,
  QuoteDeliveryStage,
  VehicleIdentification,
  PRODUCTS_DB_KEY,
  ORDERS_DB_KEY,
  clampQuantity,
  sanitizeProducts,
  formatVehicleIdentification,
  buildCanonicalPecaSolicitada,
  buildFollowUpWhatsAppUrl,
  computeQuoteFingerprint,
  createOrderRecord,
  generateUid,
} from './catalogLogic';
import {
  handleFirestoreError,
  hasClientFirestoreConfig,
  OperationType,
  persistQuoteViaClientFirestoreBatch,
} from '../firebase';
import {
  QuoteSecurityError,
  QuoteSecurityErrorCode,
  RawQuoteSubmissionInput,
  SanitizedQuotePayload,
  sanitizePlainText,
  submitQuoteToServerBackend,
  validateAndSanitizeQuoteInput,
  type GatewayFetchOptions,
} from './quoteSecurity';

export interface SolicitacaoOrcamentoInput {
  requestId?: string;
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
}

export interface UnifiedQuoteTransactionInput {
  requestId?: string;
  customer: {
    name: string;
    phone: string;
    city?: string;
  };
  vehicleInfo: VehicleIdentification;
  items: Array<{
    id?: string;
    sku?: string;
    name: string;
    quantity: number;
    manual?: boolean;
    demo?: boolean;
  }>;
  notes?: string;
  honeypot?: string;
  onStageChange?: (stage: QuoteDeliveryStage) => void;
}

export interface CloudSolicitacaoPayload {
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

export interface CloudOrderMirrorPayload {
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
}

export interface CloudPersistOutcome {
  primarySaved: boolean;
  secondarySaved: boolean;
  persistedInDatabase?: boolean;
  deduplicated?: boolean;
  serverRequestId?: string;
  serverProtocol?: string;
  confirmedAt?: string;
  deliveryStage?: QuoteDeliveryStage;
  errorCode?: QuoteSecurityErrorCode;
  retryAfterSeconds?: number;
  errorMessage?: string;
}

export interface CloudPersistenceAdapter {
  persistQuoteTransaction(params: {
    requestId: string;
    idempotencyKey?: string;
    honeypot?: string;
    vehicleDetails?: VehicleIdentification;
    items?: OrderItemPayload[];
    solicitacao: CloudSolicitacaoPayload;
    orderMirror: CloudOrderMirrorPayload;
    onlySecondary?: boolean;
    onStageChange?: (stage: QuoteDeliveryStage) => void;
  }): Promise<CloudPersistOutcome>;
}

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface QuoteTransactionResult {
  requestId: string;
  protocol: string;
  syncState: 'synced' | 'partial_sync' | 'local_pending' | 'failed';
  deliveryStage: QuoteDeliveryStage;
  persistedInDatabase: boolean;
  confirmedAt?: string;
  order: OrderRecord;
  pecaSolicitada: string;
  followUpWhatsappUrl: string;
  deduplicated: boolean;
  errorCode?: QuoteSecurityErrorCode;
  retryAfterSeconds?: number;
  errorMessage?: string;
}

export interface DataSyncServiceOptions {
  storage?: StorageAdapter;
  cloudAdapter?: CloudPersistenceAdapter;
  gatewayValidator?: (input: RawQuoteSubmissionInput) => Promise<SanitizedQuotePayload>;
  dedupeWindowMs?: number;
  serverEndpointUrl?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Authoritative server-side persistence adapter.
 * Calls POST /api/quotes/submit (Vercel Serverless Function / Express backend with Firebase Admin SDK)
 * and ONLY reports persisted/synced when the backend confirms real atomic Firestore persistence.
 */
export class ServerBackendCloudAdapter implements CloudPersistenceAdapter {
  private readonly options: GatewayFetchOptions;

  constructor(options: GatewayFetchOptions = {}) {
    this.options = options;
  }

  async persistQuoteTransaction(params: {
    requestId: string;
    idempotencyKey?: string;
    honeypot?: string;
    vehicleDetails?: VehicleIdentification;
    items?: OrderItemPayload[];
    solicitacao: CloudSolicitacaoPayload;
    orderMirror: CloudOrderMirrorPayload;
    onlySecondary?: boolean;
    onStageChange?: (stage: QuoteDeliveryStage) => void;
  }): Promise<CloudPersistOutcome> {
    const idempotencyKey =
      params.idempotencyKey || `IDEM-${params.requestId}`.slice(0, 128);

    try {
      params.onStageChange?.('server_received');
      const confirmed = await submitQuoteToServerBackend(
        {
          requestId: params.requestId,
          idempotencyKey,
          cliente: params.solicitacao.cliente,
          veiculo: params.solicitacao.veiculo,
          peca_solicitada: params.solicitacao.peca_solicitada,
          honeypot: params.honeypot || '',
          customerCity: params.orderMirror.customerCity,
          vehicleFormatted: params.orderMirror.vehicle,
          vehicleDetails: params.vehicleDetails,
          notes: params.orderMirror.notes,
          items: (params.items || []).map((item) => ({
            sku: item.sku,
            name: item.name,
            quantity: item.quantity,
          })),
        },
        this.options
      );

      return {
        primarySaved: true,
        secondarySaved: true,
        persistedInDatabase: confirmed.persisted === true,
        deduplicated: confirmed.deduplicated,
        serverRequestId: confirmed.requestId,
        serverProtocol: confirmed.protocol,
        confirmedAt: confirmed.confirmedAt,
        deliveryStage: 'confirmed_db',
      };
    } catch (err) {
      if (err instanceof QuoteSecurityError) {
        // Hard validation, spam, or rate-limit rejections should surface immediately as errors
        if (
          err.code === 'RATE_LIMIT_EXCEEDED' ||
          err.code === 'SPAM_HONEYPOT_TRIGGERED' ||
          err.code === 'SHADOW_FIELD_REJECTED' ||
          err.code === 'INVALID_CUSTOMER_NAME' ||
          err.code === 'INVALID_CUSTOMER_PHONE' ||
          err.code === 'INVALID_VEHICLE_MODEL' ||
          err.code === 'INVALID_VEHICLE_YEAR' ||
          err.code === 'INVALID_PART_DESCRIPTION'
        ) {
          throw err;
        }

        // Seamless automatic fallback in browser environments where server Admin SDK is not
        // available (e.g., AI Studio preview or Google Starter Tier deployments): validate
        // payload locally and commit via the Firebase Web SDK governed by firestore.rules.
        const canUseClientFallback =
          typeof window !== 'undefined' &&
          hasClientFirestoreConfig() &&
          (err.code === 'PERMISSION_DENIED' ||
            err.code === 'FIREBASE_NOT_CONFIGURED' ||
            err.code === 'GATEWAY_UNAVAILABLE');

        if (canUseClientFallback) {
          try {
            validateAndSanitizeQuoteInput({
              cliente: params.solicitacao.cliente,
              veiculo: params.solicitacao.veiculo,
              peca_solicitada: params.solicitacao.peca_solicitada,
              honeypot: params.honeypot || '',
            });

            const clientSaved = await persistQuoteViaClientFirestoreBatch({
              requestId: params.requestId,
              idempotencyKey,
              protocol: params.orderMirror.protocol,
              solicitacao: params.solicitacao,
              orderMirror: params.orderMirror,
            });

            return {
              primarySaved: true,
              secondarySaved: true,
              persistedInDatabase: true,
              deduplicated: false,
              serverRequestId: clientSaved.requestId,
              serverProtocol: clientSaved.protocol,
              confirmedAt: clientSaved.confirmedAt,
              deliveryStage: 'confirmed_db',
            };
          } catch (fallbackErr) {
            if (fallbackErr instanceof QuoteSecurityError) {
              throw fallbackErr;
            }
          }
        }

        const isHardFailure = err.code === 'PERMISSION_DENIED';
        return {
          primarySaved: false,
          secondarySaved: false,
          persistedInDatabase: false,
          deliveryStage: isHardFailure ? 'failed' : 'local_pending',
          errorCode: err.code,
          retryAfterSeconds: err.retryAfterSeconds,
          errorMessage: err.message,
        };
      }

      return {
        primarySaved: false,
        secondarySaved: false,
        persistedInDatabase: false,
        deliveryStage: 'local_pending',
        errorCode: 'NETWORK_ERROR',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Falha de comunicação com o servidor de orçamentos.',
      };
    }
  }
}

export class DataSyncService extends EventTarget {
  readonly productsKey = PRODUCTS_DB_KEY;
  readonly ordersKey = ORDERS_DB_KEY;
  products: Product[] = [];
  statusText = 'CENTRAL DE COTAÇÃO SOB DEMANDA ATIVA';
  storageOK = true;

  private lastJson = '';
  private bus: BroadcastChannel | null = null;
  private onStorageBound: (e: StorageEvent) => void;
  private onMessageBound: (e: MessageEvent) => void;

  private readonly storage: StorageAdapter;
  private readonly cloudAdapter: CloudPersistenceAdapter;
  private readonly gatewayValidator?: (
    input: RawQuoteSubmissionInput
  ) => Promise<SanitizedQuotePayload>;
  private readonly dedupeWindowMs: number;

  private readonly inFlightTransactions = new Map<string, Promise<QuoteTransactionResult>>();
  private readonly recentSyncedByFingerprint = new Map<
    string,
    { timestampMs: number; result: QuoteTransactionResult }
  >();

  constructor(options: DataSyncServiceOptions = {}) {
    super();

    this.storage =
      options.storage ||
      (typeof localStorage !== 'undefined'
        ? localStorage
        : {
            getItem: () => null,
            setItem: () => undefined,
          });
    this.cloudAdapter =
      options.cloudAdapter ||
      new ServerBackendCloudAdapter({
        endpointUrl: options.serverEndpointUrl || '/api/quotes/submit',
        fetchImpl: options.fetchImpl,
      });
    this.gatewayValidator = options.gatewayValidator;
    this.dedupeWindowMs = options.dedupeWindowMs ?? 60_000;

    try {
      if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
        this.bus = new BroadcastChannel('mangueiras_erp_sync');
      }
    } catch {
      this.bus = null;
    }

    this.onStorageBound = (e: StorageEvent) => {
      if (e.key === this.ordersKey || e.key === null) {
        this.dispatchEvent(new CustomEvent('orders-updated', { detail: this.getOrders() }));
      }
    };

    this.onMessageBound = (e: MessageEvent) => {
      const data = e.data;
      if (
        data?.key === this.ordersKey ||
        data?.type === 'order:created' ||
        data?.type === 'order:updated'
      ) {
        this.dispatchEvent(new CustomEvent('orders-updated', { detail: this.getOrders() }));
      }
    };
  }

  private setState(text: string) {
    this.statusText = text;
    this.dispatchEvent(new CustomEvent('status', { detail: text }));
  }

  readRaw<T>(key: string, fallback: T): T {
    try {
      const raw = this.storage.getItem(key);
      if (raw === null || raw === undefined || raw === '') return fallback;
      const data = JSON.parse(raw);
      if (!Array.isArray(data)) {
        this.writeRaw(key, fallback);
        return fallback;
      }
      return data as unknown as T;
    } catch {
      try {
        this.writeRaw(key, fallback);
      } catch {
        this.storageOK = false;
      }
      return fallback;
    }
  }

  writeRaw(key: string, value: unknown): void {
    try {
      this.storage.setItem(key, JSON.stringify(value));
      this.storageOK = true;
    } catch {
      this.storageOK = false;
    }
  }

  announce(type: string, extra: Record<string, unknown> = {}): void {
    const message = { type, ...extra };
    try {
      this.bus?.postMessage(message);
    } catch {
      // Ignore BroadcastChannel errors
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('mangueiras:sync', { detail: message }));
    }
  }

  publish(rows: unknown[]): void {
    const clean = sanitizeProducts(rows);
    const json = JSON.stringify(clean);
    if (json === this.lastJson) return;
    this.lastJson = json;
    this.products = clean;
    this.dispatchEvent(new CustomEvent('products', { detail: clean }));
  }

  readLocal(): void {
    this.products = [];
  }

  init(): void {
    this.products = [];
    this.setState('COTAÇÃO SOB DEMANDA CONECTADA AO SERVIDOR DE ORÇAMENTOS');
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', this.onStorageBound);
    }
    this.bus?.addEventListener('message', this.onMessageBound);
  }

  dispose(): void {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', this.onStorageBound);
    }
    this.bus?.removeEventListener('message', this.onMessageBound);
  }

  getOrders(): OrderRecord[] {
    const list = this.readRaw<OrderRecord[]>(this.ordersKey, []);
    return list.filter(
      (item): item is OrderRecord =>
        Boolean(item && typeof item === 'object' && item.id && item.protocol && item.customer)
    );
  }

  getPendingOrders(): OrderRecord[] {
    return this.getOrders().filter(
      (order) =>
        order.cloudState === 'local_pending' ||
        order.cloudState === 'partial_sync' ||
        order.cloudState === 'failed' ||
        order.cloudState === 'pending' ||
        order.cloudState === 'local'
    );
  }

  private upsertLocalOrder(record: OrderRecord, previousId?: string): OrderRecord {
    const orders = this.getOrders();
    const existingIndex = orders.findIndex(
      (o) =>
        o.id === record.id ||
        (previousId && o.id === previousId) ||
        (record.idempotencyKey &&
          o.idempotencyKey === record.idempotencyKey &&
          o.cloudState !== 'synced' &&
          o.cloudState !== 'confirmed_db')
    );

    if (existingIndex >= 0) {
      orders[existingIndex] = record;
    } else {
      orders.unshift(record);
    }
    this.writeRaw(this.ordersKey, orders.slice(0, 100));
    this.dispatchEvent(new CustomEvent('orders-updated', { detail: orders }));
    return record;
  }

  private buildMirrorPayload(order: OrderRecord): CloudOrderMirrorPayload {
    const itemsSummary = sanitizePlainText(
      order.items
        .map((item, idx) => `${idx + 1}. [${item.sku}] ${item.name} (Qtd: ${item.quantity})`)
        .join(' | '),
      4000
    );
    const safeName = sanitizePlainText(order.customer.name || 'Cliente', 120);
    const safePhone = sanitizePlainText(order.customer.phone || '0000000000', 40);
    const safeCity = sanitizePlainText(order.customer.city || 'Atendimento Nacional', 100);
    const safeProtocol = sanitizePlainText(order.protocol || '#PED-0000', 40);

    return {
      id: order.id,
      protocol: safeProtocol.length >= 4 ? safeProtocol : '#PED-0000',
      status: 'Pendente de Cotação',
      customerName: safeName.length >= 2 ? safeName : 'Cliente',
      customerPhone: safePhone.length >= 8 ? safePhone : '0000000000',
      customerCity: safeCity.length >= 2 ? safeCity : 'Atendimento Nacional',
      vehicle: sanitizePlainText(order.vehicle || '', 240),
      notes: sanitizePlainText(order.notes || '', 4000),
      itemsCount: Math.max(1, Math.min(100, order.items.length || 1)),
      itemsSummary: itemsSummary || '1 item solicitado',
      createdAt: String(order.createdAt || new Date().toISOString()).slice(0, 64),
    };
  }

  /**
   * Centralized, idempotent, server-confirmed quote transaction workflow.
   * NEVER claims ERP confirmation unless the server backend confirms real database persistence.
   */
  async processQuoteTransaction(
    input: UnifiedQuoteTransactionInput
  ): Promise<QuoteTransactionResult> {
    input.onStageChange?.('processing');

    const normalizedItems: OrderItemPayload[] = (input.items || [])
      .map((item) => ({
        id: String(item.id || `item-${generateUid()}`),
        sku: String(item.sku || 'SOB-DEMANDA').trim(),
        name: String(item.name || '').trim().slice(0, 180),
        quantity: clampQuantity(item.quantity),
        manual: item.manual ?? true,
        demo: Boolean(item.demo),
      }))
      .filter((item) => item.name.length >= 2);

    const vehicleInfo: VehicleIdentification = {
      model: String(input.vehicleInfo?.model || '').trim(),
      year: String(input.vehicleInfo?.year || '').trim(),
      plate: String(input.vehicleInfo?.plate || '').trim().toUpperCase(),
      chassis: String(input.vehicleInfo?.chassis || '').trim().toUpperCase(),
    };

    const utcDay = new Date().toISOString().slice(0, 10);
    const baseFingerprint = computeQuoteFingerprint({
      customerName: input.customer?.name || '',
      phone: input.customer?.phone || '',
      city: input.customer?.city || 'Atendimento Nacional',
      vehicleInfo,
      items: normalizedItems,
      notes: input.notes || '',
    });
    const idempotencyKey = `IDEM-${utcDay}-${baseFingerprint}`;

    const lockKey = input.requestId ? `id:${input.requestId}` : `fp:${idempotencyKey}`;

    // 1. In-Flight Deduplication Guard (prevents double-click / concurrent duplicate calls)
    const activePromise = this.inFlightTransactions.get(lockKey);
    if (activePromise) {
      const result = await activePromise;
      return { ...result, deduplicated: true };
    }

    // 2. Recently Confirmed Deduplication Guard (only if already persisted in DB)
    if (!input.requestId) {
      const recent = this.recentSyncedByFingerprint.get(idempotencyKey);
      if (
        recent &&
        recent.result.persistedInDatabase &&
        Date.now() - recent.timestampMs < this.dedupeWindowMs
      ) {
        input.onStageChange?.('confirmed_db');
        return {
          ...recent.result,
          deduplicated: true,
        };
      }
    }

    const executionPromise = this.executeTransactionInternal(
      input,
      normalizedItems,
      vehicleInfo,
      idempotencyKey
    );
    this.inFlightTransactions.set(lockKey, executionPromise);

    try {
      const outcome = await executionPromise;
      if (outcome.persistedInDatabase && outcome.syncState === 'synced') {
        this.recentSyncedByFingerprint.set(idempotencyKey, {
          timestampMs: Date.now(),
          result: outcome,
        });
      }
      return outcome;
    } finally {
      this.inFlightTransactions.delete(lockKey);
    }
  }

  private async executeTransactionInternal(
    input: UnifiedQuoteTransactionInput,
    normalizedItems: OrderItemPayload[],
    vehicleInfo: VehicleIdentification,
    idempotencyKey: string
  ): Promise<QuoteTransactionResult> {
    const pecaSolicitada = buildCanonicalPecaSolicitada({
      items: normalizedItems,
      vehicleInfo,
      city: input.customer?.city,
      extraNotes: input.notes,
    });

    const rawSubmission: RawQuoteSubmissionInput = {
      cliente: {
        nome: String(input.customer?.name || '').trim(),
        telefone: String(input.customer?.phone || '').trim(),
      },
      veiculo: {
        modelo: vehicleInfo.model,
        ano: vehicleInfo.year,
      },
      peca_solicitada: pecaSolicitada,
      honeypot: input.honeypot || '',
    };

    // 1. Validate inputs before creating any local draft record
    let verified: SanitizedQuotePayload;
    try {
      verified = this.gatewayValidator
        ? await this.gatewayValidator(rawSubmission)
        : validateAndSanitizeQuoteInput(rawSubmission);
    } catch (err) {
      input.onStageChange?.('failed');
      throw err;
    }

    // 2. Reuse existing pending/failed local draft for the same requestId or idempotencyKey
    const existingOrders = this.getOrders();
    const reusableOrder = existingOrders.find(
      (o) =>
        (input.requestId && o.id === input.requestId) ||
        (o.idempotencyKey === idempotencyKey &&
          o.cloudState !== 'synced' &&
          o.cloudState !== 'confirmed_db')
    );

    const wasAlreadyPartial = reusableOrder?.cloudState === 'partial_sync';
    const localRequestId = (
      input.requestId ||
      reusableOrder?.id ||
      `COT-${generateUid()}`
    )
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 128);
    const createdAtIso = reusableOrder?.createdAt || new Date().toISOString();

    const formattedVehicle = formatVehicleIdentification({
      ...vehicleInfo,
      model: verified.veiculo.modelo,
      year: verified.veiculo.ano,
    });

    // 3. Save browser recovery draft as 'processing' (NEVER 'synced' or 'confirmed_db')
    const draftOrder = createOrderRecord(
      {
        customer: {
          name: verified.cliente.nome,
          phone: verified.cliente.telefone,
          city: String(input.customer?.city || '').trim() || 'Atendimento Nacional',
        },
        vehicle: formattedVehicle,
        notes: verified.peca_solicitada,
        rawNotes: String(input.notes || '').trim(),
        vehicleDetails: {
          ...vehicleInfo,
          model: verified.veiculo.modelo,
          year: verified.veiculo.ano,
        },
        pecaSolicitada: verified.peca_solicitada,
        idempotencyKey,
        items:
          normalizedItems.length > 0
            ? normalizedItems
            : [
                {
                  id: `ondemand-${localRequestId}`,
                  sku: 'SOB-DEMANDA',
                  name: verified.peca_solicitada.slice(0, 180),
                  quantity: 1,
                  manual: true,
                  demo: false,
                },
              ],
      },
      localRequestId,
      createdAtIso,
      true
    );
    draftOrder.cloudState = 'processing';
    draftOrder.deliveryStage = 'processing';
    draftOrder.persistedInDatabase = false;

    this.upsertLocalOrder(draftOrder);

    // 4. Execute authoritative backend persistence
    const orderMirror = this.buildMirrorPayload(draftOrder);
    let cloudOutcome: CloudPersistOutcome;
    try {
      cloudOutcome = await this.cloudAdapter.persistQuoteTransaction({
        requestId: localRequestId,
        idempotencyKey,
        honeypot: input.honeypot || '',
        vehicleDetails: draftOrder.vehicleDetails,
        items: draftOrder.items,
        solicitacao: {
          cliente: verified.cliente,
          veiculo: verified.veiculo,
          peca_solicitada: verified.peca_solicitada,
          status: 'pendente',
        },
        orderMirror,
        onlySecondary: wasAlreadyPartial,
        onStageChange: input.onStageChange,
      });
    } catch (err) {
      // Preserve draft in failed state for visibility without faking ERP receipt
      const errMsg = err instanceof Error ? err.message : String(err);
      const failedOrder: OrderRecord = {
        ...draftOrder,
        cloudState: 'failed',
        deliveryStage: 'failed',
        persistedInDatabase: false,
        updatedAt: new Date().toISOString(),
        lastSyncError: errMsg,
      };
      this.upsertLocalOrder(failedOrder, localRequestId);
      input.onStageChange?.('failed');
      throw err;
    }

    const isConfirmedInDb =
      cloudOutcome.primarySaved &&
      cloudOutcome.secondarySaved &&
      cloudOutcome.persistedInDatabase !== false;

    let finalSyncState: 'synced' | 'partial_sync' | 'local_pending' | 'failed';
    let finalStage: QuoteDeliveryStage;

    if (isConfirmedInDb) {
      finalSyncState = 'synced';
      finalStage = 'confirmed_db';
    } else if (cloudOutcome.primarySaved && !cloudOutcome.secondarySaved) {
      finalSyncState = 'partial_sync';
      finalStage = 'server_received';
    } else if (cloudOutcome.deliveryStage === 'failed') {
      finalSyncState = 'failed';
      finalStage = 'failed';
    } else {
      finalSyncState = 'local_pending';
      finalStage = 'local_pending';
    }

    input.onStageChange?.(finalStage);

    const authoritativeId = cloudOutcome.serverRequestId || draftOrder.id;
    const authoritativeProtocol = cloudOutcome.serverProtocol || draftOrder.protocol;

    const updatedOrder: OrderRecord = {
      ...draftOrder,
      id: authoritativeId,
      protocol: authoritativeProtocol,
      cloudState: finalSyncState,
      deliveryStage: finalStage,
      persistedInDatabase: isConfirmedInDb,
      confirmedAt: isConfirmedInDb
        ? cloudOutcome.confirmedAt || new Date().toISOString()
        : undefined,
      updatedAt: new Date().toISOString(),
      lastSyncError: isConfirmedInDb
        ? undefined
        : cloudOutcome.errorMessage || 'Aguardando confirmação do servidor',
    };

    this.upsertLocalOrder(updatedOrder, localRequestId);

    const pecasListaVertical = updatedOrder.items.map(
      (item) => `${item.name} (Qtd: ${item.quantity})`
    );
    const followUpWhatsappUrl = buildFollowUpWhatsAppUrl({
      protocol: updatedOrder.protocol,
      nome: updatedOrder.customer.name,
      telefone: updatedOrder.customer.phone,
      veiculo:
        updatedOrder.vehicle ||
        `${verified.veiculo.modelo} (${verified.veiculo.ano})`,
      peca: verified.peca_solicitada,
      pecasLista: pecasListaVertical,
    });

    this.announce('order:updated', {
      key: this.ordersKey,
      orderId: updatedOrder.id,
      protocol: updatedOrder.protocol,
      syncState: finalSyncState,
      deliveryStage: finalStage,
      persistedInDatabase: isConfirmedInDb,
    });

    return {
      requestId: updatedOrder.id,
      protocol: updatedOrder.protocol,
      syncState: finalSyncState,
      deliveryStage: finalStage,
      persistedInDatabase: isConfirmedInDb,
      confirmedAt: updatedOrder.confirmedAt,
      order: updatedOrder,
      pecaSolicitada: verified.peca_solicitada,
      followUpWhatsappUrl,
      deduplicated: Boolean(cloudOutcome.deduplicated),
      errorCode: cloudOutcome.errorCode,
      retryAfterSeconds: cloudOutcome.retryAfterSeconds,
      errorMessage: cloudOutcome.errorMessage,
    };
  }

  /**
   * Retries a previously saved 'local_pending', 'failed', or 'partial_sync' order
   * using its exact original requestId and idempotencyKey (guaranteed idempotency).
   */
  async retryPendingQuote(
    requestId: string,
    onStageChange?: (stage: QuoteDeliveryStage) => void
  ): Promise<QuoteTransactionResult> {
    const existing = this.getOrders().find((o) => o.id === requestId);
    if (!existing) {
      throw new Error(`Solicitação ${requestId} não encontrada no armazenamento local.`);
    }

    if (
      (existing.cloudState === 'synced' || existing.cloudState === 'confirmed_db') &&
      existing.persistedInDatabase !== false
    ) {
      const pecasListaVertical = existing.items.map(
        (item) => `${item.name} (Qtd: ${item.quantity})`
      );
      onStageChange?.('confirmed_db');
      return {
        requestId: existing.id,
        protocol: existing.protocol,
        syncState: 'synced',
        deliveryStage: 'confirmed_db',
        persistedInDatabase: true,
        confirmedAt: existing.confirmedAt,
        order: existing,
        pecaSolicitada: existing.pecaSolicitada || existing.notes,
        followUpWhatsappUrl: buildFollowUpWhatsAppUrl({
          protocol: existing.protocol,
          nome: existing.customer.name,
          telefone: existing.customer.phone,
          veiculo: existing.vehicle,
          peca: existing.pecaSolicitada || existing.notes,
          pecasLista: pecasListaVertical,
        }),
        deduplicated: true,
      };
    }

    const vehicleDetails: VehicleIdentification = existing.vehicleDetails || {
      model: existing.vehicle.replace(/^Modelo:\s*/i, '').split('|')[0]?.trim() || 'Veículo',
      year:
        existing.vehicle.match(/Ano:\s*([^|]+)/i)?.[1]?.trim() || 'Não informado',
      plate: existing.vehicle.match(/Placa:\s*([^|]+)/i)?.[1]?.trim() || '',
      chassis: existing.vehicle.match(/Chassi:\s*([^|]+)/i)?.[1]?.trim() || '',
    };

    return this.processQuoteTransaction({
      requestId: existing.id,
      customer: existing.customer,
      vehicleInfo: vehicleDetails,
      items: existing.items,
      notes: existing.rawNotes !== undefined ? existing.rawNotes : '',
      onStageChange,
    });
  }

  async submitSolicitacaoOrcamento(input: SolicitacaoOrcamentoInput): Promise<string> {
    const result = await this.processQuoteTransaction({
      requestId: input.requestId,
      customer: {
        name: input.cliente.nome,
        phone: input.cliente.telefone,
        city: 'Atendimento Nacional',
      },
      vehicleInfo: {
        model: input.veiculo.modelo,
        year: input.veiculo.ano,
        plate: '',
        chassis: '',
      },
      items: [
        {
          sku: 'SOB-DEMANDA',
          name: input.peca_solicitada.slice(0, 180),
          quantity: 1,
          manual: true,
        },
      ],
      notes: input.peca_solicitada,
      honeypot: input.honeypot,
    });

    if (!result.persistedInDatabase) {
      handleFirestoreError(
        new Error(result.errorMessage || 'Falha ao confirmar gravação no servidor'),
        OperationType.CREATE,
        `solicitacoes_orcamento/${result.requestId}`
      );
    }

    return result.requestId;
  }

  async saveOrder(order: OrderRecord): Promise<OrderRecord> {
    const existing = this.getOrders().find((o) => o.id === order.id);
    if (
      existing &&
      (existing.cloudState === 'synced' || existing.cloudState === 'confirmed_db') &&
      existing.persistedInDatabase !== false
    ) {
      return existing;
    }

    const cleanId = String(order.id)
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 128);

    const vehicleDetails: VehicleIdentification = order.vehicleDetails || {
      model: order.vehicle.replace(/^Modelo:\s*/i, '').split('|')[0]?.trim() || 'Veículo',
      year: order.vehicle.match(/Ano:\s*([^|]+)/i)?.[1]?.trim() || 'Não informado',
      plate: order.vehicle.match(/Placa:\s*([^|]+)/i)?.[1]?.trim() || '',
      chassis: order.vehicle.match(/Chassi:\s*([^|]+)/i)?.[1]?.trim() || '',
    };

    const result = await this.processQuoteTransaction({
      requestId: cleanId,
      customer: order.customer,
      vehicleInfo: vehicleDetails,
      items: order.items,
      notes: order.rawNotes !== undefined ? order.rawNotes : order.notes,
    });

    if (!result.persistedInDatabase) {
      return handleFirestoreError(
        new Error(result.errorMessage || 'Falha ao confirmar gravação no servidor'),
        OperationType.CREATE,
        `orders/${cleanId}`
      );
    }

    return result.order;
  }
}

export const dataSync = new DataSyncService();

declare global {
  interface Window {
    DataSyncService?: typeof DataSyncService;
    mangueirasDataSync?: DataSyncService;
  }
}

if (typeof window !== 'undefined') {
  window.DataSyncService = DataSyncService;
  window.mangueirasDataSync = dataSync;
}
