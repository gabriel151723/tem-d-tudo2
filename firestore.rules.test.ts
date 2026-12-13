import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  QuoteSecurityError,
  RuleAuthContext,
  SlidingWindowRateLimiter,
  evaluateFirestoreSecurityRule,
  makeRuleTimestamp,
  validateAndSanitizeQuoteInput,
} from './src/utils/quoteSecurity';

const SERVER_TIME_ISO = '2026-11-16T16:00:00.000Z';

const UNPRIVILEGED_USER_AUTH: RuleAuthContext = {
  uid: 'user-comum-001',
  token: {
    email: 'visitante-autenticado@exemplo.local',
    email_verified: true,
  },
};

const SPOOFED_UNVERIFIED_ADMIN_AUTH: RuleAuthContext = {
  uid: 'spoof-uid-999',
  token: {
    email: BOOTSTRAPPED_ADMIN_EMAIL,
    email_verified: false,
  },
};

const VERIFIED_ADMIN_BY_COLLECTION_AUTH: RuleAuthContext = {
  uid: 'admin-erp-001',
  token: {
    email: 'gestor-erp@exemplo.local',
    email_verified: true,
  },
};

const ADMIN_UIDS_IN_DB = new Set<string>(['admin-erp-001']);

const VALID_SOLICITACAO_CREATE = {
  cliente: {
    nome: 'Oficina Teste Fictícia LTDA',
    telefone: '71900001111',
  },
  veiculo: {
    modelo: 'Caminhão Teste Modelo X Motor 6cc',
    ano: '2022',
  },
  peca_solicitada: 'Mangueira Hidráulica 2SN 1/2 pol (Qtd: 2)',
  status: 'pendente',
  protocolo: '#PED-2026-TEST001',
  origem: 'site-tem-d-tudo',
  idempotencyKey: 'IDEM-2026-11-16-TESTKEY001',
  data_criacao: makeRuleTimestamp(SERVER_TIME_ISO),
};

const VALID_ORDER_CREATE = {
  id: 'ORD-TEST-001',
  protocol: '#PED-2026-TEST001',
  status: 'Pendente de Cotação',
  customerName: 'Oficina Teste Fictícia LTDA',
  customerPhone: '71900001111',
  customerCity: 'Cidade Teste / UF',
  vehicle: 'Modelo: Caminhão Teste Modelo X Motor 6cc | Ano: 2022',
  notes: 'Mangueira Hidráulica 2SN 1/2 pol (Qtd: 2)',
  itemsCount: 1,
  itemsSummary: '1. [SOB-DEMANDA] Mangueira Hidráulica 2SN 1/2 pol (Qtd: 2)',
  createdAt: SERVER_TIME_ISO,
};

const VALID_PRODUCT = {
  id: 'MNG-TEST-01',
  sku: 'MNG-TEST-01',
  name: 'Componente Mecânico de Teste',
  oem: 'OEM-0001',
  category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
  system: 'Mangueiras e Conexões',
  application: 'Aplicação técnica sintética para teste',
  stock: 10,
  demo: false,
};

test('1. Structural parity: firestore.rules and DRAFT_firestore.rules are synchronized, block public create, protect history, and enforce RBAC + PII isolation', () => {
  const rulesText = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  const draftText = fs.readFileSync(path.resolve('DRAFT_firestore.rules'), 'utf8');

  assert.equal(
    rulesText.trim(),
    draftText.trim(),
    'firestore.rules and DRAFT_firestore.rules must be 100% synchronized'
  );

  // Verify no blanket allow read, write: if true exists
  assert.equal(/allow\s+read,\s*write:\s*if\s+true/.test(rulesText), false);

  // Verify default deny catch-all exists
  assert.match(
    rulesText,
    /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/
  );

  // Verify isAdmin() enforces email_verified == true and checks /admins/$(request.auth.uid)
  assert.match(rulesText, /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(
    rulesText,
    /exists\(\/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\)\)/
  );

  // Verify orders and solicitacoes_orcamento require isAdmin() for get, list, create, update, and permanently deny delete
  assert.match(rulesText, /match\s+\/orders\/\{orderId\}[\s\S]*?allow\s+get:\s*if\s+isAdmin\(\)/);
  assert.match(rulesText, /match\s+\/orders\/\{orderId\}[\s\S]*?allow\s+list:\s*if\s+isAdmin\(\)/);
  assert.match(
    rulesText,
    /match\s+\/orders\/\{orderId\}[\s\S]*?allow\s+create:\s*if\s+isValidId\(orderId\)/
  );
  assert.match(
    rulesText,
    /match\s+\/orders\/\{orderId\}[\s\S]*?allow\s+update:\s*if\s+isAdmin\(\)/
  );
  assert.match(rulesText, /match\s+\/orders\/\{orderId\}[\s\S]*?allow\s+delete:\s*if\s+false;/);

  assert.match(
    rulesText,
    /match\s+\/solicitacoes_orcamento\/\{solicitacaoId\}[\s\S]*?allow\s+get:\s*if\s+isAdmin\(\)/
  );
  assert.match(
    rulesText,
    /match\s+\/solicitacoes_orcamento\/\{solicitacaoId\}[\s\S]*?allow\s+list:\s*if\s+isAdmin\(\)/
  );
  assert.match(
    rulesText,
    /match\s+\/solicitacoes_orcamento\/\{solicitacaoId\}[\s\S]*?allow\s+create:\s*if\s+isValidId\(solicitacaoId\)/
  );
  assert.match(
    rulesText,
    /match\s+\/solicitacoes_orcamento\/\{solicitacaoId\}[\s\S]*?allow\s+update:\s*if\s+isAdmin\(\)/
  );
  assert.match(
    rulesText,
    /match\s+\/solicitacoes_orcamento\/\{solicitacaoId\}[\s\S]*?allow\s+delete:\s*if\s+false;/
  );

  // Verify serverTimestamp consistency and immutability of origem / idempotencyKey
  assert.match(rulesText, /incoming\(\)\.data_criacao\s*==\s*request\.time/);
  assert.match(rulesText, /incoming\(\)\.status\s*==\s*'pendente'/);
  assert.match(rulesText, /incoming\(\)\.origem\s*==\s*existing\(\)\.origem/);
  assert.match(rulesText, /incoming\(\)\.idempotencyKey\s*==\s*existing\(\)\.idempotencyKey/);
});

test('2. Criação pública estritamente validada: aceita orçamento válido em estado inicial e rejeita fraude de status/valor/campos extras', () => {
  // Valid initial quote creation succeeds
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: null,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: VALID_SOLICITACAO_CREATE,
    }),
    true
  );

  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/orders/ORD-TEST-001',
      auth: null,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: VALID_ORDER_CREATE,
    }),
    true
  );

  // Forged status or financial/ERP fields on public create are strictly rejected
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/solicitacoes_orcamento/SOL-FORGE-001',
      auth: null,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: { ...VALID_SOLICITACAO_CREATE, status: 'concluido' },
    }),
    false
  );

  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/orders/ORD-FORGE-001',
      auth: null,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: {
        ...VALID_ORDER_CREATE,
        id: 'ORD-FORGE-001',
        totalValue: 0.01,
      },
    }),
    false
  );
});

test('3. Visitante não consegue consultar pedidos privados (get / list bloqueados em orders e solicitacoes_orcamento)', () => {
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'get',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: null,
      existingData: VALID_SOLICITACAO_CREATE,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'list',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: null,
      existingData: VALID_SOLICITACAO_CREATE,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'get',
      path: '/orders/ORD-TEST-001',
      auth: null,
      existingData: VALID_ORDER_CREATE,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'list',
      path: '/orders/ORD-TEST-001',
      auth: null,
      existingData: VALID_ORDER_CREATE,
    }),
    false
  );
});

test('4. Proteção contra alteração indevida e exclusão física de histórico (mesmo por admin)', () => {
  // Unauthenticated update/delete blocked
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: null,
      existingData: VALID_SOLICITACAO_CREATE,
      incomingData: { ...VALID_SOLICITACAO_CREATE, status: 'cancelado' },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'delete',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: null,
      existingData: VALID_SOLICITACAO_CREATE,
    }),
    false
  );

  // Even verified admins cannot physically delete historical orders or quotes (logical cancel only)
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'delete',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_SOLICITACAO_CREATE,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'delete',
      path: '/orders/ORD-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_ORDER_CREATE,
    }),
    false
  );

  // Product with positive stock cannot be physically deleted by accident
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'delete',
      path: '/products/MNG-TEST-01',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_PRODUCT,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'delete',
      path: '/products/MNG-TEST-01',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: { ...VALID_PRODUCT, stock: 0 },
    }),
    true
  );
});

test('5. Usuário sem privilégios ou com e-mail não verificado não consegue executar operações administrativas', () => {
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'get',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: UNPRIVILEGED_USER_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_SOLICITACAO_CREATE,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/products/MNG-TEST-01',
      auth: UNPRIVILEGED_USER_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      incomingData: VALID_PRODUCT,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: `/admins/${UNPRIVILEGED_USER_AUTH.uid}`,
      auth: UNPRIVILEGED_USER_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: {
        uid: UNPRIVILEGED_USER_AUTH.uid,
        email: 'visitante-autenticado@exemplo.local',
        role: 'super_admin',
        createdAt: makeRuleTimestamp(SERVER_TIME_ISO),
      },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'get',
      path: '/orders/ORD-TEST-001',
      auth: SPOOFED_UNVERIFIED_ADMIN_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_ORDER_CREATE,
    }),
    false
  );
});

test('6. Payloads inválidos, shadow fields, imutabilidade, estoque negativo, honeypot e excesso de rate-limit são rejeitados', () => {
  // 6.1 Forged status on admin create ('concluido' instead of 'pendente')
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/solicitacoes_orcamento/SOL-TEST-002',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: {
        ...VALID_SOLICITACAO_CREATE,
        status: 'concluido',
      },
    }),
    false
  );

  // 6.2 Forged client timestamp != request.time
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/solicitacoes_orcamento/SOL-TEST-002',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: {
        ...VALID_SOLICITACAO_CREATE,
        data_criacao: makeRuleTimestamp('2020-01-01T00:00:00.000Z'),
      },
    }),
    false
  );

  // 6.3 Shadow field injection inside nested cliente map
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_SOLICITACAO_CREATE,
      incomingData: {
        ...VALID_SOLICITACAO_CREATE,
        cliente: {
          ...VALID_SOLICITACAO_CREATE.cliente,
          isAdmin: true,
        },
      },
    }),
    false
  );

  // 6.4 Attempt to mutate immutable origem or idempotencyKey
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_SOLICITACAO_CREATE,
      incomingData: {
        ...VALID_SOLICITACAO_CREATE,
        origem: 'forged-origin',
      },
    }),
    false
  );

  // 6.5 Attempt to update already finalized ('concluido') record is blocked
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: { ...VALID_SOLICITACAO_CREATE, status: 'concluido' },
      incomingData: { ...VALID_SOLICITACAO_CREATE, status: 'em_atendimento' },
    }),
    false
  );

  // 6.6 Negative stock update rejected
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/products/MNG-TEST-01',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_PRODUCT,
      incomingData: { ...VALID_PRODUCT, stock: -1 },
    }),
    false
  );

  // 6.7 Oversized peca_solicitada (> 4000 chars) rejected by both gateway validator and Firestore rules
  const oversizedText = 'X'.repeat(4005);
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_SOLICITACAO_CREATE,
      incomingData: {
        ...VALID_SOLICITACAO_CREATE,
        peca_solicitada: oversizedText,
      },
    }),
    false
  );

  assert.throws(
    () =>
      validateAndSanitizeQuoteInput({
        cliente: { nome: 'Oficina Teste', telefone: '71900001111' },
        veiculo: { modelo: 'Trator Teste', ano: '2021' },
        peca_solicitada: oversizedText,
      }),
    (err: unknown) =>
      err instanceof QuoteSecurityError && err.code === 'INVALID_PART_DESCRIPTION'
  );

  // 6.8 Honeypot anti-spam trap blocks automated bots
  assert.throws(
    () =>
      validateAndSanitizeQuoteInput({
        cliente: { nome: 'Oficina Teste', telefone: '71900001111' },
        veiculo: { modelo: 'Trator Teste', ano: '2021' },
        peca_solicitada: 'Bomba Hidráulica',
        honeypot: 'http://spam-bot.example.com',
      }),
    (err: unknown) =>
      err instanceof QuoteSecurityError && err.code === 'SPAM_HONEYPOT_TRIGGERED'
  );

  // 6.9 Sliding-window rate limiter blocks burst/flood attacks
  const limiter = new SlidingWindowRateLimiter(3, 60_000, 1000);
  const t0 = 1_700_000_000_000;
  assert.equal(limiter.checkAndRecord('203.0.113.10', t0).allowed, true);
  assert.equal(limiter.checkAndRecord('203.0.113.10', t0 + 200).allowed, false);
  assert.equal(limiter.checkAndRecord('203.0.113.10', t0 + 1500).allowed, true);
  assert.equal(limiter.checkAndRecord('203.0.113.10', t0 + 3000).allowed, true);
  const fourth = limiter.checkAndRecord('203.0.113.10', t0 + 4500);
  assert.equal(fourth.allowed, false);
  assert.equal(fourth.remaining, 0);
});

test('7. Operações administrativas autorizadas do ERP (incluindo documento com origem + idempotencyKey) continuam funcionando normalmente', () => {
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'get',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_SOLICITACAO_CREATE,
    }),
    true
  );

  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'list',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_SOLICITACAO_CREATE,
    }),
    true
  );

  // Update proposal + status + valor_total on a server-created document containing origem + idempotencyKey
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/solicitacoes_orcamento/SOL-TEST-001',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_SOLICITACAO_CREATE,
      incomingData: {
        ...VALID_SOLICITACAO_CREATE,
        status: 'proposta_enviada',
        protocolo: '#PED-2026-TEST001',
        proposta: 'Valor unitário R$ 480,00 + Frete Sedex',
        observacoes: 'Prazo de despacho: 24h',
        valor_total: 960,
        proposta_enviada_em: '2026-11-16T16:20:00.000Z',
        proposta_enviada_canal: 'whatsapp',
        updatedAt: '2026-11-16T16:20:00.000Z',
      },
    }),
    true
  );

  // Admin can create and update catalog products
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/products/MNG-TEST-01',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      incomingData: VALID_PRODUCT,
    }),
    true
  );

  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/products/MNG-TEST-01',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: VALID_PRODUCT,
      incomingData: {
        ...VALID_PRODUCT,
        stock: 25,
      },
    }),
    true
  );
});

test('8. Envio direto estruturado (ERP) e contador monotônico /erp_metadata/quote_counter (#COT-0001) são validados com rigor', () => {
  // 8.1 Structured ERP quote create via client Web SDK succeeds with unitPrice === 0
  const structuredQuoteCreate = {
    ...VALID_SOLICITACAO_CREATE,
    protocolo: '#COT-0001',
    origem: 'site_landing',
    origin: 'site_landing',
    cityState: 'Salvador/BA',
    vehicle: {
      summary: 'Modelo: Hilux 2.8 Diesel | Ano: 2022',
      model: 'Hilux 2.8 Diesel',
      year: '2022',
      licensePlate: 'ABC1D23',
    },
    rawPartsText: VALID_SOLICITACAO_CREATE.peca_solicitada,
    items: [
      {
        lineId: 'line-1',
        itemType: 'part',
        sku: 'PC-AV-01',
        name: 'Bomba de Óleo',
        description: 'Original diesel',
        quantity: 1,
        unitPrice: 0,
        madeToOrder: false,
      },
      {
        lineId: 'line-2',
        itemType: 'service',
        sku: 'SVR-AV-01',
        name: 'Prensagem de Mangueira 2SN',
        quantity: 2,
        unitPrice: 0,
        madeToOrder: true,
      },
    ],
  };

  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/solicitacoes_orcamento/COT-0001',
      auth: null,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: structuredQuoteCreate,
    }),
    true
  );

  // 8.2 Forged non-zero unitPrice or shadow field inside items[0] is blocked on public create
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/solicitacoes_orcamento/COT-0002',
      auth: null,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: {
        ...structuredQuoteCreate,
        items: [{ ...structuredQuoteCreate.items[0], unitPrice: 150 }],
      },
    }),
    false
  );

  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/solicitacoes_orcamento/COT-0003',
      auth: null,
      requestTimeIso: SERVER_TIME_ISO,
      incomingData: {
        ...structuredQuoteCreate,
        items: [{ ...structuredQuoteCreate.items[0], isAdmin: true }],
      },
    }),
    false
  );

  // 8.3 /erp_metadata/quote_counter allows single-doc get, create(lastCode=1), and strictly +1 update
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'get',
      path: '/erp_metadata/quote_counter',
      auth: null,
    }),
    true
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'get',
      path: '/erp_metadata/secrets',
      auth: null,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'list',
      path: '/erp_metadata/quote_counter',
      auth: null,
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/erp_metadata/quote_counter',
      auth: null,
      incomingData: { lastCode: 1, updatedAt: SERVER_TIME_ISO },
    }),
    true
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'create',
      path: '/erp_metadata/quote_counter',
      auth: null,
      incomingData: { lastCode: 50, updatedAt: SERVER_TIME_ISO },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/erp_metadata/quote_counter',
      auth: null,
      existingData: { lastCode: 7, updatedAt: SERVER_TIME_ISO },
      incomingData: { lastCode: 8, updatedAt: '2026-11-16T16:05:00.000Z' },
    }),
    true
  );
  // Decrement, jump, shadow field, or delete are strictly rejected
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/erp_metadata/quote_counter',
      auth: null,
      existingData: { lastCode: 7, updatedAt: SERVER_TIME_ISO },
      incomingData: { lastCode: 6, updatedAt: '2026-11-16T16:05:00.000Z' },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'update',
      path: '/erp_metadata/quote_counter',
      auth: null,
      existingData: { lastCode: 7, updatedAt: SERVER_TIME_ISO },
      incomingData: { lastCode: 10, updatedAt: '2026-11-16T16:05:00.000Z' },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreSecurityRule({
      operation: 'delete',
      path: '/erp_metadata/quote_counter',
      auth: VERIFIED_ADMIN_BY_COLLECTION_AUTH,
      adminUidsInDb: ADMIN_UIDS_IN_DB,
      existingData: { lastCode: 7, updatedAt: SERVER_TIME_ISO },
    }),
    false
  );
});

