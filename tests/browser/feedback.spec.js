import { test, expect } from '@playwright/test';
import { useLocalMode } from './auth-helpers.js';

test.beforeEach(async ({ page }) => {
  await useLocalMode(page);
});

test('delete confirmation is an accessible dialog that cancels safely and returns focus', async ({ page }) => {
  await page.goto('/history');
  await expect(page.locator('.history-entry')).toHaveCount(5);
  const trigger = page.locator('#delete-history');
  await trigger.click();

  const dialog = page.getByRole('dialog', { name: 'Delete this decision?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('cannot be undone');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.locator('.history-entry')).toHaveCount(5);

  await trigger.click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.history-entry')).toHaveCount(5);

  await trigger.click();
  await dialog.getByRole('button', { name: 'Delete decision' }).click();
  await expect(page.locator('.history-entry')).toHaveCount(4);
  await expect(page.locator('#history-edit-feedback')).toContainText('Decision deleted');
  await expect(page.getByRole('status').filter({ hasText: 'Decision deleted' })).toHaveCount(1);
});

test('edit form marks required fields and associates errors', async ({ page }) => {
  await page.goto('/history');
  await page.locator('#edit-history').click();
  await expect(page.getByLabel('Question (required)')).toBeFocused();
  await page.locator('#edit-answer').fill('   ');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();

  const answer = page.locator('#edit-answer');
  await expect(answer).toBeFocused();
  await expect(answer).toHaveAttribute('aria-invalid', 'true');
  await expect(answer).toHaveAccessibleDescription('Enter an answer.');
  await expect(page.locator('#edit-question')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert').filter({ hasText: 'Changes not saved' })).toHaveCount(1);

  await answer.fill('Fixed answer.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(answer).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#selected-answer')).toHaveText('Fixed answer.');
  await expect(page.locator('#edit-history')).toBeFocused();
});

test('failed actions show a retryable error that recovers', async ({ page }) => {
  await page.goto('/control');
  await expect(page.locator('.history-count')).toHaveText('5 entries');
  await page.evaluate(() => {
    const original = window.VoidHistory.clear;
    let calls = 0;
    window.VoidHistory.clear = (...args) => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('Simulated failure.')) : original.apply(window.VoidHistory, args);
    };
  });
  await page.locator('.clear-history').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clear history' }).click();
  await expect(page.locator('.memory-feedback:not(.account-feedback):not(.install-feedback)')).toContainText('History could not be cleared: Simulated failure.');
  await expect(page.getByRole('alert').filter({ hasText: 'Simulated failure' })).toHaveCount(1);
  await page.locator('.memory-feedback:not(.account-feedback):not(.install-feedback)').getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.history-count')).toHaveText('0 entries');
  await expect(page.locator('.memory-feedback:not(.account-feedback):not(.install-feedback)')).toContainText('History cleared');
});

test('reduce motion setting is applied to the document and can be turned off', async ({ page }) => {
  await page.goto('/control');
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', '');
  await page.locator('label.setting-switch[aria-label="Reduce motion"]').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-reduce-motion', '');
  await page.reload();
  await expect(page.locator('#reduce-motion')).not.toBeChecked();
  await expect(page.locator('html')).not.toHaveAttribute('data-reduce-motion', '');
});

test('Settings still starts if the theme script fails to load', async ({ page, context }) => {
  await context.route('**/assets/js/theme.js', (route) => route.abort());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/control');
  await expect(page.locator('#theme-feedback')).toContainText('Theme options did not load');
  await expect(page.locator('input[name="theme"]').first()).toBeDisabled();
  await expect(page.locator('main')).not.toContainText('could not initialize');
  await expect(page.locator('#microphone-status')).not.toHaveText('Checking');
  expect(errors).toEqual([]);
});