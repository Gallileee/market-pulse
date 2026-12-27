import { expect, expectNoSidewaysScroll, test } from './fixtures.ts';

const names = '.col-name .coin-name';

test('shows the market and sorts, searches and filters it @phone', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator(names)).toHaveText(['Bitcoin', 'Ethereum', 'Solana', 'Dogecoin']);
  await expect(page.getByLabel('Market overview')).toContainText('$3T');
  await expectNoSidewaysScroll(page);

  await page.getByRole('button', { name: '24h', exact: true }).click();
  await expect(page.locator(names)).toHaveText(['Solana', 'Bitcoin', 'Dogecoin', 'Ethereum']);
  await expect(page.getByRole('columnheader', { name: '24h', exact: true })).toHaveAttribute('aria-sort', 'descending');

  await page.keyboard.press('/');
  await page.keyboard.type('do');
  await expect(page.locator(names)).toHaveText(['Dogecoin']);
  await page.getByRole('searchbox').fill('nothing like this');
  await expect(page.getByText('Nothing matches “nothing like this”.')).toBeVisible();
});

test('downloads the small logos for the table and a large one for the open coin', async ({ page, api }) => {
  await page.goto('./');
  await expect(page.locator('.col-name img')).toHaveCount(4);
  await expect.poll(() => api.images.toSorted()).toEqual([
    '/coins/images/1/large/bitcoin.png',
    '/coins/images/1/small/bitcoin.png',
    '/coins/images/1/small/dogecoin.png',
    '/coins/images/1/small/ethereum.png',
    '/coins/images/1/small/solana.png',
  ]);
});

test('keeps the watchlist after a reload', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Add Solana to watchlist' }).click();
  await page.getByRole('button', { name: 'Remove Ethereum from watchlist' }).click();
  await page.reload();
  await page.getByRole('tab', { name: 'Watchlist' }).click();
  await expect(page.locator(names)).toHaveText(['Bitcoin', 'Solana']);
});

test('opens a coin with its chart and asks again only for a new range', async ({ page, api }) => {
  await page.goto('./');
  await page.locator('tbody tr').filter({ hasText: 'Ethereum' }).click();
  const detail = page.getByRole('region', { name: 'Ethereum details' });
  await expect(detail).toContainText('$4,000.00');
  await expect(detail.getByRole('img', { name: 'Price chart, +25.00% over 7 days' })).toBeVisible();

  await detail.getByRole('tab', { name: '1M' }).click();
  await expect(detail.getByRole('img', { name: 'over 1 month' })).toBeVisible();
  const before = api.count('history');
  await detail.getByRole('tab', { name: '7D' }).click();
  await expect(detail.getByRole('img', { name: 'over 7 days' })).toBeVisible();
  expect(api.count('history')).toBe(before);
});

test('switches the currency and the theme, and remembers both', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('radio', { name: 'EUR' }).click();
  await expect(page.locator('tbody tr').first()).toContainText('€90,000.00');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('tbody tr').first()).toContainText('€90,000.00');
});

test('a failed refresh keeps the old prices, says how old they are and why', async ({ page, api }) => {
  await page.goto('./');
  const label = page.locator('.live-label');
  await expect(label).toHaveText('Updated just now');

  api.broken = { markets: 500, global: 500 };
  await page.clock.runFor(65_000);
  await expect(page.getByRole('alert')).toContainText('answered with an error (500)');
  await expect(label).toHaveText('Updated 1 min ago');
  await expect(page.locator('tbody tr').first()).toContainText('$100,000.00');

  api.broken = {};
  api.prices.bitcoin = 101_000;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('tbody tr').first()).toContainText('$101,000.00');
  await expect(label).toHaveText('Updated just now');
  await expect(page.getByRole('alert')).toBeHidden();
});

test('a currency seen earlier comes back with its real age when the request fails', async ({ page, api }) => {
  await page.goto('./');
  await expect(page.locator('tbody tr').first()).toContainText('$100,000.00');
  await page.getByRole('radio', { name: 'EUR' }).click();
  await expect(page.locator('tbody tr').first()).toContainText('€90,000.00');
  await page.clock.runFor(45_000);
  api.broken.markets = 503;
  await page.getByRole('radio', { name: 'USD' }).click();
  await expect(page.locator('tbody tr').first()).toContainText('$100,000.00');
  await expect(page.locator('.live-label')).toHaveText(/Updated 4\ds ago/);
  await expect(page.getByRole('alert')).toContainText('503');
});

test('a rate limit is retried before anyone hears of it', async ({ page, api }) => {
  api.broken.markets = 429;
  await page.goto('./');
  await expect.poll(() => api.count('markets')).toBe(1);
  await expect(page.locator('.live-label')).toHaveText('Connecting…');
  api.broken = {};
  await page.clock.runFor(4_000);
  await expect(page.locator('tbody tr').first()).toContainText('Bitcoin');
  await expect(page.getByRole('alert')).toBeHidden();
});

test('without any data the page says so instead of connecting forever', async ({ page, api }) => {
  api.broken.markets = 500;
  await page.goto('./');
  await expect(page.locator('.live-label')).toHaveText('No data yet');
  await expect(page.getByRole('alert')).toContainText('500');
});

test('every column of the table is in sight on common screens', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('row', { name: /Bitcoin/ })).toBeVisible();
  // As long as they come in the real top 50.
  await page.locator('.col-name').last().evaluate((cell) => {
    cell.querySelector('.coin-name')!.textContent = 'Figure Heloc';
    cell.querySelector('.coin-symbol')!.textContent = 'FIGR_HELOC';
  });
  for (const width of [1920, 1536, 1440, 1366, 1280, 1240, 1200, 1100, 1024, 800]) {
    await page.setViewportSize({ width, height: 900 });
    const hidden = await page.locator('.table-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(hidden, `px out of sight at ${width}`).toBe(0);
  }
});
