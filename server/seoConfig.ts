import type { IncomingMessage } from 'http';

export interface SeoRequestLike {
  headers?: Record<string, string | string[] | undefined>;
  protocol?: string;
  get?: (name: string) => string | undefined;
}

const VALID_HOSTNAME_PORT_REGEX = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

function normalizeOrigin(raw: string, defaultProto = 'https'): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `${defaultProto}://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || !VALID_HOSTNAME_PORT_REGEX.test(parsed.host)) {
      return null;
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function readHeader(req: SeoRequestLike | IncomingMessage | undefined, name: string): string {
  if (!req) return '';
  if ('get' in req && typeof req.get === 'function') {
    const val = req.get(name);
    if (typeof val === 'string') return val.trim();
  }
  const headers = req.headers;
  if (!headers) return '';
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return typeof raw === 'string' ? raw.trim() : '';
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Resolves the canonical public origin dynamically without ever hardcoding
 * an unverified custom domain.
 *
 * Resolution priority:
 * 1. Explicit APP_URL / SITE_URL / VITE_SITE_URL environment variable
 * 2. Vercel production domain (VERCEL_PROJECT_PRODUCTION_URL)
 * 3. Vercel deployment domain (VERCEL_URL)
 * 4. Validated request Host + X-Forwarded-Proto headers
 * 5. Local development fallback (http://localhost:3000)
 */
export function resolveSiteBaseUrl(
  req?: SeoRequestLike | IncomingMessage,
  env: Record<string, string | undefined> = process.env
): string {
  const configuredEnvOrigin =
    normalizeOrigin(env.APP_URL || '') ||
    normalizeOrigin(env.SITE_URL || '') ||
    normalizeOrigin(env.VITE_SITE_URL || '') ||
    normalizeOrigin(env.VERCEL_PROJECT_PRODUCTION_URL || '', 'https') ||
    normalizeOrigin(env.VERCEL_URL || '', 'https');

  if (configuredEnvOrigin) {
    return configuredEnvOrigin;
  }

  const forwardedHost = readHeader(req, 'x-forwarded-host').split(',')[0]?.trim() || '';
  const host = forwardedHost || readHeader(req, 'host');
  const forwardedProto = readHeader(req, 'x-forwarded-proto').split(',')[0]?.trim().toLowerCase();
  const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  const proto =
    forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : isLocalHost
        ? 'http'
        : req && 'protocol' in req && (req.protocol === 'http' || req.protocol === 'https')
          ? req.protocol
          : 'https';

  if (host && VALID_HOSTNAME_PORT_REGEX.test(host)) {
    const resolved = normalizeOrigin(`${proto}://${host}`);
    if (resolved) return resolved;
  }

  return 'http://localhost:3000';
}

/**
 * Resolves a build-time site origin when configured via environment variables.
 * Returns empty string when no deployment URL is configured, avoiding hardcoded domains.
 */
export function resolveBuildTimeSiteOrigin(
  env: Record<string, string | undefined> = process.env
): string {
  return (
    normalizeOrigin(env.APP_URL || '') ||
    normalizeOrigin(env.SITE_URL || '') ||
    normalizeOrigin(env.VITE_SITE_URL || '') ||
    normalizeOrigin(env.VERCEL_PROJECT_PRODUCTION_URL || '', 'https') ||
    normalizeOrigin(env.VERCEL_URL || '', 'https') ||
    ''
  );
}

export function buildRobotsTxt(baseUrl: string): string {
  const cleanBase = normalizeOrigin(baseUrl) || 'http://localhost:3000';
  return [
    '# robots.txt — TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA',
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    '',
    `Sitemap: ${cleanBase}/sitemap.xml`,
    '',
  ].join('\n');
}

export function buildSitemapXml(
  baseUrl: string,
  lastMod: string = new Date().toISOString().slice(0, 10)
): string {
  const cleanBase = escapeXml(normalizeOrigin(baseUrl) || 'http://localhost:3000');
  const safeLastMod = /^\d{4}-\d{2}-\d{2}$/.test(lastMod)
    ? lastMod
    : new Date().toISOString().slice(0, 10);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url>',
    `    <loc>${cleanBase}/</loc>`,
    `    <lastmod>${safeLastMod}</lastmod>`,
    '    <changefreq>weekly</changefreq>',
    '    <priority>1.0</priority>',
    '  </url>',
    '  <url>',
    `    <loc>${cleanBase}/privacidade</loc>`,
    `    <lastmod>${safeLastMod}</lastmod>`,
    '    <changefreq>monthly</changefreq>',
    '    <priority>0.4</priority>',
    '  </url>',
    '</urlset>',
    '',
  ].join('\n');
}
