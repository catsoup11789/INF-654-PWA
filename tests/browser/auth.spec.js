import { test, expect } from '@playwright/test';
import {
  BASE_URL, collectPageErrors, newEmail, signIn, signOut, signUp,
} from './auth-helpers.js';

const askAndSave = async (page, question) => {
  await page.goto(`${BASE_URL}/`);
  await page.locator('#question').fill(question);
  await page.locator('.consult-btn').click();
  await expect(page.locator('#save-confirmation')).toHaveText(/Saved (on this device|and synced)/);
};

test('signed-out visitors are sent to sign in, and the form explains what to fix', async ({ page }) => {
  await page.goto('/history?firebase-emulator=1');
  await expect(page).toHaveURL(/\/signin\?next=history$/);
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
  await page.goto('/signin?next=history');
  await expect(page).toHaveURL(/\/history$/);
  await page.goto('/control');
  await expect(page.locator('.account-email')).toHaveText(address);
});

test('accounts never see each other\'s records, sign-out clears the screen and another device loads cloud data', async ({ browser, page, context }) => {
  const errors = collectPageErrors(page);
  const userA = await signUp(page);
  await askAndSave(page, 'Private to A?');
  await expect(page.locator('.sync-notice')).toContainText('All changes synced');
  const uidA = await page.evaluate(async () => { await window.VoidHistory.ready; return window.VoidHistory.user.uid; });

  await signOut(page);
  await expect(page.locator('#auth-feedback')).toContainText('You\'re signed out');
  await page.goBack();
  await expect(page).toHaveURL(/\/signin/);
  expect(await page.locator('body').textContent()).not.toContain('Private to A?');

  await signUp(page);
  const uidB = await page.evaluate(async () => { await window.VoidHistory.ready; return window.VoidHistory.user.uid; });
  await page.goto('/history');
  await expect(page.locator('.log-count')).toHaveText('0 saved decisions');
  await expect(page.locator('body')).not.toContainText('Private to A?');
  const databases = await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name));
  expect(databases).toEqual(expect.arrayContaining([`the-void-history-${uidA}`, `the-void-history-${uidB}`]));
  expect(databases).not.toContain('the-void-history');

  // B's offline, unsynced change stays B's: A never sees it, and B is warned before signing out.
  await context.setOffline(true);
  await askAndSave(page, 'Pending for B?');
  await page.goto('/control');
  await page.getByRole('button', { name: 'Sign out' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign out before syncing?' });
  await expect(dialog).toContainText('1 change hasn\'t synced');
  await dialog.getByRole('button', { name: 'Stay signed in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeFocused();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await dialog.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin\?signed-out=1$/);
  await expect(page.locator('#auth-offline-note')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));

  await signIn(page, userA);
  await page.goto('/history');
  await expect(page.locator('.history-entry')).toHaveCount(1);
  await expect(page.locator('.history-entry')).toContainText('Private to A?');
  await expect(page.locator('body')).not.toContainText('Pending for B?');

  const otherDevice = await browser.newContext();
  try {
    const second = await otherDevice.newPage();
    await signIn(second, userA);
    await second.goto(`${BASE_URL}/history`);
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
  await page.goto(`${BASE_URL}/control`);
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
  await expect(page).toHaveURL(/\/$/);
  await page.goto(`${BASE_URL}/control`);
  await expect(page.locator('.account-email')).toHaveText(email);
  expect(errors).toEqual([]);
});

// Firebase alone takes 10+ seconds to notice a closed Google window; the app must recover sooner.
const RECOVERY_TIMEOUT = 6000;
const closeGoogleWindow = async (page, button) => {
  const popupPromise = page.waitForEvent('popup');
  await button.click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  await popup.close();
  // Headless browsers don't move focus between windows, so report the return to the app.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
};
const finishGoogleWindow = async (page, button, email) => {
  const popupPromise = page.waitForEvent('popup');
  await button.click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  const googleEmail = popup.getByLabel('Email');
  await expect(async () => {
    await popup.getByRole('button', { name: /add new account/i }).click({ timeout: 2000 });
    await expect(googleEmail).toBeVisible({ timeout: 2000 });
  }).toPass();
  await googleEmail.fill(email);
  await popup.getByRole('button', { name: /sign in with google/i }).click();
};

test('closing the Google window on the sign-in page lets the visitor try again', async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.goto(`${BASE_URL}/signin?firebase-emulator=1&mode=create`);
  const googleButton = page.getByRole('button', { name: 'Continue with Google' });
  await closeGoogleWindow(page, googleButton);

  const feedback = page.locator('#auth-feedback');
  await expect(feedback).toContainText('Google sign-in was closed before it finished', { timeout: RECOVERY_TIMEOUT });
  await expect(googleButton).toBeEnabled();
  await expect(googleButton).not.toHaveAttribute('aria-busy');
  await expect(page.getByRole('button', { name: 'Create account', exact: true })).toBeEnabled();

  await finishGoogleWindow(page, feedback.getByRole('button', { name: 'Try again' }), `google-${newEmail()}`);
  await expect(page).toHaveURL(/\/$/);
  expect(errors).toEqual([]);
});

test('closing the Google window in Settings lets the account try connecting again', async ({ page }) => {
  const errors = collectPageErrors(page);
  const { email } = await signUp(page);
  await page.goto(`${BASE_URL}/control`);
  const google = page.getByRole('region', { name: 'Google sign-in' });
  const connectButton = google.getByRole('button', { name: 'Connect Google' });
  await closeGoogleWindow(page, connectButton);

  const feedback = page.locator('.account-feedback');
  await expect(feedback).toContainText('The Google window was closed before it finished', { timeout: RECOVERY_TIMEOUT });
  await expect(connectButton).toBeEnabled();
  await expect(google).toContainText('Not connected');

  await finishGoogleWindow(page, feedback.getByRole('button', { name: 'Try again' }), `google-${email}`);
  await expect(google).toContainText('Connected');
  await expect(feedback).toContainText('Google connected');
  // The first window's late cancellation must not replace the success message.
  await page.waitForTimeout(10000);
  await expect(feedback).toContainText('Google connected');
  expect(errors).toEqual([]);
});
