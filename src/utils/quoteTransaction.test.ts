import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDERS_DB_KEY,
  PENDING_PROTOCOL_LABEL,
  WHATSAPP_NUMBER,
  buildProtocolFromId,
  buildStructuredErpQuoteItems,
  buildStructuredErpVehicle,
  getDisplayProtocol,
} from './catalogLogic';
import {
  CloudOrderMirrorPayload,
  CloudPersistOutcome,
  CloudPersistenceAdapter,
  CloudSolicitacaoPayload,
  DataSyncService,
  StorageAdapter,
  UnifiedQuoteTransactionInput,
} from './dataSync';
import { createOrderPdfPayload } from './pdfExport';
import { QuoteSecurityError, validateAndSanitizeQuoteInput } from './quoteSecurity';

class InMemoryStorage implements StorageAdapter {
  readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

class MockCloudAdapter implements CloudPersistenceAdapter {
  callCount = 0;
  mode: 'success' | 'network_fail' | 'partial_fail' = 'success';
  delayMs = 0;

  readonly solicitacoesDb = new Map<string, CloudSolicitacaoPayload>();
  readonly ordersDb = new Map<string, CloudOrderMirrorPayload>();
  readonly recordedCalls: Array<{
    requestId: string;
    onlySecondary?: boolean;
  }> = [];

  async persistQuoteTransaction(params: {
    requestId: string;
    solicitacao: CloudSolicitacaoPayload;
    orderMirror: CloudOrderMirrorPayload;
    onlySecondary?: boolean;
  }): Promise<CloudPersistOutcome> {
    this.callCount += 1;
    this.recordedCalls.push({
      requestId: params.requestId,
      onlySecondary: params.onlySecondary,
    });

    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }

    if (this.mode === 'network_fail') {
      return {
        primarySaved: false,
        secondarySaved: false,
        errorMessage: 'Simulated network timeout (offline)',
      };
    }

    if (this.mode === 'partial_fail') {
      this.solicitacoesDb.set(params.requestId, params.solicitacao);
      return {
        primarySaved: true,
        secondarySaved: false,
        errorMessage: 'Simulated secondary collection write failure',
      };
    }

    if (!params.onlySecondary) {
      this.solicitacoesDb.set(params.requestId, params.solicitacao);
    }
    this.ordersDb.set(params.requestId, params.orderMirror);
    return {
      primarySaved: true,
      secondarySaved: true,
    };
  }
}

function createServiceFixture(opts?: {
  mode?: 'success' | 'network_fail' | 'partial_fail';
  delayMs?: number;
  storage?: InMemoryStorage;
}) {
  const storage = opts?.storage || new InMemoryStorage();
  const cloud = new MockCloudAdapter();
  cloud.mode = opts?.mode || 'success';
  cloud.delayMs = opts?.delayMs || 0;

  const service = new DataSyncService({
    storage,
    cloudAdapter: cloud,
    gatewayValidator: async (raw) => validateAndSanitizeQuoteInput(raw),
    dedupeWindowMs: 60_000,
  });

  return { service, storage, cloud };
}

const SAMPLE_VALID_INPUT: UnifiedQuoteTransactionInput = {
  customer: {
    name: 'Transportadora Ideal Fictícia LTDA',
    phone: '(71) 98888-7777',
    city: 'Feira de Santana / BA',
  },
  vehicleInfo: {
    model: 'Scania R450 Motor DC13 13L',
    year: '2022/2023',
    plate: 'ABC1D23',
    chassis: '9BSR4X20001234567',
  },
  items: [
    {
      sku: 'SOB-DEMANDA',
      name: 'Mangueira Hidráulica Alta Pressão 2SN 1/2 pol',
      quantity: 3,
      manual: true,
    },
    {
      sku: 'SOB-DEMANDA',
      name: 'Válvula Pneumática Pedal de Freio',
      quantity: 2,
      manual: true,
    },
  ],
};

test('1. Pedido válido: persiste atomicamente em solicitacoes_orcamento e orders com o mesmo ID e protocolo', async () => {
  const { service, cloud } = createServiceFixture({ mode: 'success' });

  const result = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);

  assert.equal(result.syncState, 'synced');
  assert.equal(result.deduplicated, false);
  assert.equal(cloud.callCount, 1);

  // Both collections must contain the exact same requestId
  const savedPrimary = cloud.solicitacoesDb.get(result.requestId);
  const savedMirror = cloud.ordersDb.get(result.requestId);
  assert.ok(savedPrimary, 'Primary solicitacoes_orcamento record must exist');
  assert.ok(savedMirror, 'Secondary orders mirror record must exist');

  assert.equal(savedMirror.id, result.requestId);
  assert.equal(savedMirror.protocol, result.protocol);
  assert.equal(savedPrimary.cliente.nome, 'Transportadora Ideal Fictícia LTDA');
  assert.equal(savedPrimary.veiculo.modelo, 'Scania R450 Motor DC13 13L');
  assert.equal(savedPrimary.veiculo.ano, '2022/2023');
  assert.match(savedPrimary.peca_solicitada, /Mangueira Hidráulica Alta Pressão 2SN 1\/2 pol \(Qtd: 3\)/);
  assert.match(savedPrimary.peca_solicitada, /Válvula Pneumática Pedal de Freio \(Qtd: 2\)/);
});

test('2. Campos inválidos: rejeita entradas inválidas antes de tocar no banco ou criar registro local', async () => {
  const { service, cloud } = createServiceFixture({ mode: 'success' });

  // Invalid phone
  await assert.rejects(
    () =>
      service.processQuoteTransaction({
        ...SAMPLE_VALID_INPUT,
        customer: { name: 'Cliente Teste', phone: '123' },
      }),
    (err: unknown) =>
      err instanceof QuoteSecurityError && err.code === 'INVALID_CUSTOMER_PHONE'
  );

  // Missing vehicle year
  await assert.rejects(
    () =>
      service.processQuoteTransaction({
        ...SAMPLE_VALID_INPUT,
        vehicleInfo: { ...SAMPLE_VALID_INPUT.vehicleInfo, year: '' },
      }),
    (err: unknown) =>
      err instanceof QuoteSecurityError && err.code === 'INVALID_VEHICLE_YEAR'
  );

  assert.equal(cloud.callCount, 0);
  assert.equal(service.getOrders().length, 0);
});

test('3. Duplo clique: submissões concorrentes ou repetidas geram apenas 1 gravação e retornam o mesmo ID e protocolo', async () => {
  const { service, cloud } = createServiceFixture({
    mode: 'success',
    delayMs: 30,
  });

  // Simulate rapid double-click firing two concurrent calls
  const [first, second] = await Promise.all([
    service.processQuoteTransaction(SAMPLE_VALID_INPUT),
    service.processQuoteTransaction(SAMPLE_VALID_INPUT),
  ]);

  assert.equal(cloud.callCount, 1, 'Cloud adapter must only be called once');
  assert.equal(first.requestId, second.requestId);
  assert.equal(first.protocol, second.protocol);
  assert.equal(second.deduplicated, true);

  // Immediate third click after completion within deduplication window
  const third = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);
  assert.equal(cloud.callCount, 1, 'Repeated click must be deduplicated');
  assert.equal(third.requestId, first.requestId);
  assert.equal(third.protocol, first.protocol);
  assert.equal(third.deduplicated, true);
  assert.equal(service.getOrders().length, 1);
});

test('4. Falha de rede: preserva pedido localmente com estado local_pending e não mente sobre sincronização', async () => {
  const { service, cloud } = createServiceFixture({ mode: 'network_fail' });

  const result = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);

  assert.equal(result.syncState, 'local_pending');
  assert.equal(result.order.cloudState, 'local_pending');
  assert.equal(cloud.solicitacoesDb.size, 0);
  assert.equal(cloud.ordersDb.size, 0);

  // Local storage has the saved pending order ready for recovery
  const pending = service.getPendingOrders();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, result.requestId);
  assert.equal(pending[0].protocol, result.protocol);
  assert.equal(pending[0].items.length, 2);
});

test('5. Gravação parcialmente concluída: marca explicitamente como partial_sync (nunca synced)', async () => {
  const { service, cloud } = createServiceFixture({ mode: 'partial_fail' });

  const result = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);

  assert.equal(result.syncState, 'partial_sync');
  assert.equal(result.order.cloudState, 'partial_sync');
  assert.equal(cloud.solicitacoesDb.has(result.requestId), true);
  assert.equal(cloud.ordersDb.has(result.requestId), false);
});

test('6. Reenvio de solicitação: reutiliza o mesmo requestId e protocolo ao reenviar local_pending ou partial_sync', async () => {
  // 6a. Retry from partial_sync only writes the missing secondary collection
  const { service, cloud } = createServiceFixture({ mode: 'partial_fail' });
  const initialPartial = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);
  assert.equal(initialPartial.syncState, 'partial_sync');

  // Restore network and retry
  cloud.mode = 'success';
  const retried = await service.retryPendingQuote(initialPartial.requestId);

  assert.equal(retried.syncState, 'synced');
  assert.equal(retried.requestId, initialPartial.requestId);
  assert.equal(retried.protocol, initialPartial.protocol);
  assert.equal(cloud.recordedCalls[1].onlySecondary, true);
  assert.equal(cloud.ordersDb.has(initialPartial.requestId), true);
  assert.equal(service.getPendingOrders().length, 0);
});

test('7. Persistência local: recupera-se automaticamente de JSON corrompido sem quebrar novas gravações', async () => {
  const storage = new InMemoryStorage();
  storage.setItem(ORDERS_DB_KEY, '{corrupted-json-payload');

  const { service } = createServiceFixture({ mode: 'success', storage });

  // Corrupted JSON self-heals to empty array
  assert.deepEqual(service.getOrders(), []);

  // Subsequent transaction writes cleanly
  const res = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);
  assert.equal(res.syncState, 'synced');
  assert.equal(service.getOrders().length, 1);
  assert.equal(service.getOrders()[0].id, res.requestId);
});

test('8. Recuperação após falha: nova instância do serviço restaura pedido local_pending e conclui envio quando a rede volta', async () => {
  const sharedStorage = new InMemoryStorage();

  // First session offline
  const session1 = createServiceFixture({
    mode: 'network_fail',
    storage: sharedStorage,
  });
  const failedAttempt = await session1.service.processQuoteTransaction(SAMPLE_VALID_INPUT);
  assert.equal(failedAttempt.syncState, 'local_pending');

  // Second session (page reload) with network restored
  const session2 = createServiceFixture({
    mode: 'success',
    storage: sharedStorage,
  });
  const pendingOnBoot = session2.service.getPendingOrders();
  assert.equal(pendingOnBoot.length, 1);
  assert.equal(pendingOnBoot[0].id, failedAttempt.requestId);
  assert.equal(pendingOnBoot[0].protocol, failedAttempt.protocol);

  const recovered = await session2.service.retryPendingQuote(pendingOnBoot[0].id);
  assert.equal(recovered.syncState, 'synced');
  assert.equal(recovered.requestId, failedAttempt.requestId);
  assert.equal(recovered.protocol, failedAttempt.protocol);
  assert.equal(session2.service.getPendingOrders().length, 0);
});

test('9. Geração de protocolo e isolamento de PDF: protocolo determinístico e status real no PDF', async () => {
  const { service } = createServiceFixture({ mode: 'network_fail' });
  const pendingResult = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);

  const expectedProtocol = buildProtocolFromId(
    pendingResult.requestId,
    pendingResult.order.createdAt
  );
  assert.equal(pendingResult.protocol, expectedProtocol);

  const pdfPendingPayload = createOrderPdfPayload(pendingResult.order);
  assert.equal(pdfPendingPayload.protocol, expectedProtocol);
  assert.equal(pdfPendingPayload.syncState, 'local_pending');
  assert.equal(pdfPendingPayload.items.length, 2);
  assert.equal(pdfPendingPayload.items[0].quantity, 3);
  assert.equal(pdfPendingPayload.items[1].quantity, 2);
});

test('10. Abertura do WhatsApp com dados corretos: preserva nome, telefone, veículo/motor, ano, placa, chassi e quantidades', async () => {
  const { service } = createServiceFixture({ mode: 'success' });
  const result = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);

  assert.ok(
    result.followUpWhatsappUrl.startsWith(`https://wa.me/${WHATSAPP_NUMBER}?text=`)
  );

  const encoded = result.followUpWhatsappUrl.split('?text=')[1];
  const decoded = decodeURIComponent(encoded);

  assert.match(decoded, new RegExp(result.protocol));
  assert.match(decoded, /Transportadora Ideal Fictícia LTDA/);
  assert.match(decoded, /\(71\) 98888-7777/);
  assert.match(decoded, /Scania R450 Motor DC13 13L/);
  assert.match(decoded, /Ano 2022\/2023/);
  assert.match(decoded, /Placa ABC1D23/);
  assert.match(decoded, /Chassi 9BSR4X20001234567/);
  assert.match(decoded, /• 1\. Mangueira Hidráulica Alta Pressão 2SN 1\/2 pol \(Qtd: 3\)/);
  assert.match(decoded, /• 2\. Válvula Pneumática Pedal de Freio \(Qtd: 2\)/);
});

test('11. Fallback offline exibe "Aguardando código" no WhatsApp e construtores ERP geram itens PC-AV/SVR-AV e veículo estruturado', async () => {
  const { service } = createServiceFixture({ mode: 'network_fail' });
  const pendingResult = await service.processQuoteTransaction(SAMPLE_VALID_INPUT);

  assert.equal(pendingResult.persistedInDatabase, false);
  const decodedPendingWa = decodeURIComponent(pendingResult.followUpWhatsappUrl.split('?text=')[1]);
  assert.match(decodedPendingWa, new RegExp(PENDING_PROTOCOL_LABEL));
  assert.ok(!decodedPendingWa.includes('#PED-2026-'));
  assert.equal(getDisplayProtocol(pendingResult.protocol, false), 'Aguardando código');
  assert.equal(getDisplayProtocol('#COT-0001', true), '#COT-0001');

  const erpItems = buildStructuredErpQuoteItems(
    [
      { name: 'Bomba de Óleo', description: 'Ref OEM 123', itemType: 'part', quantity: 2 },
      { name: 'Prensagem Mangueira 2SN', itemType: 'service', quantity: 1 },
    ],
    'Fallback'
  );
  assert.deepEqual(erpItems, [
    {
      lineId: 'line-1',
      itemType: 'part',
      sku: 'PC-AV-01',
      name: 'Bomba de Óleo',
      description: 'Ref OEM 123',
      quantity: 2,
      unitPrice: 0,
      madeToOrder: false,
    },
    {
      lineId: 'line-2',
      itemType: 'service',
      sku: 'SVR-AV-01',
      name: 'Prensagem Mangueira 2SN',
      quantity: 1,
      unitPrice: 0,
      madeToOrder: true,
    },
  ]);

  const erpVehicle = buildStructuredErpVehicle({
    model: 'Hilux 2.8',
    year: '2022',
    plate: 'abc1d23',
    chassis: '9bs123456',
  });
  assert.equal(erpVehicle.model, 'Hilux 2.8');
  assert.equal(erpVehicle.year, '2022');
  assert.equal(erpVehicle.licensePlate, 'ABC1D23');
  assert.equal(erpVehicle.chassis, '9BS123456');
  assert.match(erpVehicle.summary, /Hilux 2\.8/);
});

