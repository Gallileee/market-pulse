import type { Page } from '@playwright/test';
import { expect, expectNoSidewaysScroll, holding, openPortfolio, test } from './fixtures.ts';

const section = (page: Page) => page.getByRole('region', { name: 'Value over time' });
const chart = (page: Page, name: string | RegExp) => section(page).getByRole('img', { name });

test('draws the value of today’s amounts from one request per coin @phone', async ({ page, api }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('ethereum', 2, 9_000)]);
  await expect(section(page)).toContainText('2 purchases have no date and count as held all along.');
  // The stand-in's prices rise evenly by a quarter over 365 days.
  await expect(chart(page, "Value of the portfolio, +5.19% over 3 months")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.getByRole('radio', { name: '1 year' }).click();
  await expect(chart(page, /\+24\.91% over 1 year/)).toBeVisible();
  await page.getByRole('radio', { name: '1 month' }).click();
  await expect(chart(page, /over 1 month/)).toBeVisible();
  expect(api.count('history')).toBe(2);
});

test('asks nothing again after a reload, and once more for another currency', async ({ page, api }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(chart(page, /over 3 months/)).toBeVisible();
  await page.reload();
  await expect(chart(page, /over 3 months/)).toBeVisible();
  expect(api.count('history')).toBe(1);
  for (const currency of ['CZK', 'USD', 'CZK']) {
    await page.getByRole('radio', { name: currency }).click();
    await expect(chart(page, /over 3 months/)).toBeVisible();
  }
  expect(api.requests.filter((r) => r.endpoint === 'history').map((r) => r.url.searchParams.get('vs_currency'))).toEqual(['usd', 'czk']);
});

test('names a coin younger than the period and gives no misleading change', async ({ page, api }) => {
  api.youngerThan.solana = 40;
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('solana', 100, 9_000)]);
  await expect(section(page)).toContainText('Prices of Solana (12 Nov 2026) begin only on the day shown.');
  await expect(section(page)).not.toContainText('%');
  await page.getByRole('radio', { name: '1 month' }).click();
  await expect(chart(page, /% over 1 month/)).toBeVisible();
  await expect(section(page)).not.toContainText('Solana');
});

test('starts where the prices do when there is nothing older', async ({ page, api }) => {
  api.youngerThan.solana = 40;
  await openPortfolio(page, [holding('solana', 100, 9_000)]);
  await expect(chart(page, /% since 12 Nov 2026/)).toBeVisible();
});

test('draws what it has when a coin fails, says so, and can try again', async ({ page, api }) => {
  api.brokenCoins = { ethereum: 500, dogecoin: 404 };
  await openPortfolio(page, [holding('bitcoin', 1, 50_000), holding('ethereum', 2, 9_000), holding('dogecoin', 5, 1)]);
  await expect(section(page)).toContainText('Not in the line, because the price history is not loaded: Ethereum.');
  await expect(section(page)).toContainText('CoinGecko has no price history: Dogecoin.');
  await expect(chart(page, /over 3 months/)).toBeVisible();
  api.brokenCoins = {};
  await section(page).getByRole('button', { name: 'Try again' }).click();
  await page.clock.runFor(66_000);
  await expect(section(page)).not.toContainText('Ethereum');
  expect(api.count('history')).toBe(4);
});

test('says why there is no chart at all', async ({ page, api }) => {
  api.broken.history = 500;
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(section(page)).toContainText('answered with an error (500)');
  api.broken = {};
  await section(page).getByRole('button', { name: 'Try again' }).click();
  await expect(chart(page, /over 3 months/)).toBeVisible();
});

test('loads a big portfolio slowly and the rest only when asked', async ({ page, api }) => {
  const many = Array.from({ length: 12 }, (_, i) => {
    const h = holding('solana', 100 - i, 1);
    api.prices[`coin-${i}`] = 10;
    return { ...h, id: `h${i}`, coin: { ...h.coin, id: `coin-${i}`, name: `Coin ${i}` } };
  });
  await openPortfolio(page, many);
  await expect(section(page)).toContainText('Loading price history: 3 of 10 coins');
  expect(api.count('history')).toBe(3);
  await expect(async () => {
    await page.clock.runFor(20_000);
    expect(api.count('history')).toBe(10);
  }).toPass();
  await expect(section(page)).toContainText('not loaded: Coin 10 and Coin 11.');
  await section(page).getByRole('button', { name: 'Load 2 more' }).click();
  await expect(async () => {
    await page.clock.runFor(20_000);
    await expect(chart(page, /% over 3 months/)).toBeVisible({ timeout: 100 });
  }).toPass();
  expect(api.count('history')).toBe(12);
});

test('keeps the whole line in sight when the window gets narrower', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(chart(page, /over 3 months/)).toBeVisible();
  await page.setViewportSize({ width: 375, height: 740 });
  const canvas = chart(page, /over 3 months/);
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  // The legend shows the day under the pointer, so both ends can be checked.
  await expect(async () => {
    await page.mouse.move(box.x + 150, box.y + 100);
    await page.mouse.move(box.x + 2, box.y + 100);
    await expect(section(page)).toContainText(/2[3-5] Sept 2026/, { timeout: 200 });
    // How wide the price axis is depends on the font: from the right edge, go left until the line is met.
    const legend = section(page).locator('.chart-legend');
    await page.mouse.move(box.x + box.width - 5, box.y + 100);
    await expect(legend).toContainText('over 3 months', { timeout: 200 });
    for (let x = box.width - 15; x > 0 && (await legend.innerText()).includes('over 3 months'); x -= 10) {
      await page.mouse.move(box.x + x, box.y + 100);
      await page.waitForTimeout(30);
    }
    await expect(legend).toContainText(/Dec 2026|Now/, { timeout: 200 });
  }).toPass({ timeout: 10_000 });
});

test('next to holdings only their prices are refreshed, and the market again on return', async ({ page, api }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(chart(page, /over 3 months/)).toBeVisible();
  const before = api.count('prices');
  await page.clock.runFor(125_000);
  expect(api.count('markets')).toBe(1);
  expect(api.count('prices')).toBeGreaterThan(before);
  await page.getByRole('link', { name: 'Markets' }).click();
  await page.clock.runFor(100);
  await expect.poll(() => api.count('markets')).toBe(2);
});

test('has a scale also for a portfolio worth a fraction of a cent', async ({ page }) => {
  await openPortfolio(page, [holding('dogecoin', 0.001, 0)]);
  await expect(chart(page, /over 3 months/)).toBeVisible();
  // The axis is drawn on a canvas: count the separate lines of text on it.
  const labels = () =>
    page.evaluate(() => {
      const axis = document.querySelector<HTMLCanvasElement>('.chart-canvas tr:first-child td:last-child canvas')!;
      const { width, height } = axis;
      const { data } = axis.getContext('2d')!.getImageData(0, 0, width, height);
      let lines = 0;
      let inText = false;
      for (let y = 0; y < height; y++) {
        let ink = false;
        for (let x = 0; x < width && !ink; x++) {
          const at = (y * width + x) * 4;
          ink = data[at + 3] > 0 && data[at] + data[at + 1] + data[at + 2] < 600;
        }
        if (ink && !inText) lines++;
        inText = ink;
      }
      return lines;
    });
  await expect.poll(labels).toBeGreaterThanOrEqual(3);
});

test('the chart changes its colours together with the page', async ({ page }) => {
  await openPortfolio(page, [holding('bitcoin', 1, 50_000)]);
  await expect(chart(page, /over 3 months/)).toBeVisible();
  // The top left corner of the plot has nothing drawn on it.
  const background = () =>
    page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('.chart-canvas tr:first-child td:nth-child(2) canvas')!;
      return [...canvas.getContext('2d')!.getImageData(2, 2, 1, 1).data.slice(0, 3)];
    });
  await expect.poll(background).toEqual([255, 255, 255]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect.poll(background).toEqual([18, 22, 29]);
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect.poll(background).toEqual([255, 255, 255]);
});
