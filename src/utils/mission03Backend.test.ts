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
import { DataSyncService, type StorageAdapter } from './dataSync';
import {
  QuoteSecurityError,
  evaluateFirestoreSecurityRule,
  makeRuleTimestamp,
  submitQuoteToServerBackend,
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
      assert.ok(outcome.requestId.length >= 6);
      assert.match(outcome.protocol, /^#PED-\d{4}-[A-Z0-9]{8}$/);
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
      assert.equal(second.persistedInDatabase, true);
      assert.equal(second.deduplicated, true);
      assert.equal(second.requestId, first.requestId);
      assert.equal(second.protocol, first.protocol);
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

      // Network recovers -> retry succeeds using preserved requestId
      offline = false;
      const recovered = await service.retryPendingQuote(failedAttempt.requestId);
      assert.equal(recovered.persistedInDatabase, true);
      assert.equal(recovered.deliveryStage, 'confirmed_db');
      assert.equal(recovered.requestId, failedAttempt.requestId);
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
      assert.equal(solDoc.protocolo, outcome.protocol);
      assert.equal(solDoc.origem, 'site-tem-d-tudo');

      assert.equal(orderDoc.id, outcome.requestId);
      assert.equal(orderDoc.protocol, outcome.protocol);
      assert.equal(orderDoc.status, 'Pendente de Cotação');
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
    } finally {
      await srv.close();
    }
  });
});
