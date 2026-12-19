import { defineConfig } from '@playwright/test';

if (!process.env.E2E_DATABASE_URL || !new URL(process.env.E2E_DATABASE_URL).pathname.endsWith('_e2e')) {
  throw new Error('Point E2E_DATABASE_URL at a disposable, migrated and demo-seeded database ending in _e2e');
}
const baseURL = 'http://localhost:3031';
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.e2e.ts',
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: {
    command: 'npm start',
    url: baseURL + '/health',
    env: {
      NODE_ENV: 'test', DATABASE_URL: process.env.E2E_DATABASE_URL, APP_URL: baseURL, PORT: '3031',
      MAIL_MODE: 'simulate', WORKER_ENABLED: 'true', INTERNAL_DOMAINS: 'staff.example.test',
    },
  },
});
