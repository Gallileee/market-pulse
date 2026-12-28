// What the page does only once, or not at all. Counts, not times.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

const formatted = (page: Page) => page.evaluate(() => (globalThis as unknown as { formatted: number }).formatted);

test('rows that stay the same are not drawn again', async ({ page }) => {
  // Every row formats its price, market cap and volume whenever it is drawn.
  await page.addInitScript(() => {
    const real = Object.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, 'format')!;
    const counter = globalThis as unknown as { formatted: number };
    counter.formatted = 0;
    Object.defineProperty(Intl.NumberFormat.prototype, 'format', {
      ...real,
      get() {
        counter.formatted++;
        return real.get!.call(this);
      },
    });
  });
  await page.goto('./');
  await expect(page.locator('.chart-canvas canvas').first()).toBeVisible();
  const before = await formatted(page);
  await page.getByRole('searchbox').fill('o');
  await expect(page.locator('tbody tr')).toHaveCount(3);
  expect(await formatted(page)).toBe(before);
});

test('without the chart library the rest of the page works @phone', async ({ page }) => {
  await page.route(/PriceChart-.*\.js/, (route) => route.abort());
  await page.goto('./');
  await expect(page.getByText('The chart could not be loaded.')).toBeVisible();
  await page.locator('.table-card .coin', { hasText: 'Ethereum' }).click();
  await expect(page.getByRole('heading', { name: /Ethereum/ })).toBeVisible();
  await page.unroute(/PriceChart-.*\.js/);
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByRole('img', { name: /Price chart/ })).toBeVisible();
});

test('nothing keeps moving once the prices have arrived', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('img', { name: /Price chart/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
});
