import { test, expect } from '@playwright/test';
import { signUp } from './auth-helpers.js';

test('history and offline operations survive restarting the browser with the same profile', async ({ playwright, browserName }, testInfo) => {
  const profile = testInfo.outputPath('persistent-profile');
  let context = await playwright[browserName].launchPersistentContext(profile, { headless: true });
  try {
    let page = await context.newPage();
    await signUp(page);
    await expect(page.locator('[data-offline-readiness]')).toHaveText('Saved for offline use');
    await context.setOffline(true);
    await page.locator('#question').fill('Keep this after restart?');
    await page.locator('.consult-btn').click();
    await expect(page.locator('#save-confirmation')).toHaveText(/Saved (on this device|and synced)/);
    const id = await page.evaluate(() => window.VoidHistory.list()[0].id);
    await context.close();
    context = await playwright[browserName].launchPersistentContext(profile, { headless: true, offline: true });
    // The emulator choice lives in sessionStorage, which a browser restart clears.
    await context.addInitScript(() => sessionStorage.setItem('void-emulator', '1'));
    page = await context.newPage();
    await page.goto('http://127.0.0.1:8080/history.html');
    await expect(page.locator(`[data-id="${id}"]`)).toContainText('Keep this after restart?');
    await expect(page.locator('.sync-notice')).toContainText('Offline.');
    await context.setOffline(false);
    await page.goto('http://127.0.0.1:8080/history.html?firebase-emulator=1');
    await expect(page.locator('.sync-notice')).toContainText('All changes synced');
    await expect(page.locator(`[data-id="${id}"]`)).toHaveCount(1);
  } finally {
    await context.close();
  }
});

test.describe('unintercepted cloud transport', () => {
test.use({ serviceWorkers: 'block' });
test('tabs refresh shared records and cloud failures keep local edits retryable', async ({ page, context }) => {
  await signUp(page);
  await page.locator('#question').fill('Shared tab decision?');
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toHaveText(/Saved (on this device|and synced)/);
  await page.goto('/history.html');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  const second = await context.newPage();
  await second.goto('http://127.0.0.1:8080/history.html?firebase-emulator=1');
  await expect(second.locator('.sync-notice')).toContainText('All changes synced');
  const id = await page.locator('.history-entry').first().getAttribute('data-id');
  // Force a real transport failure without pretending the whole browser is offline.
  await context.route('http://127.0.0.1:8085/**', (route) => route.abort());
  await page.locator('#edit-history').click();
  await page.locator('#edit-answer').fill('Shared, pending answer.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('.sync-notice')).toContainText('Sync failed');
  await expect(second.locator(`[data-id="${id}"]`)).toContainText('Shared, pending answer.');
  await context.unroute('http://127.0.0.1:8085/**');
  await page.getByRole('button', { name: 'Retry sync' }).click();
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  await second.reload();
  await expect(second.locator(`[data-id="${id}"]`)).toContainText('Shared, pending answer.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
});
