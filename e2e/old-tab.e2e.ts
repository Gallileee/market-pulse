// A tab that still runs the first version of the page goes on saving to the old key. What it
// added is offered here until it is added or refused, in every tab and after a reload.
import type { BrowserContext, Page } from '@playwright/test';
import { expect, expectNoSidewaysScroll, holding, openTrades, row, test, trade } from './fixtures.ts';

const ANSWERED = 'mp:portfolio:old-tab';
const bitcoin = trade('buy', 'bitcoin', '2026-12-01', 1, 90_000);
const solana = holding('solana', 10, 1_500);
const ethereum = holding('ethereum', 1, 3_000);

const noticeIn = (page: Page) => page.getByRole('alert').filter({ hasText: 'older version of this page' });

/** Any page of the same origin; the first version itself is not needed, only what it saves. */
async function openOldTab(context: BrowserContext, page: Page) {
  const other = await context.newPage();
  await other.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: 'the first version' }));
  await other.goto(page.url().split('#')[0]);
  return (...holdings: object[]) =>
    other.evaluate((text) => localStorage.setItem('mp:portfolio', text), JSON.stringify({ version: 1, holdings }));
}

const savedIds = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('mp:portfolio:v2')!).trades as { id: string }[]).map((t) => t.id));

test('the offer of an old tab outlasts a reload until it is accepted @phone', async ({ page, context }) => {
  await openTrades(page, [bitcoin]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  const saveThere = await openOldTab(context, page);
  await saveThere(solana);
  await expect(noticeIn(page)).toContainText('It has added 1 purchase: Solana.');

  await page.reload();
  await expect(noticeIn(page)).toContainText('It has added 1 purchase: Solana.');
  await saveThere(solana, ethereum);
  await expect(noticeIn(page)).toContainText('It has added 2 purchases: Solana, Ethereum.');
  await page.reload();
  await expect(noticeIn(page)).toContainText('It has added 2 purchases: Solana, Ethereum.');
  await expectNoSidewaysScroll(page);

  await noticeIn(page).getByRole('button', { name: 'Add them here' }).click();
  await expect(row(page, 'Solana')).toBeVisible();
  await page.reload();
  await expect(row(page, 'Ethereum')).toBeVisible();
  await expect(noticeIn(page)).toHaveCount(0);
  expect(await savedIds(page)).toEqual([bitcoin.id, 'h-solana', 'h-ethereum']);

  // Accepted once is enough: removing it here later does not bring the offer back.
  await page.getByRole('button', { name: /Remove purchase of Solana/ }).click();
  await expect(row(page, 'Solana')).toHaveCount(0);
  await expect(noticeIn(page)).toHaveCount(0);
  await page.reload();
  await expect(row(page, 'Ethereum')).toBeVisible();
  await expect(noticeIn(page)).toHaveCount(0);
});

test('a refused offer does not come back, and a later purchase is offered alone @phone', async ({ page, context }) => {
  await openTrades(page, [bitcoin]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  const saveThere = await openOldTab(context, page);
  await saveThere(solana);
  await page.reload();
  await noticeIn(page).getByRole('button', { name: 'Don’t add it' }).click();
  await expect(noticeIn(page)).toHaveCount(0);
  await page.reload();
  await expect(row(page, 'Bitcoin')).toBeVisible();
  await expect(noticeIn(page)).toHaveCount(0);

  await saveThere(solana, ethereum);
  await expect(noticeIn(page)).toContainText('It has added 1 purchase: Ethereum.');
  await page.reload();
  await expect(noticeIn(page)).toContainText('It has added 1 purchase: Ethereum.');
  expect(await savedIds(page)).toEqual([bitcoin.id]);
});

test('undoing an accepted offer brings it back, also after a reload', async ({ page, context }) => {
  await openTrades(page, [bitcoin]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  await (await openOldTab(context, page))(solana);
  await noticeIn(page).getByRole('button', { name: 'Add it here' }).click();
  await noticeIn(page).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(noticeIn(page)).toContainText('Solana');
  await page.reload();
  await expect(noticeIn(page)).toContainText('Solana');
});

test('two tabs show the same offer, and one answer counts for both', async ({ page, context }) => {
  await openTrades(page, [bitcoin]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  const second = await context.newPage();
  await second.route((url) => url.hostname !== 'localhost', (route) => route.abort());
  await second.goto(page.url());
  await expect(row(second, 'Bitcoin')).toBeVisible();
  const saveThere = await openOldTab(context, page);
  await saveThere(solana);
  await expect(noticeIn(page)).toContainText('Solana');
  await expect(noticeIn(second)).toContainText('Solana');

  await noticeIn(second).getByRole('button', { name: 'Add it here' }).click();
  await expect(row(page, 'Solana')).toBeVisible();
  await expect(noticeIn(page).getByRole('button', { name: /^Add/ })).toHaveCount(0);

  await saveThere(solana, ethereum);
  await expect(noticeIn(page)).toContainText('It has added 1 purchase: Ethereum.');
  await noticeIn(page).getByRole('button', { name: 'Don’t add it' }).click();
  await expect(noticeIn(second)).not.toContainText('Ethereum');
  for (const tab of [page, second]) {
    await tab.reload();
    await expect(row(tab, 'Solana')).toBeVisible();
    await expect(noticeIn(tab)).toHaveCount(0);
  }
  expect(await savedIds(page)).toEqual([bitcoin.id, 'h-solana']);
});

test('keeps the offer when there is no room to save what was accepted', async ({ page, context }) => {
  await openTrades(page, [bitcoin]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  const saveThere = await openOldTab(context, page);
  await saveThere(solana);
  await expect(noticeIn(page)).toContainText('Solana');
  // Only the list of transactions no longer fits; a short note still would.
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'mp:portfolio:v2') throw new DOMException('full', 'QuotaExceededError');
      save.call(this, key, value);
    };
  });
  await noticeIn(page).getByRole('button', { name: 'Add it here' }).click();
  await expect(page.getByText('This browser refused to save the last change')).toBeVisible();
  await saveThere(solana, ethereum);
  await noticeIn(page).getByRole('button', { name: 'Don’t add it' }).click();
  await page.reload();
  await expect(noticeIn(page)).toContainText('It has added 2 purchases: Solana, Ethereum.');
});

test('says so when a refusal cannot be saved, and does not ask again until the page is reloaded', async ({ page, context }) => {
  await openTrades(page, [bitcoin]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  const saveThere = await openOldTab(context, page);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await saveThere(solana);
  await noticeIn(page).getByRole('button', { name: 'Don’t add it' }).click();
  await expect(page.getByText('This browser refused to save the last change')).toBeVisible();
  await saveThere(solana, ethereum);
  await expect(noticeIn(page)).toContainText('It has added 1 purchase: Ethereum.');
});

test('offers again what is not here when the note about the answers is damaged', async ({ page, context }) => {
  await openTrades(page, [bitcoin]);
  await expect(row(page, 'Bitcoin')).toBeVisible();
  await (await openOldTab(context, page))(solana);
  await expect(noticeIn(page)).toContainText('Solana');
  await page.evaluate((key) => localStorage.setItem(key, '{oops'), ANSWERED);
  await page.reload();
  await expect(noticeIn(page)).toContainText('It has added 1 purchase: Solana.');
});

test('works, without saving, in a browser that blocks storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
  });
  await page.goto('./#portfolio');
  await expect(page.getByText('Nothing here yet')).toBeVisible();
});
