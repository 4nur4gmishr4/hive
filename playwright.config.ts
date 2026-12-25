import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 90000,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    headless: true,
    launchOptions: {
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
      args: [
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
      ],
    },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: process.env.HIVE_CF_SIGNAL
        ? 'node scripts/cf-emulator.mjs'
        : 'node server/signaling.mjs',
      url: process.env.HIVE_CF_SIGNAL
        ? 'http://127.0.0.1:8790/health'
        : 'http://127.0.0.1:8787/health',
      reuseExistingServer: false,
    },
    {
      command: 'npm run preview -- --port 5173',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
    },
  ],
});
