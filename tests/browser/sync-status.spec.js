import { test, expect } from '@playwright/test';
import { signUp, useLocalMode } from './auth-helpers.js';

// Cloud requests are intercepted here, so the service worker must not serve them.
test.use({ serviceWorkers: 'block' });

test('each record shows whether it is waiting, synced or rejected, and rejected changes recover', async ({ page, context }) => {
  await signUp(page);
  await page.locator('#question').fill('Sync badge decision?');
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toContainText('Saved and synced to your account');

  await page.goto('/history.html');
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
  await page.goto('/control.html');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  await expect(page.getByRole('button', { name: 'Retry sync' })).toBeHidden();
  const answers = await page.evaluate(() => window.VoidHistory.list().map((record) => record.answer));
  expect(answers).toEqual(['Rejected edit.']);
});

test('the Log groups by day, hides sync badges without a cloud, and offers a next step when empty', async ({ page }) => {
  await useLocalMode(page);
  await page.goto('/history.html');
  await expect(page.locator('.history-entry')).toHaveCount(5);
  await expect(page.locator('.entry-sync')).toHaveCount(0);
  await expect(page.locator('.storage-status')).toHaveText('Saved on this device');
  const labels = await page.locator('.day-label').allTextContents();
  expect(labels.length).toBeGreaterThan(0);
  expect(new Set(labels).size).toBe(labels.length);

  // New entries continue after the highest saved number, even after a deletion.
  await page.locator('.history-entry').first().click();
  const highest = await page.evaluate(() => Math.max(...window.VoidHistory.list().map((entry) => Number(entry.sequence))));
  await page.locator('#delete-history').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete decision' }).click();
  await expect(page.locator('#history-edit-feedback')).toContainText('Decision deleted on this device.');
  const afterDelete = await page.evaluate(() => Math.max(...window.VoidHistory.list().map((entry) => Number(entry.sequence))));
  await page.goto('/index.html');
  await page.locator('#question').fill('Next number?');
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toContainText('Saved on this device.');
  await expect(page.locator('#verdict-sequence')).toHaveText(String(afterDelete + 1).padStart(3, '0'));
  expect(afterDelete).toBeLessThanOrEqual(highest);

  await page.goto('/control.html');
  await page.locator('.clear-history').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clear history' }).click();
  await expect(page.locator('.history-count')).toHaveText('0 entries');
  await page.goto('/history.html');
  await expect(page.locator('.end-of-log')).toContainText('No saved decisions yet.');
  await page.getByRole('link', { name: 'Ask your first question' }).click();
  await expect(page).toHaveURL(/index\.html$/);
});

test('a background re-render keeps focus on the same decision', async ({ page }) => {
  await useLocalMode(page);
  await page.goto('/history.html');
  await expect(page.locator('.history-entry')).toHaveCount(5);
  const second = page.locator('.history-entry').nth(1);
  const id = await second.getAttribute('data-id');
  await second.focus();
  await page.keyboard.press('Enter');
  await page.evaluate(() => window.dispatchEvent(new Event('voidhistorychange')));
  await expect(page.locator(`[data-id="${id}"]`)).toBeFocused();
  await expect(page.locator(`[data-id="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
});
