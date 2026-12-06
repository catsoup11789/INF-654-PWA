import { test, expect } from '@playwright/test';
import {
  BASE_URL, collectPageErrors, newEmail, signIn, signOut, signUp,
} from './auth-helpers.js';

const askAndSave = async (page, question) => {
  await page.goto(`${BASE_URL}/index.html`);
  await page.locator('#question').fill(question);
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toHaveText(/Saved (on this device|and synced)/);
};

test('signed-out visitors are sent to sign in, and the form explains what to fix', async ({ page }) => {
  await page.goto('/history.html?firebase-emulator=1');
  await expect(page).toHaveURL(/\/signin\.html\?next=history\.html$/);
  await expect(page.getByRole('heading', { name: 'Sign in.' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const email = page.getByLabel('Email (required)');
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toHaveAccessibleDescription('Enter your email address.');
  await expect(page.getByLabel('Password (required)')).toHaveAccessibleDescription('Enter your password.');
  await expect(page.getByRole('alert').filter({ hasText: 'Check the highlighted fields' })).toHaveCount(1);

  await email.fill(newEmail());
  await page.getByLabel('Password (required)').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#auth-feedback')).toContainText('don\'t match an account');
  await expect(page.locator('#auth-feedback').getByRole('button', { name: 'Try again' })).toBeVisible();

  const { email: address } = await signUp(page);
  await page.goto('/signin.html?next=history.html');
  await expect(page).toHaveURL(/\/history\.html$/);
  await page.goto('/control.html');
  await expect(page.locator('.account-email')).toHaveText(address);
});

test('switches between sign in and create account, and can reveal the password', async ({ page }) => {
  await page.goto('/signin.html?firebase-emulator=1');
  const password = page.getByLabel('Password (required)');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(page.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create account.' })).toBeFocused();
  await expect(page).toHaveURL(/mode=create/);
  await expect(page.getByLabel('Create password (required)')).toHaveAttribute('autocomplete', 'new-password');
  await expect(page.getByLabel('Create password (required)')).toHaveAccessibleDescription(/at least 6 characters/);
  await expect(page.getByRole('button', { name: 'Forgot password?' })).toBeHidden();

  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Sign in.' })).toBeFocused();
  await expect(page).not.toHaveURL(/mode=create/);
});

test('accounts never see each other\'s records, sign-out clears the screen and another device loads cloud data', async ({ browser, page, context }) => {
  const errors = collectPageErrors(page);
  // Playwright's bundled Chromium crashes when on-device speech availability is checked offline;
  // branded Chrome returns normally, so only the test browser needs this stub.
  await page.addInitScript(() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (Recognition?.available) Recognition.available = async () => 'unavailable';
  });
  const userA = await signUp(page);
  await askAndSave(page, 'Private to A?');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  const uidA = await page.evaluate(async () => { await window.VoidHistory.ready; return window.VoidHistory.user.uid; });

  await signOut(page);
  await expect(page.locator('#auth-feedback')).toContainText('You\'re signed out');
  await page.goBack();
  await expect(page).toHaveURL(/\/signin\.html/);
  expect(await page.locator('body').textContent()).not.toContain('Private to A?');

  await signUp(page);
  const uidB = await page.evaluate(async () => { await window.VoidHistory.ready; return window.VoidHistory.user.uid; });
  await page.goto('/history.html');
  await expect(page.locator('.log-count')).toHaveText('0 saved decisions');
  await expect(page.locator('body')).not.toContainText('Private to A?');
  const databases = await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name));
  expect(databases).toEqual(expect.arrayContaining([`the-void-history-${uidA}`, `the-void-history-${uidB}`]));
  expect(databases).not.toContain('the-void-history');

  // B's offline, unsynced change stays B's: A never sees it, and B is warned before signing out.
  await context.setOffline(true);
  await askAndSave(page, 'Pending for B?');
  await page.goto('/control.html');
  await page.getByRole('button', { name: 'Sign out' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign out before syncing?' });
  await expect(dialog).toContainText('1 change hasn\'t synced');
  await dialog.getByRole('button', { name: 'Stay signed in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeFocused();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await dialog.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin\.html\?signed-out=1$/);
  await expect(page.locator('#auth-offline-note')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));

  await signIn(page, userA);
  await page.goto('/history.html');
  await expect(page.locator('.history-entry')).toHaveCount(1);
  await expect(page.locator('.history-entry')).toContainText('Private to A?');
  await expect(page.locator('body')).not.toContainText('Pending for B?');

  const otherDevice = await browser.newContext();
  try {
    const second = await otherDevice.newPage();
    await signIn(second, userA);
    await second.goto(`${BASE_URL}/history.html`);
    await expect(second.locator('.history-entry')).toHaveCount(1);
    await expect(second.locator('.history-entry')).toContainText('Private to A?');
  } finally {
    await otherDevice.close();
  }
  expect(errors).toEqual([]);
});

test('signing in as another account in one tab hides the previous account in other tabs', async ({ page, context }) => {
  await signUp(page);
  await askAndSave(page, 'Only for the first account?');
  await page.goto('/history.html');
  await expect(page.locator('.history-entry')).toContainText('Only for the first account?');

  const other = await context.newPage();
  await other.goto(`${BASE_URL}/control.html?firebase-emulator=1`);
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin\.html\?signed-out=1$/);
  await signUp(other);
  await page.goto(`${BASE_URL}/history.html`);
  await expect(page.locator('.log-count')).toHaveText('0 saved decisions');
  await expect(page.locator('body')).not.toContainText('Only for the first account?');
});
