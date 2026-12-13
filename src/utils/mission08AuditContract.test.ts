import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createQuoteSecurityApp } from '../../server';
import { InMemoryTestQuoteRepository } from '../../server/quoteBackend';
import {
  WHATSAPP_NUMBER,
  buildProtocolFromId,
  createOrderRecord,
} from './catalogLogic';
import { DataSyncService, type StorageAdapter } from './dataSync';
import {
  evaluateFirestoreSecurityRule,
  makeRuleTimestamp,
  type RuleAuthContext,
} from './quoteSecurity';

const rootDir = process.cwd();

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

/**
 * Isolated ERP commercial-contract harness representing the shared Firestore
 * data & security contract expected by `gestao-tem-de-tudo` (external repo).
 * Enforces every Firestore Security Rule check on operator mutations, cent-accurate
 * pricing, explicit WhatsApp dispatch confirmation, transactional stock deduction,
 * financial ledger consistency, and full sale-completion idempotency.
 */
interface ContractProposalLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
}

interface ContractFinancialEntry {
  saleId: string;
  requestId: string;
  protocol: string;
  grossTotalCents: number;
  discountCents: number;
  shippingCents: number;
  netTotalCents: number;
  recordedAt: string;
}

type ContractProductRecord = {
  id: string;
  sku: string;
  name: string;
  category: string;
  system: string;
  stock: number;
  demo: boolean;
};

class IsolatedErpContractHarness {
  readonly products = new Map<string, ContractProductRecord>();
  readonly salesByQuoteId = new Map<
    string,
    { saleId: string; requestId: string; protocol: string; netTotalCents: number }
  >();
  readonly financialLedger: ContractFinancialEntry[] = [];
  readonly stockMovements: Array<{
    saleId: string;
    productId: string;
    delta: number;
    stockAfter: number;
  }> = [];

  private readonly adminAuth: RuleAuthContext;
  private readonly adminUids: Set<string>;
  private readonly repo: InMemoryTestQuoteRepository;
  private readonly extendedSolicitacoes = new Map<string, Record<string, unknown>>();
  private readonly extendedOrders = new Map<string, Record<string, unknown>>();
  private stockLock = Promise.resolve();

  constructor(
    repo: InMemoryTestQuoteRepository,
    adminAuth: RuleAuthContext,
    adminUids: Set<string>
  ) {
    this.repo = repo;
    this.adminAuth = adminAuth;
    this.adminUids = adminUids;
  }

  seedProduct(product: {
    id: string;
    sku: string;
    name: string;
    category: string;
    system: string;
    stock: number;
    demo: boolean;
  }) {
    this.products.set(product.id, { ...product });
  }

  /** Step 3: ERP discovers newly registered quote across both shared collections */
  discoverNewQuote(requestId: string) {
    const rawSol = this.repo.solicitacoesOrcamento.get(requestId);
    const rawOrder = this.repo.orders.get(requestId);
    assert.ok(rawSol, 'ERP deve localizar o pedido em solicitacoes_orcamento');
    assert.ok(rawOrder, 'ERP deve localizar o espelho em orders');

    const solDoc: Record<string, unknown> = {
      ...rawSol,
      data_criacao: makeRuleTimestamp(rawSol.data_criacao),
    };
    const orderDoc: Record<string, unknown> = { ...rawOrder };

    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'get',
        path: `/solicitacoes_orcamento/${requestId}`,
        auth: this.adminAuth,
        adminUidsInDb: this.adminUids,
        existingData: solDoc,
      }),
      true,
      'Operador ERP autenticado deve ter permissão de leitura em solicitacoes_orcamento'
    );
    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'get',
        path: `/orders/${requestId}`,
        auth: this.adminAuth,
        adminUidsInDb: this.adminUids,
        existingData: orderDoc,
      }),
      true,
      'Operador ERP autenticado deve ter permissão de leitura em orders'
    );

    this.extendedSolicitacoes.set(requestId, solDoc);
    this.extendedOrders.set(requestId, orderDoc);
    return { solDoc, orderDoc };
  }

  /** Step 4 & 5: Calculate pricing in integer cents and save proposal draft (status remains em_atendimento) */
  prepareAndSaveProposal(params: {
    requestId: string;
    lines: ContractProposalLine[];
    shippingCents: number;
    discountCents: number;
    updatedAt: string;
  }) {
    const existingSol = this.extendedSolicitacoes.get(params.requestId);
    const existingOrder = this.extendedOrders.get(params.requestId);
    assert.ok(existingSol && existingOrder);

    const grossTotalCents = params.lines.reduce((acc, line) => {
      assert.ok(Number.isInteger(line.quantity) && line.quantity > 0);
      assert.ok(Number.isInteger(line.unitPriceCents) && line.unitPriceCents >= 0);
      return acc + line.quantity * line.unitPriceCents;
    }, 0);
    assert.ok(params.discountCents >= 0 && params.discountCents <= grossTotalCents);
    assert.ok(params.shippingCents >= 0);

    const netTotalCents = grossTotalCents - params.discountCents + params.shippingCents;
    const totalBrl = Number((netTotalCents / 100).toFixed(2));
    const proposalText = params.lines
      .map(
        (l) =>
          `${l.quantity}x [${l.sku}] ${l.name} — R$ ${((l.quantity * l.unitPriceCents) / 100)
            .toFixed(2)
            .replace('.', ',')}`
      )
      .join(' | ');

    const nextSol: Record<string, unknown> = {
      ...existingSol,
      status: 'em_atendimento',
      proposta: `${proposalText} | Total: R$ ${totalBrl.toFixed(2).replace('.', ',')}`,
      valor_total: totalBrl,
      updatedAt: params.updatedAt,
    };
    const nextOrder: Record<string, unknown> = {
      ...existingOrder,
      status: 'Em Atendimento',
      totalValue: totalBrl,
      updatedAt: params.updatedAt,
    };

    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'update',
        path: `/solicitacoes_orcamento/${params.requestId}`,
        auth: this.adminAuth,
        adminUidsInDb: this.adminUids,
        existingData: existingSol,
        incomingData: nextSol,
      }),
      true,
      'Salvamento da proposta em solicitacoes_orcamento deve ser aceito pelas regras'
    );
    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'update',
        path: `/orders/${params.requestId}`,
        auth: this.adminAuth,
        adminUidsInDb: this.adminUids,
        existingData: existingOrder,
        incomingData: nextOrder,
      }),
      true,
      'Salvamento da proposta em orders deve ser aceito pelas regras'
    );

    this.extendedSolicitacoes.set(params.requestId, nextSol);
    this.extendedOrders.set(params.requestId, nextOrder);

    return {
      grossTotalCents,
      discountCents: params.discountCents,
      shippingCents: params.shippingCents,
      netTotalCents,
      totalBrl,
      proposalText,
    };
  }

  /** Step 6 & 7: Build WhatsApp message and ONLY transition to proposta_enviada when dispatch is confirmed */
  dispatchProposalViaWhatsApp(params: {
    requestId: string;
    operatorConfirmedSend: boolean;
    sentAt: string;
  }) {
    const existingSol = this.extendedSolicitacoes.get(params.requestId);
    const existingOrder = this.extendedOrders.get(params.requestId);
    assert.ok(existingSol && existingOrder);

    const cliente = existingSol.cliente as { nome: string; telefone: string };
    const phoneDigits = cliente.telefone.replace(/\D/g, '');
    const targetPhone = phoneDigits.startsWith('55') ? phoneDigits : `55${phoneDigits}`;
    const totalBrl = Number(existingSol.valor_total || 0);
    const message = [
      `Olá ${cliente.nome}!`,
      `Segue sua proposta comercial (${String(existingSol.protocolo)}):`,
      String(existingSol.proposta || ''),
      `Valor Total: R$ ${totalBrl.toFixed(2).replace('.', ',')}`,
      `Tem de Tudo Auto Peças e Serviços LTDA`,
    ].join('\n');
    const whatsappUrl = `https://wa.me/${targetPhone}?text=${encodeURIComponent(message)}`;

    if (!params.operatorConfirmedSend) {
      // CRITICAL CONTRACT INVARIANT (Step 7): Do NOT mark proposta_enviada before real confirmation!
      return {
        whatsappUrl,
        markedAsSent: false,
        status: String(existingSol.status),
      };
    }

    const nextSol: Record<string, unknown> = {
      ...existingSol,
      status: 'proposta_enviada',
      proposta_enviada_em: params.sentAt,
      proposta_enviada_canal: 'whatsapp',
      updatedAt: params.sentAt,
    };
    const nextOrder: Record<string, unknown> = {
      ...existingOrder,
      status: 'Proposta Enviada',
      proposalSentAt: params.sentAt,
      updatedAt: params.sentAt,
    };

    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'update',
        path: `/solicitacoes_orcamento/${params.requestId}`,
        auth: this.adminAuth,
        adminUidsInDb: this.adminUids,
        existingData: existingSol,
        incomingData: nextSol,
      }),
      true
    );
    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'update',
        path: `/orders/${params.requestId}`,
        auth: this.adminAuth,
        adminUidsInDb: this.adminUids,
        existingData: existingOrder,
        incomingData: nextOrder,
      }),
      true
    );

    this.extendedSolicitacoes.set(params.requestId, nextSol);
    this.extendedOrders.set(params.requestId, nextOrder);

    return {
      whatsappUrl,
      markedAsSent: true,
      status: 'proposta_enviada',
    };
  }

  /** Step 8: Record customer acceptance */
  recordCustomerAcceptance(requestId: string, approvedAt: string) {
    const existingSol = this.extendedSolicitacoes.get(requestId);
    const existingOrder = this.extendedOrders.get(requestId);
    assert.ok(existingSol && existingOrder);
    assert.equal(
      existingSol.status,
      'proposta_enviada',
      'Aceite só deve ocorrer após proposta efetivamente enviada'
    );

    const nextSol = {
      ...existingSol,
      status: 'aprovado',
      aprovado_em: approvedAt,
      updatedAt: approvedAt,
    };
    const nextOrder = {
      ...existingOrder,
      status: 'Aprovado',
      approvedAt,
      updatedAt: approvedAt,
    };

    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'update',
        path: `/solicitacoes_orcamento/${requestId}`,
        auth: this.adminAuth,
        adminUidsInDb: this.adminUids,
        existingData: existingSol,
        incomingData: nextSol,
      }),
      true
    );
    assert.equal(
      evaluateFirestoreSecurityRule({
        operation: 'update',
        path: `/orders/${requestId}`,
        auth: this.adminAuth,
        adminUidsInDb: this.adminUids,
        existingData: existingOrder,
        incomingData: nextOrder,
      }),
      true
    );

    this.extendedSolicitacoes.set(requestId, nextSol);
    this.extendedOrders.set(requestId, nextOrder);
  }

  /** Step 9, 10, 11, 12: Transactional, idempotent sale completion + atomic stock deduction + financial entry */
  async completeSaleTransactionally(params: {
    requestId: string;
    lines: ContractProposalLine[];
    grossTotalCents: number;
    discountCents: number;
    shippingCents: number;
    completedAt: string;
  }): Promise<{
    saleId: string;
    deduplicated: boolean;
    netTotalCents: number;
  }> {
    let release!: () => void;
    const prev = this.stockLock;
    this.stockLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;

    try {
      // Idempotency guard (Step 12): repeated sale completion does NOT deduct stock twice or duplicate financial entry
      const existingSale = this.salesByQuoteId.get(params.requestId);
      if (existingSale) {
        return {
          saleId: existingSale.saleId,
          deduplicated: true,
          netTotalCents: existingSale.netTotalCents,
        };
      }

      const existingSol = this.extendedSolicitacoes.get(params.requestId);
      const existingOrder = this.extendedOrders.get(params.requestId);
      assert.ok(existingSol && existingOrder);
      assert.equal(existingSol.status, 'aprovado', 'Venda só pode ser concluída após aceite');

      // Validate stock availability across ALL items before mutating anything (atomic all-or-nothing)
      const pendingProductUpdates: Array<{
        productId: string;
        existingProd: ContractProductRecord;
        nextProd: ContractProductRecord;
        qty: number;
      }> = [];

      for (const line of params.lines) {
        const prod = this.products.get(line.productId);
        assert.ok(prod, `Produto ${line.productId} deve existir no estoque`);
        if (prod.stock < line.quantity) {
          throw new Error(`INSUFFICIENT_STOCK:${line.productId}`);
        }
        const nextProd = { ...prod, stock: prod.stock - line.quantity };
        assert.equal(
          evaluateFirestoreSecurityRule({
            operation: 'update',
            path: `/products/${line.productId}`,
            auth: this.adminAuth,
            adminUidsInDb: this.adminUids,
            existingData: prod,
            incomingData: nextProd,
          }),
          true,
          'Baixa de estoque não-negativa deve ser aceita pelas regras do Firestore'
        );
        pendingProductUpdates.push({
          productId: line.productId,
          existingProd: prod,
          nextProd,
          qty: line.quantity,
        });
      }

      const saleId = `VND-${params.requestId}`.slice(0, 128);
      const nextSol = {
        ...existingSol,
        status: 'concluido',
        venda_id: saleId,
        updatedAt: params.completedAt,
      };
      const nextOrder = {
        ...existingOrder,
        status: 'Concluído',
        saleId,
        updatedAt: params.completedAt,
      };

      assert.equal(
        evaluateFirestoreSecurityRule({
          operation: 'update',
          path: `/solicitacoes_orcamento/${params.requestId}`,
          auth: this.adminAuth,
          adminUidsInDb: this.adminUids,
          existingData: existingSol,
          incomingData: nextSol,
        }),
        true
      );
      assert.equal(
        evaluateFirestoreSecurityRule({
          operation: 'update',
          path: `/orders/${params.requestId}`,
          auth: this.adminAuth,
          adminUidsInDb: this.adminUids,
          existingData: existingOrder,
          incomingData: nextOrder,
        }),
        true
      );

      // Atomic commit of stock, quote, order, sale, and financial entry
      for (const item of pendingProductUpdates) {
        this.products.set(item.productId, item.nextProd);
        this.stockMovements.push({
          saleId,
          productId: item.productId,
          delta: -item.qty,
          stockAfter: item.nextProd.stock,
        });
      }

      const netTotalCents =
        params.grossTotalCents - params.discountCents + params.shippingCents;
      this.extendedSolicitacoes.set(params.requestId, nextSol);
      this.extendedOrders.set(params.requestId, nextOrder);
      this.salesByQuoteId.set(params.requestId, {
        saleId,
        requestId: params.requestId,
        protocol: String(existingOrder.protocol),
        netTotalCents,
      });
      this.financialLedger.push({
        saleId,
        requestId: params.requestId,
        protocol: String(existingOrder.protocol),
        grossTotalCents: params.grossTotalCents,
        discountCents: params.discountCents,
        shippingCents: params.shippingCents,
        netTotalCents,
        recordedAt: params.completedAt,
      });

      return { saleId, deduplicated: false, netTotalCents };
    } finally {
      release();
    }
  }

  getSolicitacao(requestId: string) {
    return this.extendedSolicitacoes.get(requestId);
  }

  getOrder(requestId: string) {
    return this.extendedOrders.get(requestId);
  }
}

describe('MISSÃO 08/08 — Auditoria Final: Contrato Integrado de 12 Etapas, Concorrência, Segurança e Legados', () => {
  it('1. Fluxo Integrado Essencial de 12 Etapas (Site -> Backend -> ERP Contrato -> WhatsApp -> Aceite -> Venda/Estoque Transacional -> Idempotência)', async () => {
    const repo = new InMemoryTestQuoteRepository();
    const srv = await startIsolatedServer({
      repository: repo,
      env: { QUOTE_RATE_LIMIT_SALT: 'mission08-contract-salt' },
    });

    const erpAdminAuth: RuleAuthContext = {
      uid: 'erp-operator-01',
      token: { email: 'comercial@temdtudo.local', email_verified: true },
    };
    const adminUids = new Set(['erp-operator-01']);

    try {
      // STEP 1 & 2: Cliente solicita orçamento no site e servidor registra atomicamente nas 2 coleções
      const service = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });

      const quoteInput = {
        customer: {
          name: 'Transportadora Estrada Real LTDA',
          phone: '(71) 98397-8870',
          city: 'Feira de Santana / BA',
        },
        vehicleInfo: {
          model: 'Volvo FH 540 Motor D13C',
          year: '2022',
          plate: 'RDE4F56',
          chassis: '9BVAG40C0NE123456',
        },
        items: [
          {
            sku: 'MNG-HID-2SN',
            name: 'Mangueira Hidráulica Alta Pressão 2SN 1/2 pol',
            quantity: 3,
            manual: false,
          },
          {
            sku: 'FLT-RAC-500',
            name: 'Elemento Filtro Separador Diesel Racor',
            quantity: 2,
            manual: false,
          },
        ],
        notes: 'Entrega urgente para caminhão em manutenção preventiva',
      };

      const siteResult = await service.processQuoteTransaction(quoteInput);
      assert.equal(siteResult.persistedInDatabase, true);
      assert.equal(siteResult.deliveryStage, 'confirmed_db');
      assert.equal(siteResult.deduplicated, false);
      assert.equal(repo.solicitacoesOrcamento.size, 1);
      assert.equal(repo.orders.size, 1);
      assert.equal(repo.idempotency.size, 1);

      // STEP 3: ERP identifica o novo pedido com paridade de protocolo e campos
      const erp = new IsolatedErpContractHarness(repo, erpAdminAuth, adminUids);
      erp.seedProduct({
        id: 'PROD-2SN',
        sku: 'MNG-HID-2SN',
        name: 'Mangueira Hidráulica Alta Pressão 2SN 1/2 pol',
        category: 'Linha Pesada / Diesel',
        system: 'Mangueiras e Conexões',
        stock: 5,
        demo: false,
      });
      erp.seedProduct({
        id: 'PROD-RAC',
        sku: 'FLT-RAC-500',
        name: 'Elemento Filtro Separador Diesel Racor',
        category: 'Linha Pesada / Diesel',
        system: 'Filtros',
        stock: 10,
        demo: false,
      });

      const discovered = erp.discoverNewQuote(siteResult.requestId);
      assert.equal(siteResult.requestId, 'COT-0001');
      assert.equal(siteResult.protocol, '#COT-0001');
      assert.equal(discovered.solDoc.protocolo, siteResult.protocol);
      assert.equal(discovered.orderDoc.protocol, siteResult.protocol);
      assert.equal(discovered.solDoc.origem, 'site_landing');
      assert.equal(discovered.solDoc.origin, 'site_landing');

      // STEP 4 & 5: Operador prepara a proposta e salva valores sem erro de ponto flutuante
      const lines: ContractProposalLine[] = [
        {
          productId: 'PROD-2SN',
          sku: 'MNG-HID-2SN',
          name: 'Mangueira Hidráulica Alta Pressão 2SN 1/2 pol',
          quantity: 3,
          unitPriceCents: 18990, // R$ 189,90 x 3 = R$ 569,70
        },
        {
          productId: 'PROD-RAC',
          sku: 'FLT-RAC-500',
          name: 'Elemento Filtro Separador Diesel Racor',
          quantity: 2,
          unitPriceCents: 12550, // R$ 125,50 x 2 = R$ 251,00
        },
      ];
      const pricing = erp.prepareAndSaveProposal({
        requestId: siteResult.requestId,
        lines,
        shippingCents: 4500, // R$ 45,00
        discountCents: 2070, // R$ 20,70
        updatedAt: '2026-11-20T12:10:00.000Z',
      });
      assert.equal(pricing.grossTotalCents, 82070);
      assert.equal(pricing.netTotalCents, 84500);
      assert.equal(pricing.totalBrl, 845);

      // STEP 6 & 7: WhatsApp monta a mensagem correta; status NÃO vira 'proposta_enviada' antes da confirmação real
      const previewOnly = erp.dispatchProposalViaWhatsApp({
        requestId: siteResult.requestId,
        operatorConfirmedSend: false,
        sentAt: '2026-11-20T12:12:00.000Z',
      });
      assert.equal(previewOnly.markedAsSent, false);
      assert.equal(
        erp.getSolicitacao(siteResult.requestId)?.status,
        'em_atendimento',
        'Abrir prévia do WhatsApp sem confirmar envio NÃO pode alterar status para proposta_enviada'
      );
      assert.ok(previewOnly.whatsappUrl.startsWith(`https://wa.me/${WHATSAPP_NUMBER}?text=`));
      const decodedWa = decodeURIComponent(previewOnly.whatsappUrl.split('?text=')[1]);
      assert.match(decodedWa, new RegExp(siteResult.protocol));
      assert.match(decodedWa, /845,00/);
      assert.match(decodedWa, /Mangueira Hidráulica Alta Pressão 2SN/);

      // Now operator confirms actual WhatsApp dispatch -> status advances to proposta_enviada
      const confirmedDispatch = erp.dispatchProposalViaWhatsApp({
        requestId: siteResult.requestId,
        operatorConfirmedSend: true,
        sentAt: '2026-11-20T12:14:00.000Z',
      });
      assert.equal(confirmedDispatch.markedAsSent, true);
      assert.equal(erp.getSolicitacao(siteResult.requestId)?.status, 'proposta_enviada');
      assert.equal(erp.getOrder(siteResult.requestId)?.status, 'Proposta Enviada');

      // STEP 8: Cliente aceita a proposta
      erp.recordCustomerAcceptance(siteResult.requestId, '2026-11-20T12:25:00.000Z');
      assert.equal(erp.getSolicitacao(siteResult.requestId)?.status, 'aprovado');
      assert.equal(erp.getOrder(siteResult.requestId)?.status, 'Aprovado');

      // STEP 9 & 10: Operador conclui a venda e baixa o estoque transacionalmente
      const saleOutcome = await erp.completeSaleTransactionally({
        requestId: siteResult.requestId,
        lines,
        grossTotalCents: pricing.grossTotalCents,
        discountCents: pricing.discountCents,
        shippingCents: pricing.shippingCents,
        completedAt: '2026-11-20T12:30:00.000Z',
      });
      assert.equal(saleOutcome.deduplicated, false);
      assert.equal(saleOutcome.netTotalCents, 84500);
      assert.equal(erp.products.get('PROD-2SN')?.stock, 2); // 5 - 3
      assert.equal(erp.products.get('PROD-RAC')?.stock, 8); // 10 - 2

      // STEP 11: Histórico e financeiro consistentes; registro concluído bloqueado contra edição/exclusão
      assert.equal(erp.financialLedger.length, 1);
      assert.equal(erp.financialLedger[0].netTotalCents, 84500);
      assert.equal(erp.financialLedger[0].protocol, siteResult.protocol);
      assert.equal(erp.stockMovements.length, 2);
      assert.equal(
        evaluateFirestoreSecurityRule({
          operation: 'update',
          path: `/solicitacoes_orcamento/${siteResult.requestId}`,
          auth: erpAdminAuth,
          adminUidsInDb: adminUids,
          existingData: erp.getSolicitacao(siteResult.requestId),
          incomingData: {
            ...erp.getSolicitacao(siteResult.requestId),
            valor_total: 1,
          },
        }),
        false,
        'Registro concluído não pode ter valor alterado retroativamente'
      );
      assert.equal(
        evaluateFirestoreSecurityRule({
          operation: 'delete',
          path: `/solicitacoes_orcamento/${siteResult.requestId}`,
          auth: erpAdminAuth,
          adminUidsInDb: adminUids,
          existingData: erp.getSolicitacao(siteResult.requestId),
        }),
        false,
        'Histórico comercial concluído não pode ser excluído fisicamente'
      );

      // STEP 12: Tentativas repetidas (tanto no site quanto na conclusão da venda) NÃO duplicam operações
      const secondBrowserService = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });
      // Advance beyond anti-burst cooldown via fresh direct HTTP call with same Idempotency-Key
      const replayRes = await fetch(`${srv.baseUrl}/api/quotes/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': siteResult.order.idempotencyKey!,
        },
        body: JSON.stringify({
          requestId: siteResult.requestId,
          idempotencyKey: siteResult.order.idempotencyKey,
          cliente: {
            nome: quoteInput.customer.name,
            telefone: quoteInput.customer.phone,
          },
          veiculo: {
            modelo: quoteInput.vehicleInfo.model,
            ano: quoteInput.vehicleInfo.year,
          },
          peca_solicitada: siteResult.pecaSolicitada,
        }),
      });
      // Rate limiter minIntervalMs may trigger 429 on immediate replay, OR 200 deduplicated if spaced;
      // either way ZERO duplicate documents may exist!
      assert.ok(replayRes.status === 200 || replayRes.status === 429);
      assert.equal(repo.solicitacoesOrcamento.size, 1);
      assert.equal(repo.orders.size, 1);
      assert.ok(secondBrowserService);

      // Repeated sale completion in ERP must be 100% idempotent
      const replaySale = await erp.completeSaleTransactionally({
        requestId: siteResult.requestId,
        lines,
        grossTotalCents: pricing.grossTotalCents,
        discountCents: pricing.discountCents,
        shippingCents: pricing.shippingCents,
        completedAt: '2026-11-20T12:31:00.000Z',
      });
      assert.equal(replaySale.deduplicated, true);
      assert.equal(replaySale.saleId, saleOutcome.saleId);
      assert.equal(erp.products.get('PROD-2SN')?.stock, 2, 'Estoque não pode ser baixado duas vezes');
      assert.equal(erp.financialLedger.length, 1, 'Lançamento financeiro não pode duplicar');
    } finally {
      await srv.close();
    }
  });

  it('2. Concorrência de Estoque Transacional: duas vendas simultâneas disputando 3 unidades (cada uma pedindo 2) impedem saldo negativo', async () => {
    const repo = new InMemoryTestQuoteRepository();
    const erpAdminAuth: RuleAuthContext = {
      uid: 'erp-operator-01',
      token: { email: 'comercial@temdtudo.local', email_verified: true },
    };
    const adminUids = new Set(['erp-operator-01']);

    // Seed two distinct approved quotes in isolated repo (server allocates COT-0001 and COT-0002)
    const raceIds: string[] = [];
    for (const seedKey of ['RACE-1', 'RACE-2']) {
      const iso = '2026-11-20T13:00:00.000Z';
      const protocol = buildProtocolFromId(seedKey, iso);
      const persisted = await repo.persistQuoteAtomically({
        idempotencyKey: `IDEM-${seedKey}`,
        payloadHash: 'b'.repeat(64),
        requestId: seedKey,
        protocol,
        createdAtIso: iso,
        solicitacao: {
          cliente: { nome: `Cliente ${seedKey}`, telefone: '71988887777' },
          veiculo: { modelo: 'MB Actros', ano: '2023' },
          peca_solicitada: 'Bomba Hidráulica (Qtd: 2)',
          status: 'pendente',
          canonicalStatus: 'novo_pedido',
          protocolo: protocol,
          protocol,
          origem: 'site_landing',
          origin: 'site_landing',
          version: 1,
          cityState: 'Salvador / BA',
          vehicle: {
            summary: 'MB Actros · Ano 2023',
            model: 'MB Actros',
            year: '2023',
          },
          dados_veiculo: 'MB Actros · Ano 2023',
          modelo: 'MB Actros',
          ano: '2023',
          itemsSummary: '1. [PC-AV-01] Bomba Hidráulica (Qtd: 2)',
          itemsCount: 1,
          items: [
            {
              lineId: 'line-1',
              itemType: 'part',
              sku: 'PC-AV-01',
              name: 'Bomba Hidráulica',
              quantity: 2,
              unitPrice: 0,
              madeToOrder: false,
            },
          ],
          idempotencyKey: `IDEM-${seedKey}`,
        },
        orderMirror: {
          id: seedKey,
          canonicalId: seedKey,
          protocol,
          status: 'Pendente de Análise',
          canonicalStatus: 'novo_pedido',
          origin: 'site_landing',
          version: 1,
          customerName: `Cliente ${seedKey}`,
          customerPhone: '71988887777',
          customerCity: 'Salvador / BA',
          vehicle: 'MB Actros · Ano 2023',
          vehicleInfo: {
            summary: 'MB Actros · Ano 2023',
            model: 'MB Actros',
            year: '2023',
          },
          notes: 'Bomba',
          items: [
            {
              lineId: 'line-1',
              itemType: 'part',
              sku: 'PC-AV-01',
              name: 'Bomba Hidráulica',
              quantity: 2,
              unitPrice: 0,
              madeToOrder: false,
            },
          ],
          itemsCount: 1,
          itemsSummary: '1. [PC-AV-01] Bomba Hidráulica (Qtd: 2)',
          createdAt: iso,
        },
      });
      raceIds.push(persisted.requestId);
    }

    assert.deepEqual(raceIds, ['COT-0001', 'COT-0002']);

    const erp = new IsolatedErpContractHarness(repo, erpAdminAuth, adminUids);
    erp.seedProduct({
      id: 'BMB-01',
      sku: 'BMB-01',
      name: 'Bomba Hidráulica',
      category: 'Linha Pesada / Diesel',
      system: 'Hidráulica',
      stock: 3, // Only 3 units in stock!
      demo: false,
    });

    const line: ContractProposalLine = {
      productId: 'BMB-01',
      sku: 'BMB-01',
      name: 'Bomba Hidráulica',
      quantity: 2,
      unitPriceCents: 100000,
    };

    for (const id of raceIds) {
      erp.discoverNewQuote(id);
      erp.prepareAndSaveProposal({
        requestId: id,
        lines: [line],
        shippingCents: 0,
        discountCents: 0,
        updatedAt: '2026-11-20T13:05:00.000Z',
      });
      erp.dispatchProposalViaWhatsApp({
        requestId: id,
        operatorConfirmedSend: true,
        sentAt: '2026-11-20T13:06:00.000Z',
      });
      erp.recordCustomerAcceptance(id, '2026-11-20T13:07:00.000Z');
    }

    const results = await Promise.allSettled([
      erp.completeSaleTransactionally({
        requestId: raceIds[0],
        lines: [line],
        grossTotalCents: 200000,
        discountCents: 0,
        shippingCents: 0,
        completedAt: '2026-11-20T13:08:00.000Z',
      }),
      erp.completeSaleTransactionally({
        requestId: raceIds[1],
        lines: [line],
        grossTotalCents: 200000,
        discountCents: 0,
        shippingCents: 0,
        completedAt: '2026-11-20T13:08:01.000Z',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1, 'Apenas 1 venda pode ser concluída com 3 unidades em estoque');
    assert.equal(rejected.length, 1, 'A segunda venda concorrente deve falhar sem deixar estoque negativo');
    assert.equal(erp.products.get('BMB-01')?.stock, 1);
    assert.equal(erp.financialLedger.length, 1);
  });

  it('3. Auditoria de Segurança HTTP, Legados, saveOrder Unificado e Pipeline CI/CD', async () => {
    // 3.1 Legacy files must be permanently removed
    assert.equal(
      fs.existsSync(path.join(rootDir, 'public/assets/aistudio/index_2d5d3030.html')),
      false,
      'Arquivo legado public/assets/aistudio/index_2d5d3030.html não pode existir'
    );
    assert.equal(
      fs.existsSync(path.join(rootDir, 'public/og-share-card.svg')),
      false,
      'Cartão social legado public/og-share-card.svg não pode existir'
    );

    // 3.2 Zero raw innerHTML or dangerouslySetInnerHTML in frontend src/
    const walkSrc = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkSrc(full));
        else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
          out.push(full);
        }
      }
      return out;
    };
    for (const file of walkSrc(path.join(rootDir, 'src'))) {
      const code = fs.readFileSync(file, 'utf8');
      assert.ok(!code.includes('dangerouslySetInnerHTML'), `dangerouslySetInnerHTML proibido: ${file}`);
      assert.ok(!code.includes('.innerHTML'), `innerHTML proibido: ${file}`);
    }

    // 3.3 DataSyncService.saveOrder routes through server backend (no direct client setDoc)
    const dataSyncCode = fs.readFileSync(path.join(rootDir, 'src/utils/dataSync.ts'), 'utf8');
    assert.ok(!dataSyncCode.includes('setDoc('), 'dataSync.ts não deve fazer escrita direta client-side no Firestore');

    const repo = new InMemoryTestQuoteRepository();
    const srv = await startIsolatedServer({
      repository: repo,
      env: { VERCEL: '1', VERCEL_ENV: 'production', QUOTE_RATE_LIMIT_SALT: 'salt-sec' },
    });

    try {
      // 3.4 Security headers + hardened production /api/health (no raw env var names leaked)
      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.match(healthRes.headers.get('permissions-policy') || '', /camera=\(\)/);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      assert.equal('missingServerVars' in healthJson, false, 'Em produção Vercel, /api/health não deve listar nomes internos de env vars');
      assert.equal(healthJson.missingServerVarsCount, 0);

      // 3.5 /api/quotes/validate rejects non-JSON Content-Type with 415
      const badCtRes = await fetch(`${srv.baseUrl}/api/quotes/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'invalid',
      });
      assert.equal(badCtRes.status, 415);

      // 3.6 Legacy saveOrder() delegates to /api/quotes/submit and persists atomically
      const service = new DataSyncService({
        storage: new MemoryStorage(),
        serverEndpointUrl: `${srv.baseUrl}/api/quotes/submit`,
      });
      const orderRecord = createOrderRecord(
        {
          customer: {
            name: 'Oficina SaveOrder Unificado',
            phone: '(71) 98397-8870',
            city: 'Salvador / BA',
          },
          vehicle: 'Modelo: Iveco Stralis | Ano: 2021',
          notes: 'Bomba Dágua',
          items: [
            {
              id: 'i-1',
              sku: 'SOB-DEMANDA',
              name: 'Bomba Dágua Iveco Stralis',
              quantity: 1,
              manual: true,
              demo: false,
            },
          ],
        },
        'COT-SAVEORDER-01',
        '2026-11-20T14:00:00.000Z',
        true
      );
      const saved = await service.saveOrder(orderRecord);
      assert.equal(saved.persistedInDatabase, true);
      assert.equal(saved.cloudState, 'synced');
      assert.equal(repo.solicitacoesOrcamento.size, 1);
      assert.equal(repo.orders.size, 1);
    } finally {
      await srv.close();
    }

    // 3.7 Verify vercel.json security headers, firebase.json, emulator suite, and GitHub Actions CI workflow
    const vercelCfg = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8')
    ) as { headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }> };
    assert.ok(Array.isArray(vercelCfg.headers) && vercelCfg.headers.length >= 2);
    assert.ok(fs.existsSync(path.join(rootDir, 'firebase.json')));
    assert.ok(fs.existsSync(path.join(rootDir, 'firestore.emulator.test.ts')));
    const ciYaml = fs.readFileSync(path.join(rootDir, '.github/workflows/ci.yml'), 'utf8');
    assert.match(ciYaml, /firebase emulators:exec --only firestore/);
    assert.match(ciYaml, /npm run lint:rules/);
    assert.match(ciYaml, /npm run build/);
    assert.ok(!/FIREBASE_PRIVATE_KEY|BEGIN PRIVATE KEY|AIza/.test(ciYaml));
  });
});
