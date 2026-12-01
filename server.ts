import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  handleHealthHttp,
  handleQuoteSubmitHttp,
  handleQuoteValidateHttp,
  type QuoteBackendDeps,
} from './server/quoteBackend';

import {
  buildRobotsTxt,
  buildSitemapXml,
  resolveSiteBaseUrl as resolveSeoSiteBaseUrl,
} from './server/seoConfig';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveSiteBaseUrl(req: Request): string {
  return resolveSeoSiteBaseUrl(req);
}

export function createQuoteSecurityApp(deps: QuoteBackendDeps = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '32kb' }));

  app.get('/robots.txt', (req: Request, res: Response) => {
    const baseUrl = resolveSiteBaseUrl(req);
    res
      .status(200)
      .type('text/plain; charset=utf-8')
      .set('Cache-Control', 'public, max-age=3600')
      .send(buildRobotsTxt(baseUrl));
  });

  app.get('/sitemap.xml', (req: Request, res: Response) => {
    const baseUrl = resolveSiteBaseUrl(req);
    res
      .status(200)
      .type('application/xml; charset=utf-8')
      .set('Cache-Control', 'public, max-age=3600')
      .send(buildSitemapXml(baseUrl));
  });

  app.get('/api/health', async (req: Request, res: Response) => {
    await handleHealthHttp(req, res, deps);
  });

  app.post('/api/quotes/validate', async (req: Request, res: Response) => {
    await handleQuoteValidateHttp(req, res, deps);
  });

  app.post('/api/quotes/submit', async (req: Request, res: Response) => {
    await handleQuoteSubmitHttp(req, res, deps);
  });

  return app;
}

async function startServer() {
  const app = createQuoteSecurityApp();
  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  void startServer();
}
