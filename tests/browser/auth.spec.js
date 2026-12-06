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

test('an email account can connect Google in Settings and keep its password', async ({ page }) => {
  const errors = collectPageErrors(page);
  const { email } = await signUp(page);
  await page.goto(`${BASE_URL}/control.html`);
  const google = page.getByRole('region', { name: 'Google sign-in' });
  await expect(google).toContainText('Not connected');

  const popupPromise = page.waitForEvent('popup');
  await google.getByRole('button', { name: 'Connect Google' }).click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  const googleEmail = popup.getByLabel('Email');
  await expect(async () => {
    await popup.getByRole('button', { name: /add new account/i }).click({ timeout: 2000 });
    await expect(googleEmail).toBeVisible({ timeout: 2000 });
  }).toPass();
  await googleEmail.fill(`google-${email}`);
  await popup.getByRole('button', { name: /sign in with google/i }).click();

  await expect(google).toContainText('Connected');
  await expect(google).toContainText('You can sign in with Google or your password.');
  await expect(google.getByRole('button', { name: 'Connect Google' })).toBeHidden();
  await expect(page.locator('.account-feedback')).toContainText('Google connected');

  await signOut(page);
  await signIn(page, { email });

  // Google now opens the same account.
  await signOut(page);
  const signInPopup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  const accountPopup = await signInPopup;
  await accountPopup.waitForLoadState();
  await accountPopup.getByText(`google-${email}`).click();
  await expect(page).toHaveURL(/\/index\.html$/);
  await page.goto(`${BASE_URL}/control.html`);
  await expect(page.locator('.account-email')).toHaveText(email);
  expect(errors).toEqual([]);
});
