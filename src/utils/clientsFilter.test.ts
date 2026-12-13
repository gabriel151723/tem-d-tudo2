import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  selectVisibleClients,
  selectSecondaryMarqueeClients,
  type FilterableClientItem,
} from './clientsFilter';
import { INSTITUTIONAL_IDENTITY } from '../data/institutional';

const rootDir = process.cwd();

describe('Autoridade Institucional & Vitrine de Principais Clientes (32 logos reais)', () => {
  it('1. selectVisibleClients exibe 12 destaques por padrão, expande para 32 e filtra por categoria', () => {
    const sample: FilterableClientItem[] = [
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `fed-feat-${i}`,
        name: `Federal ${i}`,
        category: 'federal_forcas' as const,
        featured: true,
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `est-feat-${i}`,
        name: `Estado ${i}`,
        category: 'estado_prefeituras' as const,
        featured: true,
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `emp-feat-${i}`,
        name: `Empresa ${i}`,
        category: 'empresas_saude' as const,
        featured: true,
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `fed-ext-${i}`,
        name: `Federal Extra ${i}`,
        category: 'federal_forcas' as const,
        featured: false,
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `est-ext-${i}`,
        name: `Prefeitura Extra ${i}`,
        category: 'estado_prefeituras' as const,
        featured: false,
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `emp-ext-${i}`,
        name: `Saude Extra ${i}`,
        category: 'empresas_saude' as const,
        featured: false,
      })),
    ];

    assert.equal(sample.length, 32);
    const featured = selectVisibleClients(sample, 'all', false);
    const secondary = selectSecondaryMarqueeClients(sample, 'all', false);
    assert.equal(featured.length, 12);
    assert.equal(secondary.length, 20);
    assert.equal(
      featured.some((item) => secondary.some((s) => s.id === item.id)),
      false,
      'Destaques e faixa secundária não devem se sobrepor'
    );
    assert.equal(selectVisibleClients(sample, 'all', true).length, 32);
    assert.equal(selectSecondaryMarqueeClients(sample, 'all', true).length, 0);
    assert.equal(selectVisibleClients(sample, 'federal_forcas', false).length, 9);
    assert.equal(selectSecondaryMarqueeClients(sample, 'federal_forcas', false).length, 0);
    assert.equal(selectVisibleClients(sample, 'estado_prefeituras', false).length, 15);
    assert.equal(selectSecondaryMarqueeClients(sample, 'estado_prefeituras', false).length, 0);
    assert.equal(selectVisibleClients(sample, 'empresas_saude', false).length, 8);
    assert.equal(selectSecondaryMarqueeClients(sample, 'empresas_saude', false).length, 0);
  });

  it('2. Todos os 32 arquivos de logotipos extraídos do PDF existem em src/assets/clients/ e estão mapeados em src/data/clients.ts', () => {
    const clientsTs = fs.readFileSync(path.join(rootDir, 'src/data/clients.ts'), 'utf8');
    const importMatches = [...clientsTs.matchAll(/from '\.\.\/assets\/clients\/([^']+)'/g)];
    assert.equal(importMatches.length, 32, 'Devem existir exatamente 32 imports de logotipos em src/data/clients.ts');

    const featuredMatches = clientsTs.match(/featured:\s*true/g) || [];
    assert.equal(featuredMatches.length, 12, 'Devem existir exatamente 12 destaques iniciais');

    for (const m of importMatches) {
      const filename = m[1];
      const fullPath = path.join(rootDir, 'src/assets/clients', filename);
      assert.ok(fs.existsSync(fullPath), `Arquivo de logo ausente: ${filename}`);
      assert.ok(fs.statSync(fullPath).size > 500, `Arquivo de logo corrompido ou vazio: ${filename}`);
    }
  });

  it('3. Missão, Visão, Valores e Peças Novas/Seminovas presentes sem alterar telefones oficiais', () => {
    assert.ok(INSTITUTIONAL_IDENTITY.mission.includes('ética'));
    assert.ok(INSTITUTIONAL_IDENTITY.vision.includes('liderança'));
    assert.deepEqual(INSTITUTIONAL_IDENTITY.values, [
      'Ética',
      'Excelência',
      'Comprometimento',
      'Transparência',
      'Responsabilidade Social',
    ]);
    assert.match(INSTITUTIONAL_IDENTITY.portfolioSummary, /peças novas,\s*seminovas/i);
    assert.deepEqual(
      INSTITUTIONAL_IDENTITY.partsOfferings.map((item) => item.id),
      ['novas', 'seminovas']
    );
    assert.ok(
      INSTITUTIONAL_IDENTITY.partsOfferings.every(
        (item) => item.heroCaption.length > 10 && item.institutionalDescription.length > 20
      )
    );

    const appTsx = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
    const instComp = fs.readFileSync(
      path.join(rootDir, 'src/components/InstitutionalClientsSection.tsx'),
      'utf8'
    );
    assert.ok(
      appTsx.includes('hero-parts-condition-highlight'),
      'Hero deve conter o destaque visual de Peças Novas e Seminovas'
    );
    assert.ok(
      instComp.includes('institutional-parts-highlight'),
      'Seção Institucional deve conter o destaque visual de Peças Novas e Seminovas'
    );
    const combined = `${appTsx}\n${instComp}`;
    for (const legacyContact of ['98749-1709', '98192-4297', '98339-7975', 'mirian10pcarvalho']) {
      assert.equal(
        combined.includes(legacyContact),
        false,
        `Contato antigo do PDF não deve substituir os oficiais do site: ${legacyContact}`
      );
    }
  });
});
