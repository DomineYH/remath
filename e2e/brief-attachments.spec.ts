// #215 (ADR-0009): the admin attaches a picture file to the scenario brief: choose, preview, replace, save, open again, remove; a file that is no picture is
// refused with the reason; the teacher's chat shows the picture, also after a reload. Runs on the mock, which keeps the bytes in the browser.
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { docFits, TOL } from './text-in-box';

const PW = 'abcd1234';

/** A plain PNG of the given size. */
function png(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), crc = Buffer.alloc(4);
    size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2], 8);   // 8 bits, RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([120, 160, 210]))]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array<Buffer>(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = { name: 'bars.png', mimeType: 'image/png', buffer: png(1600, 900) };
/** The smallest GIF: one pixel. */
const GIF = { name: 'dot.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') };

async function adminLogin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}
const step = (page: Page, n: number) => page.getByRole('navigation', { name: 'Wizard steps' }).getByRole('button').nth(n - 1).click();
async function newScenario(page: Page, name: string) {
  await page.goto('/admin/scenarios/new');
  await page.getByRole('button', { name: /^Fill example/ }).click();
  await page.locator('#f-name').fill(name);
  await step(page, 2);
}
async function open(page: Page, name: string) {
  await page.goto('/admin/scenarios');
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) }).getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#f-name')).toHaveValue(name);
  await step(page, 2);
}
async function saveDraft(page: Page) {
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}
const row = (page: Page, n = 1) => page.getByRole('group', { name: `Material ${n}`, exact: true });
/** A new material whose picture is a file, with no file chosen yet. */
async function addFileRow(page: Page, text: string) {
  await page.getByRole('button', { name: 'Add material' }).click();
  await row(page).getByLabel('Section').selectOption('Math problem');
  await row(page).getByLabel('Description').fill(text);
  await row(page).getByRole('button', { name: 'Upload a file' }).click();
}
const width = (page: Page, text: string, n: number) => expect(row(page).getByRole('img', { name: text })).toHaveJSProperty('naturalWidth', n);
/** The files the mock keeps. */
const stored = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('remath.mock.file.')).length);

test('a picture file is previewed, replaced, saved and still there when the scenario is opened again; removed and saved, it is gone', async ({ page }) => {
  await adminLogin(page);
  await newScenario(page, 'Filepic');
  await addFileRow(page, 'Two bars');
  await row(page).getByLabel('Choose a picture file').setInputFiles(PNG);
  await width(page, 'Two bars', 1600);
  await expect(row(page).getByText('Uploading…')).toHaveCount(0);
  await row(page).getByLabel('Replace with another file').setInputFiles(GIF);
  await width(page, 'Two bars', 1);
  await saveDraft(page);

  await open(page, 'Filepic');
  await width(page, 'Two bars', 1);
  await expect(row(page).getByLabel('Description')).toHaveValue('Two bars');
  await row(page).getByLabel('Replace with another file').setInputFiles(PNG);
  await width(page, 'Two bars', 1600);
  await saveDraft(page);
  await page.reload();
  expect(await stored(page)).toBe(2);   // the first PNG, never saved, stays; the saved GIF went when its replacement was saved

  await open(page, 'Filepic');
  await width(page, 'Two bars', 1600);
  await page.getByRole('button', { name: 'Delete · Material 1' }).click();
  await saveDraft(page);
  await open(page, 'Filepic');
  await expect(page.getByRole('button', { name: 'Add material' })).toBeVisible();
  await expect(row(page)).toHaveCount(0);
});

test('a file that is no picture is refused with the reason, whatever its name says, and the chosen picture stays', async ({ page }) => {
  await adminLogin(page);
  await newScenario(page, 'Refused');
  await addFileRow(page, 'Two bars');
  const reason = row(page).getByRole('alert');
  await row(page).getByLabel('Choose a picture file').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(reason).toHaveText('Only picture files (PNG, JPEG, WebP, GIF) can be uploaded.');
  await row(page).getByLabel('Choose a picture file').setInputFiles(PNG);
  await width(page, 'Two bars', 1600);
  await expect(reason).toHaveCount(0);
  await row(page).getByLabel('Replace with another file').setInputFiles({ name: 'text.png', mimeType: 'image/png', buffer: Buffer.from('only text') });
  await expect(reason).toHaveText('Only picture files (PNG, JPEG, WebP, GIF) can be uploaded.');
  await row(page).getByLabel('Replace with another file').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.concat([PNG.buffer, Buffer.alloc(4 * 1024 * 1024)]) });
  await expect(reason).toHaveText('The file is larger than 4 MB.');
  await width(page, 'Two bars', 1600);
});

test('the chat of an assigned teacher shows the picture in the panel, also after a reload and inside its box; a lost file leaves its text', async ({ page }) => {
  test.slow();
  await page.goto('/');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByLabel('Nickname').fill('Haneul');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByLabel('Confirm password').fill(PW);
  await page.getByRole('button', { name: 'Create account and start' }).click();
  await expect(page).toHaveURL('/practice');
  await adminLogin(page);
  await newScenario(page, 'Filepic');
  await addFileRow(page, 'Two bars');
  await row(page).getByLabel('Choose a picture file').setInputFiles(PNG);
  await width(page, 'Two bars', 1600);
  await page.setViewportSize({ width: 400, height: 800 });
  await docFits(page, 'wizard step 2, 400px');
  await page.setViewportSize({ width: 1280, height: 800 });
  await step(page, 6);
  for (const c of await page.getByRole('group', { name: 'Admin confirmation' }).getByRole('checkbox').all()) await c.check();
  await step(page, 7);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Group name').fill('A');
  for (const name of ['Haneul', /Filepic/]) await dialog.getByRole('checkbox', { name }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  await page.goto('/practice');
  await page.locator('.pick button').filter({ hasText: 'Filepic' }).click();
  const problem = page.locator('details.brief .problem'), picture = problem.getByRole('img', { name: 'Two bars' });
  await expect(picture).toHaveJSProperty('naturalWidth', 1600);
  await expect(problem.getByRole('img')).toHaveCount(1);   // in place of the stored drawing
  await page.reload();
  for (const size of [1280, 901, 400]) {
    await page.setViewportSize({ width: size, height: 800 });
    await expect(picture).toHaveJSProperty('naturalWidth', 1600);
    await docFits(page, `teacher chat, ${size}px`);
    const over = await picture.evaluate(img => { const b = img.getBoundingClientRect(), box = img.closest('.problem')!.getBoundingClientRect(); return Math.max(box.left - b.left, b.right - box.right); });
    expect(over, `picture inside the problem box, ${size}px`).toBeLessThanOrEqual(TOL);
  }

  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('remath.mock.file.')) localStorage.removeItem(k); });
  await page.reload();
  await expect(problem.getByText('The picture could not be loaded.')).toBeVisible();
  await expect(problem.getByText('Two bars', { exact: true })).toBeVisible();
  await expect(problem.getByRole('img')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Message' }).fill('안녕, 네 이름이 뭐야?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('log').locator('.msg.student')).toHaveCount(2);
});
