import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 5231);
const url = `http://localhost:${PORT}/market-pulse/`;

// The tests run against the production build, served from the same path as on GitHub Pages.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: process.env.CI ? 2 : 4,
  reporter: 'list',
  use: {
    baseURL: url,
    trace: 'retain-on-failure',
    // Chromium in CI; on a Windows machine Edge is already there, so nothing has to be downloaded.
    channel: process.env.CI ? undefined : 'msedge',
    locale: 'en-GB',
    timezoneId: 'Europe/Prague',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { viewport: { width: 375, height: 740 }, hasTouch: true }, grep: /@phone/ },
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url,
    reuseExistingServer: false,
  },
});
