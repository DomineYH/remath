// #213 (ADR-0008): brief materials. The admin attaches picture and video links to the sections of the scenario brief panel, per language edition;
// the teacher chat and the admin test chat show them. Every outside host is answered here: a request to any other host fails the test.
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import gabriel from '../db/seed/scenarios/gabriel.json' with { type: 'json' };
import { docFits, TOL } from './text-in-box';

const PW = 'abcd1234';
const PICTURE = 'https://pictures.example/bars.png', OTHER = 'https://pictures.example/circles.png', BROKEN = 'https://broken.example/gone.png';
const YOUTUBE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s', YOUTUBE_FRAME = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
const VIMEO = 'https://vimeo.com/76979871', VIMEO_FRAME = 'https://player.vimeo.com/video/76979871?dnt=1';
const LINK = 'https://videos.example/lesson-1';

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
const WIDE = png(1600, 900);

const unrouted: string[] = [];
test.beforeEach(async ({ page }) => {
  unrouted.length = 0;
  await page.route(url => url.hostname !== 'localhost', route => {
    const { hostname } = new URL(route.request().url());
    if (hostname === 'pictures.example') return route.fulfill({ contentType: 'image/png', body: WIDE });
    if (hostname === 'www.youtube-nocookie.com' || hostname === 'player.vimeo.com') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>player</title>' });
    if (hostname !== 'broken.example' && hostname !== 'fonts.googleapis.com') unrouted.push(route.request().url());   // the app's own web fonts are not part of this
    return route.abort();
  });
});
test.afterEach(() => expect(unrouted, 'requests to hosts this spec does not answer').toEqual([]));

async function adminLogin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}
const card = (page: Page, name: string) => page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
const botLang = (page: Page, name: 'English' | '한국어') => page.getByRole('group', { name: 'Bot language' }).getByRole('button', { name }).click();
const step = (page: Page, n: number) => page.getByRole('navigation', { name: 'Wizard steps' }).getByRole('button').nth(n - 1).click();
async function edit(page: Page, name: string) {
  await page.goto('/admin/scenarios');
  await card(page, name).getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#f-name')).toHaveValue(name);
  await step(page, 2);
}
async function saveDraft(page: Page) {
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}
async function publish(page: Page) {
  await step(page, 6);
  for (const c of await page.getByRole('group', { name: 'Admin confirmation' }).getByRole('checkbox').all()) await c.check();
  await step(page, 7);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}

type Item = { kind: 'Picture' | 'Video'; section: 'Teaching situation' | 'Math problem' | 'Student’s solution'; url: string; text: string };
const rows = (page: Page) => page.getByRole('group', { name: /^Material \d$/ });
const row = (page: Page, n: number) => page.getByRole('group', { name: `Material ${n}`, exact: true });
async function fill(page: Page, n: number, item: Partial<Item>) {
  const at = row(page, n);
  if (item.kind) await at.getByLabel('Type').selectOption(item.kind);
  if (item.section) await at.getByLabel('Section').selectOption(item.section);
  if (item.url !== undefined) await at.getByLabel('Address (https)').fill(item.url);
  if (item.text !== undefined) await at.getByLabel('Description').fill(item.text);   // also leaves the address field
}
async function add(page: Page, ...items: Item[]) {
  for (const item of items) {
    const n = await rows(page).count() + 1;
    await page.getByRole('button', { name: 'Add material' }).click();
    await fill(page, n, item);
  }
}
/** What the list holds, as the admin reads it. */
const listed = (page: Page) => rows(page).evaluateAll(all => all.map(r => {
  const [kind, section] = [...r.querySelectorAll('select')].map(s => s.selectedOptions[0].textContent), [url, text] = [...r.querySelectorAll('input')].map(i => i.value);
  return { kind, section, url, text };
}));

/** A new teacher in a group with 가브리엘. Ends signed in as admin too. */
async function teacher(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByLabel('Nickname').fill('Haneul');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByLabel('Confirm password').fill(PW);
  await page.getByRole('button', { name: 'Create account and start' }).click();
  await expect(page).toHaveURL('/practice');
  await adminLogin(page);
  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Group name').fill('A반');
  for (const name of ['Haneul', /가브리엘/]) await dialog.getByRole('checkbox', { name }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}
const greeted = (page: Page) => expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
async function teacherChat(page: Page) {
  await page.goto('/practice');
  await page.locator('.pick button').filter({ hasText: '가브리엘' }).click();
  await greeted(page);
}
async function testChat(page: Page) {
  await page.goto('/admin/scenarios');
  await card(page, '가브리엘').getByRole('button', { name: 'Test chat' }).click();
  await greeted(page);
}
const brief = (page: Page) => page.locator('details.brief');

test('each edition keeps its own list: add, preview, replace an address, delete, save and open again', async ({ page }) => {
  await adminLogin(page);
  await edit(page, '가브리엘');
  await botLang(page, 'English');
  await add(page, { kind: 'Picture', section: 'Math problem', url: PICTURE, text: 'Two bars' }, { kind: 'Video', section: 'Teaching situation', url: YOUTUBE, text: 'The lesson' },
    { kind: 'Video', section: 'Teaching situation', url: LINK, text: 'Taken out again' });
  await expect(row(page, 1).getByRole('img', { name: 'Two bars' })).toHaveJSProperty('naturalWidth', 1600);
  await expect(row(page, 2).getByTitle('The lesson')).toHaveAttribute('src', YOUTUBE_FRAME);
  await expect(row(page, 3).getByRole('link', { name: 'Taken out again (opens in a new tab)' })).toHaveAttribute('href', LINK);
  await botLang(page, '한국어');
  await expect(rows(page)).toHaveCount(0);
  await add(page, { kind: 'Picture', section: 'Student’s solution', url: PICTURE, text: '원 네 개' });
  await botLang(page, 'English');
  await row(page, 1).getByLabel('Address (https)').fill(OTHER);
  await row(page, 1).getByLabel('Address (https)').blur();
  await expect(row(page, 1).getByRole('img', { name: 'Two bars' })).toHaveAttribute('src', OTHER);
  await page.getByRole('button', { name: 'Delete · Material 3' }).click();
  await saveDraft(page);

  await edit(page, 'Gabriel');
  expect(await listed(page)).toEqual([{ kind: 'Picture', section: 'Math problem', url: OTHER, text: 'Two bars' }, { kind: 'Video', section: 'Teaching situation', url: YOUTUBE, text: 'The lesson' }]);
  await botLang(page, '한국어');
  expect(await listed(page)).toEqual([{ kind: 'Picture', section: 'Student’s solution', url: PICTURE, text: '원 네 개' }]);
});

test('an http address and a picture without a description keep the save from happening and name the item', async ({ page }) => {
  await adminLogin(page);
  await edit(page, '가브리엘');
  await add(page, { kind: 'Picture', section: 'Math problem', url: PICTURE, text: '막대 두 개' }, { kind: 'Picture', section: 'Math problem', url: 'http://pictures.example/bars.png', text: '막대' });
  const line = page.getByRole('alert').filter({ hasText: /^한국어 edition, brief material 2: / });
  await step(page, 6);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(line).toContainText('Only a valid address that starts with https:// can be used.');
  await expect(row(page, 2).getByRole('alert')).toHaveCount(1);
  await expect(page).toHaveURL(/\/admin\/scenarios\/[0-9a-f-]+$/);
  await fill(page, 2, { url: PICTURE, text: '' });
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(line).toContainText('A picture needs a description (alternative text).');
  await edit(page, '가브리엘');
  await expect(rows(page)).toHaveCount(0);   // neither press stored anything
});

test('both chats show the items in their sections; a failed picture leaves its description, a link and a working chat; a removed picture brings the drawing back', async ({ page }) => {
  test.slow();
  await teacher(page);
  await edit(page, '가브리엘');
  await add(page, { kind: 'Video', section: 'Teaching situation', url: YOUTUBE, text: '수업 영상' }, { kind: 'Video', section: 'Teaching situation', url: VIMEO, text: '' },
    { kind: 'Picture', section: 'Math problem', url: PICTURE, text: '<b>막대</b> 두 개' }, { kind: 'Video', section: 'Student’s solution', url: LINK, text: '풀이 영상' }, { kind: 'Picture', section: 'Student’s solution', url: BROKEN, text: '원 네 개' });
  await publish(page);

  for (const open of [teacherChat, testChat]) {
    await open(page);
    const situation = brief(page).getByRole('region', { name: 'Teaching situation' }), problem = situation.locator('.problem'), solution = brief(page).getByRole('region', { name: 'Student’s solution' });
    await expect(situation.getByTitle('수업 영상')).toHaveAttribute('src', YOUTUBE_FRAME);
    await expect(situation.getByTitle('Brief video')).toHaveAttribute('src', VIMEO_FRAME);
    await expect(problem.getByRole('img')).toHaveCount(1);   // the attached one, not the stored drawing
    await expect(problem.getByRole('img', { name: '<b>막대</b> 두 개', exact: true })).toHaveJSProperty('naturalWidth', 1600);
    await expect(problem).toContainText(gabriel.translations.ko.problem);
    const link = solution.getByRole('link', { name: '풀이 영상 (opens in a new tab)' });
    for (const [name, value] of [['href', LINK], ['target', '_blank'], ['rel', 'noopener noreferrer']]) await expect(link).toHaveAttribute(name, value);
    await solution.getByRole('link').last().scrollIntoViewIfNeeded();
    await expect(solution.getByText('원 네 개', { exact: true })).toBeVisible();
    await expect(solution.getByRole('link').last()).toHaveAttribute('href', BROKEN);
    await expect(solution.getByRole('img')).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Message' }).fill('안녕, 네 이름이 뭐야?');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('log').locator('.msg.student')).toHaveCount(2);
  }

  await edit(page, '가브리엘');
  await fill(page, 5, { text: '<b>x</b>' });
  await page.getByRole('button', { name: 'Delete · Material 3' }).click();
  await publish(page);
  await testChat(page);
  await expect(brief(page).locator('.problem').getByRole('img', { name: 'Picture of the math problem' })).toBeVisible();
  await expect(brief(page).locator('.problem img')).toHaveCount(0);
  await brief(page).getByRole('link').last().scrollIntoViewIfNeeded();
  await expect(brief(page).getByText('<b>x</b>', { exact: true })).toBeVisible();
});

test('nothing is wider than its box: both chats at 1280, 901 and 400px, and step 2 with five materials at 400px', async ({ page }) => {
  test.slow();
  const LONG = 'a-very-long-name-without-any-space-'.repeat(8);
  await teacher(page);
  await edit(page, '가브리엘');
  await add(page, { kind: 'Video', section: 'Teaching situation', url: YOUTUBE, text: '수업 영상' }, { kind: 'Picture', section: 'Math problem', url: PICTURE, text: '막대 두 개' }, { kind: 'Video', section: 'Math problem', url: VIMEO, text: '' },
    { kind: 'Video', section: 'Student’s solution', url: LINK, text: LONG }, { kind: 'Picture', section: 'Student’s solution', url: OTHER, text: '원 네 개' });
  await page.setViewportSize({ width: 400, height: 800 });
  await docFits(page, 'wizard step 2, 400px');
  await page.setViewportSize({ width: 1280, height: 800 });
  await publish(page);

  for (const [name, open] of [['teacher chat', teacherChat], ['test chat', testChat]] as const) {
    await open(page);
    for (const width of [1280, 901, 400]) {
      const at = `${name}, ${width}px`;
      await page.setViewportSize({ width, height: 800 });
      // scrolled to, so that every lazy picture is loaded and has its real size
      for (const img of await brief(page).locator('.brief-material img').all()) { await img.scrollIntoViewIfNeeded(); await expect(img).toHaveJSProperty('naturalWidth', 1600); }
      await docFits(page, at);
      const boxes = await brief(page).evaluate(panel => {
        const p = panel.getBoundingClientRect(), cs = getComputedStyle(panel), left = p.left + parseFloat(cs.paddingLeft), right = p.right - parseFloat(cs.paddingRight);
        return [...panel.querySelectorAll('.brief-material :is(img, iframe, a)')].map(e => { const b = e.getBoundingClientRect(); return { tag: e.tagName, width: b.width, height: b.height, over: Math.max(left - b.left, b.right - right) }; });
      });
      expect(boxes.map(b => b.tag).sort(), at).toEqual(['A', 'IFRAME', 'IFRAME', 'IMG', 'IMG']);
      for (const b of boxes) {
        expect.soft(b.over, `${at}: ${b.tag} inside the panel`).toBeLessThanOrEqual(TOL);
        expect.soft(Math.min(b.width, b.height), `${at}: ${b.tag} is drawn`).toBeGreaterThan(10);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  }
});
