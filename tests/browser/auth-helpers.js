import { expect } from '@playwright/test';

export const BASE_URL = 'http://127.0.0.1:8080';
export const PASSWORD = 'void-pass-123';
export const newEmail = () => `user-${crypto.randomUUID()}@example.com`;

// Collects uncaught page errors. WebKit reports fetches cancelled by navigation
// (e.g. Firebase requests in flight right after sign-in) as access-control errors, so those are ignored.
export const collectPageErrors = (page) => {
  const errors = [];
  page.on('pageerror', (error) => {
    if (!/ due to access control checks\.$/.test(error.message)) errors.push(error.message);
  });
  return errors;
};

// Runs the app without Firebase. A locked property also wins over a config served by the service worker.
export const useLocalMode = (page) => page.addInitScript(() => {
  Object.defineProperty(window, 'VOID_FIREBASE_CONFIG', { value: {}, writable: false });
});

const fillCredentials = async (page, email, password) => {
  await page.goto(`${BASE_URL}/signin.html?firebase-emulator=1`);
  await page.getByLabel('Email (required)').fill(email);
  await page.getByLabel('Password (required)').fill(password);
};

// Creates a fresh emulator account; the sign-in page then opens Ask.
export const signUp = async (page, email = newEmail(), password = PASSWORD) => {
  await fillCredentials(page, email, password);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page).toHaveURL(/\/index\.html$/);
  return { email, password };
};

export const signIn = async (page, { email, password = PASSWORD }) => {
  await fillCredentials(page, email, password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/index\.html$/);
};

export const signOut = async (page) => {
  await page.goto(`${BASE_URL}/control.html`);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin\.html\?signed-out=1$/);
};
