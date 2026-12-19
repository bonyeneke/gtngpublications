import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'mysql://unused:unused@localhost:3306/publications_test',
      INTERNAL_DOMAINS: 'staff.example.test',
      APP_URL: 'http://localhost:3000',
      MAIL_MODE: 'simulate',
      LOG_LEVEL: 'silent',
    },
    testTimeout: 15000,
  },
});
