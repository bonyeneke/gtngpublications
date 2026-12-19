import { expect, test, type Page } from '@playwright/test';

test('publisher submits, reviewer approves and distributor sees simulated internal delivery', async ({ page }) => {
  async function login(target: Page, email: string, password: string) {
    await target.goto('/');
    await target.getByLabel('Email address').fill(email);
    await target.getByLabel('Password', { exact: true }).fill(password);
    await target.getByRole('button', { name: 'Sign in' }).click();
    await expect(target.getByRole('heading', { name: 'Publications', exact: true })).toBeVisible();
  }
  const title = 'Board update ' + Date.now();
  await login(page, process.env.BOOTSTRAP_ADMIN_EMAIL!, process.env.BOOTSTRAP_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'New publication' }).click();
  await expect(page.getByLabel('Audience')).toHaveValue('INTERNAL_ONLY');
  await page.getByLabel('Publication title').fill(title);
  await page.getByLabel('Email subject').fill('Synthetic board update');
  await page.getByLabel('Email body').fill('Simulated distribution content.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=', 'base64');
  await page.getByLabel('Publication file').setInputFiles({ name: 'banner.png', mimeType: 'image/png', buffer: png });
  await page.getByLabel('Show file as').selectOption('BOTH');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('img', { name: 'banner.png' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'banner.png' })).toHaveAttribute('download', 'banner.png');
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Submitted for review')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();

  await login(page, 'reviewer@staff.example.test', process.env.BOOTSTRAP_REVIEWER_PASSWORD!);
  await page.getByRole('button', { name: title }).click();
  await expect(page.getByRole('img', { name: 'banner.png' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByText('Review recorded')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();

  await login(page, process.env.BOOTSTRAP_ADMIN_EMAIL!, process.env.BOOTSTRAP_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: title }).click();
  await page.getByRole('button', { name: 'Queue distribution' }).click();
  await page.getByRole('button', { name: 'View delivery report' }).click();
  await expect(async () => {
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByRole('row').filter({ has: page.locator('[data-status="SIMULATED"]') })).toHaveCount(2, { timeout: 2000 });
  }).toPass({ timeout: 25000 });
  await expect(page.getByText('jordan@reader.example.test')).toHaveCount(0);
});
