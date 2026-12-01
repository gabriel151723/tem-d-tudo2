export interface RouteSeoMeta {
  title: string;
  description: string;
  canonicalUrl: string;
  imageUrl: string;
}

const HOME_TITLE = 'TEM DE TUDO — Auto Peças e Serviços LTDA';
const HOME_DESCRIPTION =
  'Tem de Tudo Auto Peças e Serviços LTDA. Fornecimento sob demanda de peças para linha diesel, pesados, máquinas agrícolas, utilitários, linha leve e embarcações com experiência 3D interativa e cotação direta via WhatsApp.';

const PRIVACY_TITLE =
  'Política de Privacidade (LGPD) — TEM DE TUDO Auto Peças e Serviços LTDA';
const PRIVACY_DESCRIPTION =
  'Política de Privacidade e tratamento de dados pessoais (LGPD) nas solicitações de orçamento da TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA.';

export function normalizeAppRoute(pathname: string): '/' | '/privacidade' {
  const clean = pathname.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  return clean === '/privacidade' ? '/privacidade' : '/';
}

export function buildRouteSeoMeta(origin: string, pathname: string): RouteSeoMeta {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const route = normalizeAppRoute(pathname);
  const canonicalUrl = `${cleanOrigin}${route === '/' ? '/' : '/privacidade'}`;
  const imageUrl = `${cleanOrigin}/og-share-card.jpg`;

  if (route === '/privacidade') {
    return {
      title: PRIVACY_TITLE,
      description: PRIVACY_DESCRIPTION,
      canonicalUrl,
      imageUrl,
    };
  }

  return {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    canonicalUrl,
    imageUrl,
  };
}

/**
 * Synchronizes document title, canonical link, Open Graph, Twitter Card and
 * JSON-LD absolute URLs to the real published origin without duplicating tags.
 */
export function syncDocumentSeoMetadata(pathname?: string): RouteSeoMeta | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  const origin = window.location.origin;
  const meta = buildRouteSeoMeta(origin, pathname ?? window.location.pathname);

  document.title = meta.title;

  const setMetaContent = (selector: string, value: string) => {
    const el = document.querySelector<HTMLMetaElement>(selector);
    if (el) el.content = value;
  };

  const canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (canonicalEl) {
    canonicalEl.href = meta.canonicalUrl;
  }

  setMetaContent('meta[name="description"]', meta.description);
  setMetaContent('meta[property="og:title"]', meta.title);
  setMetaContent('meta[property="og:description"]', meta.description);
  setMetaContent('meta[property="og:url"]', meta.canonicalUrl);
  setMetaContent('meta[property="og:image"]', meta.imageUrl);
  setMetaContent('meta[name="twitter:title"]', meta.title);
  setMetaContent('meta[name="twitter:description"]', meta.description);
  setMetaContent('meta[name="twitter:image"]', meta.imageUrl);

  const jsonLdScript = document.querySelector<HTMLScriptElement>(
    'script[type="application/ld+json"]'
  );
  if (jsonLdScript?.textContent) {
    try {
      const parsed = JSON.parse(jsonLdScript.textContent) as {
        '@graph'?: Array<Record<string, unknown>>;
      };
      if (Array.isArray(parsed['@graph'])) {
        for (const node of parsed['@graph']) {
          if (node['@type'] === 'AutoPartsStore') {
            node.url = `${origin.replace(/\/+$/, '')}/`;
            node.image = meta.imageUrl;
          } else if (node['@type'] === 'WebSite') {
            node.url = `${origin.replace(/\/+$/, '')}/`;
          }
        }
        jsonLdScript.textContent = JSON.stringify(parsed);
      }
    } catch {
      // Keep original valid JSON-LD if parsing fails
    }
  }

  return meta;
}
