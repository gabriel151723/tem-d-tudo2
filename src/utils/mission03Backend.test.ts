import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createQuoteSecurityApp } from '../../server';
import {
  QuoteBackendError,
  resolveServerFirebaseConfig,
} from '../../server/firebaseAdmin';
import {
  InMemoryTestQuoteRepository,
  extractTrustedClientIp,
} from '../../server/quoteBackend';
import {
  DataSyncService,
  ServerBackendCloudAdapter,
  type StorageAdapter,
} from './dataSync';
import {
  QuoteSecurityError,
  assertValidQuoteSubmissionKeys,
  evaluateFirestoreSecurityRule,
  isForbiddenSensitiveKey,
  makeRuleTimestamp,
  submitQuoteToServerBackend,
  validateAndSanitizeQuoteInput,
  verifyPublicQuoteViaGateway,
} from './quoteSecurity';
import type { QuoteDeliveryStage } from './catalogLogic';

class MemoryStorage implements StorageAdapter {
  private readonly map = new Map<string, string>();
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

async function startIsolatedServer(deps: Parameters<typeof createQuoteSecurityApp>[0]) {
  const app = createQuoteSecurityApp(deps);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

describe('MISSÃO 03/08 — Recuperação do Fluxo de Orçamentos e Segurança do Backend (10 Cenários Obrigatórios em Ambiente Isolado)', () => {
  it('1. Firebase configurado corretamente no servidor (banco Firestore nomeado e /api/health ativo)', async () => {
    const serverConfig = resolveServerFirebaseConfig(
      {
        VERCEL: '1',
        FIREBASE_PROJECT_ID: 'erp-tem-d-tudo',
        FIREBASE_DATABASE_ID: 'erp-named-db',
        FIREBASE_CLIENT_EMAIL: 'quote-writer@erp-tem-d-tudo.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nTEST_KEY\\n-----END PRIVATE KEY-----\\n',
      },
      { allowLocalAppletFallback: false }
    );

    assert.equal(serverConfig.isConfigured, true);
    assert.equal(serverConfig.projectId, 'erp-tem-d-tudo');
    assert.equal(serverConfig.databaseId, 'erp-named-db');
    assert.equal(serverConfig.credentialSource, 'client_email_private_key');
    assert.deepEqual(serverConfig.missingKeys, []);

    const repo = new InMemoryTestQuoteRepository();
    const srv = await startIsolatedServer({ repository: repo });
    try {
      const res = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        status: string;
        firebaseConfigured: boolean;
        databaseMode: string;
        persistenceBackend: string;
      };
      assert.equal(body.status, 'ok');
      assert.equal(body.firebaseConfigured, true);
      assert.equal(body.databaseMode, 'named');
      assert.equal(body.persistenceBackend, 'firestore-admin');
    } finally {
      await srv.close();
    }

    // Verify vercel.json exposes api/**/*.ts functions and does not hijack /api/* with SPA fallback
    const vercelConfig = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf-8')
    ) as { rewrites?: Array<{ source: string; destination: string }> };
    assert.ok(
      vercelConfig.rewrites?.some((r) => r.source.includes('/api/')),
      'vercel.json deve preservar rotas /api/* como funções serverless reais'
    );
  });

  it('2. Firebase não configurado (falha segura sem falsa confirmação e diagnóstico explícito)', async () => {
    const serverMissing = resolveServerFirebaseConfig(
      { VERCEL: '1' },
      { allowLocalAppletFallback: false }
    );
    assert.equal(serverMissing.isConfigured, false);
    assert.ok(serverMissing.missingKeys.includes('FIREBASE_PROJECT_ID'));

    const unconfiguredRepo = new InMemoryTestQuoteRepository();
    unconfiguredRepo.configured = false;

    const srv = await startIsolatedServer({ repository: unconfiguredRepo });
    try {
      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      const healthJson = (await healthRes.json()) as {
        status: string;
        firebaseConfigured: boolean;
        missingServerVars: string[];
      };
      assert.equal(healthJson.status, 'degraded');
      assert.equal(healthJson.firebaseConfigured, false);
      assert.ok(healthJson.missingServerVars.length > 0);

      const submitRes = await fetch(`${srv.baseUrl}/api/quotes/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cliente: { nome: 'Oficina Teste Config', telefone: '71983978870' },
          veiculo: { modelo: 'Volvo FH 540', ano: '2022' },
          peca_solicitada: 'Bomba Injetora Alta Pressão',
        }),
      });
      assert.equal(submitRes.status, 503);
      const submitJson = (await submitRes.json()) as {
        ok: boolean;
        persisted: boolean;
        code: string;
      };
      assert.equal(submitJson.ok, false);
      assert.equal(submitJson.persisted, false);
      assert.equal(submitJson.code, 'FIREBASE_NOT_CONFIGURED');

      // Client service preserves local draft and NEVER marks confirmed_db
      const service = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });
      const outcome = await service.processQuoteTransaction({
        customer: { name: 'Oficina Teste Config', phone: '(71) 98397-8870', city: 'Salvador/BA' },
        vehicleInfo: { model: 'Volvo FH 540', year: '2022', plate: '', chassis: '' },
        items: [{ sku: 'SOB-DEMANDA', name: 'Bomba Injetora Alta Pressão', quantity: 1 }],
      });
      assert.equal(outcome.persistedInDatabase, false);
      assert.equal(outcome.deliveryStage, 'local_pending');
      assert.equal(outcome.errorCode, 'FIREBASE_NOT_CONFIGURED');
    } finally {
      await srv.close();
    }
  });

  it('3. Endpoint indisponível (404 / 503 / timeout: sem fallback silencioso client-side)', async () => {
    const mockFetch404: typeof fetch = async () =>
      new Response('Not Found', { status: 404 });

    await assert.rejects(
      () =>
        verifyPublicQuoteViaGateway(
          {
            cliente: { nome: 'Cliente Gateway', telefone: '71983978870' },
            veiculo: { modelo: 'Scania R450', ano: '2021' },
            peca_solicitada: 'Válvula Pedal Freio',
          },
          { endpointUrl: 'http://127.0.0.1/api/quotes/validate', fetchImpl: mockFetch404 }
        ),
      (err: unknown) => {
        assert.ok(err instanceof QuoteSecurityError);
        assert.equal(err.code, 'GATEWAY_UNAVAILABLE');
        return true;
      }
    );

    const service = new DataSyncService({
      storage: new MemoryStorage(),
      serverEndpointUrl: 'http://127.0.0.1/api/quotes/submit',
      fetchImpl: mockFetch404,
    });

    const outcome = await service.processQuoteTransaction({
      customer: { name: 'Cliente Gateway', phone: '71983978870', city: 'Salvador/BA' },
      vehicleInfo: { model: 'Scania R450', year: '2021', plate: '', chassis: '' },
      items: [{ sku: 'SOB-DEMANDA', name: 'Válvula Pedal Freio', quantity: 2 }],
    });

    assert.equal(outcome.persistedInDatabase, false);
    assert.equal(outcome.deliveryStage, 'local_pending');
    assert.equal(outcome.syncState, 'local_pending');
    assert.equal(outcome.errorCode, 'GATEWAY_UNAVAILABLE');
    assert.ok(outcome.followUpWhatsappUrl.startsWith('https://wa.me/5571983978870?text='));
  });

  it('4. Envio válido (HTTP 201 com persistência real, protocolo autoritativo e transição de estágios)', async () => {
    const repo = new InMemoryTestQuoteRepository();
    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'salt-valid' },
    });

    try {
      const stages: QuoteDeliveryStage[] = [];
      const service = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });

      const outcome = await service.processQuoteTransaction({
        customer: {
          name: 'Transportadora Salvador Diesel',
          phone: '(71) 98397-8870',
          city: 'Salvador / BA',
        },
        vehicleInfo: {
          model: 'Mercedes-Benz Actros 2651 OM 460',
          year: '2023',
          plate: 'PQR4E55',
          chassis: '9BM958460PB000111',
        },
        items: [
          {
            sku: 'SOB-DEMANDA',
            name: 'Mangueira Hidráulica 2SN 1/2 pol 2m JIC',
            quantity: 3,
          },
        ],
        onStageChange: (stage) => stages.push(stage),
      });

      assert.equal(outcome.persistedInDatabase, true);
      assert.equal(outcome.deliveryStage, 'confirmed_db');
      assert.equal(outcome.syncState, 'synced');
      assert.equal(outcome.deduplicated, false);
      assert.equal(outcome.requestId, 'COT-0001');
      assert.equal(outcome.protocol, '#COT-0001');
      assert.equal(repo.quoteCounter?.lastCode, 1);
      assert.ok(Boolean(outcome.confirmedAt));
      assert.deepEqual(stages, ['processing', 'server_received', 'confirmed_db']);
    } finally {
      await srv.close();
    }
  });

  it('5. Envio duplicado entre abas/dispositivos (idempotência persistente evita duplicação no banco)', async () => {
    const repo = new InMemoryTestQuoteRepository();
    let fakeNow = Date.UTC(2026, 10, 29, 12, 0, 0);

    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'salt-dedupe', TRUST_PROXY_HOPS: '1' },
      now: () => fakeNow,
    });

    try {
      // Simulate Tab A / Device A
      const tabAService = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });
      // Simulate Tab B / Device B (completely separate storage & service instance)
      const tabBService = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });

      const sharedInput = {
        customer: {
          name: 'Fazenda Boa Esperança',
          phone: '(71) 99123-4567',
          city: 'Luís Eduardo Magalhães / BA',
        },
        vehicleInfo: {
          model: 'Trator John Deere 7230J',
          year: '2021',
          plate: '',
          chassis: '1BM7230J0001',
        },
        items: [{ sku: 'SOB-DEMANDA', name: 'Bomba Hidráulica Pistão Axial', quantity: 1 }],
      };

      const first = await tabAService.processQuoteTransaction(sharedInput);
      assert.equal(first.persistedInDatabase, true);
      assert.equal(first.deduplicated, false);

      // Advance clock 8s to simulate customer resubmitting the exact same request from another tab/device
      fakeNow += 8_000;

      const second = await tabBService.processQuoteTransaction(sharedInput);
      assert.equal(first.requestId, 'COT-0001');
      assert.equal(first.protocol, '#COT-0001');
      assert.equal(second.persistedInDatabase, true);
      assert.equal(second.deduplicated, true);
      assert.equal(second.requestId, first.requestId);
      assert.equal(second.protocol, first.protocol);
      assert.equal(repo.quoteCounter?.lastCode, 1, 'Replay idempotente NÃO pode incrementar /erp_metadata/quote_counter');
      assert.equal(repo.solicitacoesOrcamento.size, 1);
      assert.equal(repo.orders.size, 1);
      assert.equal(repo.idempotency.size, 1);
    } finally {
      await srv.close();
    }
  });

  it('6. Falha de rede (preserva dados no navegador, oferece WhatsApp e recupera idempotente ao reconectar)', async () => {
    const repo = new InMemoryTestQuoteRepository();
    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'salt-network' },
    });

    try {
      let offline = true;
      const flakyFetch: typeof fetch = async (input, init) => {
        if (offline) {
          throw new TypeError('Failed to fetch: network disconnected');
        }
        return fetch(input, init);
      };

      const storage = new MemoryStorage();
      const service = new DataSyncService({
        storage,
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
        fetchImpl: flakyFetch,
      });

      const failedAttempt = await service.processQuoteTransaction({
        customer: {
          name: 'Oficina Náutica Baía de Todos os Santos',
          phone: '(71) 98888-7766',
          city: 'Salvador / BA',
        },
        vehicleInfo: {
          model: 'Motor Marítimo MWM Sprint 6.07',
          year: '2019',
          plate: '',
          chassis: 'MWM607-991',
        },
        items: [{ sku: 'SOB-DEMANDA', name: 'Rotor Bomba Água Salgada Bronze', quantity: 2 }],
      });

      assert.equal(failedAttempt.persistedInDatabase, false);
      assert.equal(failedAttempt.deliveryStage, 'local_pending');
      assert.equal(failedAttempt.errorCode, 'NETWORK_ERROR');
      assert.equal(repo.solicitacoesOrcamento.size, 0);
      assert.equal(service.getPendingOrders().length, 1);
      assert.ok(failedAttempt.followUpWhatsappUrl.includes('https://wa.me/5571983978870?text='));

      // Network recovers -> retry succeeds and receives authoritative sequential ERP code
      offline = false;
      const recovered = await service.retryPendingQuote(failedAttempt.requestId);
      assert.equal(recovered.persistedInDatabase, true);
      assert.equal(recovered.deliveryStage, 'confirmed_db');
      assert.equal(recovered.requestId, 'COT-0001');
      assert.equal(recovered.protocol, '#COT-0001');
      assert.equal(service.getPendingOrders().length, 0);
      assert.equal(repo.solicitacoesOrcamento.size, 1);
      assert.equal(repo.orders.size, 1);
    } finally {
      await srv.close();
    }
  });

  it('7. Falha de permissão (HTTP 403 PERMISSION_DENIED sem falsa confirmação e preservando os dados)', async () => {
    const repo = new InMemoryTestQuoteRepository();
    repo.failPersistWith = new QuoteBackendError(
      'PERMISSION_DENIED',
      'Permissão insuficiente no Firestore IAM.',
      403
    );

    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'salt-perm' },
    });

    try {
      const storage = new MemoryStorage();
      const service = new DataSyncService({
        storage,
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });

      const outcome = await service.processQuoteTransaction({
        customer: { name: 'Auto Center Feira', phone: '(75) 99222-3344', city: 'Feira de Santana / BA' },
        vehicleInfo: { model: 'Toyota Hilux 2.8 Diesel', year: '2022', plate: 'ABC1D23', chassis: '' },
        items: [{ sku: 'SOB-DEMANDA', name: 'Bico Injetor Common Rail', quantity: 4 }],
      });

      assert.equal(outcome.persistedInDatabase, false);
      assert.equal(outcome.deliveryStage, 'failed');
      assert.equal(outcome.syncState, 'failed');
      assert.equal(outcome.errorCode, 'PERMISSION_DENIED');
      assert.equal(repo.solicitacoesOrcamento.size, 0);
      assert.equal(repo.orders.size, 0);
      assert.equal(service.getPendingOrders().length, 1);
    } finally {
      await srv.close();
    }
  });

  it('8. Limite de requisições persistente entre instâncias e proteção contra spoofing de X-Forwarded-For', async () => {
    // 8a. Spoofed X-Forwarded-For is ignored outside trusted proxy configuration
    const ignoredSpoofIp = extractTrustedClientIp(
      {
        headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.77' },
        socket: { remoteAddress: '::ffff:10.0.0.5' },
      },
      {}
    );
    assert.equal(ignoredSpoofIp, '10.0.0.5');

    // On Vercel, platform header x-vercel-forwarded-for is trusted
    const vercelEdgeIp = extractTrustedClientIp(
      {
        headers: {
          'x-forwarded-for': '1.2.3.4',
          'x-vercel-forwarded-for': '198.51.100.42',
        },
        socket: { remoteAddress: '127.0.0.1' },
      },
      { VERCEL: '1' }
    );
    assert.equal(vercelEdgeIp, '198.51.100.42');

    // 8b. Shared persistent repository enforces rate limits across TWO separate serverless/Express instances
    const sharedRepo = new InMemoryTestQuoteRepository();
    let fakeNow = Date.UTC(2026, 10, 29, 14, 0, 0);
    const sharedEnv = { QUOTE_RATE_LIMIT_SALT: 'shared-salt-rl' };

    const instanceA = await startIsolatedServer({
      repository: sharedRepo,
      env: sharedEnv,
      now: () => fakeNow,
    });
    const instanceB = await startIsolatedServer({
      repository: sharedRepo,
      env: sharedEnv,
      now: () => fakeNow,
    });

    try {
      // Request 1 hits Instance A
      const res1 = await fetch(`${instanceA.baseUrl}/api/quotes/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '198.51.100.1',
        },
        body: JSON.stringify({
          cliente: { nome: 'Cliente Burst 1', telefone: '71981112233' },
          veiculo: { modelo: 'VW Delivery 11.180', ano: '2021' },
          peca_solicitada: 'Alternador 24V Original',
        }),
      });
      assert.equal(res1.status, 201);

      // Request 2 hits Instance B 1 second later with SPOOFED X-Forwarded-For -> MUST STILL BE RATE LIMITED (429)!
      fakeNow += 1_000;
      const res2 = await fetch(`${instanceB.baseUrl}/api/quotes/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.250', // attacker tries to spoof IP
        },
        body: JSON.stringify({
          cliente: { nome: 'Cliente Burst 2', telefone: '71982223344' },
          veiculo: { modelo: 'VW Delivery 11.180', ano: '2021' },
          peca_solicitada: 'Motor de Partida 24V',
        }),
      });
      assert.equal(res2.status, 429);
      assert.ok(Number(res2.headers.get('retry-after')) >= 1);
      const body2 = (await res2.json()) as {
        ok: boolean;
        persisted: boolean;
        code: string;
        retryAfterSeconds: number;
      };
      assert.equal(body2.ok, false);
      assert.equal(body2.persisted, false);
      assert.equal(body2.code, 'RATE_LIMIT_EXCEEDED');
      assert.ok(body2.retryAfterSeconds >= 1);
    } finally {
      await instanceA.close();
      await instanceB.close();
    }
  });

  it('9. Confirmação apenas após persistência real (falha no commit não retorna sucesso nem deixa registros parciais)', async () => {
    const repo = new InMemoryTestQuoteRepository();
    repo.failPersistWith = new QuoteBackendError(
      'DATABASE_UNAVAILABLE',
      'Firestore commit aborted due to transient outage.',
      503
    );

    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'salt-commit' },
    });

    try {
      const res = await fetch(`${srv.baseUrl}/api/quotes/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cliente: { nome: 'Cliente Commit Seguro', telefone: '71983334455' },
          veiculo: { modelo: 'Iveco Daily 70C17', ano: '2020' },
          peca_solicitada: 'Turbo Compressor Completo',
        }),
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { ok: boolean; persisted: boolean; code: string };
      assert.equal(body.ok, false);
      assert.equal(body.persisted, false);
      assert.equal(body.code, 'DATABASE_UNAVAILABLE');
      assert.equal(repo.solicitacoesOrcamento.size, 0);
      assert.equal(repo.orders.size, 0);
      assert.equal(repo.idempotency.size, 0);
    } finally {
      await srv.close();
    }

    // Client also rejects any broken/malformed 200 payload missing persisted: true
    const malformedFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({ ok: true, persisted: false, requestId: 'FAKE', protocol: '#PED-FAKE' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    await assert.rejects(
      () =>
        submitQuoteToServerBackend(
          {
            idempotencyKey: 'IDEM-TEST-MALFORMED-001',
            cliente: { nome: 'Cliente Validação Estrita', telefone: '71983334455' },
            veiculo: { modelo: 'Iveco Daily', ano: '2020' },
            peca_solicitada: 'Turbina',
          },
          { endpointUrl: 'http://127.0.0.1/api/quotes/submit', fetchImpl: malformedFetch }
        ),
      (err: unknown) => {
        assert.ok(err instanceof QuoteSecurityError);
        assert.equal(err.code, 'DATABASE_UNAVAILABLE');
        return true;
      }
    );
  });

  it('10. Pedido visível nas coleções corretas do ERP (solicitacoes_orcamento + orders) e coleções internas blindadas', async () => {
    const repo = new InMemoryTestQuoteRepository();
    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'salt-collections' },
    });

    try {
      const service = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });

      const outcome = await service.processQuoteTransaction({
        customer: {
          name: 'Frota Pesada Recôncavo LTDA',
          phone: '(71) 98397-8870',
          city: 'Camaçari / BA',
        },
        vehicleInfo: {
          model: 'Mercedes-Benz Atego 2426 OM 926',
          year: '2022',
          plate: 'OZZ9A12',
          chassis: '9BM958123NB777888',
        },
        items: [
          { sku: 'SOB-DEMANDA', name: 'Kit Embreagem 430mm Sachs', quantity: 1 },
          { sku: 'SOB-DEMANDA', name: 'Cilindro Auxiliar de Embreagem', quantity: 1 },
        ],
      });

      assert.equal(outcome.persistedInDatabase, true);
      assert.equal(outcome.deliveryStage, 'confirmed_db');

      // Verify visibility in BOTH ERP collections under the exact same authoritative requestId
      const solDoc = repo.solicitacoesOrcamento.get(outcome.requestId);
      const orderDoc = repo.orders.get(outcome.requestId);
      assert.ok(solDoc, 'Documento deve existir em solicitacoes_orcamento/{requestId}');
      assert.ok(orderDoc, 'Documento espelho deve existir em orders/{requestId}');

      assert.equal(solDoc.cliente.nome, 'Frota Pesada Recôncavo LTDA');
      assert.equal(solDoc.cliente.telefone, '(71) 98397-8870');
      assert.equal(solDoc.veiculo.modelo, 'Mercedes-Benz Atego 2426 OM 926');
      assert.equal(solDoc.veiculo.ano, '2022');
      assert.equal(solDoc.status, 'pendente');
      assert.equal(solDoc.canonicalStatus, 'novo_pedido');
      assert.equal(solDoc.version, 1);
      assert.equal(solDoc.protocolo, '#COT-0001');
      assert.equal(solDoc.origem, 'site_landing');
      assert.equal(solDoc.origin, 'site_landing');
      assert.equal(solDoc.cityState, 'Camaçari / BA');
      assert.equal(solDoc.batchId, undefined);
      assert.deepEqual(solDoc.vehicle, {
        summary: 'Mercedes-Benz Atego 2426 OM 926 · Ano 2022 · Placa OZZ9A12 · Chassi 9BM958123NB777888',
        model: 'Mercedes-Benz Atego 2426 OM 926',
        year: '2022',
        licensePlate: 'OZZ9A12',
        chassis: '9BM958123NB777888',
      });
      assert.equal('rawPartsText' in solDoc, false, 'rawPartsText não deve ser enviado ao Firestore');
      assert.equal(solDoc.dados_veiculo, solDoc.vehicle.summary);
      assert.equal(solDoc.modelo, 'Mercedes-Benz Atego 2426 OM 926');
      assert.equal(solDoc.ano, '2022');
      assert.equal(solDoc.placa, 'OZZ9A12');
      assert.equal(solDoc.chassi, '9BM958123NB777888');
      assert.equal(solDoc.itemsCount, 2);
      assert.ok(solDoc.itemsSummary.includes('PC-AV-01'));
      assert.equal(solDoc.items.length, 2);
      assert.equal(solDoc.items[0].lineId, 'line-1');
      assert.equal(solDoc.items[0].sku, 'PC-AV-01');
      assert.equal(solDoc.items[0].unitPrice, 0);
      assert.equal(solDoc.items[0].madeToOrder, false);
      assert.equal(solDoc.items[1].lineId, 'line-2');
      assert.equal(solDoc.items[1].sku, 'PC-AV-02');

      assert.equal(orderDoc.id, outcome.requestId);
      assert.equal(orderDoc.protocol, outcome.protocol);
      assert.equal(orderDoc.status, 'Pendente de Análise');
      assert.equal(orderDoc.canonicalStatus, 'novo_pedido');
      assert.equal(orderDoc.origin, 'site_landing');
      assert.equal(orderDoc.version, 1);
      assert.equal(orderDoc.customerName, 'Frota Pesada Recôncavo LTDA');
      assert.equal(orderDoc.customerCity, 'Camaçari / BA');
      assert.equal(orderDoc.itemsCount, 2);

      // Verify ERP Admin can read and update the server-created solicitacao under Firestore Rules
      const adminAuth = {
        uid: 'admin-erp-1',
        token: {
          email: 'gabriel.gold1709@gmail.com',
          email_verified: true,
        },
      };
      const existingSolForRule = {
        ...solDoc,
        data_criacao: makeRuleTimestamp(solDoc.data_criacao),
      };

      assert.equal(
        evaluateFirestoreSecurityRule({
          operation: 'get',
          path: `/solicitacoes_orcamento/${outcome.requestId}`,
          auth: adminAuth,
          existingData: existingSolForRule,
        }),
        true
      );
      assert.equal(
        evaluateFirestoreSecurityRule({
          operation: 'update',
          path: `/solicitacoes_orcamento/${outcome.requestId}`,
          auth: adminAuth,
          existingData: existingSolForRule,
          incomingData: {
            ...existingSolForRule,
            status: 'em_atendimento',
            proposta: 'Cotação enviada via WhatsApp com prazo de 2 dias.',
          },
        }),
        true,
        'ERP admin deve conseguir atualizar documentos gravados pelo Admin SDK (incluindo origem e idempotencyKey)'
      );

      // Verify internal collections are 100% locked against ALL client operations (even admin clients)
      for (const internalPath of [
        `/quote_idempotency/${solDoc.idempotencyKey}`,
        '/quote_rate_limits/ip_abc123',
      ]) {
        for (const op of ['get', 'list', 'create', 'update', 'delete'] as const) {
          assert.equal(
            evaluateFirestoreSecurityRule({
              operation: op,
              path: internalPath,
              auth: adminAuth,
            }),
            false,
            `Coleção interna ${internalPath} deve bloquear ${op} de qualquer cliente`
          );
        }
      }

      // Verify /erp_metadata/quote_counter blocks list, delete, and non-monotonic updates,
      // and other /erp_metadata docs stay blocked for public clients
      for (const op of ['list', 'delete'] as const) {
        assert.equal(
          evaluateFirestoreSecurityRule({
            operation: op,
            path: '/erp_metadata/quote_counter',
            auth: null,
          }),
          false,
          `Contador /erp_metadata/quote_counter deve bloquear ${op} público`
        );
      }
      assert.equal(
        evaluateFirestoreSecurityRule({
          operation: 'update',
          path: '/erp_metadata/quote_counter',
          auth: null,
          existingData: { lastCode: 5, updatedAt: '2026-12-01T10:00:00.000Z' },
          incomingData: { lastCode: 99, updatedAt: '2026-12-01T10:01:00.000Z' },
        }),
        false,
        'Contador /erp_metadata/quote_counter deve rejeitar saltos não-monotônicos (+94)'
      );
      assert.equal(
        evaluateFirestoreSecurityRule({
          operation: 'get',
          path: '/erp_metadata/internal_secret',
          auth: null,
        }),
        false,
        'Demais documentos em /erp_metadata devem continuar bloqueados ao público'
      );
    } finally {
      await srv.close();
    }
  });

  it('11. Alinhamento ERP Completo: sequencial #COT-0001/#COT-0002, itens Peça/Serviço (PC-AV / SVR-AV), veículo canônico e rejeição de shadow fields', async () => {
    const repo = new InMemoryTestQuoteRepository();
    let fakeNow = Date.UTC(2026, 11, 1, 10, 0, 0);
    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'salt-erp-align' },
      now: () => fakeNow,
    });

    try {
      const service = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });

      // 11a. First quote: mixed part + service + part with technical descriptions & City/UF
      const q1 = await service.processQuoteTransaction({
        customer: {
          name: 'Oficina Hidráulica Bahia',
          phone: '(71) 98397-8870',
          city: 'Lauro de Freitas / BA',
        },
        vehicleInfo: {
          model: 'Escavadeira CAT 320D',
          year: '2020',
          plate: '',
          chassis: 'CAT320D9988',
        },
        items: [
          {
            sku: 'SOB-DEMANDA',
            name: 'Filtro Hidráulico de Retorno',
            description: 'OEM 1R-0777',
            itemType: 'part',
            quantity: 2,
          },
          {
            sku: 'SOB-DEMANDA',
            name: 'Prensagem Mangueira 4SH 3/4" 1,80m',
            description: 'Terminais JIC 90º + Reto',
            itemType: 'service',
            quantity: 1,
          },
          {
            sku: 'SOB-DEMANDA',
            name: 'Jogo de Reparo Cilindro da Lança',
            itemType: 'part',
            quantity: 1,
          },
        ],
      });

      assert.equal(q1.persistedInDatabase, true);
      assert.equal(q1.requestId, 'COT-0001');
      assert.equal(q1.protocol, '#COT-0001');
      assert.equal(repo.quoteCounter?.lastCode, 1);

      const doc1 = repo.solicitacoesOrcamento.get('COT-0001');
      assert.ok(doc1);
      assert.equal(doc1.origem, 'site_landing');
      assert.equal(doc1.origin, 'site_landing');
      assert.equal(doc1.cityState, 'Lauro de Freitas / BA');
      assert.deepEqual(doc1.vehicle, {
        summary: 'Escavadeira CAT 320D · Ano 2020 · Chassi CAT320D9988',
        model: 'Escavadeira CAT 320D',
        year: '2020',
        chassis: 'CAT320D9988',
      });
      assert.equal('licensePlate' in doc1.vehicle, false, 'licensePlate vazio não deve ser gravado');
      assert.equal('rawPartsText' in doc1, false, 'rawPartsText não deve ser enviado ao Firestore');
      assert.deepEqual(doc1.items, [
        {
          lineId: 'line-1',
          itemType: 'part',
          sku: 'PC-AV-01',
          name: 'Filtro Hidráulico de Retorno',
          description: 'OEM 1R-0777',
          quantity: 2,
          unitPrice: 0,
          madeToOrder: false,
        },
        {
          lineId: 'line-2',
          itemType: 'service',
          sku: 'SVR-AV-01',
          name: 'Prensagem Mangueira 4SH 3/4" 1,80m',
          description: 'Terminais JIC 90º + Reto',
          quantity: 1,
          unitPrice: 0,
          madeToOrder: true,
        },
        {
          lineId: 'line-3',
          itemType: 'part',
          sku: 'PC-AV-02',
          name: 'Jogo de Reparo Cilindro da Lança',
          quantity: 1,
          unitPrice: 0,
          madeToOrder: false,
        },
      ]);

      // 11b. Second distinct quote advances counter to COT-0002 and defaults cityState to Atendimento Nacional
      fakeNow += 10_000;
      const q2 = await service.processQuoteTransaction({
        customer: {
          name: 'Transportes São Francisco',
          phone: '(71) 99111-2233',
          city: '',
        },
        vehicleInfo: {
          model: 'Scania R450',
          year: '2023',
          plate: '',
          chassis: '',
        },
        items: [
          {
            sku: 'SOB-DEMANDA',
            name: 'Prensagem de Mangueira 2SN 1/2"',
            itemType: 'service',
            quantity: 3,
          },
        ],
      });
      assert.equal(q2.requestId, 'COT-0002');
      assert.equal(q2.protocol, '#COT-0002');
      assert.equal(repo.quoteCounter?.lastCode, 2);
      const doc2 = repo.solicitacoesOrcamento.get('COT-0002');
      assert.ok(doc2);
      assert.equal(doc2.cityState, 'Atendimento Nacional');
      assert.equal(doc2.items[0].sku, 'SVR-AV-01');
      assert.equal(doc2.items[0].madeToOrder, true);
      assert.equal(doc2.items[0].unitPrice, 0);

      // 11c. Strict Shadow Field Rejections (root, items[], vehicleDetails, invalid itemType)
      const shadowPayloads: Array<{ label: string; body: Record<string, unknown> }> = [
        {
          label: 'root isAdmin',
          body: {
            cliente: { nome: 'Teste Shadow', telefone: '71983978870' },
            veiculo: { modelo: 'Volvo FH', ano: '2022' },
            peca_solicitada: 'Bomba Dágua',
            isAdmin: true,
          },
        },
        {
          label: 'root role',
          body: {
            cliente: { nome: 'Teste Shadow', telefone: '71983978870' },
            veiculo: { modelo: 'Volvo FH', ano: '2022' },
            peca_solicitada: 'Bomba Dágua',
            role: 'super_admin',
          },
        },
        {
          label: 'root status',
          body: {
            cliente: { nome: 'Teste Shadow', telefone: '71983978870' },
            veiculo: { modelo: 'Volvo FH', ano: '2022' },
            peca_solicitada: 'Bomba Dágua',
            status: 'aprovado',
          },
        },
        {
          label: 'item unitPrice injection',
          body: {
            cliente: { nome: 'Teste Shadow', telefone: '71983978870' },
            veiculo: { modelo: 'Volvo FH', ano: '2022' },
            peca_solicitada: 'Bomba Dágua',
            items: [{ name: 'Bomba Dágua', quantity: 1, unitPrice: 1.5 }],
          },
        },
        {
          label: 'item madeToOrder injection',
          body: {
            cliente: { nome: 'Teste Shadow', telefone: '71983978870' },
            veiculo: { modelo: 'Volvo FH', ano: '2022' },
            peca_solicitada: 'Bomba Dágua',
            items: [{ name: 'Bomba Dágua', quantity: 1, madeToOrder: true }],
          },
        },
        {
          label: 'item invalid itemType',
          body: {
            cliente: { nome: 'Teste Shadow', telefone: '71983978870' },
            veiculo: { modelo: 'Volvo FH', ano: '2022' },
            peca_solicitada: 'Bomba Dágua',
            items: [{ name: 'Bomba Dágua', quantity: 1, itemType: 'admin_override' }],
          },
        },
        {
          label: 'vehicleDetails unknown key',
          body: {
            cliente: { nome: 'Teste Shadow', telefone: '71983978870' },
            veiculo: { modelo: 'Volvo FH', ano: '2022' },
            peca_solicitada: 'Bomba Dágua',
            vehicleDetails: { model: 'Volvo FH', year: '2022', isAdmin: true },
          },
        },
      ];

      for (const tc of shadowPayloads) {
        fakeNow += 10_000;
        const res = await fetch(`${srv.baseUrl}/api/quotes/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(tc.body),
        });
        assert.equal(res.status, 422, `Caso "${tc.label}" deve retornar HTTP 422`);
        const json = (await res.json()) as { ok: boolean; code: string };
        assert.equal(json.ok, false);
        assert.equal(json.code, 'SHADOW_FIELD_REJECTED', `Caso "${tc.label}" deve retornar SHADOW_FIELD_REJECTED`);
      }

      // Counter must NOT have incremented during rejected requests
      assert.equal(repo.quoteCounter?.lastCode, 2);
    } finally {
      await srv.close();
    }
  });

  it('12. Blindagem de quoteSecurity.ts: bloqueio explícito de campos sensíveis/internos (isAdmin, role, status, __proto__), injeção NoSQL e pré-validação no cliente', async () => {
    // 12a. Explicit sensitive-key detector handles camelCase, snake_case, uppercase & proto keys
    for (const key of [
      'isAdmin',
      'is_admin',
      'IS_ADMIN',
      'role',
      'roles',
      'status',
      'STATUS',
      'unitPrice',
      'unit_price',
      'totalValue',
      'valor_total',
      'protocolo',
      'madeToOrder',
      'lineId',
      '__proto__',
      'constructor',
      'prototype',
    ]) {
      assert.equal(
        isForbiddenSensitiveKey(key),
        true,
        `Chave sensível/interna "${key}" deve ser detectada por isForbiddenSensitiveKey`
      );
    }

    // 12b. Legitimate complete payload passes full submission key check
    const validSubmitPayload = {
      idempotencyKey: 'idem-safe-001',
      cliente: { nome: 'Oficina Central', telefone: '(71) 98397-8870' },
      veiculo: { modelo: 'Scania R450', ano: '2022' },
      peca_solicitada: 'Mangueira 2SN 1/2',
      customerCity: 'Salvador/BA',
      vehicleFormatted: 'Modelo: Scania R450 | Ano: 2022',
      vehicleDetails: {
        model: 'Scania R450',
        year: '2022',
        plate: 'ABC1D23',
        chassis: '9BSR4500001234',
      },
      notes: 'Urgente',
      items: [
        {
          name: 'Mangueira 2SN 1/2',
          description: 'Prensada com JIC 3/4',
          itemType: 'service' as const,
          quantity: 2,
        },
      ],
    };
    assert.doesNotThrow(() => assertValidQuoteSubmissionKeys(validSubmitPayload));

    // 12c. Explicit sensitive/shadow fields blocked at root, cliente, veiculo, vehicleDetails, items & __proto__
    const jsonProtoPayload = JSON.parse(
      '{"__proto__":{"isAdmin":true},"cliente":{"nome":"João","telefone":"71983978870"},"veiculo":{"modelo":"FH","ano":"2022"},"peca_solicitada":"Filtro"}'
    );
    const blockedCases: Array<{ label: string; payload: unknown }> = [
      { label: 'JSON __proto__', payload: jsonProtoPayload },
      { label: 'root IS_ADMIN', payload: { ...validSubmitPayload, IS_ADMIN: true } },
      { label: 'root role', payload: { ...validSubmitPayload, role: 'admin' } },
      { label: 'root status', payload: { ...validSubmitPayload, status: 'aprovado' } },
      {
        label: 'cliente isAdmin',
        payload: {
          ...validSubmitPayload,
          cliente: { ...validSubmitPayload.cliente, isAdmin: true },
        },
      },
      {
        label: 'veiculo status',
        payload: {
          ...validSubmitPayload,
          veiculo: { ...validSubmitPayload.veiculo, status: 'concluido' },
        },
      },
      {
        label: 'vehicleDetails role',
        payload: {
          ...validSubmitPayload,
          vehicleDetails: { ...validSubmitPayload.vehicleDetails, role: 'super_admin' },
        },
      },
      {
        label: 'items[0] status',
        payload: {
          ...validSubmitPayload,
          items: [{ ...validSubmitPayload.items[0], status: 'aprovado' }],
        },
      },
      {
        label: 'items[0] unitPrice',
        payload: {
          ...validSubmitPayload,
          items: [{ ...validSubmitPayload.items[0], unitPrice: 99 }],
        },
      },
      {
        label: 'unknown shadow field',
        payload: { ...validSubmitPayload, hiddenOverride: 'abc' },
      },
    ];

    for (const tc of blockedCases) {
      assert.throws(
        () => assertValidQuoteSubmissionKeys(tc.payload),
        (err: unknown) =>
          err instanceof QuoteSecurityError &&
          err.code === 'SHADOW_FIELD_REJECTED' &&
          err.status === 422,
        `Caso "${tc.label}" deve lançar SHADOW_FIELD_REJECTED (422)`
      );
    }

    // 12d. NoSQL/object injection in primitive fields rejected (never coerced to "[object Object]")
    assert.throws(
      () =>
        validateAndSanitizeQuoteInput({
          cliente: { nome: { $gt: '' }, telefone: '(71) 98397-8870' },
          veiculo: { modelo: 'Volvo FH', ano: '2022' },
          peca_solicitada: 'Bomba hidráulica',
        }),
      (err: unknown) =>
        err instanceof QuoteSecurityError && err.code === 'INVALID_CUSTOMER_NAME'
    );

    // 12e. submitQuoteToServerBackend rejects shadow/sensitive fields BEFORE any network call
    let fetchCalls = 0;
    await assert.rejects(
      () =>
        submitQuoteToServerBackend(
          {
            ...validSubmitPayload,
            isAdmin: true,
          } as unknown as Parameters<typeof submitQuoteToServerBackend>[0],
          {
            fetchImpl: async () => {
              fetchCalls += 1;
              return new Response('{}', { status: 200 });
            },
          }
        ),
      (err: unknown) =>
        err instanceof QuoteSecurityError && err.code === 'SHADOW_FIELD_REJECTED'
    );
    assert.equal(
      fetchCalls,
      0,
      'submitQuoteToServerBackend não pode disparar fetch quando houver campo sensível/shadow'
    );
  });

  it('13. Contrato ERP v2 Multi-Veículo: lote atômico (#COT-XXXX-V1/-V2), 1 contador, motor separado, 1 rate-limit e bloqueio de shadow fields em lote', async () => {
    const repo = new InMemoryTestQuoteRepository();
    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'salt-multi-vehicle' },
    });

    try {
      const service = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });

      const batchOutcome = await service.processQuoteTransaction({
        customer: {
          name: 'Frota Bahia Transportes',
          phone: '(71) 98397-8870',
          city: 'Salvador / BA',
        },
        vehicleInfo: {
          model: 'Scania R450',
          engine: 'DC13 450cv',
          year: '2022',
          plate: 'ABC1D23',
          chassis: '',
        },
        items: [{ sku: 'SOB-DEMANDA', name: 'Kit Embreagem', quantity: 1 }],
        vehicles: [
          {
            vehicleInfo: {
              model: 'Scania R450',
              engine: 'DC13 450cv',
              year: '2022',
              plate: 'ABC1D23',
              chassis: '',
            },
            items: [
              {
                sku: 'SOB-DEMANDA',
                name: 'Kit Embreagem 430mm',
                description: 'Ref Sachs',
                itemType: 'part',
                quantity: 1,
              },
            ],
            notes: 'Segmento: Linha Pesada & Diesel',
          },
          {
            vehicleInfo: {
              model: 'Retroescavadeira CAT 416E',
              engine: 'Perkins 4 cil.',
              year: '2019',
              plate: '',
              chassis: 'CAT416E7788',
            },
            items: [
              {
                sku: 'SOB-DEMANDA',
                name: 'Prensagem Mangueira 2SN 1/2"',
                description: '1,80m JIC 37°',
                itemType: 'service',
                quantity: 2,
              },
            ],
            notes: 'Segmento: Mangueiras Hidráulicas Sob Medida',
          },
        ],
      });

      assert.equal(batchOutcome.persistedInDatabase, true);
      assert.equal(batchOutcome.isBatch, true);
      assert.equal(batchOutcome.batchId, 'COT-0001');
      assert.equal(batchOutcome.batchCode, '#COT-0001');
      assert.equal(batchOutcome.batchTotal, 2);
      assert.equal(batchOutcome.batchEntries?.length, 2);
      assert.equal(batchOutcome.batchEntries?.[0].protocol, '#COT-0001-V1');
      assert.equal(batchOutcome.batchEntries?.[1].protocol, '#COT-0001-V2');

      // Only 1 sequential counter increment for the entire multi-vehicle batch
      assert.equal(repo.quoteCounter?.lastCode, 1);
      assert.equal(repo.quoteCounter?.source, 'site_landing');

      const v1Sol = repo.solicitacoesOrcamento.get('COT-0001-V1');
      const v2Sol = repo.solicitacoesOrcamento.get('COT-0001-V2');
      const v1Order = repo.orders.get('COT-0001-V1');
      const v2Order = repo.orders.get('COT-0001-V2');

      assert.ok(v1Sol && v2Sol && v1Order && v2Order, 'Ambos os veículos devem existir em solicitacoes_orcamento e orders');

      assert.equal(v1Sol.isBatch, true);
      assert.equal(v1Sol.batchId, 'COT-0001');
      assert.equal(v1Sol.batchCode, '#COT-0001');
      assert.equal(v1Sol.batchIndex, 1);
      assert.equal(v1Sol.batchTotal, 2);
      assert.equal(v1Sol.canonicalId, 'COT-0001-V1');
      assert.equal(v1Sol.version, 1);
      assert.equal(v1Sol.canonicalStatus, 'novo_pedido');
      assert.equal(v1Sol.origin, 'site_landing');
      assert.equal(v1Sol.motor, 'DC13 450cv');
      assert.equal(v1Sol.vehicle.engine, 'DC13 450cv');
      assert.equal(v1Sol.vehicle.summary, 'Scania R450 · Motor DC13 450cv · Ano 2022 · Placa ABC1D23');
      assert.equal('rawPartsText' in v1Sol, false);

      assert.equal(v2Sol.isBatch, true);
      assert.equal(v2Sol.batchId, 'COT-0001');
      assert.equal(v2Sol.batchIndex, 2);
      assert.equal(v2Sol.batchTotal, 2);
      assert.equal(v2Sol.motor, 'Perkins 4 cil.');
      assert.equal(v2Sol.items[0].sku, 'SVR-AV-01');
      assert.equal(v2Sol.items[0].itemType, 'service');

      assert.equal(v1Order.status, 'Pendente de Análise');
      assert.equal(v1Order.isBatch, true);
      assert.equal(v1Order.batchId, 'COT-0001');
      assert.equal(v1Order.batchIndex, 1);
      assert.equal(v2Order.status, 'Pendente de Análise');
      assert.equal(v2Order.isBatch, true);
      assert.equal(v2Order.batchIndex, 2);

      // WhatsApp URL lists batch code + both vehicles & protocols cleanly
      const decodedWa = decodeURIComponent(batchOutcome.followUpWhatsappUrl.split('?text=')[1]);
      assert.match(decodedWa, /#COT-0001/);
      assert.match(decodedWa, /#COT-0001-V1/);
      assert.match(decodedWa, /#COT-0001-V2/);
      assert.match(decodedWa, /Scania R450/);
      assert.match(decodedWa, /DC13 450cv/);
      assert.match(decodedWa, /CAT 416E/);

      // Security: reject forged batchId/canonicalStatus/version/isAdmin in root or vehicles[i]
      const forgedBatchPayloads = [
        {
          cliente: { nome: 'Cliente Teste', telefone: '(71) 98397-8870' },
          batchId: 'COT-9999',
          vehicles: [
            {
              veiculo: { modelo: 'Scania R450', ano: '2022' },
              peca_solicitada: 'Filtro',
            },
          ],
        },
        {
          cliente: { nome: 'Cliente Teste', telefone: '(71) 98397-8870' },
          vehicles: [
            {
              veiculo: { modelo: 'Scania R450', ano: '2022' },
              peca_solicitada: 'Filtro',
              canonicalStatus: 'aprovado',
            },
          ],
        },
        {
          cliente: { nome: 'Cliente Teste', telefone: '(71) 98397-8870' },
          vehicles: [
            {
              veiculo: { modelo: 'Scania R450', ano: '2022' },
              peca_solicitada: 'Filtro',
              vehicleDetails: { model: 'Scania', year: '2022', isAdmin: true },
            },
          ],
        },
      ];

      for (const forged of forgedBatchPayloads) {
        assert.throws(
          () => assertValidQuoteSubmissionKeys(forged),
          (err: unknown) =>
            err instanceof QuoteSecurityError &&
            err.code === 'SHADOW_FIELD_REJECTED' &&
            err.status === 422
        );
      }
    } finally {
      await srv.close();
    }
  });

  it('14. Diagnóstico real: fallback do navegador NÃO engole erro do Firestore (PERMISSION_DENIED / cota / offline)', async () => {
    const repo = new InMemoryTestQuoteRepository();
    repo.configured = false;
    const srv = await startIsolatedServer({ repository: repo });

    try {
      const adapterPermissionDenied = new ServerBackendCloudAdapter({
        endpointUrl: `${srv.baseUrl}/api/quotes/submit`,
        hasClientFirestoreConfig: () => true,
        clientFirestorePersist: async () => {
          throw new Error(
            JSON.stringify({
              error: '7 PERMISSION_DENIED: Missing or insufficient permissions.',
              operationType: 'write',
              path: 'erp_metadata/quote_counter',
              authInfo: { isAnonymous: true },
            })
          );
        },
      });

      const servicePerm = new DataSyncService({
        storage: new MemoryStorage(),
        cloudAdapter: adapterPermissionDenied,
      });

      const permOutcome = await servicePerm.processQuoteTransaction({
        customer: { name: 'Oficina Diagnóstico', phone: '(71) 98397-8870', city: 'Salvador/BA' },
        vehicleInfo: { model: 'Scania R450', engine: 'DC13', year: '2022', plate: '', chassis: '' },
        items: [{ sku: 'SOB-DEMANDA', name: 'Bomba de Óleo', itemType: 'part', quantity: 1 }],
      });

      assert.equal(permOutcome.persistedInDatabase, false);
      assert.equal(permOutcome.deliveryStage, 'failed');
      assert.equal(permOutcome.errorCode, 'PERMISSION_DENIED');
      assert.match(permOutcome.errorMessage || '', /erp_metadata\/quote_counter/);
      assert.match(permOutcome.errorMessage || '', /Missing or insufficient permissions/i);

      const adapterQuota = new ServerBackendCloudAdapter({
        endpointUrl: `${srv.baseUrl}/api/quotes/submit`,
        hasClientFirestoreConfig: () => true,
        clientFirestorePersist: async () => {
          throw new Error(
            JSON.stringify({
              error: 'Quota exceeded for quota metric Free daily write units.',
              operationType: 'write',
              path: 'solicitacoes_orcamento/COT-0001',
              authInfo: { isAnonymous: true },
            })
          );
        },
      });

      const serviceQuota = new DataSyncService({
        storage: new MemoryStorage(),
        cloudAdapter: adapterQuota,
      });

      const quotaOutcome = await serviceQuota.processQuoteTransaction({
        customer: { name: 'Oficina Cota', phone: '(71) 98397-8870', city: 'Salvador/BA' },
        vehicleInfo: { model: 'Hilux 2.8', engine: '1GD', year: '2022', plate: '', chassis: '' },
        items: [{ sku: 'SOB-DEMANDA', name: 'Filtro Diesel', itemType: 'part', quantity: 1 }],
      });

      assert.equal(quotaOutcome.persistedInDatabase, false);
      assert.equal(quotaOutcome.deliveryStage, 'local_pending');
      assert.equal(quotaOutcome.errorCode, 'DATABASE_UNAVAILABLE');
      assert.match(quotaOutcome.errorMessage || '', /cota/i);
      assert.match(quotaOutcome.errorMessage || '', /solicitacoes_orcamento\/COT-0001/);
    } finally {
      await srv.close();
    }
  });

  it('15. Browser client-first (Starter Tier): NUNCA chama Admin SDK no servidor quando Firebase client está configurado', async () => {
    let serverHttpCalls = 0;
    let capturedClientBatch: Parameters<
      NonNullable<ConstructorParameters<typeof ServerBackendCloudAdapter>[0]>['clientFirestorePersist'] &
        ((arg: never) => unknown)
    >[0] | null = null;

    const adapter = new ServerBackendCloudAdapter({
      endpointUrl: 'http://127.0.0.1:9999/api/quotes/submit',
      fetchImpl: async () => {
        serverHttpCalls += 1;
        throw new Error('Admin SDK HTTP route must NOT be called when client config is active');
      },
      hasClientFirestoreConfig: () => true,
      clientFirestorePersist: async (batchParams) => {
        capturedClientBatch = batchParams as never;
        return {
          persisted: true as const,
          requestId: 'COT-0005',
          protocol: '#COT-0005',
          confirmedAt: '2026-12-07T15:00:00.000Z',
          isBatch: true,
          batchId: 'COT-0005',
          batchCode: '#COT-0005',
          batchTotal: 2,
          entries: [
            {
              requestId: 'COT-0005-V1',
              protocol: '#COT-0005-V1',
              batchIndex: 1,
              vehicleSummary: batchParams.entries?.[0]?.orderMirror.vehicle || '',
              itemsSummary: batchParams.entries?.[0]?.orderMirror.itemsSummary || '',
              pecaSolicitada: batchParams.entries?.[0]?.solicitacao.peca_solicitada || '',
            },
            {
              requestId: 'COT-0005-V2',
              protocol: '#COT-0005-V2',
              batchIndex: 2,
              vehicleSummary: batchParams.entries?.[1]?.orderMirror.vehicle || '',
              itemsSummary: batchParams.entries?.[1]?.orderMirror.itemsSummary || '',
              pecaSolicitada: batchParams.entries?.[1]?.solicitacao.peca_solicitada || '',
            },
          ],
        };
      },
    });

    const service = new DataSyncService({
      storage: new MemoryStorage(),
      cloudAdapter: adapter,
    });

    const outcome = await service.processQuoteTransaction({
      customer: { name: 'Transportadora Leste', phone: '(71) 98397-8870', city: 'Salvador / BA' },
      segmento: 'Linha Pesada & Diesel',
      vehicleInfo: { model: 'Scania R450', engine: 'DC13', year: '2022', plate: '', chassis: '' },
      items: [{ sku: 'SOB-DEMANDA', name: 'Mangueira 2SN', itemType: 'part', quantity: 2 }],
      vehicles: [
        {
          vehicleInfo: { model: 'Scania R450', engine: 'DC13', year: '2022', plate: '', chassis: '' },
          items: [{ sku: 'SOB-DEMANDA', name: 'Mangueira 2SN', itemType: 'part', quantity: 2 }],
        },
        {
          vehicleInfo: { model: 'Volvo FH 540', engine: 'D13C', year: '2023', plate: '', chassis: '' },
          items: [{ sku: 'SOB-DEMANDA', name: 'Prensagem JIC', itemType: 'service', quantity: 1 }],
        },
      ],
    });

    assert.equal(serverHttpCalls, 0, 'Com Firebase Client ativo, NÃO pode tentar Admin SDK no servidor');
    assert.equal(outcome.persistedInDatabase, true);
    assert.equal(outcome.batchId, 'COT-0005');
    assert.equal(outcome.batchCode, '#COT-0005');
    assert.ok(capturedClientBatch);
    const entries = (capturedClientBatch as unknown as { entries: Array<{ solicitacao: Record<string, unknown>; orderMirror: Record<string, unknown> }> }).entries;
    assert.equal(entries.length, 2);
    assert.equal(entries[0].solicitacao.version, 1);
    assert.equal(entries[0].solicitacao.origin, 'site_landing');
    assert.equal(entries[0].solicitacao.canonicalStatus, 'novo_pedido');
    assert.equal(entries[0].solicitacao.segmento, 'Linha Pesada & Diesel');
    assert.equal(entries[0].orderMirror.version, 1);
    assert.equal(entries[0].orderMirror.itemsCount, 1);

    // Server config without explicit service account or GOOGLE_APPLICATION_CREDENTIALS stays unconfigured on Starter Tier
    const starterCheck = resolveServerFirebaseConfig({}, { allowLocalAppletFallback: true });
    assert.notEqual(starterCheck.credentialSource, 'adc');
    assert.equal(starterCheck.isConfigured, false);
  });

  it('16. Retry resiliente sem exceção não tratada e bloqueio de campos comerciais internos do ERP', async () => {
    // 16a. Forbidden commercial/financial ERP fields
    for (const forbidden of [
      'preco_final',
      'frete',
      'freightCost',
      'desconto',
      'discountPercent',
      'custo_fornecedor',
      'margem_lucro',
      'paymentTerms',
      'deliveryLeadTime',
      'stockDeducted',
      'version',
      'isBatch',
    ]) {
      assert.equal(
        isForbiddenSensitiveKey(forbidden),
        true,
        `Campo interno "${forbidden}" deve ser bloqueado na entrada pública`
      );
    }

    // 16b. retryPendingQuote never throws when localStorage misses a record, and replays multi-vehicle via fallbackOrder
    let shouldFail = true;
    let replayedVehiclesCount = 0;

    const adapter = new ServerBackendCloudAdapter({
      hasClientFirestoreConfig: () => true,
      clientFirestorePersist: async (batchParams) => {
        if (shouldFail) {
          throw new Error(
            JSON.stringify({
              error: 'Missing or insufficient permissions.',
              operationType: 'write',
              path: 'erp_metadata/quote_counter',
            })
          );
        }
        replayedVehiclesCount = batchParams.entries?.length || 1;
        return {
          persisted: true as const,
          requestId: 'COT-0006',
          protocol: '#COT-0006',
          confirmedAt: '2026-12-07T15:10:00.000Z',
          isBatch: true,
          batchId: 'COT-0006',
          batchCode: '#COT-0006',
          batchTotal: 2,
          entries: [
            {
              requestId: 'COT-0006-V1',
              protocol: '#COT-0006-V1',
              batchIndex: 1,
              vehicleSummary: 'V1',
              itemsSummary: 'Item 1',
              pecaSolicitada: 'Item 1',
            },
            {
              requestId: 'COT-0006-V2',
              protocol: '#COT-0006-V2',
              batchIndex: 2,
              vehicleSummary: 'V2',
              itemsSummary: 'Item 2',
              pecaSolicitada: 'Item 2',
            },
          ],
        };
      },
    });

    const service = new DataSyncService({
      storage: new MemoryStorage(),
      cloudAdapter: adapter,
    });

    const missingRetry = await service.retryPendingQuote('COT-INEXISTENTE');
    assert.equal(missingRetry.persistedInDatabase, false);
    assert.equal(missingRetry.deliveryStage, 'failed');

    const failedInitial = await service.processQuoteTransaction({
      customer: { name: 'Frota Retry', phone: '(71) 98397-8870', city: 'Salvador / BA' },
      segmento: 'Máquinas Pesadas',
      vehicleInfo: { model: 'CAT 320D', engine: 'C6.4', year: '2020', plate: '', chassis: '' },
      items: [{ sku: 'SOB-DEMANDA', name: 'Filtro Hidráulico', itemType: 'part', quantity: 1 }],
      vehicles: [
        {
          vehicleInfo: { model: 'CAT 320D', engine: 'C6.4', year: '2020', plate: '', chassis: '' },
          items: [{ sku: 'SOB-DEMANDA', name: 'Filtro Hidráulico', itemType: 'part', quantity: 1 }],
        },
        {
          vehicleInfo: { model: 'CAT 416E', engine: 'Perkins', year: '2019', plate: '', chassis: '' },
          items: [{ sku: 'SOB-DEMANDA', name: 'Mangueira 4SH', itemType: 'service', quantity: 2 }],
        },
      ],
    });

    assert.equal(failedInitial.persistedInDatabase, false);
    assert.equal(failedInitial.deliveryStage, 'failed');

    // Simulate cleared localStorage but preserved React fallbackOrder
    const emptyStorageService = new DataSyncService({
      storage: new MemoryStorage(),
      cloudAdapter: adapter,
    });
    shouldFail = false;

    const recovered = await emptyStorageService.retryPendingQuote(
      failedInitial.requestId,
      undefined,
      failedInitial.order
    );
    assert.equal(recovered.persistedInDatabase, true);
    assert.equal(recovered.deliveryStage, 'confirmed_db');
    assert.equal(recovered.protocol, '#COT-0006');
    assert.equal(replayedVehiclesCount, 2, 'Retry com fallbackOrder deve preservar todos os veículos do lote');
  });
});
