// #23: admin login → five sample cards → "View prompt" on Seoyeon opens the student, analysis and mentor prompts in full.
// #180: every card has a Delete button. No records → a confirm (name in the title, cannot be undone, the groups using it);
// confirm removes the card for good, and the group and its teacher lose it. Teacher records → an info with the teacher count
// and Close only. A long scenario name wraps inside the modals' titles (the #146 long-names measure).
// #181: admin test chats do not block: the confirm names how many go with the scenario and offers "Download CSV first".
import { expect, test, type Page } from '@playwright/test';
import { docFits, inside, install, modalTitle } from './text-in-box';

const PW = 'abcd1234';
const LONG = 'Supercalifragilisticexpialidocious_scenario_name';

async function adminLogin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}

async function setLang(page: Page, to: 'en' | 'ko') {
  if (await page.evaluate(() => document.documentElement.lang) === to) return;
  const [group, button] = to === 'ko' ? ['Interface language', '한'] : ['화면 언어', 'EN'];
  await page.getByRole('group', { name: group }).getByRole('button', { name: button }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', to);
}

// as in long-names: headless Chromium hides scrollbars; drop that flag so a long screen gets a classic scrollbar (#180 long-name test)
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const card = (page: Page, name: string) => page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) });

/** Teacher Bora (new user, group A반 with `scenario`) starts one practice chat on it; ends back on the admin scenario list. */
async function teacherRecordOn(page: Page, scenario: string) {
  await page.goto('/admin/users');
  await page.getByRole('button', { name: '＋ Add user' }).click();
  const add = page.getByRole('dialog', { name: 'Add user' });
  await add.getByLabel('Nickname').fill('Bora');
  await add.getByLabel('Password', { exact: true }).fill(PW);
  await add.getByLabel('Confirm password').fill(PW);
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add).toBeHidden();
  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('Group name').fill('A반');
  for (const label of ['Bora', new RegExp(scenario)]) await edit.getByRole('checkbox', { name: label }).check();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await page.goto('/');
  await page.getByLabel('Nickname').fill('Bora');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/practice');
  await page.locator('.pick button').filter({ hasText: scenario }).click();
  await expect(page).toHaveURL(/\/practice\/[0-9a-f-]+\?session=[0-9a-f-]+$/);
  await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
  await page.goto('/admin/scenarios');
}

/** The admin starts a test chat on `scenario` (greeting shown, not ended); ends back on the list. */
async function adminTestChatOn(page: Page, scenario: string) {
  await card(page, scenario).getByRole('button', { name: 'Test chat' }).click();
  await expect(page).toHaveURL(/\/admin\/scenarios\/[0-9a-f-]+\/test\?session=[0-9a-f-]+$/);
  await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
  await page.goto('/admin/scenarios');
}

test('scenario list cards and the prompt modal', async ({ page }) => {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');

  await expect(page.getByText('Write scenario')).toBeVisible();   // WorkflowStrip
  const cards = page.getByRole('article');
  await expect(cards).toHaveCount(5);
  await expect(cards.getByRole('heading')).toHaveText(['가브리엘', 'Noah', '지우', '하준', '서연']);
  await expect(cards.getByText('No group assigned · nobody can use it')).toHaveCount(5);
  await expect(cards.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(5);   // #180

  const seoyeon = cards.filter({ has: page.getByRole('heading', { name: '서연' }) });
  await expect(seoyeon).toContainText('5학년 · 소수 크기 비교');
  await expect(seoyeon).toContainText('0.7 m 리본과 0.65 m 리본이 있습니다. 어느 리본이 더 길까요?');
  for (const pill of ['Published', '한국어', '3 misconceptions', 'Classes 4·9']) await expect(seoyeon.getByText(pill, { exact: true })).toBeVisible();
  await expect(seoyeon.getByRole('button', { name: 'Chats CSV (0)' })).toBeDisabled();
  await expect(seoyeon.getByRole('button', { name: 'Edit' })).toBeEnabled();   // #26
  await expect(seoyeon.getByRole('button', { name: 'Test chat' })).toBeEnabled();   // #24
  await expect(seoyeon.getByRole('button')).toHaveText(['Edit', 'View prompt', 'Chats CSV (0)', 'Test chat', 'Delete']);   // #180
  await expect(seoyeon.getByRole('button', { name: 'Delete' })).toBeEnabled();
  await expect(cards.filter({ has: page.getByRole('heading', { name: '하준' }) }).getByText('No classification', { exact: true })).toBeVisible();

  await seoyeon.getByRole('button', { name: 'View prompt' }).click();
  const dialog = page.getByRole('dialog', { name: 'Prompt · 서연' });
  await expect(dialog.getByRole('heading', { level: 4 })).toHaveText(['Student', 'Analysis', 'Mentor']);
  const pre = dialog.locator('pre');
  await expect(pre).toHaveCount(3);
  await expect(pre.nth(0)).toContainText('"0.7 m 리본과 0.65 m 리본이 있습니다. 어느 리본이 더 길까요?"');
  await expect(pre.nth(1)).toContainText('[CLASSIFICATION]');
  await expect(pre.nth(2)).toContainText('"0을 붙여라"는 규칙은 서연이가 이해 없이 외우게 해요.');
  for (const p of await pre.allTextContents()) expect(p).not.toContain('{{');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();

  // no classification → the analysis slot says it is not compiled
  await cards.filter({ has: page.getByRole('heading', { name: '하준' }) }).getByRole('button', { name: 'View prompt' }).click();
  const hajun = page.getByRole('dialog', { name: 'Prompt · 하준' });
  await expect(hajun.locator('pre')).toHaveCount(2);
  await expect(hajun.getByText('Not compiled (no classification criteria)')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hajun).toBeHidden();
});

test('#180 delete a draft with no records: cancel keeps it, confirm removes it for good; the button reads 삭제 in Korean', async ({ page }) => {
  await adminLogin(page);
  await setLang(page, 'ko');
  await expect(page.getByRole('article').getByRole('button', { name: '삭제', exact: true })).toHaveCount(5);
  await setLang(page, 'en');
  // 하준 → Edit → Save draft: a draft with no records
  await card(page, '하준').getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(card(page, '하준').locator('.pill').first()).toHaveText('Draft');

  await card(page, '하준').getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete scenario 하준' });
  await expect(dialog).toContainText('Deleting the scenario cannot be undone.');
  await expect(dialog).toContainText('No group uses this scenario.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('article')).toHaveCount(5);

  await card(page, '하준').getByRole('button', { name: 'Delete' }).click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status')).toHaveText('Deleted scenario 하준.');
  await expect(page.getByRole('article')).toHaveCount(4);
  await expect(card(page, '하준')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(4);
  await expect(card(page, '하준')).toHaveCount(0);
});

test('#180 delete a published scenario assigned to a group: the body names the group; the group and its teacher lose it', async ({ page }) => {
  await adminLogin(page);
  await page.goto('/admin/users');
  await page.getByRole('button', { name: '＋ Add user' }).click();
  const add = page.getByRole('dialog', { name: 'Add user' });
  await add.getByLabel('Nickname').fill('Bora');
  await add.getByLabel('Password', { exact: true }).fill(PW);
  await add.getByLabel('Confirm password').fill(PW);
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add).toBeHidden();
  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('Group name').fill('A반');
  for (const label of ['Bora', /서연/, /가브리엘/]) await edit.getByRole('checkbox', { name: label }).check();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();

  // the teacher sees both before the delete
  await page.goto('/');
  await page.getByLabel('Nickname').fill('Bora');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/practice');
  await expect(page.locator('.pick button')).toHaveCount(2);
  await expect(page.locator('.pick')).toContainText('서연');

  await page.goto('/admin/scenarios');
  await card(page, '서연').getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete scenario 서연' });
  await expect(dialog).toContainText('Deleting the scenario cannot be undone.');
  await expect(dialog).toContainText('Members of the groups using it (A반) can no longer use this scenario.');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, '서연')).toHaveCount(0);

  await page.goto('/admin/groups');
  const group = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'A반' }) });
  await expect(group).toContainText('가브리엘');
  await expect(group).not.toContainText('서연');
  await page.goto('/practice');
  await expect(page.locator('.pick button')).toHaveCount(1);
  await expect(page.locator('.pick')).not.toContainText('서연');
});

test('#181 a draft with one started admin test chat: the confirm names it and offers the CSV; Delete removes the card, and a test chat starts elsewhere', async ({ page }) => {
  await adminLogin(page);
  await card(page, '하준').getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await adminTestChatOn(page, '하준');
  await expect(card(page, '하준').getByRole('button', { name: 'Chats CSV (1)' })).toBeEnabled();

  await setLang(page, 'ko');
  await card(page, '하준').getByRole('button', { name: '삭제' }).click();
  const ko = page.getByRole('dialog', { name: '하준 시나리오 삭제' });
  await expect(ko).toContainText('관리자 대화 테스트 기록 1건도 함께 삭제됩니다.');
  await expect(ko.getByRole('button')).toHaveText(['CSV 먼저 내려받기', '취소', '삭제']);
  await page.keyboard.press('Escape');
  await expect(ko).toBeHidden();

  await setLang(page, 'en');
  await card(page, '하준').getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete scenario 하준' });
  await expect(dialog).toContainText('This also deletes 1 admin test chat record.');
  await expect(dialog.getByRole('button')).toHaveText(['Download CSV first', 'Cancel', 'Delete']);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download CSV first' }).click();
  expect((await download).suggestedFilename()).toMatch(/^premta_scenario_hajun_\d{8}\.csv$/);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status')).toHaveText('Deleted scenario 하준.');
  await expect(card(page, '하준')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(4);

  // the admin has no unfinished test chat left: a new one starts on another scenario
  await adminTestChatOn(page, '가브리엘');
  await expect(card(page, '가브리엘').getByRole('button', { name: 'Chats CSV (1)' })).toBeEnabled();
});

test('#181 a scenario with a teacher record cannot be deleted: the info shows the teacher count, Close only, the card stays', async ({ page }) => {
  await adminLogin(page);
  await adminTestChatOn(page, '가브리엘');
  await teacherRecordOn(page, '가브리엘');
  await expect(card(page, '가브리엘').getByRole('button', { name: 'Chats CSV (2)' })).toBeEnabled();

  await card(page, '가브리엘').getByRole('button', { name: 'Delete' }).click();
  const info = page.getByRole('dialog', { name: "Can't delete scenario 가브리엘" });
  await expect(info).toContainText('This scenario has 1 teacher conversation record.');
  await expect(info.getByRole('button')).toHaveText(['Close']);
  await info.getByRole('button', { name: 'Close' }).click();
  await expect(info).toBeHidden();
  await expect(card(page, '가브리엘')).toHaveCount(1);

  await setLang(page, 'ko');
  await card(page, '가브리엘').getByRole('button', { name: '삭제' }).click();
  const ko = page.getByRole('dialog', { name: '가브리엘 시나리오는 삭제할 수 없습니다' });
  await expect(ko).toContainText('예비교사 대화 기록 1건이 있어 삭제할 수 없습니다.');
  await expect(ko).not.toContainText('관리자 대화 테스트');
  await expect(ko.getByRole('button')).toHaveText(['닫기']);
  await page.keyboard.press('Escape');
  await expect(ko).toBeHidden();
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(5);
  await expect(card(page, '가브리엘').getByRole('button', { name: '대화 CSV (2)' })).toBeEnabled();
});

test.describe('#180 long scenario name in the delete modals', () => {
  test('the confirm, the confirm with the CSV button and the blocked-info titles wrap inside the modal at 1280 and 400px, en and ko', async ({ page }) => {
    await install(page);
    await adminLogin(page);
    await adminTestChatOn(page, '지우');
    await teacherRecordOn(page, '가브리엘');
    const kind: Record<string, string> = { 서연: 'confirm', 지우: 'confirm + CSV', 가브리엘: 'blocked info' };
    for (const width of [1280, 400]) {
      await page.setViewportSize({ width, height: 900 });
      for (const l of ['en', 'ko'] as const) {
        await page.goto('/admin/scenarios');
        await setLang(page, l);
        // 서연: confirm (no records) · 지우: confirm with three buttons (one admin test chat) · 가브리엘: blocked info (one teacher record)
        for (const name of ['서연', '지우', '가브리엘']) {
          const at = `${kind[name]} ${width}px ${l}`;
          await card(page, name).getByRole('button', { name: /^(Delete|삭제)$/ }).click();
          const h3 = page.locator('dialog[open].modal h3');
          await expect(h3).toContainText(name);
          await h3.evaluate((e, [name, long]) => { e.textContent = e.textContent!.replace(name, long); }, [name, LONG]);
          await expect(h3).toContainText(LONG);
          const m = await modalTitle(page);
          expect(m.title.lines, `${at}: the long title wraps`).toBeGreaterThan(1);
          inside(m.title, m.box, `${at}: title`);
          expect.soft(m.sw, `${at}: modal scrollWidth vs clientWidth`).toBeLessThanOrEqual(m.cw);
          await docFits(page, at);
          await page.keyboard.press('Escape');
          await expect(page.locator('dialog[open].modal')).toHaveCount(0);
        }
      }
    }
    await expect(page.getByRole('article')).toHaveCount(5);
  });
});
