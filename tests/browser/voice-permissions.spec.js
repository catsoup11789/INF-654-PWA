import { test, expect } from '@playwright/test';
import { useLocalMode } from './auth-helpers.js';

// Like Chrome, voices only start loading on the first getVoices() call, which returns none.
// Every utterance is recorded.
const stubSpeech = (page) => page.addInitScript(() => {
  const voices = [
    { name: 'Default US', lang: 'en-US', localService: true },
    { name: 'Daniel', lang: 'en-GB', localService: true },
  ];
  let loaded = false;
  let requested = false;
  const listeners = [];
  const spoken = [];
  window.__spoken = spoken;
  const synthesis = {
    speaking: false,
    pending: false,
    getVoices: () => {
      if (!requested) {
        requested = true;
        setTimeout(() => { loaded = true; listeners.forEach((listener) => listener()); }, 50);
      }
      return loaded ? voices : [];
    },
    addEventListener: (type, listener) => { if (type === 'voiceschanged') listeners.push(listener); },
    removeEventListener() {},
    cancel() { this.speaking = false; },
    speak(utterance) {
      spoken.push({ text: utterance.text, voice: utterance.voice?.name, lang: utterance.lang, rate: utterance.rate });
      if (utterance.text) this.speaking = true;
    },
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synthesis, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
});

const spokenReadings = (page) => page.evaluate(() => window.__spoken.filter((utterance) => utterance.text));

test.beforeEach(async ({ page }) => {
  await useLocalMode(page);
});

test.describe('voice playback', () => {
  test.beforeEach(async ({ page }) => {
    await stubSpeech(page);
  });

  test('reads the answer aloud after Consult, in the chosen voice from the first reading', async ({ page }) => {
    await page.goto('/index.html');
    await page.locator('#question').fill('Should I order pizza?');
    await page.getByRole('button', { name: 'Consult the void' }).click();

    await expect(page.locator('.verdict-read-label')).toHaveText('Stop reading');
    await expect(page.locator('.verdict-read-aloud')).toHaveAttribute('aria-pressed', 'true');
    const [reading] = await spokenReadings(page);
    expect(reading.text).toContain(await page.locator('#verdict-answer').textContent());
    expect(reading).toMatchObject({ voice: 'Daniel', lang: 'en-GB', rate: 0.75 });

    await page.locator('.verdict-read-aloud').click();
    await expect(page.locator('.verdict-read-label')).toHaveText('Read aloud');
    await page.locator('.verdict-read-aloud').click();
    const readings = await spokenReadings(page);
    expect(readings).toHaveLength(2);
    expect(readings[1].voice).toBe('Daniel');
  });

  test('does not read aloud when Voice playback is off', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('void-control-settings', JSON.stringify({ voicePlayback: false })));
    await page.goto('/index.html');
    await page.locator('#question').fill('Should I order pizza?');
    await page.getByRole('button', { name: 'Consult the void' }).click();
    await expect(page.locator('#verdict-answer')).toBeVisible();
    expect(await page.evaluate(() => window.__spoken.length)).toBe(0);
  });

  test.describe('on iPhone', () => {
    test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });

    test('keeps the slower rate tuned for iOS', async ({ page }) => {
      await page.goto('/index.html');
      await page.locator('#question').fill('Should I order pizza?');
      await page.getByRole('button', { name: 'Consult the void' }).click();
      await expect(page.locator('.verdict-read-label')).toHaveText('Stop reading');
      const [reading] = await spokenReadings(page);
      expect(reading.rate).toBe(0.35);
    });
  });
});

test('answers vary and never repeat the previous answer', async ({ page }) => {
  await page.addInitScript(() => { Math.random = () => 0.99; });
  await page.goto('/index.html');
  const answers = [];
  for (let round = 0; round < 4; round += 1) {
    await page.locator('#question').fill('Should I order pizza?');
    await page.getByRole('button', { name: 'Consult the void' }).click();
    await expect(page.locator('.void-home')).toHaveClass(/is-revealed/);
    answers.push(await page.locator('#verdict-answer').textContent());
    await page.getByRole('button', { name: 'Ask another question' }).click();
  }
  expect(answers[0]).toBe('The pizza. You already knew.');
  answers.slice(1).forEach((answer, index) => expect(answer).not.toBe(answers[index]));
});

test.describe('permission prompts on Ask', () => {
  test('explains a blocked microphone before Dictate is used', async ({ page }) => {
    await page.addInitScript(() => {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (descriptor) => (descriptor.name === 'microphone'
        ? Promise.resolve({ state: 'denied', addEventListener() {} })
        : query(descriptor));
    });
    await page.goto('/index.html');
    await expect(page.locator('#dictation-feedback')).toHaveText('Microphone blocked. Allow it in site settings to dictate, or type your question.');
  });

  test('tells the user Dictate will ask for the microphone', async ({ page }) => {
    await page.addInitScript(() => {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (descriptor) => (descriptor.name === 'microphone'
        ? Promise.resolve({ state: 'prompt', addEventListener() {} })
        : query(descriptor));
      window.SpeechRecognition = class { start() {} stop() {} abort() {} };
    });
    await page.goto('/index.html');
    await expect(page.locator('#dictation-feedback')).toBeEmpty();
    await page.getByRole('button', { name: 'Dictate question' }).click();
    await expect(page.locator('#dictation-feedback')).toHaveText('Your browser will ask to use the microphone. Choose Allow to dictate.');
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
    test.skip(({ browserName }) => browserName !== 'chromium', 'Motion events are emulated in Chromium only.');

    const stubMotionPermission = (page, answer) => page.addInitScript((result) => {
      DeviceMotionEvent.requestPermission = async () => result;
    }, answer);

    test('enables motion from Ask and answers a shake without a reload', async ({ page }) => {
      await stubMotionPermission(page, 'granted');
      await page.goto('/index.html');
      const enable = page.getByRole('button', { name: 'Enable motion' });
      await expect(page.locator('.shake-note')).toContainText('Or shake to decide.');
      await enable.click();

      await expect(page.locator('.shake-note')).toContainText('Motion enabled. Shake your phone to decide.');
      await expect(enable).toBeHidden();
      await expect(page.getByRole('button', { name: 'Consult the void' })).toBeFocused();

      await page.locator('#question').fill('Should I order pizza?');
      await page.evaluate(() => {
        const shake = (x) => window.dispatchEvent(new DeviceMotionEvent('devicemotion', { acceleration: { x, y: 0, z: 0 } }));
        shake(0);
        shake(30);
      });
      await expect(page.locator('.void-home')).toHaveClass(/is-revealed/);

      await page.reload();
      await expect(page.locator('.shake-note')).toContainText('Or shake to decide.');
      await expect(enable).toBeHidden();
    });

    test('explains a denied motion request and keeps Consult available', async ({ page }) => {
      await stubMotionPermission(page, 'denied');
      await page.goto('/index.html');
      await page.getByRole('button', { name: 'Enable motion' }).click();
      await expect(page.locator('.shake-note')).toContainText('Shake is blocked. Allow motion in site settings.');
      await expect(page.getByRole('button', { name: 'Enable motion' })).toBeHidden();
      await expect(page.getByRole('button', { name: 'Consult the void' })).toBeFocused();
    });
  });

  test('hides the shake prompt on devices without touch', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/index.html');
    await expect(page.locator('.shake-note')).toBeHidden();
  });
});
