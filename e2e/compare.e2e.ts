import { expect, expectNoSidewaysScroll, test } from './fixtures.ts';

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
  await expect(page.getByText('Add a few coins to see how they moved against each other this week.')).toBeVisible();
});
