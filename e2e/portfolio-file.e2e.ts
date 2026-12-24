import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, expectNoSidewaysScroll, holding, openPortfolio, row, saveElsewhere, test, trade } from './fixtures.ts';

const rows = (page: Page) => page.locator('.holdings tbody tr');
const listed = (page: Page) => page.locator('.trades tbody tr');
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });

function portfolioFile(holdings: unknown, rest: object = {}) {
  return JSON.stringify({ format: 'market-pulse-portfolio', version: 1, holdings, ...rest });
}

async function importText(page: Page, text: string | Buffer, name = 'backup.json') {
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Import').click();
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
}

test('exports the portfolio and brings it back in an empty one @phone', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 0.5, 40_000), holding('solana', 10, 3_000, 'eur')]);
  const download = page.waitForEvent('download');
  await button(page, 'Export').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('market-pulse-portfolio-2026-12-22.json');
  const text = await readFile(await file.path(), 'utf8');

  await button(page, /Remove purchase of Bitcoin/).click();
  await button(page, /Remove purchase of Solana/).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(button(page, 'Export')).toBeDisabled();

  await importText(page, text);
  const dialog = page.getByRole('dialog', { name: 'Import 2 transactions' });
  await expect(dialog).toContainText('From backup.json, saved 22 Dec 2026');
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await button(page, 'Add 2 transactions').click();
  await expect(row(page, 'Bitcoin')).toContainText('$50,000.00');
  await expect(row(page, 'Solana')).toContainText('€3,000.00');
  await page.reload();
  await expect(rows(page)).toHaveCount(2);
});

test('shows what adding would do, does it, and takes it back', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('ethereum', 2, 9_000)]);
  await importText(page, portfolioFile([holding('bitcoin', 1, 50_000), holding('ethereum', 5, 1), holding('solana', 10, 1_000)]));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Adds 1; 2 already here stay as they are.');
  await expect(dialog.getByRole('listitem')).toHaveText([/Bitcoin.*Already here/, /Ethereum.*yours stays/, /Solana.*Added/]);
  await expect(rows(page)).toHaveCount(2);

  await button(page, 'Add 1 transaction').click();
  await expect(rows(page)).toHaveCount(3);
  await expect(row(page, 'Ethereum')).toContainText('$8,000.00');

  await expect(button(page, 'Undo')).toBeFocused();
  await button(page, 'Undo').click();
  await expect(rows(page)).toHaveCount(2);
  await page.reload();
  await expect(rows(page)).toHaveCount(2);
});

test('replaces the portfolio only after confirming, and can undo that', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('ethereum', 2, 9_000)]);
  const text = portfolioFile([holding('solana', 10, 1_000)]);
  await importText(page, text);
  await page.getByRole('radio', { name: /Replace my portfolio/ }).check();
  await expect(page.getByRole('dialog')).toContainText('Removes your 2 transactions');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(button(page, 'Import')).toBeFocused();
  await expect(rows(page)).toHaveCount(2);

  await importText(page, text);
  await page.getByRole('radio', { name: /Replace my portfolio/ }).check();
  await button(page, 'Replace with 1 transaction').click();
  await expect(rows(page)).toHaveCount(1);
  await button(page, 'Undo').click();
  await expect(row(page, 'Bitcoin')).toBeVisible();
  await expect(row(page, 'Ethereum')).toContainText('$9,000.00');
});

test('does not offer to undo an import once the portfolio has changed since', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await importText(page, portfolioFile([holding('solana', 10, 1_000)]));
  await button(page, 'Add 1 transaction').click();
  await expect(button(page, 'Undo')).toBeVisible();
  await saveElsewhere(page, []);
  await expect(rows(page)).toHaveCount(0);
  await expect(button(page, 'Undo')).toHaveCount(0);
});

test('imports the readable part of a hand-edited file and lists the rest', async ({ page }) => {
  await openPortfolio(page);
  const wrong = { ...holding('ethereum', 1, 1), amount: '1,5' };
  await importText(page, portfolioFile([wrong, holding('bitcoin', 1, 1), { coin: {} }]));
  await expect(page.getByRole('dialog')).toContainText('2 entries cannot be read');
  await expect(page.getByRole('dialog')).toContainText('Entry 1 has an amount that is not a number.');
  await expect(page.getByRole('dialog')).toContainText('Entry 3 has no coin id.');
  await button(page, 'Add 1 transaction').click();
  await expect(rows(page)).toHaveCount(1);
});

test('refuses wrong files with a reason, and reads the same name again once it is right', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  const alert = page.getByRole('alert');
  await importText(page, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]), 'photo.png');
  await expect(alert).toContainText('Nothing was imported from photo.png. It is not valid JSON.');
  await importText(page, '{"name":"some package"}');
  await expect(alert).toContainText('not a portfolio exported from Market Pulse');
  await importText(page, portfolioFile([], { version: 9 }));
  await expect(alert).toContainText('newer version');
  await importText(page, ' '.repeat(1_000_001));
  await expect(alert).toContainText('larger than 1 MB');
  await expect(rows(page)).toHaveCount(1);

  await importText(page, portfolioFile([holding('solana', 1, 1)]));
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(alert).toBeHidden();
});

test('does not add past the limit, but can still replace', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  const many = Array.from({ length: 500 }, (_, i) => ({ ...holding('solana', i + 1, 1), id: `s${i}` }));
  await importText(page, portfolioFile(many));
  await expect(page.getByRole('dialog')).toContainText('That would be 501 transactions');
  await expect(button(page, 'Add 500 transactions')).toBeDisabled();
  await page.getByRole('radio', { name: /Replace my portfolio/ }).check();
  await button(page, 'Replace with 500 transactions').click();
  await expect(listed(page)).toHaveCount(25);
  await button(page, 'Show all 500').click();
  await expect(listed(page)).toHaveCount(500);
});

test('an import can still be undone after a look at the markets', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('ethereum', 2, 9_000)]);
  await importText(page, portfolioFile([holding('solana', 10, 1_000)]));
  await page.getByRole('radio', { name: /Replace my portfolio/ }).check();
  await button(page, 'Replace with 1 transaction').click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole('link', { name: 'Markets' }).click();
  await expect(page.getByRole('region', { name: 'Markets' })).toBeVisible();
  await expect(button(page, 'Undo')).toHaveCount(0);
  await page.getByRole('link', { name: 'Portfolio' }).click();
  // Only a fresh offer takes the focus.
  await expect(button(page, 'Undo')).not.toBeFocused();
  await button(page, 'Undo').click();
  await expect(row(page, 'Ethereum')).toContainText('$9,000.00');
  await expect(rows(page)).toHaveCount(2);
});

test('importing leaves a half-filled form alone', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await page.getByLabel('Amount you bought').fill('12.5');
  await importText(page, portfolioFile([holding('solana', 10, 1_000)]));
  await button(page, 'Add 1 transaction').click();
  await expect(page.getByLabel('Amount you bought')).toHaveValue('12.5');
  await button(page, 'Undo').click();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByLabel('Amount you bought')).toHaveValue('12.5');
});

test('stops editing a holding that an import has replaced', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await button(page, /Edit purchase of Bitcoin/).click();
  await importText(page, portfolioFile([holding('bitcoin', 2, 50_000)]));
  await page.getByRole('radio', { name: /Replace my portfolio/ }).check();
  await button(page, 'Replace with 1 transaction').click();
  await expect(page.getByRole('heading', { name: 'Add a purchase' })).toBeVisible();
});

test('a holding brought back in another tab is not doubled by Undo', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('ethereum', 2, 9_000)]);
  await button(page, /Remove purchase of Ethereum/).click();
  // The same two as they are after the first change, now with their ids and no dates.
  const same = (id: string) => ({ ...trade('buy', id, null, 1, 50_000), id: `h-${id}` });
  await saveElsewhere(page, [same('bitcoin'), { ...same('ethereum'), amount: 2, total: 9_000 }]);
  await expect(rows(page)).toHaveCount(2);
  await button(page, 'Undo').click();
  await expect(rows(page)).toHaveCount(2);
});

test('a saved coin with an impossible id does not stop the prices of the others', async ({ page, api }) => {
  const odd = (id: string) => ({ ...holding('solana', 1, 1), id: `odd-${id}`, coin: { id, name: 'Odd', symbol: 'odd', image: '' } });
  await openPortfolio(page, [odd('__proto__'), odd('\ud800'), holding('bitcoin', 1, 50_000)]);
  await expect(row(page, 'Bitcoin')).toContainText('$100,000.00');
  await expect(row(page, 'Odd').first()).toContainText('No price');
  await expect(page.getByRole('img', { name: /Value of the portfolio.*over 3 months/ })).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
  expect(api.count('history')).toBe(1);
});
