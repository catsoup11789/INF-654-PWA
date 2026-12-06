import { test, expect } from '@playwright/test';

test('online CRUD, offline CRUD and reconnect preserve IDs and do not duplicate records', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/index.html?firebase-emulator=1');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  await expect(page.locator('[data-offline-readiness]')).toHaveText('Saved for offline use');
  await page.locator('#question').fill('Browser online decision?');
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toContainText('Saved in IndexedDB');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  const id = await page.evaluate(() => window.VoidHistory.list().find((entry) => entry.question === 'Browser online decision?').id);

  await page.goto('/history.html');
  await expect(page.locator('.log-count')).toContainText('06');
  await page.locator(`[data-id="${id}"]`).click();
  await page.locator('#edit-history').click();
  await page.locator('#edit-answer').fill('Online edited answer.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('#selected-answer')).toHaveText('Online edited answer.');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.sync-notice')).toContainText('Offline.');
  await page.locator(`[data-id="${id}"]`).click();
  await page.locator('#edit-history').click();
  await page.locator('#edit-answer').fill('Offline edited answer.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('#selected-answer')).toHaveText('Offline edited answer.');
  await page.reload();
  await expect(page.locator(`[data-id="${id}"]`)).toContainText('Offline edited answer.');

  await page.goto('/index.html');
  await page.locator('#question').fill('Browser offline decision?');
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toContainText('Saved in IndexedDB');
  const offlineId = await page.evaluate(() => window.VoidHistory.list().find((entry) => entry.question === 'Browser offline decision?').id);
  await page.goto('/history.html');
  await expect(page.locator('.log-count')).toContainText('07');
  await page.locator(`[data-id="${id}"]`).click();
  await page.locator('#delete-history').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete decision' }).click();
  await expect(page.locator(`[data-id="${id}"]`)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(`[data-id="${id}"]`)).toHaveCount(0);
  await context.setOffline(false);
  await page.evaluate(() => window.VoidHistory.sync());
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');

  const cloud = await page.evaluate(async () => {
    const databases = await indexedDB.databases();
    const authDb = databases.find((db) => db.name === 'firebaseLocalStorageDb');
    const db = await new Promise((resolve) => {
      const request = indexedDB.open(authDb.name);
      request.onsuccess = () => resolve(request.result);
    });
    const values = await new Promise((resolve) => {
      const request = db.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    const user = values.find((value) => value.value?.uid).value;
    const response = await fetch(`http://127.0.0.1:8085/v1/projects/demo-the-void/databases/(default)/documents/users/${user.uid}/history`, {
      headers: { Authorization: `Bearer ${user.stsTokenManager.accessToken}` },
    });
    return response.json();
  });
  expect(cloud.documents).toHaveLength(7);
  expect(cloud.documents.find((document) => document.fields.id.stringValue === id).fields.deleted.booleanValue).toBe(true);
  expect(cloud.documents.find((document) => document.fields.id.stringValue === id).fields.answer.stringValue).toBe('Offline edited answer.');
  expect(cloud.documents.filter((document) => document.fields.id.stringValue === offlineId)).toHaveLength(1);
  await page.locator(`[data-id="${offlineId}"]`).click();
  await page.locator('#delete-history').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete decision' }).click();
  await expect(page.locator(`[data-id="${offlineId}"]`)).toHaveCount(0);
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  expect(errors).toEqual([]);
});

test('local history remains usable without Firebase configuration and clear persists', async ({ page }) => {
  await page.route('**/assets/js/firebase-config.js', (route) => route.fulfill({
    contentType: 'application/javascript', body: 'window.VOID_FIREBASE_CONFIG = {};',
  }));
  await page.goto('/history.html');
  await expect(page.locator('.sync-notice')).toContainText('not configured');
  await expect(page.locator('.history-entry')).toHaveCount(5);
  await page.locator('.history-entry').first().click();
  await page.locator('#edit-history').click();
  await page.locator('#edit-answer').fill('Local edit.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('#selected-answer')).toHaveText('Local edit.');
  await page.goto('/control.html');
  await page.locator('.clear-history').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clear history' }).click();
  await expect(page.locator('.history-count')).toHaveText('0 entries');
  await page.reload();
  await expect(page.locator('.history-count')).toHaveText('0 entries');
  await page.goto('/history.html');
  await expect(page.locator('.history-entry')).toHaveCount(0);
});

test('routine storage status appears only in Controls while errors remain visible', async ({ page }) => {
  for (const path of ['index.html', 'history.html', 'about.html', 'offline.html']) {
    await page.goto(`/${path}?firebase-emulator=1`);
    await expect(page.locator('.sync-notice')).toContainText('All changes synced');
    await expect(page.locator('.sync-notice')).toBeHidden();
  }
  await page.goto('/control.html?firebase-emulator=1');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  await expect(page.locator('.sync-notice')).toBeVisible();
  await page.goto('/index.html?firebase-emulator=1');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('voidsyncstatus', {
    detail: { message: 'Sync failed. Retry when connected.', error: true },
  })));
  await expect(page.locator('.sync-notice')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry sync' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('voidsyncstatus', {
    detail: { message: 'All changes synced with Firebase.', error: false },
  })));
  await expect(page.locator('.sync-notice')).toBeHidden();
});

test('unavailable IndexedDB produces an error without falsely confirming saves', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
  });
  await page.goto('/index.html');
  await expect(page.locator('.sync-notice')).toContainText('History unavailable');
  await page.locator('#question').fill('Can I still get an answer?');
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toContainText('Could not save');
  await expect(page.locator('#verdict-answer')).not.toBeEmpty();
});
