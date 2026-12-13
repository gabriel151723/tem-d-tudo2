import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createQuoteSecurityApp } from '../../server';
import { InMemoryTestQuoteRepository } from '../../server/quoteBackend';
import {
  CloudOrderMirrorPayload,
  CloudPersistOutcome,
  CloudPersistenceAdapter,
  CloudSolicitacaoPayload,
  DataSyncService,
  StorageAdapter,
} from './dataSync';
import {
  evaluateFirestoreSecurityRule,
  makeRuleTimestamp,
  validateAndSanitizeQuoteInput,
} from './quoteSecurity';
import {
  SECONDARY_PHONE_DISPLAY,
  WHATSAPP_DISPLAY,
  WHATSAPP_NUMBER,
  buildCanonicalPecaSolicitada,
  buildDirectQuoteWhatsAppUrl,
  buildFollowUpWhatsAppUrl,
  buildWhatsAppUrl,
  computeAdaptivePixelRatio,
  computeRealisticFps,
  computeResponsiveViewportFraming,
  computeScrollCameraKeyframe,
} from './catalogLogic';
import {
  buildQuotePdfFilename,
  createDraftPdfPayload,
  createOrderPdfPayload,
} from './pdfExport';
import { createMechanicalAssembly } from '../three/mechanicalAssembly';

const rootDir = process.cwd();

class MemoryStorage implements StorageAdapter {
  private map = new Map<string, string>();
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

describe('MISSÃO 06/06 — Auditoria Integral, Testes de Regressão e Readiness para Produção', () => {
  it('1. Contrato Transacional × Firestore Security Rules: payloads reais de processQuoteTransaction são aceitos pelas regras e bloqueiam leituras públicas', async () => {
    const capturedCalls: Array<{
      requestId: string;
      solicitacao: CloudSolicitacaoPayload;
      orderMirror: CloudOrderMirrorPayload;
    }> = [];

    const capturingAdapter: CloudPersistenceAdapter = {
      async persistQuoteTransaction(params): Promise<CloudPersistOutcome> {
        capturedCalls.push({
          requestId: params.requestId,
          solicitacao: params.solicitacao,
          orderMirror: params.orderMirror,
        });
        return { primarySaved: true, secondarySaved: true };
      },
    };

    const service = new DataSyncService({
      storage: new MemoryStorage(),
      cloudAdapter: capturingAdapter,
      gatewayValidator: async (raw) => validateAndSanitizeQuoteInput(raw),
    });

    const outcome = await service.processQuoteTransaction({
      customer: {
        name: 'Transportadora Bahia Diesel LTDA',
        phone: '(71) 98397-8870',
        city: 'Salvador / BA',
      },
      vehicleInfo: {
        model: 'Mercedes-Benz Actros 2651 Motor OM 460',
        year: '2022/2023',
        plate: 'ABC1D23',
        chassis: '9BM958460NB123456',
      },
      items: [
        {
          sku: 'MNG-MAN-010',
          name: 'Mangueira Hidráulica Alta Pressão SAE 100R2AT / 2SN',
          quantity: 4,
          manual: false,
          demo: true,
        },
        {
          sku: 'SOB-DEMANDA',
          name: 'Válvula Pneumática Pedal de Freio II-35197',
          quantity: 2,
          manual: true,
          demo: false,
        },
      ],
      notes: 'Urgente para frota parada em Camaçari',
      honeypot: '',
    });

    assert.equal(outcome.syncState, 'synced');
    assert.equal(capturedCalls.length, 1);

    const { requestId, solicitacao, orderMirror } = capturedCalls[0];
    const requestTimeIso = '2026-11-17T12:00:00.000Z';

    // Validate hardened rules: schema-validated initial quote create is permitted (enabling automatic fallback when preview IAM is absent), while forged fields are blocked
    const publicSolicitacaoCreateAllowed = evaluateFirestoreSecurityRule({
      operation: 'create',
      path: `/solicitacoes_orcamento/${requestId}`,
      auth: null,
      requestTimeIso,
      incomingData: {
        ...solicitacao,
        data_criacao: makeRuleTimestamp(requestTimeIso),
      },
    });
    assert.equal(
      publicSolicitacaoCreateAllowed,
      true,
      'Payload válido de solicitacoes_orcamento em estado pendente deve ser aceito pelas regras'
    );

    const publicOrderCreateAllowed = evaluateFirestoreSecurityRule({
      operation: 'create',
      path: `/orders/${requestId}`,
      auth: null,
      requestTimeIso,
      incomingData: { ...orderMirror },
    });
    assert.equal(
      publicOrderCreateAllowed,
      true,
      'Payload válido de orders em estado inicial deve ser aceito pelas regras'
    );

    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'create',
        path: `/orders/${requestId}`,
        auth: null,
        requestTimeIso,
        incomingData: { ...orderMirror, totalValue: 1 },
      }),
      false,
      'Criação pública com campo financeiro forjado deve ser bloqueada'
    );

    // Verified admin (ERP) can read and update the server-created document (including origem + idempotencyKey)
    const verifiedAdminAuth = {
      uid: 'erp-admin-01',
      token: { email: 'operador@temdtudo.local', email_verified: true },
    };
    const adminUids = new Set(['erp-admin-01']);

    const serverCreatedSolicitacao = {
      ...solicitacao,
      protocolo: orderMirror.protocol,
      origem: 'site-tem-d-tudo',
      idempotencyKey: `IDEM-2026-11-17-${requestId}`,
      data_criacao: makeRuleTimestamp(requestTimeIso),
    };

    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'update',
        path: `/solicitacoes_orcamento/${requestId}`,
        auth: verifiedAdminAuth,
        adminUidsInDb: adminUids,
        existingData: serverCreatedSolicitacao,
        incomingData: {
          ...serverCreatedSolicitacao,
          status: 'em_atendimento',
          proposta: 'Proposta em preparação',
        },
      }),
      true,
      'Operador ERP autenticado deve conseguir atualizar documento criado pelo backend com origem e idempotencyKey'
    );

    // Historical delete is permanently blocked even for verified admins
    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'delete',
        path: `/solicitacoes_orcamento/${requestId}`,
        auth: verifiedAdminAuth,
        adminUidsInDb: adminUids,
        existingData: serverCreatedSolicitacao,
      }),
      false
    );

    // Verify PII protection: public visitors cannot read or list the created documents
    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'get',
        path: `/solicitacoes_orcamento/${requestId}`,
        auth: null,
      }),
      false
    );
    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'get',
        path: `/orders/${requestId}`,
        auth: null,
      }),
      false
    );
  });

  it('2. Regressão de Formatação Canônica e Reenvio: evita duplicação de | Obs: e (Placa/Chassi) no envio inicial e no retryPendingQuote', async () => {
    let shouldFailFirstAttempt = true;
    const adapter: CloudPersistenceAdapter = {
      async persistQuoteTransaction(): Promise<CloudPersistOutcome> {
        if (shouldFailFirstAttempt) {
          return {
            primarySaved: false,
            secondarySaved: false,
            errorMessage: 'Network offline',
          };
        }
        return { primarySaved: true, secondarySaved: true };
      },
    };

    const service = new DataSyncService({
      storage: new MemoryStorage(),
      cloudAdapter: adapter,
      gatewayValidator: async (raw) => validateAndSanitizeQuoteInput(raw),
    });

    const firstAttempt = await service.processQuoteTransaction({
      customer: {
        name: 'Oficina Agrícola São Francisco',
        phone: '71983978870',
        city: 'Atendimento Nacional',
      },
      vehicleInfo: {
        model: 'Trator Valtra BH180',
        year: '2021',
        plate: 'OXY9A88',
        chassis: '9BVBH180001',
      },
      items: [
        {
          sku: 'SOB-DEMANDA',
          name: 'Bomba Hidráulica de Engrenagens Dupla',
          quantity: 1,
          manual: true,
          demo: false,
        },
      ],
      notes: '',
      honeypot: '',
    });

    assert.equal(firstAttempt.syncState, 'local_pending');
    assert.equal(
      firstAttempt.pecaSolicitada,
      'Bomba Hidráulica de Engrenagens Dupla (Qtd: 1) (Placa: OXY9A88 · Chassi: 9BVBH180001)'
    );
    assert.ok(
      !firstAttempt.pecaSolicitada.includes('| Obs:'),
      'Não deve duplicar a descrição como | Obs: quando notes é vazio ou redundante'
    );

    // Retry when connection recovers
    shouldFailFirstAttempt = false;
    const retried = await service.retryPendingQuote(firstAttempt.requestId);
    assert.equal(retried.syncState, 'synced');
    assert.equal(retried.requestId, firstAttempt.requestId);
    assert.equal(retried.protocol, firstAttempt.protocol);
    assert.equal(
      retried.pecaSolicitada,
      firstAttempt.pecaSolicitada,
      'O reenvio deve preservar exatamente o mesmo texto canônico sem concatenar | Obs: duplicado'
    );

    // Also verify buildCanonicalPecaSolicitada resilience if caller passes pre-formatted text in extraNotes
    const canonicalFromPreformatted = buildCanonicalPecaSolicitada({
      items: [{ sku: 'SOB-DEMANDA', name: 'Filtro Racor', quantity: 1 }],
      vehicleInfo: { model: 'Lancha', year: '2020', plate: 'ABC1234', chassis: '' },
      extraNotes: 'Filtro Racor (Placa: ABC1234)',
    });
    assert.equal(canonicalFromPreformatted, 'Filtro Racor (Qtd: 1) (Placa: ABC1234)');
  });

  it('3. Auditoria de Segurança DevSecOps e Isolamento de Credenciais: sem chaves literais no Git, .env protegido e validação de inicialização', async () => {
    const prodRules = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf-8');
    const draftRules = fs.readFileSync(path.join(rootDir, 'DRAFT_firestore.rules'), 'utf-8');
    const gitignore = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf-8');
    const envExample = fs.readFileSync(path.join(rootDir, '.env.example'), 'utf-8');
    const firebaseTs = fs.readFileSync(path.join(rootDir, 'src/firebase.ts'), 'utf-8');

    assert.equal(
      prodRules,
      draftRules,
      'firestore.rules e DRAFT_firestore.rules devem estar 100% sincronizados'
    );
    assert.match(prodRules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
    assert.match(prodRules, /request\.auth\.token\.email_verified == true/);

    // 1. Ensure local credential files (.env and firebase-applet-config.json) are excluded in .gitignore
    assert.match(gitignore, /^\.env$/m);
    assert.match(gitignore, /^\.env\.\*$/m);
    assert.match(gitignore, /^!\.env\.example$/m);
    assert.match(gitignore, /^firebase-applet-config\.json$/m);

    // 2. Ensure .env.example documents server-only Vercel vars as commented guidance (no active key prompts in AI Studio, no real secrets, no VITE_FIREBASE_* client keys)
    const activeEnvLines = envExample
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));
    assert.equal(
      activeEnvLines.length,
      0,
      '.env.example deve manter variáveis de produção comentadas para não exibir prompts de chaves no AI Studio'
    );
    assert.ok(!/^VITE_FIREBASE_/m.test(envExample));
    assert.match(envExample, /FIREBASE_PROJECT_ID=/);
    assert.match(envExample, /FIREBASE_DATABASE_ID=/);
    assert.match(envExample, /FIREBASE_SERVICE_ACCOUNT_JSON=/);
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(envExample));

    // 3. Ensure no literal Firebase keys, private keys, or firebase-admin imports exist in frontend src/
    assert.ok(!firebaseTs.includes('firebase-applet-config.json'));
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(firebaseTs));
    assert.ok(!firebaseTs.includes('BEGIN PRIVATE KEY'));

    const srcDir = path.join(rootDir, 'src');
    const walkTsFiles = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const results: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push(...walkTsFiles(full));
        } else if (
          /\.(ts|tsx)$/.test(entry.name) &&
          !entry.name.endsWith('.test.ts')
        ) {
          results.push(full);
        }
      }
      return results;
    };
    for (const file of walkTsFiles(srcDir)) {
      const content = fs.readFileSync(file, 'utf-8');
      assert.ok(
        !content.includes('firebase-admin'),
        `Credencial/SDK administrativo não pode ser importado no frontend: ${file}`
      );
      assert.ok(
        !content.includes('FIREBASE_PRIVATE_KEY') &&
          !content.includes('FIREBASE_SERVICE_ACCOUNT_JSON') &&
          !content.includes('VITE_FIREBASE_'),
        `Variável administrativa ou chave VITE_FIREBASE_* não pode aparecer no bundle frontend: ${file}`
      );
    }

    // 4. Verify structured error helper remains functional
    const { handleFirestoreError, OperationType } = await import('../firebase');
    assert.throws(
      () => handleFirestoreError(new Error('Simulated error'), OperationType.WRITE, 'orders/test'),
      /"operationType":"write"/
    );
  });

  it('4. Gateway HTTP Express (/api/health, /api/quotes/validate, /api/quotes/submit, /robots.txt, /sitemap.xml): respostas e cabeçalhos reais em ambiente isolado', async () => {
    const isolatedRepo = new InMemoryTestQuoteRepository();
    const app = createQuoteSecurityApp({
      repository: isolatedRepo,
      env: { TRUST_PROXY_HOPS: '1', QUOTE_RATE_LIMIT_SALT: 'test-salt-prod-readiness' },
    });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });

    try {
      const addr = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      const expectedOrigin = (process.env.APP_URL?.trim() || baseUrl).replace(/\/+$/, '');

      // 4.1 Health check
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { status: string; securityGateway: string };
      assert.equal(healthJson.status, 'ok');
      assert.equal(healthJson.securityGateway, 'active');

      // 4.2 Dynamic robots.txt
      const robotsRes = await fetch(`${baseUrl}/robots.txt`);
      assert.equal(robotsRes.status, 200);
      assert.match(robotsRes.headers.get('content-type') || '', /text\/plain/);
      const robotsText = await robotsRes.text();
      assert.match(robotsText, /User-agent: \*/);
      assert.ok(robotsText.includes(`Sitemap: ${expectedOrigin}/sitemap.xml`));

      // 4.3 Dynamic sitemap.xml
      const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`);
      assert.equal(sitemapRes.status, 200);
      assert.match(sitemapRes.headers.get('content-type') || '', /application\/xml/);
      const sitemapXml = await sitemapRes.text();
      assert.ok(sitemapXml.includes(`<loc>${expectedOrigin}/</loc>`));

      // 4.4 Quote Security Gateway — Valid submission
      const validRes = await fetch(`${baseUrl}/api/quotes/validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.50',
        },
        body: JSON.stringify({
          cliente: { nome: 'Frota Nacional LTDA', telefone: '71983978870' },
          veiculo: { modelo: 'Scania R450', ano: '2022' },
          peca_solicitada: 'Kit Embreagem Viscosa <script>alert(1)</script>',
          honeypot: '',
        }),
      });
      assert.equal(validRes.status, 200);
      const validBody = (await validRes.json()) as {
        ok: boolean;
        sanitized: { peca_solicitada: string };
      };
      assert.equal(validBody.ok, true);
      assert.ok(!validBody.sanitized.peca_solicitada.includes('<'));
      assert.ok(!validBody.sanitized.peca_solicitada.includes('>'));

      // 4.5 Quote Security Gateway — Reject shadow fields (422)
      const shadowRes = await fetch(`${baseUrl}/api/quotes/validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.51',
        },
        body: JSON.stringify({
          cliente: { nome: 'Frota Nacional LTDA', telefone: '71983978870' },
          veiculo: { modelo: 'Scania R450', ano: '2022' },
          peca_solicitada: 'Kit Embreagem',
          role: 'super_admin',
        }),
      });
      assert.equal(shadowRes.status, 422);

      // 4.6 Quote Security Gateway — Reject honeypot bot trap (400)
      const honeypotRes = await fetch(`${baseUrl}/api/quotes/validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.52',
        },
        body: JSON.stringify({
          cliente: { nome: 'Bot', telefone: '71983978870' },
          veiculo: { modelo: 'Scania', ano: '2022' },
          peca_solicitada: 'Spam',
          honeypot: 'http://spam.example.com',
        }),
      });
      assert.equal(honeypotRes.status, 400);
    } finally {
      server.close();
    }
  });

  it('5. Auditoria Gráfica 3D e Responsividade: estabilidade cinemática, 4 subsistemas, 6 viewports e descarte limpo', () => {
    const assembly = createMechanicalAssembly(4);
    try {
      const subsystems = ['all', 'brake', 'engine', 'transmission', 'spring'] as const;
      const viewports = [
        [320, 568],
        [375, 667],
        [430, 932],
        [768, 1024],
        [1366, 768],
        [1920, 1080],
      ] as const;

      for (const sub of subsystems) {
        const kf = computeScrollCameraKeyframe(0.5, sub, null);
        assembly.updateKinematics({
          elapsed: 12.5,
          explosion: kf.explosion,
          focusedSubsystem: sub,
          reducedMotion: false,
        });

        for (const [w, h] of viewports) {
          const framing = computeResponsiveViewportFraming(w, h, kf, sub);
          assert.ok(Number.isFinite(framing.cameraPos[2]) && framing.cameraPos[2] >= 4.0);
          assert.ok(framing.fov >= 30 && framing.fov <= 42);
        }
      }

      assert.equal(computeRealisticFps(18, 1000), 18);
      assert.equal(
        computeAdaptivePixelRatio({
          currentDpr: 1.5,
          measuredFps: 20,
          deviceMaxDpr: 2,
          isMobile: true,
          isSoftwareGl: false,
        }),
        1.35
      );
    } finally {
      assembly.dispose();
    }
  });

  it('6. Auditoria Comercial, CTAs WhatsApp e Exportação de PDF Desacoplada', () => {
    assert.equal(WHATSAPP_NUMBER, '5571983978870');
    assert.equal(WHATSAPP_DISPLAY, '+55 (71) 98397-8870');
    assert.equal(SECONDARY_PHONE_DISPLAY, '+55 (71) 8952-1165');

    const directUrl = buildDirectQuoteWhatsAppUrl({
      modelo: 'Volvo FH 540',
      ano: '2023',
      pecasLista: ['Filtro Separador (Qtd: 2)', 'Mangueira 2SN (Qtd: 4)'],
    });
    assert.ok(directUrl.startsWith('https://wa.me/5571983978870?text='));
    const decodedDirect = decodeURIComponent(directUrl.split('?text=')[1]);
    assert.match(decodedDirect, /Volvo FH 540 2023/);
    assert.match(decodedDirect, /• 1\. Filtro Separador \(Qtd: 2\)/);
    assert.match(decodedDirect, /• 2\. Mangueira 2SN \(Qtd: 4\)/);

    const followUpUrl = buildFollowUpWhatsAppUrl({
      protocol: '#PED-2026-ABCD1234',
      nome: 'Cliente Teste',
      telefone: '(71) 98397-8870',
      veiculo: 'Volvo FH 540 (2023)',
      peca: 'Filtro Separador',
      pecasLista: ['Filtro Separador (Qtd: 2)'],
    });
    assert.ok(followUpUrl.startsWith('https://wa.me/5571983978870?text='));
    assert.match(decodeURIComponent(followUpUrl), /#PED-2026-ABCD1234/);

    const draftPayload = createDraftPdfPayload({
      cart: [
        {
          id: '1',
          sku: 'MNG-MOT-001',
          name: 'Kit Pistão e Anéis Diesel Forged',
          oem: 'A3660300417',
          category: 'Linha Pesada',
          system: 'Motor',
          application: 'OM 366',
          stock: 8,
          demo: true,
          quantity: 2,
        },
      ],
      customerName: 'Oficina Central Diesel',
      phone: '(71) 98397-8870',
      city: 'Salvador / BA',
      vehicle: 'Mercedes-Benz 1620',
      notes: 'Sobremedida 0.50mm',
    });
    assert.match(draftPayload.protocol, /^#COT-/);
    assert.equal(draftPayload.syncState, 'local');

    const filename = buildQuotePdfFilename(draftPayload.protocol, draftPayload.customerName);
    assert.match(filename, /^TEM-DE-TUDO-COT-.*-OFICINA-CENTRAL-DIESEL\.pdf$/);

    const orderRecordUrl = buildWhatsAppUrl({
      id: 'ord-1',
      protocol: '#PED-2026-ORD00001',
      createdAt: '2026-11-17T12:00:00.000Z',
      status: 'Pendente de Cotação',
      cloudState: 'synced',
      customer: { name: 'Oficina Central', phone: '71983978870', city: 'Salvador' },
      vehicle: 'MB 1620',
      notes: 'Peça urgente',
      items: [
        {
          id: '1',
          sku: 'MNG-MOT-001',
          name: 'Kit Pistão',
          quantity: 1,
          manual: false,
          demo: true,
        },
      ],
    });
    assert.ok(orderRecordUrl.startsWith('https://wa.me/5571983978870?text='));

    const orderPdf = createOrderPdfPayload({
      id: 'ord-1',
      protocol: '#PED-2026-ORD00001',
      createdAt: '2026-11-17T12:00:00.000Z',
      status: 'Pendente de Cotação',
      cloudState: 'synced',
      customer: { name: 'Oficina Central', phone: '71983978870', city: 'Salvador' },
      vehicle: 'MB 1620',
      notes: 'Peça urgente',
      items: [
        {
          id: '1',
          sku: 'MNG-MOT-001',
          name: 'Kit Pistão',
          quantity: 1,
          manual: false,
          demo: true,
        },
      ],
    });
    assert.equal(orderPdf.syncState, 'synced');
    assert.equal(orderPdf.protocol, '#PED-2026-ORD00001');
  });

  it('7. Confiança, Empresas, Licitações e Garantia Legal: seção institucional exibe NF-e, atendimento a órgãos públicos e garantia legal de 90 dias sem 3D pesado', () => {
    const appSource = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf-8');
    assert.ok(appSource.includes('Frotas e Empresas (PJ)'));
    assert.ok(appSource.includes('Oficinas e Mecânicos'));
    assert.ok(appSource.includes('Órgãos Públicos e Licitações'));
    assert.ok(appSource.includes('Nota Fiscal (NF-e)'));
    assert.ok(appSource.includes('garantia legal de 90 dias'));
    assert.ok(!appSource.includes('FullSiteScene3D'), 'Landing page não deve montar cena 3D pesada');
  });
});
