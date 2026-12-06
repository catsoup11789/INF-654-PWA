import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// macOS 27 protects ~/Library/Application Support/Firefox, so Playwright's Firefox can't start
// ("Could not find profile folder"). Point its app-data dir at a temp folder instead.
const firefoxAppData = mkdtempSync(join(tmpdir(), 'pw-firefox-'));

export default defineConfig({
  testDir: './tests/browser',
  timeout: 60000,
  expect: { timeout: 15000 },
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:8080' },
  webServer: {
    command: 'npm run serve', url: 'http://127.0.0.1:8080', reuseExistingServer: false,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: { env: { ...process.env, MOZ_APP_DATA: firefoxAppData } },
      },
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
});
