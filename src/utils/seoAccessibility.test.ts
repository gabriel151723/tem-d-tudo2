import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveSiteBaseUrl } from '../../server';
import { buildRobotsTxt, buildSitemapXml } from '../../server/seoConfig';

const rootDir = process.cwd();

function readJpegDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

test('SEO Técnico: index.html possui canonical dinâmico sem domínio não autorizado, Open Graph raster 1200x630, Twitter Card e noscript semântico', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');

  // Must NOT hardcode an unverified custom domain
  assert.ok(
    !html.includes('temdetudoautopecas.com.br'),
    'index.html não deve fixar domínio não conectado ao projeto Vercel'
  );

  assert.match(html, /<link\s+rel="canonical"\s+id="canonical-link"\s+href="__SITE_CANONICAL_URL__"\s*\/>/);
  assert.match(html, /<meta\s+property="og:url"\s+id="og-url-meta"\s+content="__SITE_CANONICAL_URL__"\s*\/>/);
  assert.match(html, /<meta\s+property="og:image"\s+content="__SITE_OG_IMAGE_URL__"\s*\/>/);
  assert.match(html, /<meta\s+property="og:image:type"\s+content="image\/jpeg"\s*\/>/);
  assert.match(html, /<meta\s+property="og:image:width"\s+content="1200"\s*\/>/);
  assert.match(html, /<meta\s+property="og:image:height"\s+content="630"\s*\/>/);
  assert.match(html, /<meta\s+property="og:locale"\s+content="pt_BR"\s*\/>/);
  assert.match(html, /<meta\s+name="twitter:image"\s+content="__SITE_OG_IMAGE_URL__"\s*\/>/);
  assert.match(html, /<noscript>[\s\S]*<h1>TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA<\/h1>[\s\S]*\/privacidade[\s\S]*<\/noscript>/);

  // Ensure no duplicate critical SEO tags
  assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
  assert.equal((html.match(/property="og:url"/g) || []).length, 1);
  assert.equal((html.match(/property="og:image"/g) || []).length, 1);
  assert.equal((html.match(/name="twitter:image"/g) || []).length, 1);
});

test('SEO Técnico: JSON-LD Schema.org AutoPartsStore + WebSite + FAQPage é válido e não inventa CNPJ, endereço físico ou avaliações falsas', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, 'Bloco JSON-LD deve existir no index.html');

  const parsed = JSON.parse(match[1]);
  assert.equal(parsed['@context'], 'https://schema.org');
  assert.ok(Array.isArray(parsed['@graph']), '@graph deve ser um array');

  const store = parsed['@graph'].find((node: Record<string, unknown>) => node['@type'] === 'AutoPartsStore');
  assert.ok(store, 'Entidade AutoPartsStore deve estar presente');
  assert.equal(store.name, 'TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA');
  assert.equal(store.telephone, '+55-71-98397-8870');

  const faq = parsed['@graph'].find((node: Record<string, unknown>) => node['@type'] === 'FAQPage');
  assert.ok(faq, 'Entidade FAQPage factual deve estar presente');
  assert.ok(Array.isArray(faq.mainEntity) && faq.mainEntity.length >= 3);

  // Verify no fabricated data
  assert.equal(store.taxID, undefined, 'Não deve inventar CNPJ');
  assert.equal(store.vatID, undefined, 'Não deve inventar inscrição tributária');
  assert.equal(store.address, undefined, 'Não deve inventar endereço físico não verificado');
  assert.equal(store.aggregateRating, undefined, 'Não deve inventar avaliações/reviews');
  assert.equal(store.review, undefined, 'Não deve inventar depoimentos');
});

test('SEO Técnico: Cartão social raster public/og-share-card.jpg existe com dimensões exatas 1200x630 e robots/sitemap são servidos dinamicamente com URLs absolutas', () => {
  const ogJpgPath = path.join(rootDir, 'public/og-share-card.jpg');
  assert.ok(fs.existsSync(ogJpgPath), 'public/og-share-card.jpg deve existir');
  const dims = readJpegDimensions(fs.readFileSync(ogJpgPath));
  assert.deepEqual(dims, { width: 1200, height: 630 });

  // Static relative files must NOT shadow Vercel dynamic rewrites
  assert.equal(fs.existsSync(path.join(rootDir, 'public/sitemap.xml')), false);
  assert.equal(fs.existsSync(path.join(rootDir, 'public/robots.txt')), false);

  const robots = buildRobotsTxt('https://tem-d-tudo.vercel.app');
  const sitemap = buildSitemapXml('https://tem-d-tudo.vercel.app', '2026-04-01');

  assert.match(robots, /User-agent:\s*\*/);
  assert.match(robots, /Disallow:\s*\/api\//);
  assert.match(robots, /Sitemap:\s*https:\/\/tem-d-tudo\.vercel\.app\/sitemap\.xml/);
  assert.match(sitemap, /<loc>https:\/\/tem-d-tudo\.vercel\.app\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/tem-d-tudo\.vercel\.app\/privacidade<\/loc>/);
});

test('SEO Técnico: resolveSiteBaseUrl resolve URL dinâmica a partir de APP_URL, Vercel ou cabeçalhos HTTP', () => {
  const prevAppUrl = process.env.APP_URL;
  const prevVercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const prevVercelUrl = process.env.VERCEL_URL;
  try {
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;

    process.env.APP_URL = 'https://tem-d-tudo.vercel.app/';
    const fakeReq = {
      headers: {},
      protocol: 'http',
      get: () => 'localhost:3000',
    } as unknown as Parameters<typeof resolveSiteBaseUrl>[0];
    assert.equal(resolveSiteBaseUrl(fakeReq), 'https://tem-d-tudo.vercel.app');

    delete process.env.APP_URL;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'tem-d-tudo-prod.vercel.app';
    assert.equal(resolveSiteBaseUrl(fakeReq), 'https://tem-d-tudo-prod.vercel.app');

    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const forwardedReq = {
      headers: { 'x-forwarded-proto': 'https' },
      protocol: 'http',
      get: (header: string) =>
        header.toLowerCase() === 'host' ? 'preview-123.vercel.app' : undefined,
    } as unknown as Parameters<typeof resolveSiteBaseUrl>[0];
    assert.equal(resolveSiteBaseUrl(forwardedReq), 'https://preview-123.vercel.app');
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevVercelProd === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevVercelProd;
    if (prevVercelUrl === undefined) delete process.env.VERCEL_URL;
    else process.env.VERCEL_URL = prevVercelUrl;
  }
});

test('Consistência Comercial e de Marca: Terceiro telefone não confirmado removido e pinça 3D atualizada para TEM DE TUDO', () => {
  const appCode = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf-8');
  const assemblyCode = fs.readFileSync(path.join(rootDir, 'src/three/mechanicalAssembly.ts'), 'utf-8');

  assert.ok(!appCode.includes('98749-1709'), 'O terceiro telefone não confirmado não deve aparecer no rodapé');
  assert.ok(assemblyCode.includes("ctx.fillText('TEM DE TUDO', 256, 66)"), 'A pinça 3D deve exibir TEM DE TUDO');
  assert.ok(!assemblyCode.includes("ctx.fillText('MANGUEIRAS'"), 'A pinça 3D não deve exibir MANGUEIRAS');
});

test('Acessibilidade WCAG & CRO: Formulários possuem aria-invalid, aria-describedby, role="alert", foco automático, aviso e modal LGPD', () => {
  const catalogSection = fs.readFileSync(path.join(rootDir, 'src/components/CatalogSection.tsx'), 'utf-8');
  const quoteDialog = fs.readFileSync(path.join(rootDir, 'src/components/QuoteDialog.tsx'), 'utf-8');
  const navbar = fs.readFileSync(path.join(rootDir, 'src/components/Navbar.tsx'), 'utf-8');

  // CatalogSection ARIA and CRO checks
  assert.match(catalogSection, /aria-invalid=\{Boolean\(nameError\)\}/);
  assert.match(catalogSection, /aria-describedby=\{nameError \? 'section-customer-error' : undefined\}/);
  assert.match(catalogSection, /id="section-customer-error"[\s\S]*?role="alert"/);
  assert.match(catalogSection, /id="section-phone-error"[\s\S]*?role="alert"/);
  assert.match(catalogSection, /id="section-vehicle-error"[\s\S]*?role="alert"/);
  assert.match(catalogSection, /id="section-notes-error"[\s\S]*?role="alert"/);
  assert.match(catalogSection, /Ler Política de Privacidade \(LGPD\)/);
  assert.match(catalogSection, /Selecionar segmento de aplicação/);
  assert.match(catalogSection, /Informar Placa ou Chassi \(opcional\)/);

  // QuoteDialog ARIA and CRO checks
  assert.match(quoteDialog, /aria-invalid=\{Boolean\(nameError\)\}/);
  assert.match(quoteDialog, /id="dialog-customer-error"\s+role="alert"/);
  assert.match(quoteDialog, /id="dialog-phone-error"\s+role="alert"/);
  assert.match(quoteDialog, /id="dialog-vehicle-error"\s+role="alert"/);
  assert.match(quoteDialog, /id="dialog-notes-error"\s+role="alert"/);
  assert.match(quoteDialog, /TRANSPARÊNCIA E PRIVACIDADE \(LGPD\):/);
  assert.match(quoteDialog, /Ler Política de Privacidade \(LGPD\)/);

  // Navbar Escape key handler
  assert.match(navbar, /e\.key === 'Escape'/);
  assert.match(navbar, /menuButtonRef\.current\?\.focus\(\)/);
});
