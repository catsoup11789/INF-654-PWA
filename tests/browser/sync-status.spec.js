import { test, expect } from '@playwright/test';
import { signUp, useLocalMode } from './auth-helpers.js';

// Cloud requests are intercepted here, so the service worker must not serve them.
test.use({ serviceWorkers: 'block' });

test('each record shows whether it is waiting, synced or rejected, and rejected changes recover', async ({ page, context }) => {
  await signUp(page);
  await page.locator('#question').fill('Sync badge decision?');
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toContainText('Saved and synced to your account');

  await page.goto('/history');
  const entry = page.locator('.history-entry').first();
  await expect(page.locator('.day-label').first()).toHaveText(/^Today \/ /);
  await expect(entry.locator('.entry-sync')).toHaveText('Synced');
  await expect(page.locator('.storage-status')).toHaveText('All synced');

  await context.setOffline(true);
  await page.locator('#edit-history').click();
  await page.locator('#edit-answer').fill('Edited offline.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('#history-edit-feedback')).toContainText('sync when you\'re back online');
  await expect(entry.locator('.entry-sync')).toHaveText('Waiting to sync');
  await expect(page.locator('.storage-status')).toHaveText('Offline · 1 waiting to sync');
  await context.setOffline(false);
  await expect(entry.locator('.entry-sync')).toHaveText('Synced');
  await expect(page.locator('.storage-status')).toHaveText('All synced');

  // A permanent rejection marks only that record and does not retry in a loop.
  let rejected = 0;
  await context.route('http://127.0.0.1:8085/**', (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    rejected += 1;
    return route.fulfill({ status: 403, contentType: 'text/plain', body: 'denied' });
  });
  await page.locator('#edit-history').click();
  await page.locator('#edit-answer').fill('Rejected edit.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(entry.locator('.entry-sync')).toHaveText('Not synced');
  await expect(page.locator('.storage-status')).toHaveText('1 not synced');
  await expect(page.locator('.sync-notice')).toContainText('Sync failed for 1 change: Your account is not allowed to save this change.');
  await page.waitForTimeout(2500);
  expect(rejected).toBe(1);

  await context.unroute('http://127.0.0.1:8085/**');
  await page.getByRole('button', { name: 'Retry sync' }).click();
  await expect(entry.locator('.entry-sync')).toHaveText('Synced');
  await expect(page.locator('.sync-notice')).toBeHidden();
  await page.goto('/control');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  await expect(page.getByRole('button', { name: 'Retry sync' })).toBeHidden();
  const answers = await page.evaluate(() => window.VoidHistory.list().map((record) => record.answer));
  expect(answers).toEqual(['Rejected edit.']);
});

test('a background re-render keeps focus on the same decision', async ({ page }) => {
  await useLocalMode(page);
  await page.goto('/history');
  await expect(page.locator('.history-entry')).toHaveCount(5);
  const second = page.locator('.history-entry').nth(1);
  const id = await second.getAttribute('data-id');
  await second.focus();
  await page.keyboard.press('Enter');
  await page.evaluate(() => window.dispatchEvent(new Event('voidhistorychange')));
  await expect(page.locator(`[data-id="${id}"]`)).toBeFocused();
  await expect(page.locator(`[data-id="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
});

test('automatic retries while the cloud is unreachable keep the error banner steady', async ({ page }) => {
  await signUp(page);
  await page.addInitScript(() => {
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => (String(input?.url ?? input).includes(':8085/')
      ? Promise.reject(new TypeError('Load failed'))
      : realFetch(input, init));
  });
  await page.goto('/history');
  const notice = page.locator('.sync-notice');
  await expect(notice).toContainText('Sync failed: The server could not be reached.');
  await page.evaluate(() => {
    window.__noticeHidden = 0;
    window.__listRebuilds = 0;
    const element = document.querySelector('.sync-notice');
    new MutationObserver(() => { if (element.hidden) window.__noticeHidden += 1; })
      .observe(element, { attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(() => { window.__listRebuilds += 1; })
      .observe(document.querySelector('#saved-history-days'), { childList: true });
  });
  // Retries run after 1s, 2s and 4s; none may hide the banner or rebuild the list.
  await page.waitForTimeout(7500);
  expect(await page.evaluate(() => window.__noticeHidden)).toBe(0);
  expect(await page.evaluate(() => window.__listRebuilds)).toBe(0);
  await expect(notice).toBeVisible();
});