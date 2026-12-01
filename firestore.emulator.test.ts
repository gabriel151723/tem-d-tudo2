import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'tem-d-tudo-rules-emulator-test';
const BOOTSTRAPPED_ADMIN_EMAIL = 'gabriel.gold1709@gmail.com';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv: RulesTestEnvironment;

function parseEmulatorHostPort(): { host: string; port: number } {
  const raw = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').trim();
  const [hostPart, portPart] = raw.split(':');
  const host = hostPart || '127.0.0.1';
  const port = Number.parseInt(portPart || '8080', 10) || 8080;
  return { host, port };
}

describe('MISSÃO 08/08 — Regras Reais do Firestore no Firebase Emulator (@firebase/rules-unit-testing)', () => {
  before(async () => {
    const { host, port } = parseEmulatorHostPort();
    const rules = fs.readFileSync(RULES_PATH, 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host,
        port,
        rules,
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();

    // Seed baseline documents bypassing rules (simulating Firebase Admin SDK writes)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const createdAt = Timestamp.fromDate(new Date('2026-11-20T12:00:00.000Z'));

      await setDoc(doc(db, 'admins', 'erp-operator-uid'), {
        uid: 'erp-operator-uid',
        email: 'operador-erp@temdtudo.local',
        role: 'admin',
        createdAt,
      });

      await setDoc(doc(db, 'products', 'MNG-EMU-01'), {
        id: 'MNG-EMU-01',
        sku: 'MNG-EMU-01',
        name: 'Mangueira Hidráulica 2SN 1/2',
        oem: 'OEM-2SN-12',
        category: 'Linha Pesada / Diesel',
        system: 'Mangueiras e Conexões',
        application: 'Caminhões e Máquinas',
        stock: 5,
        demo: false,
      });

      await setDoc(doc(db, 'products', 'MNG-EMU-ZERO'), {
        id: 'MNG-EMU-ZERO',
        sku: 'MNG-EMU-ZERO',
        name: 'Item Descontinuado Sem Estoque',
        category: 'Linha Leve',
        system: 'Filtros',
        stock: 0,
        demo: true,
      });

      // Simulate exact document written by POST /api/quotes/submit via Firebase Admin SDK
      await setDoc(doc(db, 'solicitacoes_orcamento', 'COT-EMU-001'), {
        cliente: {
          nome: 'Transportadora Emulador LTDA',
          telefone: '(71) 98397-8870',
        },
        veiculo: {
          modelo: 'Scania R450 Motor DC13',
          ano: '2023',
        },
        peca_solicitada: 'Mangueira Hidráulica 2SN 1/2 (Qtd: 2)',
        status: 'pendente',
        protocolo: '#PED-2026-EMU001',
        origem: 'site-tem-d-tudo',
        idempotencyKey: 'IDEM-2026-11-20-EMU001',
        data_criacao: createdAt,
      });

      await setDoc(doc(db, 'orders', 'COT-EMU-001'), {
        id: 'COT-EMU-001',
        protocol: '#PED-2026-EMU001',
        status: 'Pendente de Cotação',
        customerName: 'Transportadora Emulador LTDA',
        customerPhone: '(71) 98397-8870',
        customerCity: 'Salvador / BA',
        vehicle: 'Modelo: Scania R450 Motor DC13 | Ano: 2023',
        notes: 'Mangueira Hidráulica 2SN 1/2 (Qtd: 2)',
        itemsCount: 1,
        itemsSummary: '1. [MNG-EMU-01] Mangueira Hidráulica 2SN 1/2 (Qtd: 2)',
        createdAt: '2026-11-20T12:00:00.000Z',
      });

      await setDoc(doc(db, 'quote_idempotency', 'IDEM-2026-11-20-EMU001'), {
        requestId: 'COT-EMU-001',
        protocol: '#PED-2026-EMU001',
        payloadHash: 'a'.repeat(64),
        confirmedAt: '2026-11-20T12:00:00.000Z',
        createdAt,
        expiresAt: Timestamp.fromDate(new Date('2026-11-27T12:00:00.000Z')),
      });

      await setDoc(doc(db, 'quote_rate_limits', 'ip_testbucket'), {
        timestamps: [Date.now()],
        updatedAt: createdAt,
        expiresAt: Timestamp.fromDate(new Date('2026-11-20T12:10:00.000Z')),
      });

      await setDoc(doc(db, 'test', 'connection'), { status: 'ok' });
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  it('1. Acesso anônimo: bloqueia leitura/escrita em PII e coleções internas, permite apenas catálogo público e /test/connection', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();

    // Allowed public reads
    await assertSucceeds(getDoc(doc(anonDb, 'products', 'MNG-EMU-01')));
    await assertSucceeds(getDocs(query(collection(anonDb, 'products'), where('stock', '>=', 0))));
    await assertSucceeds(getDoc(doc(anonDb, 'test', 'connection')));

    // Denied PII reads
    await assertFails(getDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-EMU-001')));
    await assertFails(getDocs(collection(anonDb, 'solicitacoes_orcamento')));
    await assertFails(getDoc(doc(anonDb, 'orders', 'COT-EMU-001')));
    await assertFails(getDocs(collection(anonDb, 'orders')));

    // Valid schema-checked initial quote creation succeeds (used by client fallback when server IAM is absent)
    await assertSucceeds(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'PUB-VALID-001'), {
        cliente: { nome: 'Cliente Valido LTDA', telefone: '71999998888' },
        veiculo: { modelo: 'Scania R450', ano: '2023' },
        peca_solicitada: 'Mangueira Hidraulica 2SN',
        status: 'pendente',
        data_criacao: serverTimestamp(),
      })
    );
    await assertSucceeds(
      setDoc(doc(anonDb, 'orders', 'PUB-VALID-001'), {
        id: 'PUB-VALID-001',
        protocol: '#PED-2026-PUB1',
        status: 'Pendente de Cotação',
        customerName: 'Cliente Valido LTDA',
        customerPhone: '71999998888',
        customerCity: 'Salvador',
        itemsCount: 1,
        itemsSummary: '1. Mangueira Hidraulica 2SN',
        createdAt: '2026-11-20T12:00:00.000Z',
      })
    );

    // Denied forged status / financial fields / shadow fields / overwrite of existing doc
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'FORGE-001'), {
        cliente: { nome: 'Atacante Direto', telefone: '71999998888' },
        veiculo: { modelo: 'Scania', ano: '2023' },
        peca_solicitada: 'Status forjado',
        status: 'concluido',
        data_criacao: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(anonDb, 'orders', 'FORGE-001'), {
        id: 'FORGE-001',
        protocol: '#PED-2026-FRG1',
        status: 'Pendente de Cotação',
        customerName: 'Atacante Direto',
        customerPhone: '71999998888',
        customerCity: 'Salvador',
        itemsCount: 1,
        itemsSummary: '1. Item',
        createdAt: '2026-11-20T12:00:00.000Z',
        totalValue: 0.01,
      })
    );
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-EMU-001'), {
        cliente: { nome: 'Sobrescrita Indevida', telefone: '71999998888' },
        veiculo: { modelo: 'Scania', ano: '2023' },
        peca_solicitada: 'Tentativa de sobrescrever pedido existente',
        status: 'pendente',
        data_criacao: serverTimestamp(),
      })
    );

    // Denied internal server-only collections
    await assertFails(getDoc(doc(anonDb, 'quote_idempotency', 'IDEM-2026-11-20-EMU001')));
    await assertFails(getDoc(doc(anonDb, 'quote_rate_limits', 'ip_testbucket')));
    await assertFails(deleteDoc(doc(anonDb, 'products', 'MNG-EMU-ZERO')));
  });

  it('2. Spoofing de admin (email_verified=false) e usuário comum autenticado são bloqueados em todas operações administrativas', async () => {
    const spoofedDb = testEnv
      .authenticatedContext('spoof-uid', {
        email: BOOTSTRAPPED_ADMIN_EMAIL,
        email_verified: false,
      })
      .firestore();

    await assertFails(getDoc(doc(spoofedDb, 'solicitacoes_orcamento', 'COT-EMU-001')));
    await assertFails(getDoc(doc(spoofedDb, 'orders', 'COT-EMU-001')));

    const regularUserDb = testEnv
      .authenticatedContext('regular-user-01', {
        email: 'usuario-comum@exemplo.local',
        email_verified: true,
      })
      .firestore();

    await assertFails(getDoc(doc(regularUserDb, 'solicitacoes_orcamento', 'COT-EMU-001')));
    await assertFails(
      setDoc(doc(regularUserDb, 'admins', 'regular-user-01'), {
        uid: 'regular-user-01',
        email: 'usuario-comum@exemplo.local',
        role: 'super_admin',
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(regularUserDb, 'products', 'MNG-EMU-01'), { stock: 999 })
    );
  });

  it('3. Operador ERP verificado atualiza orçamento criado pelo servidor (com origem + idempotencyKey), bloqueia mutação imutável, pós-conclusão e exclusão física', async () => {
    const erpAdminDb = testEnv
      .authenticatedContext('erp-operator-uid', {
        email: 'operador-erp@temdtudo.local',
        email_verified: true,
      })
      .firestore();

    // Read & list allowed for verified admin
    const snap = await assertSucceeds(
      getDoc(doc(erpAdminDb, 'solicitacoes_orcamento', 'COT-EMU-001'))
    );
    assert.equal(snap.data()?.origem, 'site-tem-d-tudo');

    // Step 1: Prepare proposal & mark sent ONLY after dispatch confirmation
    await assertSucceeds(
      updateDoc(doc(erpAdminDb, 'solicitacoes_orcamento', 'COT-EMU-001'), {
        status: 'proposta_enviada',
        proposta: '2x Mangueira Hidráulica 2SN 1/2 — Total R$ 640,00',
        valor_total: 640,
        proposta_enviada_em: '2026-11-20T12:15:00.000Z',
        proposta_enviada_canal: 'whatsapp',
        updatedAt: '2026-11-20T12:15:00.000Z',
      })
    );

    // Immutable fields origem / idempotencyKey cannot be altered
    await assertFails(
      updateDoc(doc(erpAdminDb, 'solicitacoes_orcamento', 'COT-EMU-001'), {
        origem: 'adulterado',
      })
    );
    await assertFails(
      updateDoc(doc(erpAdminDb, 'solicitacoes_orcamento', 'COT-EMU-001'), {
        idempotencyKey: 'IDEM-FORJADA',
      })
    );

    // Shadow field rejected
    await assertFails(
      updateDoc(doc(erpAdminDb, 'solicitacoes_orcamento', 'COT-EMU-001'), {
        campoFantasma: true,
      })
    );

    // Step 2: Approve and conclude sale
    await assertSucceeds(
      updateDoc(doc(erpAdminDb, 'solicitacoes_orcamento', 'COT-EMU-001'), {
        status: 'concluido',
        aprovado_em: '2026-11-20T12:30:00.000Z',
        venda_id: 'VND-2026-EMU001',
        updatedAt: '2026-11-20T12:35:00.000Z',
      })
    );

    // Terminal state lock: once concluido, further client edits are denied
    await assertFails(
      updateDoc(doc(erpAdminDb, 'solicitacoes_orcamento', 'COT-EMU-001'), {
        status: 'em_atendimento',
      })
    );

    // Physical deletion of commercial history is permanently denied even for verified admin
    await assertFails(deleteDoc(doc(erpAdminDb, 'solicitacoes_orcamento', 'COT-EMU-001')));
    await assertFails(deleteDoc(doc(erpAdminDb, 'orders', 'COT-EMU-001')));

    // Negative stock blocked; deleting stocked product blocked; deleting zero-stock product allowed
    await assertFails(updateDoc(doc(erpAdminDb, 'products', 'MNG-EMU-01'), { stock: -1 }));
    await assertSucceeds(updateDoc(doc(erpAdminDb, 'products', 'MNG-EMU-01'), { stock: 3 }));
    await assertFails(deleteDoc(doc(erpAdminDb, 'products', 'MNG-EMU-01')));
    await assertSucceeds(deleteDoc(doc(erpAdminDb, 'products', 'MNG-EMU-ZERO')));

    // Even verified admin client SDK cannot touch server-only idempotency/rate-limit stores
    await assertFails(getDoc(doc(erpAdminDb, 'quote_idempotency', 'IDEM-2026-11-20-EMU001')));
    await assertFails(getDoc(doc(erpAdminDb, 'quote_rate_limits', 'ip_testbucket')));
  });
});
