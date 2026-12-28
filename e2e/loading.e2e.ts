// The page before the data arrives has the size of the page after it, so nothing jumps under a finger.
import { expect, test } from './fixtures.ts';

const PARTS = ['.tiles', '.detail h2', '.detail .segmented', '.chart-wrap', '.range-track', '.stats', '.layout-table', 'tbody tr:first-child', 'thead'];

for (const currency of ['USD', 'CZK']) {
  test(`nothing moves when the data arrives in ${currency} @phone`, async ({ page }) => {
    let arrive = () => {};
    const waiting = new Promise<void>((resolve) => (arrive = resolve));
    await page.route(/api\.coingecko\.com/, async (route) => {
      await waiting;
      await route.fallback();
    });
    await page.addInitScript((c) => localStorage.setItem('mp:currency', JSON.stringify(c)), currency.toLowerCase());
    const boxes = () =>
      page.evaluate(
        (parts) =>
          Object.fromEntries(
            parts.map((selector) => {
              const box = document.querySelector(selector)?.getBoundingClientRect();
              // The stand-in has 4 coins instead of 50, so only the table's own height differs.
              return [selector, box && { top: Math.round(box.top), height: selector === '.layout-table' ? 0 : Math.round(box.height) }];
            }),
          ),
        PARTS,
      );

    await page.goto('./');
    await expect(page.locator('.tiles')).toHaveAttribute('aria-busy', 'true');
    const before = await boxes();
    arrive();
    await expect(page.locator('.chart-canvas canvas').first()).toBeVisible();
    await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
    expect(await boxes()).toEqual(before);
  });
}
