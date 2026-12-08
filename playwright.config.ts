import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';

function resolveBrowserChannel(): string | undefined {
  if (process.env.PW_CHANNEL) return process.env.PW_CHANNEL;
  try {
    if (existsSync(chromium.executablePath())) {
      return undefined;
    }
  } catch {
    // Fall through to platform channel fallback when bundled Chromium is absent.
  }
  return process.platform === 'win32' ? 'msedge' : undefined;
}

const channel = resolveBrowserChannel();

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  use: {
    ...(channel ? { channel } : {}),
    headless: true,
    viewport: { width: 414, height: 896 },
  },
  webServer: {
    command: 'npm run preview -- --port 4173',
    port: 4173,
    reuseExistingServer: !process.env.CI,
  },
});
