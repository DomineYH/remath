// #212: "Start over" ends and saves the session on screen and opens a new one of the same scenario, in the teacher chat and the admin test chat.
import { expect, test, type Page } from '@playwright/test';
import { setLang } from './text-in-box';

const PW = 'abcd1234', NICK = 'Haneul';
const GREET = '안녕하세요… 저는 가브리엘이에요.', QUESTION = '어떻게 풀었는지 말해 줄래?';
const MIS = ['하나의 분수로 합칠 필요성을 느끼지 못함', '2/4와 4/8이 같은 양임을 모름(조각 크기 비교)', '같은 크기 조각을 세어 합하는 절차를 모름'];

async function adminLogin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}

/** The parts of the chat screen both journeys press and read. */
const chat = (page: Page) => ({
  students: page.getByRole('log').locator('.msg.student'),
  own: page.getByRole('log').locator('.msg.me'),
  input: page.getByRole('textbox', { name: 'Message' }),
  over: page.getByRole('button', { name: 'Start over', exact: true }),
  dialog: page.getByRole('dialog', { name: 'Start over?' }),
  session: () => new URL(page.url()).searchParams.get('session'),
});

async function ask(page: Page) {
  await page.getByRole('button', { name: QUESTION }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(chat(page).students).toHaveCount(2);
}

/** Confirms the open dialog, then: one greeting, no teacher line, an empty focused input and another session id in the address. Returns that id. */
async function confirmAndCheck(page: Page) {
  const { students, own, input, over, dialog, session } = chat(page), before = session();
  await dialog.getByRole('button', { name: 'Start over' }).click();
  await expect(own).toHaveCount(0);
  await expect(students).toHaveCount(1);
  await expect(students).toContainText(GREET);
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await expect(over).toBeDisabled();
  await expect.poll(session).not.toBe(before);
  expect(session()).toMatch(/^[0-9a-f-]+$/);
  return session();
}

/** Signs in as a teacher whose group has the given students. */
async function teacherLogin(page: Page, students: string[]) {
  await adminLogin(page);
  await page.goto('/admin/users');
  await page.getByRole('button', { name: '＋ Add user' }).click();
  const add = page.getByRole('dialog', { name: 'Add user' });
  await add.getByLabel('Nickname').fill(NICK);
  await add.getByLabel('Password', { exact: true }).fill(PW);
  await add.getByLabel('Confirm password').fill(PW);
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add).toBeHidden();
  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const group = page.getByRole('dialog');
  await group.getByLabel('Group name').fill('A반');
  for (const name of [NICK, ...students]) await group.getByRole('checkbox', { name }).check();
  await group.getByRole('button', { name: 'Save' }).click();
  await expect(group).toBeHidden();
  await page.goto('/');
  await page.getByLabel('Nickname').fill(NICK);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
}

test('teacher chat: start over saves the conversation in My history and opens a new session, kept over a reload', async ({ page }) => {
  await teacherLogin(page, ['🧑 가브리엘']);
  await page.locator('.pick button').filter({ hasText: '가브리엘' }).click();

  const { students, own, over, dialog, session } = chat(page);
  await expect(students).toHaveCount(1);
  await expect(over).toBeDisabled();
  await ask(page);
  await expect(over).toBeEnabled();

  // the control sits inside the chat box, on its own line under End session
  const [box, end, button] = await Promise.all([page.locator('.chat'), page.getByRole('button', { name: 'End session', exact: true }), over].map(l => l.boundingBox()));
  expect(button!.y).toBeGreaterThanOrEqual(end!.y + end!.height);
  expect(button!.x).toBeGreaterThanOrEqual(box!.x);
  expect(button!.x + button!.width).toBeLessThanOrEqual(box!.x + box!.width);

  // cancel: nothing happens and focus goes back to the button
  const first = session();
  await over.click();
  await expect(dialog).toContainText('saved to My history');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(students).toHaveCount(2);
  await expect(over).toBeFocused();
  expect(session()).toBe(first);

  // at 400px the tools fold into the ⋯ menu, which holds the same action
  await page.setViewportSize({ width: 400, height: 800 });
  await expect(over).toBeHidden();
  const more = page.getByRole('button', { name: 'Chat tools' });
  await more.click();
  await page.getByRole('menuitem', { name: 'Start over' }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(more).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 720 });

  await over.click();
  const second = await confirmAndCheck(page);
  await page.reload();
  await expect(students).toHaveCount(1);
  await expect(own).toHaveCount(0);
  expect(session()).toBe(second);
  await setLang(page, 'ko');
  await expect(page.getByRole('button', { name: '새로 시작', exact: true })).toBeDisabled();
  await setLang(page, 'en');

  await page.goto('/practice/history');
  const rows = page.getByRole('table', { name: 'My history' }).getByRole('row');
  await expect(rows).toHaveCount(3);   // header + the new session + the saved one
  await expect(rows.nth(1)).toContainText('In progress');
  await expect(rows.nth(2)).not.toContainText('In progress');
  await rows.nth(2).getByRole('button', { name: /^View/ }).click();
  const view = page.getByRole('dialog', { name: '가브리엘' });
  await expect(view.locator('.tx .ln')).toHaveCount(3);
  await expect(view.locator('.tx .ln').nth(0)).toContainText(GREET);
  await expect(view.locator('.tx .ln').nth(1)).toContainText(QUESTION);
  await expect(view.locator('.tx .ln').nth(2)).toHaveClass(/student/);
  await expect(view.getByRole('region', { name: 'Session analysis · question types' })).toContainText('1 turn');
});

test('admin test chat: start over saves the conversation in Conversations and the internal panel is back at its first state', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: 'Test chat' }).click();
  const { students, own, over, dialog, session } = chat(page);
  const panel = page.getByRole('complementary', { name: 'Internal state' }), tally = panel.getByRole('region', { name: 'Leverage tally' });
  const atFirstState = async () => {
    await expect(panel.getByRole('listitem')).toHaveText(MIS.map(m => `0/2${m}`));
    await expect(panel.getByRole('region', { name: 'Last mentor trigger' })).toContainText('None yet');
    await expect(tally).toContainText(/Eliciting\s*0/);
    await expect(tally).toContainText('0 turns');
  };
  await expect(students).toHaveCount(1);
  await expect(over).toBeDisabled();
  await ask(page);
  await expect(tally).toContainText(/Eliciting\s*1/);

  await over.click();
  await expect(dialog).toContainText('saved to Conversations');
  const second = await confirmAndCheck(page);
  await atFirstState();
  await page.reload();
  await expect(students).toHaveCount(1);
  await expect(own).toHaveCount(0);
  await atFirstState();
  expect(session()).toBe(second);

  await page.goto('/admin/logs');
  const rows = page.getByRole('table', { name: 'Conversation logs' }).getByRole('row');
  await expect(rows).toHaveCount(3);
  await rows.nth(2).getByRole('button', { name: /^View/ }).click();
  const view = page.getByRole('dialog');
  await expect(view.locator('.tx .ln')).toHaveCount(3);
  await expect(view.locator('.tx .ln').nth(1)).toContainText(QUESTION);
  await expect(view.getByRole('region', { name: 'Session analysis · question types' })).toContainText('1 turn');
});

test('400px: a start that fails leaves focus on the visible menu button, and the same menu item starts again', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: 'Test chat' }).click();
  await ask(page);
  await page.setViewportSize({ width: 400, height: 800 });
  const { students, dialog } = chat(page), more = page.getByRole('button', { name: 'Chat tools' }), item = page.getByRole('menuitem', { name: 'Start over' });
  // the next start is lost on the network, as slow as the reader needs to tap the conversation while waiting
  await page.evaluate(async path => {
    const { adminApi } = await import(path), start = adminApi.startSession;
    adminApi.startSession = async () => { adminApi.startSession = start; await new Promise(r => { Object.assign(globalThis, { loseStart: r }); }); throw new TypeError('network error'); };
  }, '/src/apis.ts');
  await more.click();
  await item.click();
  await dialog.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByText('Saving this session and starting a new one…')).toBeVisible();
  await students.first().click();
  await expect(more).not.toBeFocused();
  await page.evaluate(() => (globalThis as unknown as { loseStart: () => void }).loseStart());
  await expect(page.getByRole('alert')).toContainText('The new session could not be started.');
  await expect(more).toBeFocused();
  await more.press('Enter');
  await item.click();
  await expect(students).toHaveCount(1);
});

test('teacher chat: Back and Forward while the session is being saved show it saved, and Start over then opens one new session', async ({ page }) => {
  await teacherLogin(page, ['🧑 가브리엘', '👦 하준']);
  const pick = (name: string) => page.locator('.pick button').filter({ hasText: name }).click();
  const { students, own, input, over, dialog, session } = chat(page);
  await pick('가브리엘');
  await ask(page);
  const first = session(), path = new URL(page.url()).pathname;
  await page.goto('/practice');
  await pick('하준');
  await page.getByRole('button', { name: 'Go to the session in progress' }).click();
  await expect(students).toHaveCount(2);
  await expect.poll(session).toBe(first);
  // the end request is slow, and starts are counted
  await page.evaluate(async path => {
    const { teacherApi } = await import(path), end = teacherApi.endSession, start = teacherApi.startSession, seen = Object.assign(globalThis, { starts: 0, letEnd: () => {} });
    teacherApi.endSession = async (id: string) => { await new Promise<void>(r => { seen.letEnd = r; }); return end(id); };
    teacherApi.startSession = (body: unknown) => { seen.starts++; return start(body); };
  }, '/src/apis.ts');
  await over.click();
  await dialog.getByRole('button', { name: 'Start over' }).click();
  const wait = page.getByText('Saving this session and starting a new one…');
  await expect(wait).toBeVisible();

  await page.goBack();
  await expect(page).not.toHaveURL(new RegExp(path));
  await expect(wait).toBeVisible();
  await expect(input).toBeDisabled();
  await page.goForward();
  await expect(page).toHaveURL(`${path}?session=${first}`);
  await expect(input).toBeDisabled();
  await page.evaluate(() => (globalThis as unknown as { letEnd: () => void }).letEnd());
  const starts = () => page.evaluate(() => (globalThis as unknown as { starts: number }).starts);
  await expect(page.getByRole('region', { name: 'Session analysis · question types' })).toBeVisible();
  await expect(wait).toBeHidden();
  await expect(own).toHaveCount(1);
  expect(session()).toBe(first);
  expect(await starts()).toBe(0);
  await over.click();
  await expect(own).toHaveCount(0);
  await expect(students).toHaveCount(1);
  await expect(input).toBeFocused();
  await expect.poll(session).not.toBe(first);
  expect(new URL(page.url()).pathname).toBe(path);
  expect(await starts()).toBe(1);
});
