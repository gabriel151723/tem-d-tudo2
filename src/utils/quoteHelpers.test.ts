import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildHydraulicHoseDescription,
  buildPartPhotoWhatsAppUrl,
  formatBrazilianPhoneInput,
  formatBrazilianPlateInput,
  formatQuoteSummaryText,
  parseBulkPartsList,
} from './quoteHelpers';

describe('Hydraulic Hose Builder helper', () => {
  it('formats matching fittings concisely and normalizes decimal comma', () => {
    const result = buildHydraulicHoseDescription({
      braid: '2SN',
      diameter: '1/2"',
      lengthValue: '1,8',
      lengthUnit: 'm',
      end1Type: 'JIC 37°',
      end1Angle: 'Reto',
      end2Type: 'JIC 37°',
      end2Angle: 'Reto',
      quantity: 3,
    });

    assert.equal(
      result.description,
      'Mangueira hidráulica 2SN 1/2" (1.8m) prensada sob medida'
    );
    assert.equal(result.techNote, 'Terminais JIC 37° Reto nas duas pontas');
    assert.equal(result.quantity, 3);
  });

  it('formats distinct fittings and handles empty length safely', () => {
    const result = buildHydraulicHoseDescription({
      braid: '4SH',
      diameter: '3/4"',
      lengthValue: '   ',
      lengthUnit: 'cm',
      end1Type: 'BSP',
      end1Angle: 'Reto',
      end2Type: 'ORFS',
      end2Angle: '90°',
      quantity: 0,
    });

    assert.match(result.description, /4SH 3\/4" \(comprimento a confirmar\)/);
    assert.equal(result.techNote, 'Ponta 1: BSP Reto · Ponta 2: ORFS 90°');
    assert.equal(result.quantity, 1);
  });
});

describe('Bulk Parts List parser', () => {
  it('parses WhatsApp, bullet, trailing quantity, and Excel tab-separated lines', () => {
    const raw = [
      '2x Filtro separador diesel',
      '- 3 un Amortecedor dianteiro',
      'Kit embreagem completo - 4',
      'Bomba de direção hidráulica (qtd: 2)',
      'Prensagem de mangueira hidráulica 2SN\t5',
    ].join('\n');

    const items = parseBulkPartsList(raw);
    assert.equal(items.length, 5);
    assert.deepEqual(items[0], {
      description: 'Filtro separador diesel',
      quantity: 2,
      itemType: 'part',
    });
    assert.deepEqual(items[1], {
      description: 'Amortecedor dianteiro',
      quantity: 3,
      itemType: 'part',
    });
    assert.deepEqual(items[2], {
      description: 'Kit embreagem completo',
      quantity: 4,
      itemType: 'part',
    });
    assert.deepEqual(items[3], {
      description: 'Bomba de direção hidráulica',
      quantity: 2,
      itemType: 'part',
    });
    assert.deepEqual(items[4], {
      description: 'Prensagem de mangueira hidráulica 2SN',
      quantity: 5,
      itemType: 'service',
    });
  });

  it('ignores blank lines and caps output at 25 items', () => {
    assert.deepEqual(parseBulkPartsList('   \n\n  '), []);
    const many = Array.from({ length: 40 }, (_, i) => `Peça teste ${i + 1}`).join('\n');
    assert.equal(parseBulkPartsList(many).length, 25);
  });
});

describe('Official Brand Logos integrity', () => {
  it('ensures all 23 official brand logo PNG assets referenced by brands.ts exist and are non-empty', () => {
    const brandsFile = fs.readFileSync(
      path.resolve(process.cwd(), 'src/data/brands.ts'),
      'utf8'
    );
    const importMatches = [...brandsFile.matchAll(/from '\.\.\/assets\/brands\/([^']+\.png)'/g)];
    assert.equal(importMatches.length, 23, 'Expected 23 brand logo imports in src/data/brands.ts');

    for (const [, filename] of importMatches) {
      const fullPath = path.resolve(process.cwd(), 'src/assets/brands', filename);
      assert.ok(fs.existsSync(fullPath), `Missing brand logo file: ${filename}`);
      const stat = fs.statSync(fullPath);
      assert.ok(stat.size > 100, `Brand logo file too small / corrupt: ${filename}`);
    }

    const featuredMatches = [...brandsFile.matchAll(/featured:\s*true/g)];
    assert.equal(featuredMatches.length, 6, 'Expected 6 featured brands above the marquee');
  });
});

describe('Phone & Plate masks, Part Photo WhatsApp, and Summary Copy', () => {
  it('formats 10-digit landline, 11-digit mobile, and +55 pasted phone numbers', () => {
    assert.equal(formatBrazilianPhoneInput('71983978870'), '(71) 98397-8870');
    assert.equal(formatBrazilianPhoneInput('7133334444'), '(71) 3333-4444');
    assert.equal(formatBrazilianPhoneInput('+55 71 98397-8870'), '(71) 98397-8870');
    assert.equal(formatBrazilianPhoneInput('71'), '(71');
    assert.equal(formatBrazilianPhoneInput(''), '');
  });

  it('formats classic and Mercosul Brazilian license plates cleanly', () => {
    assert.equal(formatBrazilianPlateInput('abc1234'), 'ABC-1234');
    assert.equal(formatBrazilianPlateInput('abc1d23'), 'ABC1D23');
    assert.equal(formatBrazilianPlateInput('ab-c!1d2399'), 'ABC1D23');
  });

  it('builds guided part-photo WhatsApp link with filled vehicle context', () => {
    const url = buildPartPhotoWhatsAppUrl(
      { model: 'Scania R450', engine: 'DC13', year: '2022', plate: 'ABC1D23' },
      'Linha Pesada & Diesel'
    );
    const decoded = decodeURIComponent(url);
    assert.match(decoded, /foto da peça\/plaqueta/i);
    assert.match(decoded, /Scania R450/);
    assert.match(decoded, /Linha Pesada & Diesel/);
  });

  it('formats structured corporate quote summary text for 1-click copy', () => {
    const text = formatQuoteSummaryText(
      {
        id: 'order-1',
        protocol: 'TDT-2026-0001',
        createdAt: '2026-12-09T12:00:00Z',
        status: 'Pendente de Cotação',
        cloudState: 'synced',
        deliveryStage: 'confirmed_db',
        customer: { name: 'Oficina Central', phone: '(71) 98397-8870', city: 'Salvador / BA' },
        vehicle: 'Scania R450 · Ano 2022',
        notes: '',
        items: [
          {
            id: 'item-1',
            sku: 'SOB-DEMANDA',
            name: 'Kit embreagem',
            description: 'OEM 12345',
            itemType: 'part',
            quantity: 2,
            manual: true,
            demo: false,
          },
        ],
      },
      { isConfirmed: true }
    );
    assert.match(text, /TDT-2026-0001/);
    assert.match(text, /Oficina Central/);
    assert.match(text, /Kit embreagem — OEM 12345 \(Qtd: 2\)/);
    assert.match(text, /Nota Fiscal \(NF-e\)/);
  });
});
