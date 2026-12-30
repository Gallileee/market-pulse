import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, expectNoSidewaysScroll, holding, openPortfolio, openTrades, row, test, trade } from './fixtures.ts';

const listed = (page: Page) => page.locator('.trades tbody tr');
const tile = (page: Page, name: string) => page.locator('.tile').filter({ hasText: name });
const chart = (page: Page, name: string | RegExp) => page.getByRole('region', { name: 'Value over time' }).getByRole('img', { name });

test('sells a part, with a fee, and shows what the sale made @phone', async ({ page }) => {
  await openTrades(page, [trade('buy', 'bitcoin', '2026-03-01', 1, 60_000, { fee: 100 })]);
  await expect(tile(page, 'Realised')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sell Bitcoin bought in USD' }).click();
  await expect(page.getByRole('heading', { name: 'Add a sale' })).toBeVisible();
  await expect(page.getByLabel('Amount you sold')).toBeFocused();
  await expect(page.getByLabel('Day')).toHaveValue('2026-12-22');
  await page.getByLabel('Amount you sold').fill('0,4');
  await page.getByLabel('Total you got').fill('36000');
  await page.getByLabel('Fee (optional)').fill('40');
  await page.keyboard.press('Enter');

  // Cost 60,100 for one: 0.4 of it is 24,040, and 36,000 − 40 − 24,040 = 11,920.
  await expect(row(page, 'Bitcoin')).toContainText('$36,060.00');
  await expect(row(page, 'Bitcoin')).toContainText('+$23,940.00');
  await expect(row(page, 'Bitcoin')).toContainText('+$11,920.00');
  await expect(tile(page, 'Realised by selling')).toContainText('+$11,920.00 +49.58%');
  await expect(listed(page).first()).toContainText(/Sold.*22 Dec 2026/);
  await expectNoSidewaysScroll(page);
  await page.reload();
  await expect(row(page, 'Bitcoin')).toContainText('+$11,920.00');
});

test('refuses to sell more than was held on the day, and offers all of it', async ({ page }) => {
  await openTrades(page, [trade('buy', 'solana', '2026-06-10', 0.1, 10), trade('buy', 'solana', '2026-06-11', 0.2, 20)]);
  await page.getByRole('button', { name: 'Sell Solana bought in USD' }).click();
  await page.getByLabel('Total you got').fill('60');
  await page.getByLabel('Amount you sold').fill('0.31');
  await page.keyboard.press('Enter');
  await expect(page.getByText('The most is 0.3 SOL.')).toBeVisible();
  await expect(page.getByLabel('Amount you sold')).toBeFocused();

  await page.getByLabel('Day').fill('2026-06-09');
  await page.keyboard.press('Enter');
  await expect(page.getByText('You had no Solana bought in USD left to sell on that day.')).toBeVisible();

  await page.getByLabel('Day').fill('2026-06-11');
  await page.getByLabel('Amount you sold').fill('0.3');
  await page.getByRole('button', { name: 'Use all' }).click();
  await expect(page.getByLabel('Amount you sold')).toHaveValue('0.3');
  await page.getByRole('button', { name: 'Add sale' }).click();
  await expect(row(page, 'Solana')).toContainText('All sold');
  await expect(row(page, 'Solana')).toContainText('+$30.00');
  await expect(tile(page, 'Current value')).toContainText('$0.00');
});

test('does not show an unknown value as zero next to a coin that was sold', async ({ page, api }) => {
  api.broken.prices = 429;
  await openTrades(page, [
    trade('buy', 'bitcoin', '2026-03-01', 1, 60_000),
    trade('buy', 'ethereum', '2026-03-01', 1, 2_000),
    trade('sell', 'ethereum', '2026-04-01', 1, 3_000),
  ]);
  await expect(tile(page, 'Current value').locator('.skeleton')).toBeVisible();
  await expect(async () => {
    await page.clock.runFor(5_000);
    await expect(tile(page, 'Current value')).toContainText('—', { timeout: 200 });
  }).toPass();
  await expect(tile(page, 'Current value')).toContainText('Leaves out 1 holding without a price');
  await expect(tile(page, 'Current value')).toContainText('—');
  await expect(tile(page, 'Unrealised')).toContainText('—');
});

test('checks the day', async ({ page }) => {
  await openTrades(page, [trade('buy', 'solana', '2026-06-10', 1, 10)]);
  await page.getByRole('button', { name: /Edit purchase of Solana/ }).click();
  await page.getByLabel('Day').fill('2026-12-23');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('That day has not come yet.')).toBeVisible();
  await page.getByLabel('Day').fill('0026-06-10');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Enter a day from 2009 on.')).toBeVisible();
  await page.getByLabel('Day').fill('');
  await page.getByRole('radio', { name: 'Sold', exact: true }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Enter the day you sold.')).toBeVisible();
  await page.getByRole('radio', { name: 'Bought', exact: true }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(listed(page)).toContainText('No date');
});

test('protects a sale from an edited purchase, and marks it when the purchase is removed', async ({ page }) => {
  await openTrades(page, [trade('buy', 'bitcoin', '2026-03-01', 1, 60_000), trade('sell', 'bitcoin', '2026-04-01', 0.5, 40_000)]);
  await page.getByRole('button', { name: /Edit purchase of Bitcoin/ }).click();
  await page.getByLabel('Day').fill('2026-05-01');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Your sale of 0.5 BTC on 1 Apr 2026 needs this purchase as it was.')).toBeVisible();

  await page.getByRole('button', { name: /Remove purchase of Bitcoin/ }).click();
  await expect(listed(page)).toContainText('Not counted: more than you held on that day');
  await expect(page.getByText('One sale is not counted')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'Bitcoin')).toContainText('+$10,000.00');
  await expect(page.getByText('Not counted')).toHaveCount(0);
});

test('takes over the holdings of the first version, gives one a day, and keeps the original', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('ethereum', 2, 9_000)]);
  await expect(row(page, 'Ethereum')).toContainText('-$1,000.00');
  const before = await page.evaluate(() => localStorage.getItem('mp:portfolio'));
  await page.getByRole('button', { name: /Edit purchase of Bitcoin, no date/ }).click();
  await page.getByLabel('Day').fill('2026-12-10');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('region', { name: 'Value over time' })).toContainText('One purchase has no date and counts as held all along.');
  await page.reload();
  await expect(listed(page)).toHaveText([/Bitcoin.*10 Dec 2026/, /Ethereum.*No date/]);
  expect(await page.evaluate(() => localStorage.getItem('mp:portfolio'))).toBe(before);
});

test('the chart follows the purchases and tells profit from money put in', async ({ page, api }) => {
  await openTrades(page, [
    trade('buy', 'bitcoin', '2026-01-05', 1, 80_000),
    trade('buy', 'bitcoin', '2026-12-01', 1, 98_000),
    trade('buy', 'solana', '2026-11-01', 100, 15_000),
    trade('sell', 'solana', '2026-12-10', 100, 19_000),
  ]);
  // The coin that was sold is still a part of the line.
  await expect(chart(page, /Value of the portfolio, \+\$[\d,.]+ profit or loss over 3 months/)).toBeVisible();
  await expect(page.getByText('You put in $94,000.00 more than you took out')).toBeVisible();
  expect(api.requests.filter((r) => r.endpoint === 'history')).toHaveLength(2);
  expect(api.requests.find((r) => r.endpoint === 'prices')!.url.searchParams.get('ids')).toBe('bitcoin');
  await page.getByRole('radio', { name: 'EUR' }).click();
  await expect(page.getByText('The profit or loss of this period is not given')).toBeVisible();
});

test('says when the line begins for a first purchase made today', async ({ page }) => {
  await openTrades(page, [trade('buy', 'bitcoin', '2026-12-22', 1, 90_000)]);
  await expect(page.getByText('The line begins at the first midnight (UTC) after your first purchase.')).toBeVisible();
});

test('exports transactions and imports them elsewhere with nothing changed', async ({ page }) => {
  const trades = [trade('buy', 'bitcoin', '2026-03-01', 0.3, 20_000, { fee: 12.5 }), trade('sell', 'bitcoin', '2026-04-01', 0.1, 8_000)];
  await openTrades(page, trades);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  const text = await readFile(await (await download).path(), 'utf8');
  expect(JSON.parse(text)).toMatchObject({ version: 2, trades });
  await page.locator('input[type=file]').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByRole('dialog')).toContainText('Adds nothing; 2 already here stay as they are.');
  await expect(page.getByRole('listitem').first()).toContainText(/Bought 0.3 BTC for \$20,000.00.*1 Mar 2026, fee \$12.50. Already here/);
});

test('says when a tab with the first version saves something, and takes over what it added @phone', async ({ page, context }) => {
  await openTrades(page, [trade('buy', 'bitcoin', '2026-12-01', 1, 90_000)]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  const other = await context.newPage();
  await other.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: 'the first version' }));
  await other.goto(page.url().split('#')[0]);
  const saveThere = (...holdings: object[]) =>
    other.evaluate((text) => localStorage.setItem('mp:portfolio', text), JSON.stringify({ version: 1, holdings }));

  await saveThere(holding('solana', 10, 1_500));
  const notice = page.getByRole('alert').filter({ hasText: 'older version of this page' });
  await expect(notice).toContainText('It has added 1 purchase: Solana.');
  await saveThere(holding('solana', 10, 1_500), holding('ethereum', 1, 3_000));
  await expect(notice).toContainText('It has added 2 purchases: Solana, Ethereum.');
  await expectNoSidewaysScroll(page);

  await notice.getByRole('button', { name: 'Add them here' }).click();
  await expect(row(page, 'Solana')).toBeVisible();
  await expect(notice.getByRole('button', { name: /^Add/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'Solana')).toHaveCount(0);
  await notice.getByRole('button', { name: 'Add them here' }).click();
  await notice.getByRole('button', { name: 'Close' }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(row(page, 'Ethereum')).toBeVisible();
});
