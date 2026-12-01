import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.pw.ts',
  timeout: 45_000,
  workers: 1,
  use: {
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    launchOptions: {
      executablePath: process.env.SANDBOX_CHROMIUM,
      args: process.env.SANDBOX_BENCH_CPU === '1' ? ['--disable-gpu'] : [],
    },
  },
});
