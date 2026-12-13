import {
  Product,
  OrderRecord,
  OrderItemPayload,
  QuoteDeliveryStage,
  QuoteItemType,
  VehicleIdentification,
  PRODUCTS_DB_KEY,
  ORDERS_DB_KEY,
  clampQuantity,
  sanitizeProducts,
  formatVehicleIdentification,
  buildCanonicalPecaSolicitada,
  buildFollowUpWhatsAppUrl,
  buildMultiVehicleFollowUpWhatsAppUrl,
  buildStructuredErpQuoteItems,
  buildStructuredErpVehicle,
  computeBatchQuoteFingerprint,
  computeQuoteFingerprint,
  createOrderRecord,
  generateUid,
  getDisplayProtocol,
} from './catalogLogic';
import {
  handleFirestoreError,
  hasClientFirestoreConfig,
  OperationType,
  parseClientFirestoreErrorDetails,
  persistQuoteViaClientFirestoreBatch,
  testClientFirestoreConnection,
  type ClientQuoteVehicleEntry,
} from '../firebase';
import {
  assertValidQuoteSubmissionKeys,
  QuoteSecurityError,
  QuoteSecurityErrorCode,
  RawQuoteSubmissionInput,
  SanitizedQuotePayload,
  sanitizePlainText,
  submitQuoteToServerBackend,
  validateAndSanitizeQuoteInput,
  type GatewayFetchOptions,
  type ServerQuoteVehicleSubmissionPayload,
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

export interface UnifiedQuoteVehicleInput {
  vehicleInfo: VehicleIdentification;
  items: Array<{
    id?: string;
    sku?: string;
    name: string;
    description?: string;
    itemType?: QuoteItemType;
    quantity: number;
    manual?: boolean;
    demo?: boolean;
  }>;
  notes?: string;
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
    description?: string;
    itemType?: QuoteItemType;
    quantity: number;
    manual?: boolean;
    demo?: boolean;
  }>;
  segmento?: string;
  notes?: string;
  vehicles?: UnifiedQuoteVehicleInput[];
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
  status: 'Pendente de Análise';
  canonicalStatus?: 'novo_pedido';
  origin?: 'site_landing';
  version?: 1;
  segmento?: string;
  customerName: string;
  customerPhone: string;
  customerCity: string;
  vehicle: string;
  notes: string;
  itemsCount: number;
  itemsSummary: string;
  createdAt: string;
}

export interface CloudVehiclePersistEntry {
  vehicleDetails: VehicleIdentification;
  items: OrderItemPayload[];
  solicitacao: CloudSolicitacaoPayload;
  orderMirror: CloudOrderMirrorPayload;
}

export interface QuoteBatchEntrySummary {
  requestId: string;
  protocol: string;
  batchIndex: number;
  vehicleSummary: string;
  pecaSolicitada: string;
  itemsList: string[];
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
  isBatch?: boolean;
  batchId?: string;
  batchCode?: string;
  batchTotal?: number;
  entries?: Array<{
    requestId: string;
    protocol: string;
    batchIndex?: number;
    vehicleSummary: string;
    itemsSummary: string;
    pecaSolicitada: string;
  }>;
  errorCode?: QuoteSecurityErrorCode;
  retryAfterSeconds?: number;
  errorMessage?: string;
}

export interface CloudPersistenceAdapter {
  persistQuoteTransaction(params: {
    requestId: string;
    idempotencyKey?: string;
    honeypot?: string;
    segmento?: string;
    vehicleDetails?: VehicleIdentification;
    items?: OrderItemPayload[];
    solicitacao: CloudSolicitacaoPayload;
    orderMirror: CloudOrderMirrorPayload;
    vehicles?: CloudVehiclePersistEntry[];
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
  isBatch?: boolean;
  batchId?: string;
  batchCode?: string;
  batchTotal?: number;
  batchEntries?: QuoteBatchEntrySummary[];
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
export interface ServerBackendCloudAdapterOptions extends GatewayFetchOptions {
  hasClientFirestoreConfig?: () => boolean;
  clientFirestorePersist?: typeof persistQuoteViaClientFirestoreBatch;
}

export class ServerBackendCloudAdapter implements CloudPersistenceAdapter {
  private readonly options: ServerBackendCloudAdapterOptions;

  constructor(options: ServerBackendCloudAdapterOptions = {}) {
    this.options = options;
  }

  async persistQuoteTransaction(params: {
    requestId: string;
    idempotencyKey?: string;
    honeypot?: string;
    segmento?: string;
    vehicleDetails?: VehicleIdentification;
    items?: OrderItemPayload[];
    solicitacao: CloudSolicitacaoPayload;
    orderMirror: CloudOrderMirrorPayload;
    vehicles?: CloudVehiclePersistEntry[];
    onlySecondary?: boolean;
    onStageChange?: (stage: QuoteDeliveryStage) => void;
  }): Promise<CloudPersistOutcome> {
    const idempotencyKey =
      params.idempotencyKey || `IDEM-${params.requestId}`.slice(0, 128);
    const isMultiVehicle = Array.isArray(params.vehicles) && params.vehicles.length >= 2;
    const cleanSegmento = sanitizePlainText(
      params.segmento || params.orderMirror.segmento || '',
      120
    );

    const checkClientConfig =
      this.options.hasClientFirestoreConfig ??
      (() => typeof window !== 'undefined' && hasClientFirestoreConfig());

    const persistDirectlyViaClientSdk = async (): Promise<CloudPersistOutcome> => {
      try {
        const sourceEntries: CloudVehiclePersistEntry[] = isMultiVehicle
          ? params.vehicles!
          : [
              {
                vehicleDetails: params.vehicleDetails || {
                  model: params.solicitacao.veiculo.modelo,
                  year: params.solicitacao.veiculo.ano,
                  plate: '',
                  chassis: '',
                },
                items: params.items || [],
                solicitacao: params.solicitacao,
                orderMirror: params.orderMirror,
              },
            ];

        assertValidQuoteSubmissionKeys({
          requestId: params.requestId,
          idempotencyKey,
          cliente: params.solicitacao.cliente,
          honeypot: params.honeypot || '',
          customerCity: params.orderMirror.customerCity,
          ...(cleanSegmento ? { segmento: cleanSegmento } : {}),
          ...(isMultiVehicle
            ? {
                vehicles: sourceEntries.map((entry) => ({
                  veiculo: entry.solicitacao.veiculo,
                  peca_solicitada: entry.solicitacao.peca_solicitada,
                  vehicleFormatted: entry.orderMirror.vehicle,
                  vehicleDetails: entry.vehicleDetails,
                  notes: entry.orderMirror.notes,
                  items: entry.items.map((item) => {
                    const cleanDesc = String(item.description || '').trim();
                    return {
                      sku: item.sku,
                      name: item.name,
                      ...(cleanDesc ? { description: cleanDesc } : {}),
                      ...(item.itemType ? { itemType: item.itemType } : {}),
                      quantity: item.quantity,
                    };
                  }),
                })),
              }
            : {
                veiculo: params.solicitacao.veiculo,
                peca_solicitada: params.solicitacao.peca_solicitada,
                vehicleFormatted: params.orderMirror.vehicle,
                vehicleDetails: params.vehicleDetails,
                notes: params.orderMirror.notes,
                items: (params.items || []).map((item) => {
                  const cleanDesc = String(item.description || '').trim();
                  return {
                    sku: item.sku,
                    name: item.name,
                    ...(cleanDesc ? { description: cleanDesc } : {}),
                    ...(item.itemType ? { itemType: item.itemType } : {}),
                    quantity: item.quantity,
                  };
                }),
              }),
        });

        const clientEntries: ClientQuoteVehicleEntry[] = sourceEntries.map((entry) => {
          const sanitizedLocal = validateAndSanitizeQuoteInput({
            cliente: entry.solicitacao.cliente,
            veiculo: entry.solicitacao.veiculo,
            peca_solicitada: entry.solicitacao.peca_solicitada,
            honeypot: params.honeypot || '',
          });

          const structuredItems = buildStructuredErpQuoteItems(
            entry.items.map((item) => ({
              name: item.name,
              description: item.description,
              itemType: item.itemType,
              quantity: item.quantity,
            })),
            sanitizedLocal.peca_solicitada
          );

          const structuredVehicle = buildStructuredErpVehicle({
            model: entry.vehicleDetails?.model || sanitizedLocal.veiculo.modelo,
            engine: entry.vehicleDetails?.engine,
            year: entry.vehicleDetails?.year || sanitizedLocal.veiculo.ano,
            plate: entry.vehicleDetails?.plate,
            chassis: entry.vehicleDetails?.chassis,
            formattedSummary: entry.orderMirror.vehicle,
          });

          const safeCityState = sanitizePlainText(
            entry.orderMirror.customerCity || 'Atendimento Nacional',
            100
          );
          const entrySegmento = sanitizePlainText(
            entry.orderMirror.segmento || cleanSegmento,
            120
          );
          const itemsSummary = sanitizePlainText(
            structuredItems
              .map(
                (item, idx) =>
                  `${idx + 1}. [${item.sku}] ${item.name}${item.description ? ` — ${item.description}` : ''} (Qtd: ${item.quantity})`
              )
              .join(' | '),
            4000
          );

          return {
            solicitacao: {
              ...sanitizedLocal,
              canonicalStatus: 'novo_pedido' as const,
              origem: 'site_landing',
              origin: 'site_landing' as const,
              version: 1 as const,
              ...(entrySegmento ? { segmento: entrySegmento } : {}),
              cityState: safeCityState.length >= 2 ? safeCityState : 'Atendimento Nacional',
              vehicle: structuredVehicle,
              dados_veiculo: structuredVehicle.summary,
              modelo: structuredVehicle.model,
              ...(structuredVehicle.engine ? { motor: structuredVehicle.engine } : {}),
              ano: structuredVehicle.year,
              ...(structuredVehicle.licensePlate ? { placa: structuredVehicle.licensePlate } : {}),
              ...(structuredVehicle.chassis ? { chassi: structuredVehicle.chassis } : {}),
              items: structuredItems,
              itemsSummary,
              itemsCount: structuredItems.length,
            },
            orderMirror: {
              ...entry.orderMirror,
              status: 'Pendente de Análise' as const,
              canonicalStatus: 'novo_pedido' as const,
              origin: 'site_landing' as const,
              version: 1 as const,
              ...(entrySegmento ? { segmento: entrySegmento } : {}),
              vehicle: structuredVehicle.summary,
              vehicleInfo: structuredVehicle,
              items: structuredItems,
              itemsCount: structuredItems.length,
              itemsSummary,
            },
          };
        });

        params.onStageChange?.('server_received');

        const persistViaClient =
          this.options.clientFirestorePersist ?? persistQuoteViaClientFirestoreBatch;
        const clientSaved = await persistViaClient({
          requestId: params.requestId,
          idempotencyKey,
          protocol: params.orderMirror.protocol,
          solicitacao: clientEntries[0].solicitacao,
          orderMirror: clientEntries[0].orderMirror,
          entries: clientEntries,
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
          ...(clientSaved.isBatch
            ? {
                isBatch: true,
                batchId: clientSaved.batchId,
                batchCode: clientSaved.batchCode,
                batchTotal: clientSaved.batchTotal,
              }
            : {}),
          ...(Array.isArray(clientSaved.entries) ? { entries: clientSaved.entries } : {}),
        };
      } catch (clientErr) {
        if (clientErr instanceof QuoteSecurityError) {
          throw clientErr;
        }
        const parsedDetails = parseClientFirestoreErrorDetails(clientErr);
        return {
          primarySaved: false,
          secondarySaved: false,
          persistedInDatabase: false,
          deliveryStage: parsedDetails.deliveryStage,
          errorCode: parsedDetails.code,
          errorMessage: parsedDetails.message,
        };
      }
    };

    // Browser-first: write directly with Firebase Client SDK (never attempt server Admin SDK in Starter Tier)
    if (checkClientConfig()) {
      return persistDirectlyViaClientSdk();
    }

    try {
      params.onStageChange?.('server_received');

      let confirmed;
      if (isMultiVehicle) {
        const vehiclesPayload: ServerQuoteVehicleSubmissionPayload[] = params.vehicles!.map(
          (entry) => ({
            veiculo: entry.solicitacao.veiculo,
            peca_solicitada: entry.solicitacao.peca_solicitada,
            vehicleFormatted: entry.orderMirror.vehicle,
            vehicleDetails: entry.vehicleDetails,
            notes: entry.orderMirror.notes,
            items: entry.items.map((item) => {
              const cleanDescription = String(item.description || '').trim();
              return {
                sku: item.sku,
                name: item.name,
                ...(cleanDescription ? { description: cleanDescription } : {}),
                ...(item.itemType ? { itemType: item.itemType } : {}),
                quantity: item.quantity,
              };
            }),
          })
        );

        confirmed = await submitQuoteToServerBackend(
          {
            requestId: params.requestId,
            idempotencyKey,
            cliente: params.solicitacao.cliente,
            honeypot: params.honeypot || '',
            customerCity: params.orderMirror.customerCity,
            ...(cleanSegmento ? { segmento: cleanSegmento } : {}),
            vehicles: vehiclesPayload,
          },
          this.options
        );
      } else {
        confirmed = await submitQuoteToServerBackend(
          {
            requestId: params.requestId,
            idempotencyKey,
            cliente: params.solicitacao.cliente,
            veiculo: params.solicitacao.veiculo,
            peca_solicitada: params.solicitacao.peca_solicitada,
            honeypot: params.honeypot || '',
            customerCity: params.orderMirror.customerCity,
            ...(cleanSegmento ? { segmento: cleanSegmento } : {}),
            vehicleFormatted: params.orderMirror.vehicle,
            vehicleDetails: params.vehicleDetails,
            notes: params.orderMirror.notes,
            items: (params.items || []).map((item) => {
              const cleanDescription = String(item.description || '').trim();
              return {
                sku: item.sku,
                name: item.name,
                ...(cleanDescription ? { description: cleanDescription } : {}),
                ...(item.itemType ? { itemType: item.itemType } : {}),
                quantity: item.quantity,
              };
            }),
          },
          this.options
        );
      }

      return {
        primarySaved: true,
        secondarySaved: true,
        persistedInDatabase: confirmed.persisted === true,
        deduplicated: confirmed.deduplicated,
        serverRequestId: confirmed.requestId,
        serverProtocol: confirmed.protocol,
        confirmedAt: confirmed.confirmedAt,
        deliveryStage: 'confirmed_db',
        ...(confirmed.isBatch
          ? {
              isBatch: true,
              batchId: confirmed.batchId,
              batchCode: confirmed.batchCode,
              batchTotal: confirmed.batchTotal,
            }
          : {}),
        ...(Array.isArray(confirmed.entries) ? { entries: confirmed.entries } : {}),
      };
    } catch (err) {
      if (err instanceof QuoteSecurityError) {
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
      if (hasClientFirestoreConfig()) {
        void testClientFirestoreConnection();
      }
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
        .map((item, idx) => {
          const typeTag = item.itemType === 'service' ? '[Serviço] ' : '';
          const descSuffix = item.description ? ` — ${item.description}` : '';
          return `${idx + 1}. [${item.sku}] ${typeTag}${item.name}${descSuffix} (Qtd: ${item.quantity})`;
        })
        .join(' | '),
      4000
    );
    const safeName = sanitizePlainText(order.customer.name || 'Cliente', 120);
    const safePhone = sanitizePlainText(order.customer.phone || '0000000000', 40);
    const safeCity = sanitizePlainText(order.customer.city || 'Atendimento Nacional', 100);
    const safeProtocol = sanitizePlainText(order.protocol || '#PED-0000', 40);

    const cleanSegmento = sanitizePlainText(order.segmento || '', 120);

    return {
      id: order.id,
      protocol: safeProtocol.length >= 4 ? safeProtocol : '#PED-0000',
      status: 'Pendente de Análise',
      canonicalStatus: 'novo_pedido',
      origin: 'site_landing',
      version: 1,
      ...(cleanSegmento ? { segmento: cleanSegmento } : {}),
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

  private normalizeVehicleBundle(bundle: UnifiedQuoteVehicleInput): {
    vehicleInfo: VehicleIdentification;
    items: OrderItemPayload[];
    notes: string;
  } {
    const normalizedItems: OrderItemPayload[] = (bundle.items || [])
      .map((item) => {
        const cleanDesc = String(item.description || '').trim().slice(0, 500);
        const resolvedType: QuoteItemType = item.itemType === 'service' ? 'service' : 'part';
        return {
          id: String(item.id || `item-${generateUid()}`),
          sku: String(item.sku || 'SOB-DEMANDA').trim(),
          name: String(item.name || '').trim().slice(0, 200),
          ...(cleanDesc ? { description: cleanDesc } : {}),
          itemType: resolvedType,
          quantity: clampQuantity(item.quantity),
          manual: item.manual ?? true,
          demo: Boolean(item.demo),
        };
      })
      .filter((item) => item.name.length >= 2);

    const engine = String(bundle.vehicleInfo?.engine || '').trim();
    const vehicleInfo: VehicleIdentification = {
      model: String(bundle.vehicleInfo?.model || '').trim(),
      ...(engine ? { engine } : {}),
      year: String(bundle.vehicleInfo?.year || '').trim(),
      plate: String(bundle.vehicleInfo?.plate || '').trim().toUpperCase(),
      chassis: String(bundle.vehicleInfo?.chassis || '').trim().toUpperCase(),
    };

    return {
      vehicleInfo,
      items: normalizedItems,
      notes: String(bundle.notes || '').trim(),
    };
  }

  /**
   * Centralized, idempotent, server-confirmed quote transaction workflow (single or multi-vehicle).
   * NEVER claims ERP confirmation unless the server backend confirms real database persistence.
   */
  async processQuoteTransaction(
    input: UnifiedQuoteTransactionInput
  ): Promise<QuoteTransactionResult> {
    input.onStageChange?.('processing');

    const rawVehicleBundles: UnifiedQuoteVehicleInput[] =
      Array.isArray(input.vehicles) && input.vehicles.length > 0
        ? input.vehicles
        : [
            {
              vehicleInfo: input.vehicleInfo,
              items: input.items,
              notes: input.notes,
            },
          ];

    const normalizedBundles = rawVehicleBundles.map((bundle) =>
      this.normalizeVehicleBundle(bundle)
    );
    const primaryBundle = normalizedBundles[0];
    const isMultiVehicle = normalizedBundles.length >= 2;

    const utcDay = new Date().toISOString().slice(0, 10);
    const baseFingerprint = isMultiVehicle
      ? computeBatchQuoteFingerprint({
          customerName: input.customer?.name || '',
          phone: input.customer?.phone || '',
          city: input.customer?.city || 'Atendimento Nacional',
          vehicles: normalizedBundles,
        })
      : computeQuoteFingerprint({
          customerName: input.customer?.name || '',
          phone: input.customer?.phone || '',
          city: input.customer?.city || 'Atendimento Nacional',
          vehicleInfo: primaryBundle.vehicleInfo,
          items: primaryBundle.items,
          notes: primaryBundle.notes,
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
      normalizedBundles,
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
    normalizedBundles: Array<{
      vehicleInfo: VehicleIdentification;
      items: OrderItemPayload[];
      notes: string;
    }>,
    idempotencyKey: string
  ): Promise<QuoteTransactionResult> {
    const isMultiVehicle = normalizedBundles.length >= 2;
    const customerCity = String(input.customer?.city || '').trim() || 'Atendimento Nacional';

    // 1. Validate all vehicles before creating any local draft record
    const validatedBundles: Array<{
      verified: SanitizedQuotePayload;
      vehicleInfo: VehicleIdentification;
      formattedVehicle: string;
      items: OrderItemPayload[];
      notes: string;
      pecaSolicitada: string;
    }> = [];

    for (const bundle of normalizedBundles) {
      const pecaSolicitada = buildCanonicalPecaSolicitada({
        items: bundle.items,
        vehicleInfo: bundle.vehicleInfo,
        city: input.customer?.city,
        extraNotes: bundle.notes,
      });

      const rawSubmission: RawQuoteSubmissionInput = {
        cliente: {
          nome: String(input.customer?.name || '').trim(),
          telefone: String(input.customer?.phone || '').trim(),
        },
        veiculo: {
          modelo: bundle.vehicleInfo.model,
          ano: bundle.vehicleInfo.year,
        },
        peca_solicitada: pecaSolicitada,
        honeypot: input.honeypot || '',
      };

      let verified: SanitizedQuotePayload;
      try {
        verified = this.gatewayValidator
          ? await this.gatewayValidator(rawSubmission)
          : validateAndSanitizeQuoteInput(rawSubmission);
      } catch (err) {
        input.onStageChange?.('failed');
        throw err;
      }

      const cleanVehicleInfo: VehicleIdentification = {
        ...bundle.vehicleInfo,
        model: verified.veiculo.modelo,
        year: verified.veiculo.ano,
      };
      const formattedVehicle = formatVehicleIdentification(cleanVehicleInfo);

      validatedBundles.push({
        verified,
        vehicleInfo: cleanVehicleInfo,
        formattedVehicle,
        items: bundle.items,
        notes: bundle.notes,
        pecaSolicitada: verified.peca_solicitada,
      });
    }

    const primary = validatedBundles[0];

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

    const cleanSegmento = sanitizePlainText(input.segmento || '', 120);

    const perVehicleDraftOrders = validatedBundles.map((bundle, idx) => {
      const entryId = isMultiVehicle ? `${localRequestId}-V${idx + 1}` : localRequestId;
      return createOrderRecord(
        {
          customer: {
            name: bundle.verified.cliente.nome,
            phone: bundle.verified.cliente.telefone,
            city: customerCity,
          },
          vehicle: bundle.formattedVehicle,
          notes: bundle.pecaSolicitada,
          rawNotes: bundle.notes,
          vehicleDetails: bundle.vehicleInfo,
          pecaSolicitada: bundle.pecaSolicitada,
          ...(cleanSegmento ? { segmento: cleanSegmento } : {}),
          idempotencyKey,
          items:
            bundle.items.length > 0
              ? bundle.items
              : [
                  {
                    id: `ondemand-${entryId}`,
                    sku: 'SOB-DEMANDA',
                    name: bundle.pecaSolicitada.slice(0, 200),
                    itemType: 'part' as const,
                    quantity: 1,
                    manual: true,
                    demo: false,
                  },
                ],
        },
        entryId,
        createdAtIso,
        true
      );
    });

    const combinedItemsForSummary: OrderItemPayload[] = isMultiVehicle
      ? validatedBundles.flatMap((bundle, idx) =>
          bundle.items.map((item) => ({
            ...item,
            name: `[V${idx + 1}: ${bundle.vehicleInfo.model}] ${item.name}`.slice(0, 200),
          }))
        )
      : perVehicleDraftOrders[0].items;

    const draftOrder: OrderRecord = isMultiVehicle
      ? createOrderRecord(
          {
            customer: {
              name: primary.verified.cliente.nome,
              phone: primary.verified.cliente.telefone,
              city: customerCity,
            },
            vehicle: `${validatedBundles.length} veículos (${validatedBundles
              .map((b) => b.vehicleInfo.model)
              .join(', ')})`.slice(0, 240),
            notes: validatedBundles
              .map((b, idx) => `V${idx + 1} (${b.formattedVehicle}): ${b.pecaSolicitada}`)
              .join(' || ')
              .slice(0, 4000),
            rawNotes: primary.notes,
            vehicleDetails: primary.vehicleInfo,
            pecaSolicitada: validatedBundles
              .map((b, idx) => `V${idx + 1}: ${b.pecaSolicitada}`)
              .join(' | ')
              .slice(0, 4000),
            ...(cleanSegmento ? { segmento: cleanSegmento } : {}),
            idempotencyKey,
            items: combinedItemsForSummary,
          },
          localRequestId,
          createdAtIso,
          true
        )
      : perVehicleDraftOrders[0];

    if (isMultiVehicle) {
      draftOrder.isBatch = true;
      draftOrder.batchTotal = validatedBundles.length;
      draftOrder.batchVehicles = validatedBundles.map((bundle, idx) => ({
        vehicleInfo: bundle.vehicleInfo,
        items: perVehicleDraftOrders[idx].items,
        notes: bundle.notes,
      }));
    }

    draftOrder.cloudState = 'processing';
    draftOrder.deliveryStage = 'processing';
    draftOrder.persistedInDatabase = false;

    this.upsertLocalOrder(draftOrder);

    // 4. Execute authoritative backend persistence
    const cloudVehicleEntries: CloudVehiclePersistEntry[] = validatedBundles.map((bundle, idx) => {
      const entryOrder = perVehicleDraftOrders[idx];
      return {
        vehicleDetails: bundle.vehicleInfo,
        items: entryOrder.items,
        solicitacao: {
          cliente: bundle.verified.cliente,
          veiculo: bundle.verified.veiculo,
          peca_solicitada: bundle.pecaSolicitada,
          status: 'pendente' as const,
        },
        orderMirror: this.buildMirrorPayload(entryOrder),
      };
    });

    let cloudOutcome: CloudPersistOutcome;
    try {
      cloudOutcome = await this.cloudAdapter.persistQuoteTransaction({
        requestId: localRequestId,
        idempotencyKey,
        honeypot: input.honeypot || '',
        ...(cleanSegmento ? { segmento: cleanSegmento } : {}),
        vehicleDetails: primary.vehicleInfo,
        items: perVehicleDraftOrders[0].items,
        solicitacao: cloudVehicleEntries[0].solicitacao,
        orderMirror: cloudVehicleEntries[0].orderMirror,
        ...(isMultiVehicle ? { vehicles: cloudVehicleEntries } : {}),
        onlySecondary: wasAlreadyPartial,
        onStageChange: input.onStageChange,
      });
    } catch (err) {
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

    const batchEntries: QuoteBatchEntrySummary[] | undefined = isMultiVehicle
      ? validatedBundles.map((bundle, idx) => {
          const serverEntry = cloudOutcome.entries?.[idx];
          const entryProtocol =
            serverEntry?.protocol ||
            (isConfirmedInDb ? `${authoritativeProtocol}-V${idx + 1}` : '');
          const entryRequestId =
            serverEntry?.requestId || `${authoritativeId}-V${idx + 1}`;
          const itemsList = perVehicleDraftOrders[idx].items.map((item) => {
            const prefix = item.itemType === 'service' ? '[Serviço] ' : '';
            const desc = item.description ? ` — ${item.description}` : '';
            return `${prefix}${item.name}${desc} (Qtd: ${item.quantity})`;
          });
          return {
            requestId: entryRequestId,
            protocol: entryProtocol,
            batchIndex: idx + 1,
            vehicleSummary: bundle.formattedVehicle,
            pecaSolicitada: bundle.pecaSolicitada,
            itemsList,
          };
        })
      : undefined;

    const resolvedBatchId = isMultiVehicle
      ? cloudOutcome.batchId || (isConfirmedInDb ? authoritativeId : undefined)
      : undefined;
    const resolvedBatchCode = isMultiVehicle
      ? cloudOutcome.batchCode || authoritativeProtocol
      : undefined;
    const resolvedBatchTotal = isMultiVehicle ? validatedBundles.length : undefined;

    const updatedOrder: OrderRecord = {
      ...draftOrder,
      id: authoritativeId,
      protocol: authoritativeProtocol,
      version: 1,
      ...(isMultiVehicle ? { isBatch: true } : {}),
      ...(resolvedBatchId ? { batchId: resolvedBatchId } : {}),
      ...(resolvedBatchCode ? { batchCode: resolvedBatchCode } : {}),
      ...(resolvedBatchTotal ? { batchTotal: resolvedBatchTotal } : {}),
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

    const followUpWhatsappUrl = isMultiVehicle && batchEntries
      ? buildMultiVehicleFollowUpWhatsAppUrl({
          batchCode: resolvedBatchCode || updatedOrder.protocol,
          isConfirmed: isConfirmedInDb,
          nome: updatedOrder.customer.name,
          telefone: updatedOrder.customer.phone,
          cidade: updatedOrder.customer.city,
          vehicles: batchEntries.map((entry) => ({
            protocol: entry.protocol,
            veiculo: entry.vehicleSummary,
            pecasLista: entry.itemsList,
          })),
        })
      : buildFollowUpWhatsAppUrl({
          protocol: getDisplayProtocol(updatedOrder.protocol, isConfirmedInDb),
          nome: updatedOrder.customer.name,
          telefone: updatedOrder.customer.phone,
          veiculo:
            updatedOrder.vehicle ||
            `${primary.verified.veiculo.modelo} (${primary.verified.veiculo.ano})`,
          peca: primary.pecaSolicitada,
          pecasLista: updatedOrder.items.map((item) => {
            const prefix = item.itemType === 'service' ? '[Serviço] ' : '';
            const desc = item.description ? ` — ${item.description}` : '';
            return `${prefix}${item.name}${desc} (Qtd: ${item.quantity})`;
          }),
        });

    this.announce('order:updated', {
      key: this.ordersKey,
      orderId: updatedOrder.id,
      protocol: updatedOrder.protocol,
      syncState: finalSyncState,
      deliveryStage: finalStage,
      persistedInDatabase: isConfirmedInDb,
      ...(isMultiVehicle ? { isBatch: true, batchTotal: resolvedBatchTotal } : {}),
    });

    return {
      requestId: updatedOrder.id,
      protocol: updatedOrder.protocol,
      syncState: finalSyncState,
      deliveryStage: finalStage,
      persistedInDatabase: isConfirmedInDb,
      confirmedAt: updatedOrder.confirmedAt,
      order: updatedOrder,
      pecaSolicitada: updatedOrder.pecaSolicitada || primary.pecaSolicitada,
      followUpWhatsappUrl,
      deduplicated: Boolean(cloudOutcome.deduplicated),
      ...(isMultiVehicle
        ? {
            isBatch: true,
            batchId: resolvedBatchId,
            batchCode: resolvedBatchCode,
            batchTotal: resolvedBatchTotal,
            batchEntries,
          }
        : {}),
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
    onStageChange?: (stage: QuoteDeliveryStage) => void,
    fallbackOrder?: OrderRecord
  ): Promise<QuoteTransactionResult> {
    const existing = this.getOrders().find((o) => o.id === requestId) || fallbackOrder;
    if (!existing) {
      onStageChange?.('failed');
      const fallbackDraft = createOrderRecord(
        {
          customer: {
            name: 'Cliente',
            phone: 'Não informado',
            city: 'Atendimento Nacional',
          },
          vehicle: 'Veículo não localizado no armazenamento local',
          notes: 'Solicitação não localizada para reenvio automático.',
          items: [
            {
              id: `retry-missing-${requestId}`,
              sku: 'SOB-DEMANDA',
              name: 'Cotação Sob Demanda',
              quantity: 1,
              manual: true,
              demo: false,
            },
          ],
        },
        requestId || `COT-${generateUid()}`,
        new Date().toISOString(),
        true
      );
      fallbackDraft.cloudState = 'failed';
      fallbackDraft.deliveryStage = 'failed';
      fallbackDraft.persistedInDatabase = false;
      fallbackDraft.lastSyncError =
        'Solicitação não encontrada no navegador. Confira os dados e tente enviar novamente ou use o WhatsApp.';

      return {
        requestId: fallbackDraft.id,
        protocol: 'Aguardando código',
        syncState: 'failed',
        deliveryStage: 'failed',
        persistedInDatabase: false,
        order: fallbackDraft,
        pecaSolicitada: fallbackDraft.notes,
        followUpWhatsappUrl: buildFollowUpWhatsAppUrl({
          protocol: 'Aguardando código',
          nome: 'Cliente',
          telefone: 'Não informado',
          veiculo: fallbackDraft.vehicle,
          peca: fallbackDraft.notes,
        }),
        deduplicated: false,
        errorCode: 'DATABASE_UNAVAILABLE',
        errorMessage: fallbackDraft.lastSyncError,
      };
    }

    const isMultiVehicleOrder =
      Boolean(existing.batchVehicles && existing.batchVehicles.length >= 2) ||
      Boolean(existing.batchTotal && existing.batchTotal >= 2);

    if (
      (existing.cloudState === 'synced' || existing.cloudState === 'confirmed_db') &&
      existing.persistedInDatabase !== false
    ) {
      const pecasListaVertical = existing.items.map((item) => {
        const prefix = item.itemType === 'service' ? '[Serviço] ' : '';
        const desc = item.description ? ` — ${item.description}` : '';
        return `${prefix}${item.name}${desc} (Qtd: ${item.quantity})`;
      });
      onStageChange?.('confirmed_db');
      const batchEntries: QuoteBatchEntrySummary[] | undefined =
        existing.batchVehicles && existing.batchVehicles.length >= 2
          ? existing.batchVehicles.map((v, idx) => {
              const itemsList = v.items.map((item) => {
                const prefix = item.itemType === 'service' ? '[Serviço] ' : '';
                const desc = item.description ? ` — ${item.description}` : '';
                return `${prefix}${item.name}${desc} (Qtd: ${item.quantity})`;
              });
              return {
                requestId: `${existing.id}-V${idx + 1}`,
                protocol: `${existing.protocol}-V${idx + 1}`,
                batchIndex: idx + 1,
                vehicleSummary: formatVehicleIdentification(v.vehicleInfo),
                pecaSolicitada: itemsList.join(' | '),
                itemsList,
              };
            })
          : undefined;
      return {
        requestId: existing.id,
        protocol: existing.protocol,
        syncState: 'synced',
        deliveryStage: 'confirmed_db',
        persistedInDatabase: true,
        confirmedAt: existing.confirmedAt,
        order: existing,
        pecaSolicitada: existing.pecaSolicitada || existing.notes,
        followUpWhatsappUrl:
          isMultiVehicleOrder && batchEntries
            ? buildMultiVehicleFollowUpWhatsAppUrl({
                batchCode: existing.batchCode || existing.protocol,
                isConfirmed: true,
                nome: existing.customer.name,
                telefone: existing.customer.phone,
                cidade: existing.customer.city,
                vehicles: batchEntries.map((entry) => ({
                  protocol: entry.protocol,
                  veiculo: entry.vehicleSummary,
                  pecasLista: entry.itemsList,
                })),
              })
            : buildFollowUpWhatsAppUrl({
                protocol: existing.protocol,
                nome: existing.customer.name,
                telefone: existing.customer.phone,
                veiculo: existing.vehicle,
                peca: existing.pecaSolicitada || existing.notes,
                pecasLista: pecasListaVertical,
              }),
        deduplicated: true,
        ...(isMultiVehicleOrder
          ? {
              isBatch: true,
              batchId: existing.batchId || existing.id,
              batchCode: existing.batchCode || existing.protocol,
              batchTotal: existing.batchTotal || batchEntries?.length,
              batchEntries,
            }
          : {}),
      };
    }

    const vehicleDetails: VehicleIdentification = existing.vehicleDetails || {
      model: existing.vehicle.replace(/^Modelo:\s*/i, '').split('|')[0]?.trim() || 'Veículo',
      year:
        existing.vehicle.match(/Ano:\s*([^|]+)/i)?.[1]?.trim() || 'Não informado',
      plate: existing.vehicle.match(/Placa:\s*([^|]+)/i)?.[1]?.trim() || '',
      chassis: existing.vehicle.match(/Chassi:\s*([^|]+)/i)?.[1]?.trim() || '',
    };

    try {
      return await this.processQuoteTransaction({
        requestId: existing.id,
        customer: existing.customer,
        vehicleInfo: vehicleDetails,
        items: existing.items,
        segmento: existing.segmento,
        notes: existing.rawNotes !== undefined ? existing.rawNotes : '',
        ...(existing.batchVehicles && existing.batchVehicles.length >= 2
          ? { vehicles: existing.batchVehicles }
          : {}),
        onStageChange,
      });
    } catch (err) {
      onStageChange?.('failed');
      const errMsg =
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir o reenvio agora. Envie direto pelo WhatsApp.';
      const failedOrder: OrderRecord = {
        ...existing,
        cloudState: 'failed',
        deliveryStage: 'failed',
        persistedInDatabase: false,
        updatedAt: new Date().toISOString(),
        lastSyncError: errMsg,
      };
      this.upsertLocalOrder(failedOrder, existing.id);
      return {
        requestId: failedOrder.id,
        protocol: getDisplayProtocol(failedOrder.protocol, false),
        syncState: 'failed',
        deliveryStage: 'failed',
        persistedInDatabase: false,
        order: failedOrder,
        pecaSolicitada: failedOrder.pecaSolicitada || failedOrder.notes,
        followUpWhatsappUrl: buildFollowUpWhatsAppUrl({
          protocol: getDisplayProtocol(failedOrder.protocol, false),
          nome: failedOrder.customer.name,
          telefone: failedOrder.customer.phone,
          veiculo: failedOrder.vehicle,
          peca: failedOrder.pecaSolicitada || failedOrder.notes,
        }),
        deduplicated: false,
        errorCode:
          err instanceof QuoteSecurityError ? err.code : 'DATABASE_UNAVAILABLE',
        retryAfterSeconds:
          err instanceof QuoteSecurityError ? err.retryAfterSeconds : undefined,
        errorMessage: errMsg,
      };
    }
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
