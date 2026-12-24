import { expect, expectNoSidewaysScroll, holding, openPortfolio, row, test } from './fixtures.ts';

test('adds a holding from the keyboard and values it @phone', async ({ page }) => {
  await openPortfolio(page);
  await expect(page.getByText('Nothing here yet')).toBeVisible();

  await page.getByRole('combobox', { name: 'Coin' }).fill('bit');
  await expect(page.getByRole('option', { name: /Bitcoin/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await page.getByLabel('Amount you bought').fill('0,5');
  await page.getByLabel('Total you paid').fill('40 000');
  await page.keyboard.press('Enter');

  await expect(row(page, 'Bitcoin')).toContainText('$50,000.00');
  await expect(row(page, 'Bitcoin')).toContainText('+$10,000.00');
  await expect(row(page, 'Bitcoin')).toContainText('+25.00%');
  await expectNoSidewaysScroll(page);

  await page.reload();
  await expect(row(page, 'Bitcoin')).toContainText('$50,000.00');
});

test('explains what is wrong with the form', async ({ page }) => {
  await openPortfolio(page);
  await page.getByLabel('Amount you bought').fill('1,234');
  await page.getByRole('button', { name: 'Add purchase' }).click();
  await expect(page.getByText('Pick a coin from the list.')).toBeVisible();
  await expect(page.getByText('Did you mean 1.234 or 1234?')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Coin' })).toBeFocused();
});

test('finds a coin outside the top list with one search request', async ({ page, api }) => {
  await openPortfolio(page);
  await page.getByRole('combobox', { name: 'Coin' }).fill('vert');
  expect(api.count('search')).toBe(0);
  await page.getByRole('option', { name: 'Search all coins for “vert”' }).click();
  await page.getByRole('option', { name: /Vertcoin/ }).click();
  await page.getByLabel('Amount you bought').fill('1000');
  await page.getByLabel('Total you paid').fill('0');
  await page.getByRole('button', { name: 'Add purchase' }).click();
  await expect(row(page, 'Vertcoin')).toContainText('$50.00');
  expect(api.count('search')).toBe(1);
});

test('edits a holding, removes it and takes that back', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('ethereum', 2, 9_000)]);
  await page.getByRole('button', { name: /Edit purchase of Ethereum/ }).click();
  await expect(page.getByLabel('Amount you bought')).toHaveValue('2');
  await page.getByLabel('Amount you bought').fill('3');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(row(page, 'Ethereum')).toContainText('$12,000.00');

  await page.getByRole('button', { name: /Remove purchase of Ethereum/ }).click();
  await expect(row(page, 'Ethereum')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page, 'Ethereum')).toContainText('$12,000.00');
});

test('keeps profit in the currency paid when the displayed one changes', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 80_000), holding('solana', 10, 3_000, 'eur')]);
  await page.getByRole('radio', { name: 'CZK' }).click();
  await expect(row(page, 'Solana')).toContainText(/Kč\s40,000\.00/);
  await expect(row(page, 'Solana')).toContainText('-€1,200.00');
  await expect(row(page, 'Bitcoin')).toContainText('+$20,000.00');
});

test('a failed price refresh keeps the value and says how old it is', async ({ page, api }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(row(page, 'Bitcoin')).toContainText('$100,000.00');
  await expect(page.locator('.live-label')).toHaveText('Updated just now');
  api.broken.prices = 500;
  await page.clock.runFor(65_000);
  await expect(page.getByRole('alert')).toContainText('500');
  await expect(page.locator('.live-label')).toHaveText('Updated 1 min ago');
  await expect(row(page, 'Bitcoin')).toContainText('$100,000.00');
});

test('follows a change made in another tab', async ({ page, context, api }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  const other = await context.newPage();
  await other.route('https://**', (route) => route.abort());
  await other.goto('./#portfolio');
  await other.getByRole('button', { name: /Remove purchase of Bitcoin/ }).click();
  await expect(row(page, 'Bitcoin')).toHaveCount(0);
  expect(api.unexpected).toEqual([]);
});
