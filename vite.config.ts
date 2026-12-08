import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'node:fs';
import {defineConfig} from 'vite';

const appPackage = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string };

function normalizeBasePath(raw?: string): string {
  const trimmed = (raw || '/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const productionCspPlugin = {
  name: 'inject-production-csp',
  apply: 'build' as const,
  transformIndexHtml() {
    return [
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: PRODUCTION_CSP,
        },
        injectTo: 'head' as const,
      },
    ];
  },
};

export default defineConfig(() => {
  const basePath = normalizeBasePath(process.env.VITE_BASE_PATH);
  return {
    base: basePath,
    plugins: [react(), tailwindcss(), productionCspPlugin],
    define: {
      __APP_VERSION__: JSON.stringify(appPackage.version),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return;
            if (id.includes('react-dom') || id.includes('/react/')) return 'react-vendor';
            if (id.includes('motion')) return 'motion-vendor';
            if (id.includes('lucide-react')) return 'icons-vendor';
            return 'vendor';
          },
        },
        onwarn(warning, warn) {
          // If a dynamic import warning occurs, treat it as a hard failure.
          if (
            warning.code === 'DYNAMIC_IMPORT_WARN' ||
            warning.message.includes('dynamic import') ||
            warning.message.includes('dynamic-import-vars')
          ) {
            throw new Error(`[CRITICAL] Build failed due to dynamic import warning: ${warning.message}`);
          }
          warn(warning);
        }
      }
    },
    server: {
      // Optional low-noise mode for long-running automated checks.
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
