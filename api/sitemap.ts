import type { IncomingMessage, ServerResponse } from 'http';
import { buildSitemapXml, resolveSiteBaseUrl } from '../server/seoConfig';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const baseUrl = resolveSiteBaseUrl(req);
  const body = buildSitemapXml(baseUrl);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  res.end(body);
}
