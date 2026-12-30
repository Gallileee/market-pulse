// What the portfolio does while CoinGecko is failing, and once it has recovered.
import type { Page } from '@playwright/test';
import { expect, holding, openPortfolio, row, test } from './fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const chart = (page: Page) => page.getByRole('img', { name: /Value of the portfolio/ });
const status = (page: Page) => page.locator('.live-label');

/** Lets the first request and the client's own three retries (after 4, 8 and 12 s) all fail. */
async function exhaustRetries(page: Page, seen: () => number) {
  await expect(async () => {
    await page.clock.runFor(4_000);
    expect(seen()).toBeGreaterThanOrEqual(4);
  }).toPass();
}

async function addSolana(page: Page) {
  await page.getByRole('combobox', { name: 'Coin' }).fill('sol');
  await page.getByRole('option', { name: /Solana/ }).click();
  await page.getByLabel('Amount you bought').fill('10');
  await page.getByLabel('Total you paid').fill('1000');
  await button(page, 'Add purchase').click();
}

test('the error of the market list goes away by itself next to holdings', async ({ page, api }) => {
  api.broken.markets = 429;
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(row(page, 'Bitcoin')).toContainText('$100,000.00');
  await exhaustRetries(page, () => api.count('markets'));
  await expect(page.getByRole('alert')).toContainText('rate limited');
  api.broken = {};
  await page.clock.runFor(65_000);
  await expect(page.getByRole('alert')).toBeHidden();
  await page.getByRole('combobox', { name: 'Coin' }).fill('sol');
  await expect(page.getByRole('option', { name: /Solana/ })).toBeVisible();
  const settled = api.count('markets');
  await page.clock.runFor(125_000);
  expect(api.count('markets')).toBe(settled);
});

test('an error of the market overview stays on the markets page', async ({ page, api }) => {
  api.broken.global = 500;
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await page.getByRole('link', { name: 'Markets' }).click();
  await expect(page.getByRole('alert')).toContainText('500');
  await page.getByRole('link', { name: 'Portfolio' }).click();
  await expect(row(page, 'Bitcoin')).toContainText('$100,000.00');
  await expect(page.getByRole('alert')).toBeHidden();
});

test('a new coin whose price cannot be loaded does not take the chart or the age away', async ({ page, api }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(chart(page)).toBeVisible();
  api.broken.prices = 429;
  await addSolana(page);
  await expect(row(page, 'Solana')).toBeVisible();
  await expect.poll(() => api.count('history')).toBe(2);
  for (let i = 0; i < 25; i++) {
    await page.clock.runFor(4_000);
    await expect(chart(page)).toBeVisible({ timeout: 1_000 });
    await expect(status(page)).toHaveText(/^Updated/, { timeout: 1_000 });
  }
  await expect(page.getByRole('alert')).toContainText('rate limited');
  await expect(row(page, 'Bitcoin')).toContainText('$100,000.00');
});

test('prices that fail from the start do not keep the chart from staying', async ({ page, api }) => {
  api.broken.prices = 429;
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await exhaustRetries(page, () => api.count('prices'));
  // The refused requests have used up the minute, so the history waits for the next one.
  await expect(async () => {
    await page.clock.runFor(4_000);
    await expect(chart(page)).toBeVisible({ timeout: 100 });
  }).toPass();
  for (let i = 0; i < 20; i++) {
    await page.clock.runFor(4_000);
    await expect(chart(page)).toBeVisible({ timeout: 1_000 });
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 1_000 });
  }
});
