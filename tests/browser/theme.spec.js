import { test, expect } from '@playwright/test';
import { useLocalMode } from './auth-helpers.js';

test.beforeEach(async ({ page }) => {
  await useLocalMode(page);
});

test('dark is the default and Light persists across pages', async ({ page }) => {
  await page.goto('/control.html');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  const theme = page.getByRole('group', { name: 'Theme' });
  await expect(theme.getByRole('radio', { name: /^Dark/ })).toBeChecked();

  await theme.getByRole('radio', { name: /^Light/ }).check();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#ffffff');

  await page.goto('/history.html');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

test('Match system follows the device setting and can be chosen with the keyboard', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/control.html');
  const theme = page.getByRole('group', { name: 'Theme' });
  await theme.getByRole('radio', { name: /^Dark/ }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const system = theme.getByRole('radio', { name: /^Match system/ });
  await expect(system).toBeChecked();
  await expect(system).toHaveAccessibleDescription(/using light now/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(system).toHaveAccessibleDescription(/using dark now/);
});
