import type { Page } from '@playwright/test';
import { expect, expectNoSidewaysScroll, test, type FakeApi } from './fixtures.ts';

test('compares coins over a week without another request @phone', async ({ page, api }) => {
  await page.goto('./');
  await page.getByRole('tab', { name: 'Watchlist' }).waitFor();
  await expect(page.locator('.col-name .coin-name')).toHaveCount(4);
  const before = api.requests.length;
  await page.getByRole('tab', { name: 'Compare' }).click();
  const chart = page.getByRole('img', { name: /^Change over 7 days/ });
  await expect(chart).toHaveAccessibleName('Change over 7 days in percent: Bitcoin +4.00%, Ethereum -6.00%, Solana +16.00%');

  const coins = page.getByRole('list', { name: 'Compared coins' }).getByRole('listitem');
  const colour = async (name: string) => coins.filter({ hasText: name }).locator('.swatch').getAttribute('style');
  const solana = await colour('Solana');
  await page.getByRole('button', { name: 'Remove Ethereum from the comparison' }).click();
  const picker = page.getByRole('combobox', { name: 'Add a coin to compare' });
  await expect(picker).toBeFocused();
  expect(await colour('Solana')).toBe(solana);
  await picker.selectOption({ label: 'Dogecoin (DOGE)' });
  await expect(coins).toHaveText([/Bitcoin/, /Dogecoin-2.00%/, /Solana/]);
  await expectNoSidewaysScroll(page);

  await page.reload();
  await page.getByRole('tab', { name: 'Compare' }).click();
  await expect(coins).toHaveCount(3);
  expect(api.requests.length).toBeLessThanOrEqual(before * 2);
});

test('reads the chart from the keyboard and with the pointer', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('tab', { name: 'Compare' }).click();
  const legend = page.getByRole('list', { name: 'Compared coins' });
  const chart = page.getByRole('img', { name: /^Change over 7 days/ });
  await expect(legend).toContainText('+16.00%');
  await expect(page.getByLabel('Market overview')).toContainText('$3T');
  await chart.hover({ position: { x: 54, y: 100 } });
  await expect(legend).toContainText('Solana0.00%');
  await page.mouse.move(0, 0);
  await expect(legend).toContainText('+16.00%');
  await chart.focus();
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowLeft');
  await expect(legend).toContainText('Solana+4.00%');
});

test('says when nothing is chosen', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('tab', { name: 'Compare' }).click();
  for (const name of ['Bitcoin', 'Ethereum', 'Solana']) await page.getByRole('button', { name: `Remove ${name} from the comparison` }).click();
  await expect(page.getByText('Add a few coins to see how they moved against each other.')).toBeVisible();
});

const legend = (page: Page) => page.getByRole('list', { name: 'Compared coins' });
const compareOver = async (page: Page, period: string) => {
  await page.getByRole('tab', { name: 'Compare' }).click();
  await page.getByRole('radiogroup', { name: 'Period to compare' }).getByRole('radio', { name: period }).click();
};
const yearly = (api: FakeApi) => api.requests.filter((r) => r.url.searchParams.get('days') === '365').map((r) => r.url.pathname.split('/')[4]);

test('compares over a year with one request a coin, within the rate limit @phone', async ({ page, api }) => {
  api.yearAgo = { bitcoin: 0.5, ethereum: 2, solana: 0.8 };
  await page.goto('./');
  await expect(page.getByLabel('Market overview')).toContainText('$3T');
  await compareOver(page, '1 year');
  // Opening the page took three of the five requests a minute.
  await expect(page.getByText('Loading prices: 2 of 3 coins')).toBeVisible();
  await expect(legend(page).getByRole('listitem')).toHaveText([/Bitcoin\+99/, /Ethereum-49/, /SolanaLoading/]);
  const parts = ['.compare-head', '.compare-when', '.compare-legend', '.compare-plot', '.compare-note'];
  const boxes = () => page.evaluate((all) => all.map((s) => document.querySelector(s)!.getBoundingClientRect()).map((b) => [b.top, b.left, b.height]), parts);
  const before = await boxes();
  await page.clock.runFor(66_000);
  await expect(legend(page)).toContainText('Solana+24.');
  await expect(page.getByText('Change over 1 year')).toBeVisible();
  expect(await boxes()).toEqual(before);
  await expectNoSidewaysScroll(page);

  await page.getByRole('radio', { name: '1 month' }).last().click();
  await expect(page.getByRole('img', { name: /^Change over 1 month in percent: Bitcoin \+4\./ })).toBeVisible();
  await page.getByRole('radio', { name: 'EUR' }).click();
  await expect(legend(page)).toContainText('Bitcoin+4.');
  await page.reload();
  await compareOver(page, '3 months');
  await expect(page.getByRole('img', { name: /^Change over 3 months/ })).toBeVisible();
  expect(yearly(api)).toEqual(['bitcoin', 'ethereum', 'solana']);
});

test('walks the days from the keyboard and names a coin that is younger', async ({ page, api }) => {
  api.youngerThan.ethereum = 10;
  await page.goto('./');
  await compareOver(page, '1 month');
  const chart = page.getByRole('img', { name: /^Change over 1 month/ });
  await expect(page.getByText('The prices of Ethereum begin on 12 Dec 2026')).toBeVisible();
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText('21 Dec 2026, 00:00 UTC')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(page.getByText('22 Nov 2026, 00:00 UTC')).toBeVisible();
  await expect(legend(page)).toContainText('Bitcoin0.00%');
  await expect(legend(page)).toContainText('Ethereum—');
});

test('keeps what has loaded when a coin fails, and tries it again', async ({ page, api }) => {
  api.brokenCoins.ethereum = 500;
  await page.goto('./');
  await compareOver(page, '3 months');
  await page.clock.runFor(66_000);
  await expect(page.getByText('Not loaded: Ethereum. The data provider answered with an error (500).')).toBeVisible();
  await expect(legend(page)).toContainText('EthereumNot loaded');
  await expect(legend(page)).toContainText('Bitcoin+');
  delete api.brokenCoins.ethereum;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.clock.runFor(66_000);
  await expect(legend(page)).toContainText('Ethereum+');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('says why nothing could be loaded, and the week still works', async ({ page, api }) => {
  await page.goto('./');
  await expect(page.getByLabel('Market overview')).toContainText('$3T');
  api.broken.history = 429;
  await compareOver(page, '1 year');
  // Its retries, a longer rest and the retries again; each needs an answer before the next.
  await expect(async () => {
    await page.clock.runFor(4_000);
    await expect(page.locator('.compare-plot')).toContainText('The free API is rate limited to a few requests a minute.', { timeout: 100 });
  }).toPass({ timeout: 25_000 });
  await expect(page.locator('.compare-plot').getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.getByRole('radio', { name: '7 days' }).last().click();
  await expect(page.getByRole('img', { name: /^Change over 7 days/ })).toBeVisible();
});
