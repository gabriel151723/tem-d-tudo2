import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'http';
import robotsHandler from '../../api/robots';
import sitemapHandler from '../../api/sitemap';
import {
  buildRobotsTxt,
  buildSitemapXml,
  resolveBuildTimeSiteOrigin,
  resolveSiteBaseUrl,
} from '../../server/seoConfig';
import {
  FUNNEL_CUSTOM_EVENT_NAME,
  buildSafeFunnelPayload,
  classifyQuoteErrorCategory,
  trackFunnelEvent,
} from './conversionAnalytics';
import { buildRouteSeoMeta, normalizeAppRoute } from './seoRuntime';
import {
  computeAdaptivePixelRatio,
  computeResponsiveViewportFraming,
  computeScrollCameraKeyframe,
} from './catalogLogic';
import { shouldApplyPointerParallax } from '../components/FullSiteScene3D';

const rootDir = process.cwd();

function createMockRes() {
  const headers: Record<string, string> = {};
  let body = '';
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk?: string) {
      body = chunk || '';
    },
  } as unknown as ServerResponse;
  return {
    res,
    getHeaders: () => headers,
    getBody: () => body,
  };
}

test('Missão 07 SEO: Endpoints Vercel /api/robots e /api/sitemap retornam URLs absolutas válidas sem path relativo', () => {
  const prevAppUrl = process.env.APP_URL;
  const prevVercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  try {
    delete process.env.APP_URL;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'tem-d-tudo-oficial.vercel.app';

    const mockReq = {
      headers: { host: 'tem-d-tudo-oficial.vercel.app' },
    } as unknown as IncomingMessage;

    const robotsMock = createMockRes();
    robotsHandler(mockReq, robotsMock.res);
    assert.equal(robotsMock.res.statusCode, 200);
    assert.match(robotsMock.getHeaders()['content-type'], /text\/plain/);
    assert.match(
      robotsMock.getBody(),
      /Sitemap:\s*https:\/\/tem-d-tudo-oficial\.vercel\.app\/sitemap\.xml/
    );
    assert.ok(!robotsMock.getBody().includes('Sitemap: /sitemap.xml'));

    const sitemapMock = createMockRes();
    sitemapHandler(mockReq, sitemapMock.res);
    assert.equal(sitemapMock.res.statusCode, 200);
    assert.match(sitemapMock.getHeaders()['content-type'], /application\/xml/);
    assert.match(
      sitemapMock.getBody(),
      /<loc>https:\/\/tem-d-tudo-oficial\.vercel\.app\/<\/loc>/
    );
    assert.match(
      sitemapMock.getBody(),
      /<loc>https:\/\/tem-d-tudo-oficial\.vercel\.app\/privacidade<\/loc>/
    );
    assert.ok(!sitemapMock.getBody().includes('<loc>/</loc>'));
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevVercelProd === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevVercelProd;
  }
});

test('Missão 07 SEO: resolveSiteBaseUrl rejeita cabeçalho Host malicioso e protege contra spoofing', () => {
  const maliciousReq = {
    headers: {
      host: 'evil.com/path?x=1\r\nInjected: true',
      'x-forwarded-proto': 'javascript',
    },
  };
  const resolved = resolveSiteBaseUrl(maliciousReq, {});
  assert.equal(resolved, 'http://localhost:3000');

  assert.equal(resolveBuildTimeSiteOrigin({}), '');
  assert.equal(
    resolveBuildTimeSiteOrigin({ VERCEL_URL: 'tem-d-tudo-git-main.vercel.app' }),
    'https://tem-d-tudo-git-main.vercel.app'
  );
  assert.match(
    buildRobotsTxt('https://tem-d-tudo.vercel.app'),
    /Disallow:\s*\/api\//
  );
  assert.match(
    buildSitemapXml('https://tem-d-tudo.vercel.app', '2026-04-01'),
    /<lastmod>2026-04-01<\/lastmod>/
  );
});

test('Missão 07 SEO: vercel.json mapeia /robots.txt -> /api/robots, /sitemap.xml -> /api/sitemap e preserva /og-share-card.jpg', () => {
  const vercelCfg = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf-8')
  ) as { rewrites: Array<{ source: string; destination: string }> };

  assert.ok(
    vercelCfg.rewrites.some(
      (r) => r.source === '/robots.txt' && r.destination === '/api/robots'
    )
  );
  assert.ok(
    vercelCfg.rewrites.some(
      (r) => r.source === '/sitemap.xml' && r.destination === '/api/sitemap'
    )
  );
  const spaFallback = vercelCfg.rewrites.find((r) => r.destination === '/index.html');
  assert.ok(spaFallback, 'Rewrite SPA para /index.html deve existir');
  assert.match(spaFallback.source, /og-share-card\\\.jpg/);
});

test('Missão 07 SEO Runtime: buildRouteSeoMeta resolve / e /privacidade com URLs absolutas e imagem JPEG', () => {
  assert.equal(normalizeAppRoute('/'), '/');
  assert.equal(normalizeAppRoute('/privacidade/'), '/privacidade');
  assert.equal(normalizeAppRoute('/qualquer-rota'), '/');

  const homeMeta = buildRouteSeoMeta('https://tem-d-tudo.vercel.app/', '/');
  assert.equal(homeMeta.canonicalUrl, 'https://tem-d-tudo.vercel.app/');
  assert.equal(homeMeta.imageUrl, 'https://tem-d-tudo.vercel.app/og-share-card.jpg');

  const privacyMeta = buildRouteSeoMeta('https://tem-d-tudo.vercel.app', '/privacidade');
  assert.equal(privacyMeta.canonicalUrl, 'https://tem-d-tudo.vercel.app/privacidade');
  assert.match(privacyMeta.title, /Política de Privacidade \(LGPD\)/);
});

test('Missão 07 Analytics (ZERO PII): Camada agnóstica emite os 5 eventos de funil no dataLayer e CustomEvent sem vazar dados pessoais', () => {
  const pushedDataLayer: Array<Record<string, unknown>> = [];
  const dispatchedEvents: Array<{ type: string; detail: unknown }> = [];

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent;

  class MockCustomEvent<T = unknown> {
    type: string;
    detail: T;
    constructor(type: string, init?: { detail?: T }) {
      this.type = type;
      this.detail = init?.detail as T;
    }
  }

  (globalThis as { CustomEvent?: unknown }).CustomEvent = MockCustomEvent;
  (globalThis as { window?: unknown }).window = {
    dataLayer: pushedDataLayer,
    location: { pathname: '/' },
    dispatchEvent(evt: { type: string; detail: unknown }) {
      dispatchedEvents.push(evt);
      return true;
    },
  };

  try {
    // Pass unexpected PII fields via type cast to prove allowlist strips them completely
    const contaminatedInput = {
      source: 'hero_primary',
      channel: 'site_form',
      segment: 'Linha Pesada / Diesel',
      itemsCount: 2,
      hasVehicleDetails: true,
      deliveryStage: 'confirmed_db',
      deduplicated: false,
      name: 'João da Silva',
      phone: '(71) 98397-8870',
      plate: 'ABC1D23',
      chassis: '9BM95812345678901',
      email: 'cliente@empresa.com.br',
      notes: 'Bomba injetora Volvo FH540',
    } as unknown as Parameters<typeof trackFunnelEvent>[1];

    const events = [
      trackFunnelEvent('quote_cta_click', { source: 'hero_primary', channel: 'navigation' }),
      trackFunnelEvent('quote_form_start', { source: 'site_form_focus', channel: 'site_form' }),
      trackFunnelEvent('quote_submit_confirmed', contaminatedInput),
      trackFunnelEvent('whatsapp_click', { source: 'hero_whatsapp', channel: 'whatsapp' }),
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_submit',
        channel: 'site_form',
        deliveryStage: 'local_pending',
        errorCategory: classifyQuoteErrorCategory('servidor indisponível', 'local_pending'),
      }),
    ];

    assert.equal(pushedDataLayer.length, 5);
    assert.equal(dispatchedEvents.length, 5);
    assert.ok(dispatchedEvents.every((e) => e.type === FUNNEL_CUSTOM_EVENT_NAME));

    // Verify ZERO PII leaked in ANY payload
    const serialized = JSON.stringify({ pushedDataLayer, dispatchedEvents, events });
    assert.ok(!serialized.includes('João da Silva'), 'Nome do cliente não pode vazar em analytics');
    assert.ok(!serialized.includes('98397-8870'), 'Telefone não pode vazar em analytics');
    assert.ok(!serialized.includes('ABC1D23'), 'Placa não pode vazar em analytics');
    assert.ok(!serialized.includes('9BM958'), 'Chassi não pode vazar em analytics');
    assert.ok(!serialized.includes('cliente@empresa.com.br'), 'Email não pode vazar em analytics');
    assert.ok(!serialized.includes('Bomba injetora'), 'Texto livre da peça não pode vazar em analytics');

    const confirmedPayload = buildSafeFunnelPayload('quote_submit_confirmed', contaminatedInput);
    assert.equal(confirmedPayload.deliveryStage, 'confirmed_db');
    assert.equal(confirmedPayload.itemsCount, 2);
    assert.equal(confirmedPayload.segment, 'linha_pesada_diesel');
    assert.equal(classifyQuoteErrorCategory('Limite de 429 atingido', 'failed'), 'rate_limited');
    assert.equal(classifyQuoteErrorCategory('Permissão negada 403', 'failed'), 'permission_denied');
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
    (globalThis as { CustomEvent?: unknown }).CustomEvent = prevCustomEvent;
  }
});

test('Missão 07 Conversão & LGPD: CTAs padronizados, Política de Privacidade real em modal + /privacidade e sem exageros comerciais', () => {
  const appCode = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf-8');
  const navbarCode = fs.readFileSync(path.join(rootDir, 'src/components/Navbar.tsx'), 'utf-8');
  const catalogCode = fs.readFileSync(path.join(rootDir, 'src/components/CatalogSection.tsx'), 'utf-8');
  const privacyCode = fs.readFileSync(path.join(rootDir, 'src/components/PrivacyPolicy.tsx'), 'utf-8');

  // Unified primary and secondary CTAs across key paths
  assert.match(navbarCode, /Pedir Orçamento/);
  assert.match(navbarCode, /WhatsApp/);
  assert.match(appCode, /Pedir Orçamento Agora/);
  assert.match(appCode, /Falar no WhatsApp/);
  assert.match(catalogCode, /Pedir Orçamento Agora/);
  assert.match(catalogCode, /Enviar resumo agora no WhatsApp/);

  // Section copy must not claim unverified automatic WhatsApp dispatch or expose internal ERP/DB jargon
  assert.ok(!appCode.includes('dispara automaticamente os dados da sua peça para o'));
  assert.ok(!appCode.includes('FullSiteScene3D'));
  assert.ok(!catalogCode.includes('banco de dados'));

  // LGPD Modal + /privacidade route present and grounded in real operation
  assert.match(appCode, /activeRoute === '\/privacidade'/);
  assert.match(appCode, /PrivacyPolicyModal/);
  assert.match(appCode, /PrivacyPolicyPage/);
  assert.match(privacyCode, /Lei nº 13\.709\/2018/);
  assert.match(privacyCode, /Art\. 18 da LGPD/);
  assert.match(privacyCode, /Sem envio de dados pessoais|Nenhum nome, telefone, placa, chassi/);
});

test('Missão 07 Three.js & Mobile: touch parallax filtrado, prefers-reduced-motion respeitado, enquadramento sem clipping e DPR adaptativo mobile', () => {
  // Touch pointers and prefers-reduced-motion must NOT apply pointer parallax
  assert.equal(shouldApplyPointerParallax('touch', false), false);
  assert.equal(shouldApplyPointerParallax('mouse', true), false);
  assert.equal(shouldApplyPointerParallax('pen', true), false);
  assert.equal(shouldApplyPointerParallax('mouse', false), true);

  // Adaptive DPR clamps cleanly on mid-range mobile devices (step -0.15)
  assert.equal(
    computeAdaptivePixelRatio({
      currentDpr: 1.5,
      measuredFps: 22,
      deviceMaxDpr: 3,
      isMobile: true,
      isSoftwareGl: false,
    }),
    1.35
  );
  assert.equal(
    computeAdaptivePixelRatio({
      currentDpr: 1.5,
      measuredFps: 60,
      deviceMaxDpr: 3,
      isMobile: true,
      isSoftwareGl: false,
    }),
    1.5
  );

  // Framing audit across real mobile/tablet/desktop viewports across scroll range [0..1]
  const viewports: Array<[number, number]> = [
    [360, 800],
    [390, 844],
    [768, 1024],
    [1440, 900],
  ];
  for (const [w, h] of viewports) {
    for (const sp of [0, 0.25, 0.5, 0.75, 1]) {
      const kf = computeScrollCameraKeyframe(sp, 'all', null);
      const framing = computeResponsiveViewportFraming(w, h, kf, 'all');
      assert.ok(framing.fov >= 32 && framing.fov <= 52, `FOV seguro para ${w}x${h}`);
      assert.ok(framing.cameraPos[2] >= 4.0, `Câmera não deve cortar o modelo em ${w}x${h}`);
      if (w < 768) {
        assert.ok(
          Math.abs(framing.modelPos[0]) <= 0.35,
          `Deslocamento lateral mobile (${framing.modelPos[0]}) deve permanecer compacto para evitar clipping`
        );
        const halfVertical = Math.tan(((framing.fov * Math.PI) / 180) / 2) * framing.cameraPos[2];
        const halfHorizontal = halfVertical * (w / h);
        assert.ok(
          halfHorizontal > Math.abs(framing.modelPos[0]) + 1.0,
          `Frustum horizontal (${halfHorizontal.toFixed(2)}) deve comportar o modelo sem clipping em ${w}x${h}`
        );
      }
    }
  }

  // Verify scene lifecycle hardening (context loss, orientationchange, reduced-motion zero parallax, dispose)
  const sceneCode = fs.readFileSync(path.join(rootDir, 'src/components/FullSiteScene3D.tsx'), 'utf-8');
  assert.match(sceneCode, /webglcontextlost/);
  assert.match(sceneCode, /webglcontextrestored/);
  assert.match(sceneCode, /orientationchange/);
  assert.match(sceneCode, /prefersReducedMotion \? 0 : 1\.0/);
  assert.match(sceneCode, /assembly\.dispose\(\)/);
  assert.match(sceneCode, /renderer\?\.dispose\(\)/);
});
