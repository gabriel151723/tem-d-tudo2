import {
  OrderRecord,
  WHATSAPP_NUMBER,
  VehicleIdentification,
  clampQuantity,
  formatVehicleIdentification,
  getDisplayProtocol,
} from './catalogLogic';

export type HoseBraidOption = '1SN' | '2SN' | '4SP' | '4SH';
export type HoseDiameterOption =
  | '1/4"'
  | '3/8"'
  | '1/2"'
  | '5/8"'
  | '3/4"'
  | '1"'
  | '1.1/4"'
  | '1.1/2"'
  | '2"';
export type HoseFittingType = 'JIC 37°' | 'BSP' | 'NPT' | 'ORFS' | 'DKO Métrico' | 'Flange SAE';
export type HoseFittingAngle = 'Reto' | '45°' | '90°';

export interface HydraulicHoseSpec {
  braid: HoseBraidOption;
  diameter: HoseDiameterOption;
  lengthValue: string;
  lengthUnit: 'm' | 'cm';
  end1Type: HoseFittingType;
  end1Angle: HoseFittingAngle;
  end2Type: HoseFittingType;
  end2Angle: HoseFittingAngle;
  quantity: number;
}

export const HOSE_BRAID_OPTIONS: readonly { value: HoseBraidOption; label: string }[] = [
  { value: '1SN', label: '1SN (1 trama aço)' },
  { value: '2SN', label: '2SN (2 tramas aço)' },
  { value: '4SP', label: '4SP (4 espirais)' },
  { value: '4SH', label: '4SH (Alta pressão)' },
] as const;

export const HOSE_DIAMETER_OPTIONS: readonly HoseDiameterOption[] = [
  '1/4"',
  '3/8"',
  '1/2"',
  '5/8"',
  '3/4"',
  '1"',
  '1.1/4"',
  '1.1/2"',
  '2"',
] as const;

export const HOSE_FITTING_TYPES: readonly HoseFittingType[] = [
  'JIC 37°',
  'BSP',
  'NPT',
  'ORFS',
  'DKO Métrico',
  'Flange SAE',
] as const;

export const HOSE_FITTING_ANGLES: readonly HoseFittingAngle[] = [
  'Reto',
  '45°',
  '90°',
] as const;

export function buildHydraulicHoseDescription(spec: HydraulicHoseSpec): {
  description: string;
  techNote: string;
  quantity: number;
} {
  const cleanLength = spec.lengthValue.trim().replace(/,/g, '.');
  const lengthLabel = cleanLength
    ? `${cleanLength}${spec.lengthUnit === 'm' ? 'm' : 'cm'}`
    : 'comprimento a confirmar';

  const sameEnds =
    spec.end1Type === spec.end2Type && spec.end1Angle === spec.end2Angle;
  const endsNote = sameEnds
    ? `Terminais ${spec.end1Type} ${spec.end1Angle} nas duas pontas`
    : `Ponta 1: ${spec.end1Type} ${spec.end1Angle} · Ponta 2: ${spec.end2Type} ${spec.end2Angle}`;

  return {
    description: `Mangueira hidráulica ${spec.braid} ${spec.diameter} (${lengthLabel}) prensada sob medida`,
    techNote: endsNote,
    quantity: clampQuantity(spec.quantity),
  };
}

export interface ParsedBulkPartItem {
  description: string;
  quantity: number;
  itemType: 'part' | 'service';
}

const SERVICE_HINT_REGEX =
  /\b(prensag|mangueira\s+hidr|servi[cç]o|reparo\s+de\s+mangueira|montagem\s+de\s+mangueira)\b/i;

/**
 * Parses multi-line lists pasted from WhatsApp, Excel or notes into structured quote items.
 * Supports formats like:
 * - "2x Filtro separador diesel"
 * - "2 Filtro separador diesel"
 * - "Kit embreagem - 3"
 * - "Amortecedor traseiro (qtd 4)"
 * - "Bomba hidráulica\t2" (Excel tab-separated)
 */
export function parseBulkPartsList(rawText: string): ParsedBulkPartItem[] {
  if (!rawText || !rawText.trim()) return [];

  const lines = rawText
    .split(/\r?\n|;/)
    .map((line) => line.replace(/^[\s•\-*–—►>]+/, '').trim())
    .filter((line) => line.length >= 2);

  const results: ParsedBulkPartItem[] = [];

  for (const line of lines) {
    let description = line;
    let quantity = 1;

    // 1. Excel tab-separated: "Filtro diesel\t3" or "3\tFiltro diesel"
    if (line.includes('\t')) {
      const cols = line
        .split('\t')
        .map((c) => c.trim())
        .filter(Boolean);
      if (cols.length >= 2) {
        if (/^\d{1,3}x?$/i.test(cols[0])) {
          quantity = clampQuantity(parseInt(cols[0], 10));
          description = cols.slice(1).join(' ');
        } else if (/^\d{1,3}x?$/i.test(cols[cols.length - 1])) {
          quantity = clampQuantity(parseInt(cols[cols.length - 1], 10));
          description = cols.slice(0, -1).join(' ');
        }
      }
    } else {
      // 2. Leading quantity: "2x Filtro", "2 x Filtro", "2 un Filtro", "2 - Filtro", "2 Filtro"
      const leadingMatch = line.match(
        /^(\d{1,3})\s*(?:x|un(?:id(?:ades?)?)?|p[cç]s?|pe[cç]as?)?\s*[-–:]?\s+(.+)$/i
      );
      if (leadingMatch && leadingMatch[2].trim().length >= 2) {
        quantity = clampQuantity(parseInt(leadingMatch[1], 10));
        description = leadingMatch[2].trim();
      } else {
        // 3. Trailing quantity: "Filtro diesel x2", "Filtro diesel (qtd: 4)", "Filtro diesel - 3 un"
        const trailingMatch = line.match(
          /^(.+?)\s*(?:[-–|]\s*|\(\s*(?:qtd\.?|quant\.?)?\s*:?\s*|\s+x\s*)(\d{1,3})\s*(?:x|un(?:id(?:ades?)?)?|p[cç]s?|pe[cç]as?)?\)?\s*$/i
        );
        if (trailingMatch && trailingMatch[1].trim().length >= 2) {
          description = trailingMatch[1].trim();
          quantity = clampQuantity(parseInt(trailingMatch[2], 10));
        }
      }
    }

    const cleanDesc = description.slice(0, 200).trim();
    if (cleanDesc.length < 2) continue;

    results.push({
      description: cleanDesc,
      quantity,
      itemType: SERVICE_HINT_REGEX.test(cleanDesc) ? 'service' : 'part',
    });

    if (results.length >= 25) break;
  }

  return results;
}

/**
 * Formats Brazilian phone numbers as the user types:
 * - 11 digits (mobile): (71) 98397-8870
 * - 10 digits (landline): (71) 3333-4444
 * Strips optional pasted country code 55 when 12-13 digits.
 */
export function formatBrazilianPhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);

  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

/**
 * Formats Brazilian license plates (classic ABC-1234 and Mercosul ABC1D23).
 * Uppercases and strips invalid characters, capping at 7 alphanumeric characters.
 */
export function formatBrazilianPlateInput(raw: string): string {
  const alnum = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
  if (alnum.length <= 3) return alnum;
  // Mercosul plates have a letter at index 4 (e.g. ABC1D23) -> no hyphen
  if (alnum.length >= 5 && /[A-Z]/.test(alnum[4])) {
    return alnum;
  }
  // Classic Brazilian plate (e.g. ABC-1234)
  if (alnum.length === 7 && /^[A-Z]{3}\d{4}$/.test(alnum)) {
    return `${alnum.slice(0, 3)}-${alnum.slice(3)}`;
  }
  return alnum;
}

/**
 * Builds a guided WhatsApp URL for customers who prefer sending a photo
 * of the broken part or engine/machine nameplate, pre-filling any vehicle data already entered.
 */
export function buildPartPhotoWhatsAppUrl(
  vehicle?: Partial<VehicleIdentification>,
  segmentLabel?: string
): string {
  const formattedVehicle = vehicle
    ? formatVehicleIdentification({
        model: vehicle.model || '',
        engine: vehicle.engine || '',
        year: vehicle.year || '',
        plate: vehicle.plate || '',
        chassis: vehicle.chassis || '',
      })
    : '';

  const lines = [
    'Olá, equipe TEM DE TUDO! Não sei o nome exato da peça e vou enviar a foto da peça/plaqueta aqui para cotação.',
  ];
  if (segmentLabel) lines.push(`Segmento: ${segmentLabel}`);
  if (formattedVehicle) lines.push(`Veículo / Máquina: ${formattedVehicle}`);
  lines.push('Segue a foto abaixo:');

  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export interface QuoteSummaryBatchEntry {
  batchIndex: number;
  protocol?: string;
  vehicleSummary: string;
  itemsList: string[];
}

/**
 * Formats a clean, structured plain-text summary of a quote ready for 1-click copy
 * into corporate email, purchasing ERPs, or internal messaging.
 */
export function formatQuoteSummaryText(
  order: OrderRecord,
  options?: {
    isConfirmed?: boolean;
    batchCode?: string;
    batchEntries?: QuoteSummaryBatchEntry[];
  }
): string {
  const isConfirmed =
    options?.isConfirmed ??
    (order.deliveryStage === 'confirmed_db' || order.cloudState === 'synced');
  const displayCode = getDisplayProtocol(
    options?.batchCode || order.batchCode || order.protocol,
    isConfirmed
  );

  const lines: string[] = [
    'RESUMO DE SOLICITAÇÃO DE ORÇAMENTO — TEM DE TUDO AUTO PEÇAS',
    `Protocolo: ${displayCode}`,
    `Cliente: ${order.customer.name} · WhatsApp: ${order.customer.phone}`,
  ];

  if (order.customer.city) {
    lines.push(`Cidade / UF: ${order.customer.city}`);
  }
  if (order.segmento) {
    lines.push(`Segmento: ${order.segmento}`);
  }

  lines.push('');

  if (options?.batchEntries && options.batchEntries.length >= 2) {
    lines.push(`Veículos no lote (${options.batchEntries.length}):`);
    for (const entry of options.batchEntries) {
      const entryCode = isConfirmed && entry.protocol ? ` [${entry.protocol}]` : '';
      lines.push(`- Veículo ${entry.batchIndex}${entryCode}: ${entry.vehicleSummary}`);
      for (const itemText of entry.itemsList) {
        lines.push(`  • ${itemText}`);
      }
    }
  } else if (order.batchVehicles && order.batchVehicles.length >= 2) {
    lines.push(`Veículos no lote (${order.batchVehicles.length}):`);
    order.batchVehicles.forEach((entry, idx) => {
      lines.push(
        `- Veículo ${idx + 1}: ${formatVehicleIdentification(entry.vehicleInfo) || 'Veículo'}`
      );
      for (const item of entry.items) {
        const prefix = item.itemType === 'service' ? '[Serviço] ' : '';
        const note = item.description ? ` — ${item.description}` : '';
        lines.push(`  • ${prefix}${item.name}${note} (Qtd: ${item.quantity})`);
      }
    });
  } else {
    lines.push(`Veículo / Máquina: ${order.vehicle}`);
    lines.push('Itens solicitados:');
    for (const item of order.items) {
      const prefix = item.itemType === 'service' ? '[Serviço] ' : '';
      const note = item.description ? ` — ${item.description}` : '';
      lines.push(`• ${prefix}${item.name}${note} (Qtd: ${item.quantity})`);
    }
  }

  lines.push('');
  lines.push('Fornecimento com Nota Fiscal (NF-e) e garantia legal de 90 dias.');
  lines.push('Atendimento: WhatsApp (71) 98397-8870 · Seg. a Sex., 08h às 18h.');

  return lines.join('\n');
}
