// #211 (ADR-0007): the brief drawings. The admin makes them in the wizard (or the save does), sees new ones before they are published,
// and the scenario brief panel shows the stored pictures above the texts. Mock mode draws a labelled rectangle per purpose.
import { expect, test, type Locator, type Page } from '@playwright/test';
import hajun from '../db/seed/scenarios/hajun.json' with { type: 'json' };
import { emptySlots } from './text-in-box';

const PW = 'abcd1234';
const PROBLEM = 'Picture of the math problem', SOLUTION = 'Picture of the student’s solution';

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
const field = (page: Page, kind: 'Problem' | 'Solution') => page.getByRole('group', { name: `${kind} picture` });
const label = (at: Locator, name: string) => at.getByRole('img', { name, exact: true }).locator('text');

/** A new English scenario filled with the example, on the given step. */
async function example(page: Page, n: number) {
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  await botLang(page, 'English');
  await page.getByRole('button', { name: 'Fill example (Seoyeon)' }).click();
  await step(page, n);
}
async function saveDraft(page: Page) {
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}
async function edit(page: Page, name: string) {
  await card(page, name).getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#f-name')).toHaveValue(name);
  await step(page, 2);
}
async function publish(page: Page) {
  await step(page, 6);
  for (const c of await page.getByRole('group', { name: 'Admin confirmation' }).getByRole('checkbox').all()) await c.check();
  await step(page, 7);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
}

async function testChat(page: Page, name: string) {
  await card(page, name).getByRole('button', { name: 'Test chat' }).click();
  await expect(page.locator('.chat-h')).toContainText(name);
  await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
}

test('step 2: generate, fix with a note and remove a picture; a removed one stays removed, the empty slots are filled by the save', async ({ page }) => {
  await emptySlots(page, 'seoyeon');
  await adminLogin(page);
  await example(page, 2);
  await expect(page.getByRole('img', { name: /^Picture of/ })).toHaveCount(0);
  await field(page, 'Problem').getByRole('button', { name: 'Generate picture' }).click();
  await expect(label(field(page, 'Problem'), PROBLEM)).toHaveText('MOCK problem');
  await field(page, 'Solution').getByRole('button', { name: 'Generate picture' }).click();
  await expect(label(field(page, 'Solution'), SOLUTION)).toHaveText('MOCK solution');

  await field(page, 'Problem').getByLabel('What to fix (optional)').fill('Make the bars wider');
  await field(page, 'Problem').getByRole('button', { name: 'Regenerate' }).click();
  await expect(label(field(page, 'Problem'), PROBLEM)).toHaveText('MOCK problem 2');

  await field(page, 'Solution').getByRole('button', { name: 'Remove picture' }).click();
  await expect(field(page, 'Solution').getByRole('img')).toHaveCount(0);
  await saveDraft(page);
  await edit(page, 'Seoyeon');
  await expect(label(field(page, 'Problem'), PROBLEM)).toHaveText('MOCK problem 2');
  await expect(field(page, 'Solution').getByRole('img')).toHaveCount(0);
  await expect(field(page, 'Solution')).toContainText('The picture was removed. Saving will not make one automatically.');
  // the Korean edition's slots were empty: the save made them
  await botLang(page, '한국어');
  await expect(label(field(page, 'Problem'), PROBLEM)).toHaveText('MOCK problem');
  await expect(label(field(page, 'Solution'), SOLUTION)).toHaveText('MOCK solution');
});

test('an edited text keeps the old picture and says so, also after a save, until it is regenerated', async ({ page }) => {
  await emptySlots(page, 'seoyeon');
  await adminLogin(page);
  await example(page, 2);
  await saveDraft(page);
  await edit(page, 'Seoyeon');
  const stale = field(page, 'Problem').locator('.notice.warn');
  await expect(label(field(page, 'Problem'), PROBLEM)).toHaveText('MOCK problem');
  await expect(stale).toHaveCount(0);
  await page.locator('#f-problem').fill('Which is larger, 0.3 or 0.25?');
  await expect(stale).toBeVisible();
  await saveDraft(page);
  await edit(page, 'Seoyeon');
  await expect(stale).toBeVisible();
  await expect(label(field(page, 'Problem'), PROBLEM)).toHaveText('MOCK problem');
  await field(page, 'Problem').getByRole('button', { name: 'Regenerate' }).click();
  await expect(stale).toHaveCount(0);
});

test('publish stops once on step 2 with the new pictures of both editions; the second press publishes', async ({ page }) => {
  await emptySlots(page, 'seoyeon');
  await adminLogin(page);
  await example(page, 2);
  await publish(page);
  const stop = page.locator('.notice.warn').filter({ has: page.locator('figure') });
  await expect(stop.locator('figcaption')).toHaveText(['한국어 · Problem picture', '한국어 · Solution picture', 'English · Problem picture', 'English · Solution picture']);
  await expect(stop.locator('svg.drawing text')).toHaveText(['MOCK problem', 'MOCK solution', 'MOCK problem', 'MOCK solution']);
  await expect(stop).toBeInViewport();
  await expect(page).toHaveURL('/admin/scenarios/new');
  await expect(page.locator('.steps button').nth(1)).toHaveAttribute('aria-current', 'step');
  await step(page, 7);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(card(page, 'Seoyeon').locator('.pill').first()).toHaveText('Published');
});

test('the stop shows only the pictures the save made: the ones the sample came with are not shown again', async ({ page }) => {
  await emptySlots(page, 'seoyeon', ['ko']);
  await adminLogin(page);
  await example(page, 2);
  await publish(page);
  await expect(page.locator('.notice.warn figcaption')).toHaveText(['한국어 · Problem picture', '한국어 · Solution picture']);
  await step(page, 7);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(card(page, 'Seoyeon').locator('.pill').first()).toHaveText('Published');
});

test('the panel shows the stored pictures above the texts in both chats, inside the panel at every width and white in the dark', async ({ page }) => {
  test.slow();
  await emptySlots(page, 'gabriel');
  await page.goto('/');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByLabel('Nickname').fill('Haneul');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByLabel('Confirm password').fill(PW);
  await page.getByRole('button', { name: 'Create account and start' }).click();
  await expect(page).toHaveURL('/practice');
  await adminLogin(page);
  // 가브리엘 is saved and published again, so it has pictures
  await edit(page, '가브리엘');
  await publish(page);
  await expect(page.locator('.notice.warn figure')).not.toHaveCount(0);
  await step(page, 7);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Group name').fill('A반');
  for (const name of ['Haneul', /가브리엘/]) await dialog.getByRole('checkbox', { name }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  const brief = page.locator('details.brief');
  await page.goto('/practice');
  await page.locator('.pick button').filter({ hasText: '가브리엘' }).click();
  await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();

  /** Each picture's name, label, and whether it stands directly above its text and inside the panel. */
  const look = () => brief.evaluate(panel => {
    const p = panel.getBoundingClientRect();
    return [...panel.querySelectorAll('svg.drawing')].map(svg => {
      const b = svg.getBoundingClientRect(), text = svg.nextElementSibling!;
      return { name: svg.getAttribute('aria-label'), label: svg.textContent, above: !!text.textContent!.trim() && b.bottom <= text.getBoundingClientRect().top,
        inside: b.width > 0 && b.left >= p.left && b.right <= p.right && b.top >= p.top && b.bottom <= p.bottom, width: b.width, paper: getComputedStyle(svg).backgroundColor };
    });
  });
  const shown = (problem: string, solution: string) => [{ name: problem, label: 'MOCK problem', above: true, inside: true, paper: 'rgb(255, 255, 255)' }, { name: solution, label: 'MOCK solution', above: true, inside: true, paper: 'rgb(255, 255, 255)' }];
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
    for (const width of [1280, 901, 400]) {
      await page.setViewportSize({ width, height: 800 });
      const seen = await look();
      expect(seen, `${width}px ${theme}`).toMatchObject(shown(PROBLEM, SOLUTION));
      if (width === 901) for (const s of seen) expect(s.width).toBeLessThanOrEqual(266);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${width}px: no sideways scroll`).toBe(true);
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.ui-seg').getByRole('button', { name: '한' }).click();
  await expect.poll(look).toMatchObject(shown('수학 문제 그림', '학생의 풀이 그림'));
  await page.locator('.ui-seg').getByRole('button', { name: 'EN' }).click();

  await page.goto('/admin/scenarios');
  await testChat(page, '가브리엘');
  const seen = await look();
  expect(seen).toMatchObject(shown(PROBLEM, SOLUTION));
  for (const s of seen) expect(s.width).toBe(360);   // the wide panel above the test chat does not stretch them
});

test('a sample that was never saved shows the pictures it came with (#214)', async ({ page }) => {
  await adminLogin(page);
  await testChat(page, '하준');
  const { problem_drawing, solution_drawing } = hajun.translations.ko;
  for (const [name, { spec }] of [[PROBLEM, problem_drawing], [SOLUTION, solution_drawing]] as const) {
    await expect(label(page.locator('details.brief'), name)).toHaveText(spec.shapes.flatMap(s => 'text' in s ? [s.text!] : []));
  }
});

test('a scenario without pictures shows its texts only', async ({ page }) => {
  await emptySlots(page, 'hajun');
  await adminLogin(page);
  await testChat(page, '하준');
  const brief = page.locator('details.brief');
  await expect(brief.locator('.problem p').last()).toHaveText(hajun.translations.ko.problem);
  await expect(brief.getByRole('img')).toHaveCount(0);
});
