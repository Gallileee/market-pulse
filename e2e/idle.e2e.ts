import { expect, test } from './fixtures.ts';

test('nothing keeps moving once the prices have arrived', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('img', { name: /Price chart/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('the live dot pulses again when new prices arrive', async ({ page }) => {
  await page.addInitScript(() => {
    addEventListener('animationstart', (e) => {
      if (e.animationName === 'pulse') document.documentElement.dataset.pulses = String(Number(document.documentElement.dataset.pulses ?? 0) + 1);
    });
  });
  await page.goto('./');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-pulses', '1');
  await page.clock.runFor(61_000);
  await expect(root).toHaveAttribute('data-pulses', '2');
});
