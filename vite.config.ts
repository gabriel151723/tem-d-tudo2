import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { resolveBuildTimeSiteOrigin } from './server/seoConfig.ts';

const rootDir =
  typeof import.meta.dirname === 'string'
    ? import.meta.dirname
    : path.dirname(fileURLToPath(import.meta.url));

function createDynamicSeoHtmlPlugin(siteOrigin: string): Plugin {
  return {
    name: 'temdtudo-dynamic-seo-html',
    transformIndexHtml(html, ctx) {
      const cleanOrigin = siteOrigin.replace(/\/+$/, '');
      const canonicalHref = cleanOrigin ? `${cleanOrigin}/` : '/';
      const ogImageHref = cleanOrigin
        ? `${cleanOrigin}/og-share-card.jpg`
        : '/og-share-card.jpg';

      let transformed = html
        .replace(/__SITE_CANONICAL_URL__/g, canonicalHref)
        .replace(/__SITE_OG_IMAGE_URL__/g, ogImageHref);

      if (ctx.bundle) {
        const heroAssetKey = Object.keys(ctx.bundle).find((fileName) =>
          /^assets\/hero_industrial_parts_.*\.webp$/i.test(fileName)
        );
        if (heroAssetKey) {
          const preloadTag = `    <link rel="preload" as="image" type="image/webp" href="/${heroAssetKey}" fetchpriority="high" />\n  </head>`;
          transformed = transformed.replace('  </head>', preloadTag);
        }
      }

      return transformed;
    },
  };
}

function parseClientConfigRecord(
  raw: Record<string, unknown>
): Record<string, string> | null {
  const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  const appId = typeof raw.appId === 'string' ? raw.appId.trim() : '';
  if (
    !projectId ||
    !apiKey ||
    !appId ||
    projectId.startsWith('remixed-') ||
    apiKey.startsWith('remixed-')
  ) {
    return null;
  }

  const result: Record<string, string> = {
    projectId,
    apiKey,
    appId,
  };
  for (const key of [
    'authDomain',
    'storageBucket',
    'messagingSenderId',
    'firestoreDatabaseId',
  ] as const) {
    const val = typeof raw[key] === 'string' ? (raw[key] as string).trim() : '';
    if (val && !val.startsWith('remixed-')) {
      result[key] = val;
    }
  }
  return result;
}

function resolveAppletFirebaseClientConfig(
  env: Record<string, string | undefined>
): Record<string, string> | null {
  const configPath = path.join(rootDir, 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Record<
        string,
        unknown
      >;
      const parsed = parseClientConfigRecord(raw);
      if (parsed) return parsed;
    } catch {
      // Fall through to env vars
    }
  }

  const webConfigJson = (env.FIREBASE_WEB_CONFIG || '').trim();
  if (webConfigJson) {
    try {
      const raw = JSON.parse(webConfigJson) as Record<string, unknown>;
      const parsed = parseClientConfigRecord(raw);
      if (parsed) return parsed;
    } catch {
      // Fall through to individual env vars
    }
  }

  const projectId = (env.FIREBASE_PROJECT_ID || '').trim();
  const apiKey = (env.FIREBASE_API_KEY || '').trim();
  const appId = (env.FIREBASE_APP_ID || '').trim();
  if (projectId && apiKey && appId) {
    return parseClientConfigRecord({
      projectId,
      apiKey,
      appId,
      authDomain: env.FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
      storageBucket: env.FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: env.FIREBASE_MESSAGING_SENDER_ID || '',
      firestoreDatabaseId: env.FIREBASE_DATABASE_ID || '',
    });
  }

  return null;
}

export default defineConfig(({ command, mode }) => {
  const isBuild = command === 'build';
  const env = loadEnv(mode, rootDir, '');
  const mergedEnv = { ...env, ...process.env };
  const siteOrigin = resolveBuildTimeSiteOrigin(mergedEnv);
  const appletFirebaseConfig = resolveAppletFirebaseClientConfig(mergedEnv);

  const define: Record<string, string> = {
    'import.meta.env.APPLET_FIREBASE_CONFIG': JSON.stringify(appletFirebaseConfig),
    ...(isBuild
      ? {
          'process.env.NODE_ENV': JSON.stringify('production'),
        }
      : {}),
  };

  return {
    plugins: [react(), tailwindcss(), createDynamicSeoHtmlPlugin(siteOrigin)],
    define,
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react/jsx-runtime', 'motion/react'],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    build: {
      target: 'es2020',
      cssMinify: true,
      rolldownOptions: {
        preserveEntrySignatures: false,
        output: {
          strictExecutionOrder: true,
          codeSplitting: {
            includeDependenciesRecursively: false,
            groups: [
              {
                name: 'vendor-react',
                test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 40,
              },
              {
                name: 'vendor-icons',
                test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
                priority: 35,
              },
              {
                name: 'vendor-three-core',
                test: /[\\/]node_modules[\\/]three[\\/]build[\\/]three\.core/,
                priority: 30,
              },
              {
                name: 'vendor-three-webgl',
                test: /[\\/]node_modules[\\/]three[\\/](build[\\/]three\.module|examples[\\/])/,
                priority: 29,
              },
              {
                name: 'vendor-firebase-firestore',
                test: /[\\/]node_modules[\\/]@?firebase[\\/]firestore/,
                priority: 24,
              },
              {
                name: 'vendor-firebase-core',
                test: /[\\/]node_modules[\\/]@?firebase[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-html2canvas',
                test: /[\\/]node_modules[\\/]html2canvas[\\/]/,
                priority: 18,
              },
              {
                name: 'vendor-canvg',
                test: /[\\/]node_modules[\\/]canvg[\\/]/,
                priority: 17,
              },
              {
                name: 'vendor-jspdf',
                test: /[\\/]node_modules[\\/](jspdf|fflate)[\\/]/,
                priority: 15,
              },
            ],
          },
        },
      },
    },
  };
});
