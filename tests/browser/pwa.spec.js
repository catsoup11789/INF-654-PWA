import { test, expect } from '@playwright/test';
import { useLocalMode } from './auth-helpers.js';

// Stands in for the browser's install prompt, which Playwright cannot trigger.
const offerInstall = (page, outcome) => page.evaluate((choice) => {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  event.prompt = async () => { window.__installPrompted = true; };
  event.userChoice = Promise.resolve({ outcome: choice });
  window.dispatchEvent(event);
}, outcome);

const askQuestion = async (page) => {
  await page.locator('#question').fill('Should I order pizza?');
  await page.getByRole('button', { name: 'Consult the void' }).click();
  await expect(page.locator('#save-confirmation')).toHaveText(/Saved/);
};

test.beforeEach(async ({ page }) => {
  await useLocalMode(page);
});

test.describe('install prompt', () => {
  test('appears on Ask only after the first saved decision and respects Not now', async ({ page }) => {
    await page.goto('/index.html');
    await offerInstall(page, 'dismissed');
    const banner = page.getByRole('region', { name: 'Install app' });
    await expect(banner).toBeHidden();

    await askQuestion(page);
    await expect(banner).toContainText('Install The Void for quicker access');
    // Keyboard use, since Safari doesn't focus buttons on click.
    await banner.getByRole('button', { name: 'Not now' }).focus();
    await page.keyboard.press('Enter');
    await expect(banner).toBeHidden();
    await expect(page.locator('main h1')).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: 'You can install later from Controls' })).toHaveCount(1);

    await page.reload();
    await offerInstall(page, 'dismissed');
    await askQuestion(page);
    await page.waitForTimeout(2500);
    await expect(banner).toBeHidden();
  });

  test('installs from the banner', async ({ page }) => {
    await page.goto('/index.html');
    await askQuestion(page);
    await offerInstall(page, 'accepted');
    const banner = page.getByRole('region', { name: 'Install app' });
    await banner.getByRole('button', { name: 'Install' }).click();
    await expect(banner).toBeHidden();
    expect(await page.evaluate(() => window.__installPrompted)).toBe(true);
  });

  test('Controls explains how to install and offers the browser prompt when available', async ({ page }) => {
    await page.goto('/control.html');
    const installButton = page.getByRole('button', { name: 'Install The Void' });
    await expect(page.locator('#install-status')).toContainText('use your browser menu');
    await expect(installButton).toBeHidden();

    await offerInstall(page, 'accepted');
    await expect(installButton).toBeVisible();
    await installButton.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.install-feedback')).toHaveText('Installing The Void.');
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(page.locator('#install-status')).toContainText('Installed.');
    await expect(installButton).toBeHidden();
    await expect(page.locator('#install-status')).toBeFocused();
  });

  test.describe('on iPhone', () => {
    test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });

    test('explains Add to Home Screen after the first decision', async ({ page }) => {
      await page.goto('/index.html');
      await askQuestion(page);
      const banner = page.getByRole('region', { name: 'Install app' });
      await expect(banner).toContainText('tap Share, then Add to Home Screen');
      await banner.getByRole('button', { name: 'Got it' }).click();
      await expect(banner).toBeHidden();
    });
  });
});

test.describe('service worker', () => {
  test('opens the site root offline', async ({ page, context }) => {
    await page.goto('/');
    await expect(page.locator('[data-offline-readiness]')).toHaveText('Saved for offline use');
    await context.setOffline(true);
    await page.goto('/');
    await expect(page.locator('.void-home')).toBeVisible();
    await context.setOffline(false);
  });

  test('waits for the user before switching to a new version', async ({ page }) => {
    await page.goto('/index.html');
    // A new script URL stands in for a deploy; later page loads register that same URL, as a real deploy would.
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('next-version')) return;
      const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);
      navigator.serviceWorker.register = (url, options) => register(`${url}?version=next`, options);
    });
    await expect(page.locator('[data-offline-readiness]')).toHaveText('Saved for offline use');
    await page.reload();
    await expect(page.locator('[data-offline-readiness]')).toHaveText('Saved for offline use');
    await page.evaluate(() => { window.__beforeUpdate = true; });

    await page.evaluate(() => {
      sessionStorage.setItem('next-version', 'true');
      return navigator.serviceWorker.register('./sw.js?version=next');
    });
    const banner = page.getByRole('region', { name: 'App update' });
    await expect(banner).toContainText('A new version of The Void is ready');
    expect(await page.evaluate(() => navigator.serviceWorker.controller.scriptURL)).not.toContain('version=next');
    expect(await page.evaluate(() => window.__beforeUpdate)).toBe(true);

    await banner.getByRole('button', { name: 'Reload' }).click();
    await page.waitForFunction(() => !window.__beforeUpdate && navigator.serviceWorker.controller?.scriptURL.includes('version=next'));
    await expect(banner).toBeHidden();
  });
});
