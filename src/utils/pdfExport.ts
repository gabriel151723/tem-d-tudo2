import type { jsPDF } from 'jspdf';
import {
  CartItem,
  OrderRecord,
  OrderSyncState,
  SECONDARY_PHONE_DISPLAY,
  WHATSAPP_DISPLAY,
  buildProtocolFromId,
  generateUid,
  getDisplayProtocol,
} from './catalogLogic';

export interface QuotePdfPayload {
  protocol: string;
  createdAt: string;
  customerName: string;
  phone: string;
  city: string;
  vehicle: string;
  notes: string;
  syncState?: OrderSyncState;
  items: Array<{
    sku: string;
    name: string;
    oem?: string;
    category?: string;
    system?: string;
    quantity: number;
    manual?: boolean;
  }>;
}

export function buildQuotePdfFilename(protocol: string, customerName?: string): string {
  const cleanProtocol = String(protocol || 'COTACAO')
    .replace(/[^a-zA-Z0-9-_]/g, '')
    .toUpperCase();
  const cleanCustomer = String(customerName || 'CLIENTE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28)
    .toUpperCase();

  return `TEM-DE-TUDO-${cleanProtocol || 'COTACAO'}-${cleanCustomer || 'CLIENTE'}.pdf`;
}

export function createDraftPdfPayload(params: {
  cart: CartItem[];
  customerName: string;
  phone: string;
  city: string;
  vehicle: string;
  notes: string;
  protocol?: string;
  syncState?: OrderSyncState;
}): QuotePdfPayload {
  const nowIso = new Date().toISOString();
  const draftId = generateUid();

  return {
    protocol: params.protocol || buildProtocolFromId(draftId, nowIso).replace('#PED-', '#COT-'),
    createdAt: nowIso,
    customerName: params.customerName.trim() || 'Cliente / Oficina (Em Preenchimento)',
    phone: params.phone.trim() || 'Não informado',
    city: params.city.trim() || 'Atendimento Nacional',
    vehicle: params.vehicle.trim() || 'A confirmar na revisão técnica',
    notes: params.notes.trim() || 'Sem observações técnicas adicionais.',
    syncState: params.syncState || 'local',
    items: params.cart.map((item) => ({
      sku: item.sku || 'SOB-DEMANDA',
      name: item.name,
      oem: item.oem,
      category: item.category,
      system: item.system,
      quantity: item.quantity,
      manual: true,
    })),
  };
}

export function createOrderPdfPayload(order: OrderRecord): QuotePdfPayload {
  return {
    protocol: order.protocol,
    createdAt: order.createdAt,
    customerName: order.customer.name || 'Cliente / Empresa',
    phone: order.customer.phone || 'Não informado',
    city: order.customer.city || 'Atendimento Nacional',
    vehicle: order.vehicle || 'Não informado',
    notes: order.notes || 'Sem observações técnicas adicionais.',
    syncState: order.cloudState,
    items: order.items.map((item) => ({
      sku: item.sku || 'SOB-DEMANDA',
      name: item.name,
      quantity: item.quantity,
      manual: true,
    })),
  };
}

const COMPANY_BRAND_NAME = 'TEM DE TUDO';
const COMPANY_BRAND_SUBTITLE = 'AUTO PEÇAS E SERVIÇOS';
const COMPANY_LEGAL_NAME = 'MANGUEIRAS AUTO PEÇAS E SERVIÇOS LTDA';
const COMPANY_CNPJ = '56.994.803/0001-63';
const COMPANY_ADDRESS = 'AV. SÃO RAFAEL, Nº 180, SÃO MARCOS — SALVADOR/BA · CEP 41253-190';
const TERTIARY_PHONE_DISPLAY = '+55 (71) 98749-1709';
const INSTITUTIONAL_QUOTE_FOOTER_MESSAGE =
  'SOMOS TODOS IGUAIS SEM DISTINÇÃO DE COR, RAÇA, GÊNERO, FÉ OU PODER AQUISITIVO. PRINCIPALMENTE PERANTE O ALTÍSSIMO DEUS.';

function toPdfUpper(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLocaleUpperCase('pt-BR');
}

function isConfirmedSyncState(syncState?: OrderSyncState): boolean {
  return syncState === 'synced' || syncState === 'confirmed_db';
}

function formatQuoteDatePtBr(iso: string): string {
  try {
    return toPdfUpper(
      new Date(iso).toLocaleString('pt-BR', {
        timeZone: 'America/Bahia',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    );
  } catch {
    return toPdfUpper(String(iso || '').slice(0, 16));
  }
}

function drawHeader(doc: jsPDF, payload: QuotePdfPayload): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const isConfirmedDb = isConfirmedSyncState(payload.syncState);
  const displayProtocol = toPdfUpper(getDisplayProtocol(payload.protocol, isConfirmedDb));
  const formattedDate = formatQuoteDatePtBr(payload.createdAt);

  // Clean architectural top stripe (slate-950 + signature orange hairline)
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 3.6, 'F');
  doc.setFillColor(234, 88, 12);
  doc.rect(0, 3.6, pageWidth, 1.1, 'F');

  // Subtle off-white letterhead canvas (ink-friendly and executive)
  doc.setFillColor(252, 253, 255);
  doc.rect(0, 4.7, pageWidth, 40.3, 'F');

  // Vector monogram emblem ("TT" industrial badge)
  const emblemX = margin;
  const emblemY = 10.2;
  const emblemSize = 13.5;
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(emblemX, emblemY, emblemSize, emblemSize, 2, 2, 'F');
  // Precision orange top-right corner accent inside emblem
  doc.setFillColor(234, 88, 12);
  doc.rect(emblemX + emblemSize - 3.6, emblemY, 3.6, 2.2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('TT', emblemX + emblemSize / 2, emblemY + 9.2, { align: 'center' });

  // Option 1 Brand identity lockup: TEM DE TUDO (brand) + MANGUEIRAS LTDA (legal issuer)
  const brandX = emblemX + emblemSize + 4.2;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.text(COMPANY_BRAND_NAME, brandX, 15.2);

  doc.setTextColor(234, 88, 12);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text(COMPANY_BRAND_SUBTITLE, brandX, 19.7);

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.1);
  doc.text('PEÇAS NOVAS E SEMINOVAS · LINHA PESADA, MÁQUINAS E HIDRÁULICA', brandX, 23.5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text(`${COMPANY_LEGAL_NAME}  ·  CNPJ: ${COMPANY_CNPJ}`, margin, 29.6);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  doc.text(COMPANY_ADDRESS, margin, 34.1);

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.text(
    `WHATSAPP: ${toPdfUpper(WHATSAPP_DISPLAY)}  ·  COM.: ${toPdfUpper(SECONDARY_PHONE_DISPLAY)}  ·  ${TERTIARY_PHONE_DISPLAY}`,
    margin,
    38.6
  );

  // Right-side Protocol & Status Document Card
  const boxWidth = 63;
  const boxX = pageWidth - margin - boxWidth;
  const boxY = 9.6;
  const boxHeight = 30.2;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.32);
  doc.roundedRect(boxX, boxY, boxWidth, boxHeight, 1.8, 1.8, 'FD');

  // Top hairline accent inside protocol card
  if (isConfirmedDb) {
    doc.setFillColor(16, 185, 129);
  } else {
    doc.setFillColor(245, 158, 11);
  }
  doc.rect(boxX + 0.5, boxY, boxWidth - 1, 1.2, 'F');

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.0);
  doc.text(
    isConfirmedDb ? 'COMPROVANTE DE SOLICITAÇÃO' : 'CÓPIA DE COTAÇÃO (CONFERÊNCIA)',
    boxX + boxWidth / 2,
    boxY + 5.8,
    { align: 'center' }
  );

  doc.setTextColor(isConfirmedDb ? 15 : 146, isConfirmedDb ? 23 : 64, isConfirmedDb ? 42 : 14);
  doc.setFont('courier', 'bold');
  doc.setFontSize(isConfirmedDb ? 10.2 : 8.2);
  doc.text(displayProtocol, boxX + boxWidth / 2, boxY + 12.8, { align: 'center' });

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  doc.text(`EMITIDO EM ${formattedDate}`, boxX + boxWidth / 2, boxY + 18.4, {
    align: 'center',
  });

  // Honest status badge inside protocol card
  const pillWidth = boxWidth - 7;
  const pillX = boxX + 3.5;
  const pillY = boxY + 21.4;
  if (isConfirmedDb) {
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(167, 243, 208);
    doc.setTextColor(6, 95, 70);
  } else {
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(253, 230, 138);
    doc.setTextColor(146, 64, 14);
  }
  doc.setLineWidth(0.25);
  doc.roundedRect(pillX, pillY, pillWidth, 5.4, 1, 1, 'FD');

  const headerStatusText = isConfirmedDb
    ? 'SOLICITAÇÃO REGISTRADA'
    : payload.syncState === 'server_received' || payload.syncState === 'partial_sync'
      ? 'RECEBIDO · AGUARDANDO CONFIRMAÇÃO'
      : payload.syncState === 'failed'
        ? 'NÃO ENVIADO · TENTE NOVAMENTE'
        : 'AGUARDANDO ENVIO PARA A LOJA';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.7);
  doc.text(headerStatusText, boxX + boxWidth / 2, pillY + 3.6, { align: 'center' });

  // Clean bottom hairline separator on letterhead
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(margin, 45, pageWidth - margin, 45);
}

function drawFooter(doc: jsPDF, pageNumber: number, totalPages: number): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.35);
  doc.line(margin, pageHeight - 18.5, pageWidth - margin, pageHeight - 18.5);

  // Subtle orange micro-mark at left of footer divider
  doc.setFillColor(234, 88, 12);
  doc.rect(margin, pageHeight - 18.8, 14, 0.7, 'F');

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.4);
  doc.text(
    `${COMPANY_LEGAL_NAME}  ·  CNPJ ${COMPANY_CNPJ}  ·  AV. SÃO RAFAEL, 180 — SALVADOR/BA`,
    margin,
    pageHeight - 13.1
  );

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.0);
  doc.text(
    `ATENDIMENTO NACIONAL · SEG–SEX 08H–18H · SÁB 08H–12H · WHATSAPP ${toPdfUpper(WHATSAPP_DISPLAY)} · ${toPdfUpper(SECONDARY_PHONE_DISPLAY)} · ${TERTIARY_PHONE_DISPLAY}`,
    margin,
    pageHeight - 9
  );

  doc.setTextColor(71, 85, 105);
  doc.setFont('courier', 'bold');
  doc.setFontSize(7.2);
  doc.text(`PÁG. ${pageNumber} DE ${totalPages}`, pageWidth - margin, pageHeight - 11.2, {
    align: 'right',
  });
}

function drawSectionTitle(
  doc: jsPDF,
  margin: number,
  y: number,
  indexLabel: string,
  title: string,
  rightText?: string
): void {
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setTextColor(234, 88, 12);
  doc.setFont('courier', 'bold');
  doc.setFontSize(8.5);
  doc.text(toPdfUpper(indexLabel), margin, y);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.text(toPdfUpper(title), margin + 7.5, y);

  if (rightText) {
    doc.setTextColor(100, 116, 139);
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.8);
    doc.text(toPdfUpper(rightText), pageWidth - margin, y, { align: 'right' });
  }
}

export async function exportQuoteToPdf(payload: QuotePdfPayload): Promise<string> {
  const { jsPDF: JsPdfConstructor } = await import('jspdf');
  const doc = new JsPdfConstructor({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const isConfirmedDb = isConfirmedSyncState(payload.syncState);

  drawHeader(doc, payload);

  let cursorY = 52;

  // Section 1: Clean 2-Column Identification & Vehicle Application Card
  drawSectionTitle(doc, margin, cursorY, '01.', 'IDENTIFICAÇÃO DO SOLICITANTE E APLICAÇÃO DO VEÍCULO');
  cursorY += 3.5;

  const colGap = 4;
  const leftCardW = (contentWidth - colGap) * 0.48;
  const rightCardW = contentWidth - colGap - leftCardW;
  const rightCardX = margin + leftCardW + colGap;

  const customerText = toPdfUpper(payload.customerName) || 'CLIENTE';
  const phoneText = toPdfUpper(payload.phone) || '-';
  const cityText = toPdfUpper(payload.city) || '-';
  const vehicleText = toPdfUpper(payload.vehicle) || 'NÃO INFORMADO';
  const notesText = toPdfUpper(payload.notes) || 'SEM OBSERVAÇÕES ADICIONAIS.';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  const vehicleLines = doc.splitTextToSize(vehicleText, rightCardW - 8).slice(0, 2);
  const customerLines = doc.splitTextToSize(customerText, leftCardW - 8).slice(0, 2);
  const infoCardHeight = Math.max(31, 22 + Math.max(vehicleLines.length, customerLines.length) * 4.2);

  // Left card: Solicitante
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.32);
  doc.roundedRect(margin, cursorY, leftCardW, infoCardHeight, 1.8, 1.8, 'FD');

  doc.setFillColor(248, 250, 252);
  doc.rect(margin + 0.3, cursorY + 0.3, leftCardW - 0.6, 6.2, 'F');
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, cursorY + 6.5, margin + leftCardW, cursorY + 6.5);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('DADOS DO CLIENTE / EMPRESA', margin + 4, cursorY + 4.4);

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.text('SOLICITANTE', margin + 4, cursorY + 11.2);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.text(customerLines, margin + 4, cursorY + 15.2);

  const contactRowY = cursorY + 16 + customerLines.length * 4;
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.text('WHATSAPP / TELEFONE', margin + 4, contactRowY);
  doc.text('CIDADE / UF', margin + leftCardW * 0.52, contactRowY);

  doc.setTextColor(15, 23, 42);
  doc.setFont('courier', 'bold');
  doc.setFontSize(7.8);
  doc.text(doc.splitTextToSize(phoneText, leftCardW * 0.45)[0] || '-', margin + 4, contactRowY + 4.1);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.text(
    doc.splitTextToSize(cityText, leftCardW * 0.44)[0] || '-',
    margin + leftCardW * 0.52,
    contactRowY + 4.1
  );

  // Right card: Aplicação do Veículo
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.32);
  doc.roundedRect(rightCardX, cursorY, rightCardW, infoCardHeight, 1.8, 1.8, 'FD');

  doc.setFillColor(248, 250, 252);
  doc.rect(rightCardX + 0.3, cursorY + 0.3, rightCardW - 0.6, 6.2, 'F');
  doc.setDrawColor(226, 232, 240);
  doc.line(rightCardX, cursorY + 6.5, rightCardX + rightCardW, cursorY + 6.5);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('APLICAÇÃO E ATENDIMENTO', rightCardX + 4, cursorY + 4.4);

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.text('VEÍCULO / MÁQUINA / IDENTIFICAÇÃO', rightCardX + 4, cursorY + 11.2);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.text(vehicleLines, rightCardX + 4, cursorY + 15.2);

  const modalityRowY = cursorY + 16 + vehicleLines.length * 4;
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.text('MODALIDADE DE ATENDIMENTO', rightCardX + 4, modalityRowY);

  doc.setTextColor(234, 88, 12);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.text(
    'PEÇAS NOVAS E SEMINOVAS · NOTA FISCAL E GARANTIA',
    rightCardX + 4,
    modalityRowY + 4.1
  );

  cursorY += infoCardHeight + 7.5;

  // Section 2: Items Table
  const totalQuantity = payload.items.reduce(
    (acc, item) => acc + (Number(item.quantity) || 1),
    0
  );

  drawSectionTitle(
    doc,
    margin,
    cursorY,
    '02.',
    'RELAÇÃO DE PEÇAS, COMPONENTES E SERVIÇOS SOLICITADOS',
    `${payload.items.length} ${payload.items.length === 1 ? 'ITEM' : 'ITENS'}  ·  ${totalQuantity} UN.`
  );
  cursorY += 3.5;

  const drawTableHeader = (y: number): number => {
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(margin, y, contentWidth, 8.2, 1.4, 1.4, 'F');
    // Square off bottom corners so rows connect cleanly
    doc.rect(margin, y + 5.2, contentWidth, 3, 'F');

    doc.setTextColor(248, 250, 252);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    doc.text('#', margin + 3.2, y + 5.3);
    doc.text('CÓDIGO', margin + 12, y + 5.3);
    doc.text('DESCRIÇÃO DA PEÇA / ITEM', margin + 45, y + 5.3);
    doc.text('MODALIDADE', margin + 141, y + 5.3);
    doc.text('QTD', pageWidth - margin - 4, y + 5.3, { align: 'right' });

    return y + 8.2;
  };

  cursorY = drawTableHeader(cursorY);

  payload.items.forEach((item, index) => {
    const subInfo = [
      item.oem ? `CÓD. ORIGINAL: ${toPdfUpper(item.oem)}` : '',
      item.category ? `LINHA: ${toPdfUpper(item.category)}` : '',
      item.system ? `SISTEMA: ${toPdfUpper(item.system)}` : '',
    ]
      .filter(Boolean)
      .join('  ·  ');

    const itemNameUpper = toPdfUpper(item.name) || 'ITEM SOLICITADO';
    const itemSkuUpper = toPdfUpper(item.sku) || 'SOB-DEMANDA';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);
    const titleLines = doc.splitTextToSize(itemNameUpper, 91);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    const subLines = subInfo ? doc.splitTextToSize(subInfo, 91) : [];
    const rowHeight = Math.max(10.2, titleLines.length * 4.2 + subLines.length * 3.6 + 4);

    if (cursorY + rowHeight > pageHeight - 56) {
      doc.addPage();
      drawHeader(doc, payload);
      cursorY = 52;
      cursorY = drawTableHeader(cursorY);
    }

    // Crisp zebra surface
    if (index % 2 === 0) {
      doc.setFillColor(255, 255, 255);
    } else {
      doc.setFillColor(248, 250, 252);
    }
    doc.rect(margin, cursorY, contentWidth, rowHeight, 'F');

    // Outer side hairlines & bottom row divider
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(margin, cursorY, margin, cursorY + rowHeight);
    doc.line(pageWidth - margin, cursorY, pageWidth - margin, cursorY + rowHeight);
    doc.line(margin, cursorY + rowHeight, pageWidth - margin, cursorY + rowHeight);

    const textBaseY = cursorY + 6;

    // Index
    doc.setTextColor(100, 116, 139);
    doc.setFont('courier', 'bold');
    doc.setFontSize(8);
    doc.text(String(index + 1).padStart(2, '0'), margin + 3.2, textBaseY);

    // Code / Reference
    doc.setTextColor(234, 88, 12);
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.4);
    const codeText = doc.splitTextToSize(itemSkuUpper, 30)[0] || 'SOB-DEMANDA';
    doc.text(codeText, margin + 12, textBaseY);

    // Description
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);
    doc.text(titleLines, margin + 45, textBaseY - 0.3);

    if (subLines.length > 0) {
      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.text(subLines, margin + 45, textBaseY - 0.2 + titleLines.length * 4.2);
    }

    // Modality
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.text('SOB DEMANDA', margin + 141, textBaseY);

    // Quantity
    doc.setTextColor(15, 23, 42);
    doc.setFont('courier', 'bold');
    doc.setFontSize(8.8);
    doc.text(`${item.quantity} UN`, pageWidth - margin - 4, textBaseY, { align: 'right' });

    cursorY += rowHeight;
  });

  // Refined Summary Footer Strip under Table (light slate, high contrast)
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.32);
  doc.roundedRect(margin, cursorY, contentWidth, 8.6, 1.4, 1.4, 'FD');
  // Square top corners to join table cleanly
  doc.setFillColor(241, 245, 249);
  doc.rect(margin + 0.2, cursorY, contentWidth - 0.4, 2.6, 'F');
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.45);
  doc.line(margin, cursorY, pageWidth - margin, cursorY);

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.text('RESUMO QUANTITATIVO DO PEDIDO', margin + 4, cursorY + 5.5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('courier', 'bold');
  doc.setFontSize(8.0);
  doc.text(
    `${payload.items.length} ${payload.items.length === 1 ? 'ITEM' : 'ITENS'}  |  TOTAL: ${totalQuantity} ${totalQuantity === 1 ? 'UNIDADE' : 'UNIDADES'}`,
    pageWidth - margin - 4,
    cursorY + 5.5,
    { align: 'right' }
  );

  cursorY += 13.5;

  // Ensure notes + conditions + status + signatures + institutional message fit cleanly above page footer
  if (cursorY + 95 > pageHeight - 21) {
    doc.addPage();
    drawHeader(doc, payload);
    cursorY = 52;
  }

  // Section 3: Customer Notes + Commercial Conditions (Side-by-Side)
  drawSectionTitle(doc, margin, cursorY, '03.', 'OBSERVAÇÕES DO CLIENTE E CONDIÇÕES DE ATENDIMENTO');
  cursorY += 3.5;

  const notesW = (contentWidth - colGap) * 0.50;
  const condW = contentWidth - colGap - notesW;
  const condX = margin + notesW + colGap;
  const section3H = 27.5;

  // Left: Customer Notes
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.32);
  doc.roundedRect(margin, cursorY, notesW, section3H, 1.8, 1.8, 'FD');

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('ESPECIFICAÇÕES INFORMADAS PELO CLIENTE', margin + 4, cursorY + 5.2);

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.0);
  const noteLines = doc.splitTextToSize(notesText, notesW - 8).slice(0, 4);
  doc.text(noteLines, margin + 4, cursorY + 10);

  // Right: Commercial Conditions
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.32);
  doc.roundedRect(condX, cursorY, condW, section3H, 1.8, 1.8, 'FD');

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('CONDIÇÕES DE FORNECIMENTO', condX + 4, cursorY + 5.2);

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  const conditions = [
    '• CONFERÊNCIA POR PLACA, CHASSI OU CÓDIGO DA PEÇA',
    '• OPÇÕES DE PEÇAS NOVAS (1ª LINHA) E SEMINOVAS',
    '• EMISSÃO DE NOTA FISCAL (NF-E) E GARANTIA LEGAL 90 DIAS',
    '• VALORES, DISPONIBILIDADE E FRETE VIA WHATSAPP',
  ];
  conditions.forEach((line, idx) => {
    doc.text(line, condX + 4, cursorY + 10 + idx * 4.3);
  });

  cursorY += section3H + 5.5;

  // Section 4: Clear Commercial Processing Status Banner (non-technical copy)
  if (isConfirmedDb) {
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(134, 239, 172);
    doc.roundedRect(margin, cursorY, contentWidth, 16.5, 1.6, 1.6, 'FD');
    doc.setTextColor(6, 95, 70);
  } else {
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(252, 211, 77);
    doc.roundedRect(margin, cursorY, contentWidth, 16.5, 1.6, 1.6, 'FD');
    doc.setTextColor(146, 64, 14);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text(
    isConfirmedDb
      ? 'SOLICITAÇÃO REGISTRADA E CONFIRMADA:'
      : 'AVISO IMPORTANTE — CÓPIA PARA CONFERÊNCIA:',
    margin + 4,
    cursorY + 5.1
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  const statusNotice = isConfirmedDb
    ? `ESTA COTAÇÃO FOI RECEBIDA E ENCAMINHADA PARA A EQUIPE COMERCIAL DA ${COMPANY_LEGAL_NAME} (CNPJ ${COMPANY_CNPJ}) SOB O PROTOCOLO ACIMA.`
    : 'ATENÇÃO: ESTE DOCUMENTO É APENAS UMA CÓPIA PARA CONFERÊNCIA E AINDA NÃO FOI RECEBIDO PELA NOSSA LOJA. CONCLUA O ENVIO PELO SITE OU ENCAMINHE ESTE PEDIDO DIRETAMENTE PARA O NOSSO WHATSAPP.';
  const noticeLines = doc.splitTextToSize(statusNotice, contentWidth - 8);
  doc.text(noticeLines, margin + 4, cursorY + 9.3);

  cursorY += 26.5;

  // Clean Executive Signature Lines
  const sigWidth = 76;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(margin + 5, cursorY, margin + 5 + sigWidth, cursorY);
  doc.line(pageWidth - margin - 5 - sigWidth, cursorY, pageWidth - margin - 5, cursorY);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text(COMPANY_LEGAL_NAME, margin + 5 + sigWidth / 2, cursorY + 4.3, {
    align: 'center',
  });
  doc.text('SOLICITANTE DA COTAÇÃO', pageWidth - margin - 5 - sigWidth / 2, cursorY + 4.3, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `CNPJ ${COMPANY_CNPJ} · LOJA TEM DE TUDO`,
    margin + 5 + sigWidth / 2,
    cursorY + 8.1,
    { align: 'center' }
  );
  doc.text(
    doc.splitTextToSize(customerText, sigWidth)[0] || 'CLIENTE',
    pageWidth - margin - 5 - sigWidth / 2,
    cursorY + 8.1,
    { align: 'center' }
  );

  // Institutional Quote Footer Message placed cleanly below the signature fields
  const msgY = cursorY + 14.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.28);
  doc.roundedRect(margin, msgY, contentWidth, 9.5, 1.4, 1.4, 'FD');

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6.4);
  doc.text(INSTITUTIONAL_QUOTE_FOOTER_MESSAGE, pageWidth / 2, msgY + 5.8, {
    align: 'center',
  });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    drawFooter(doc, p, totalPages);
  }

  const filenameProtocol = isConfirmedDb ? toPdfUpper(payload.protocol) : 'RASCUNHO';
  const filename = buildQuotePdfFilename(filenameProtocol, customerText);
  doc.save(filename);
  return filename;
}
