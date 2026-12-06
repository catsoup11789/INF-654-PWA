import { test, expect } from '@playwright/test';
import { collectPageErrors, signUp } from './auth-helpers.js';

test('online CRUD, offline CRUD and reconnect preserve IDs and do not duplicate records', async ({ page, context }) => {
  const errors = collectPageErrors(page);
  await signUp(page);
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  await expect(page.locator('[data-offline-readiness]')).toHaveText('Saved for offline use');
  await page.locator('#question').fill('Browser online decision?');
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toHaveText(/Saved (on this device|and synced)/);
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  const id = await page.evaluate(() => window.VoidHistory.list().find((entry) => entry.question === 'Browser online decision?').id);

  await page.goto('/history.html');
  await expect(page.locator('.log-count')).toHaveText('1 saved decision');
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
  await expect(page.locator('#save-confirmation')).toHaveText(/Saved (on this device|and synced)/);
  const offlineId = await page.evaluate(() => window.VoidHistory.list().find((entry) => entry.question === 'Browser offline decision?').id);
  await page.goto('/history.html');
  await expect(page.locator('.log-count')).toHaveText('2 saved decisions');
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
  expect(cloud.documents).toHaveLength(2);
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
