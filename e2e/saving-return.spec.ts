// #219: a teacher who leaves for the student list while the session is being saved, and comes back before it is done, waits for the save and then sees the session ended.
import { expect, test, type Page } from '@playwright/test';

const PW = 'abcd1234', NICK = 'Haneul', STUDENT = '🧑 가브리엘', QUESTION = '어떻게 풀었는지 말해 줄래?';

/** Signs in as a teacher whose group has the student. */
async function teacherLogin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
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
  for (const name of [NICK, STUDENT]) await group.getByRole('checkbox', { name }).check();
  await group.getByRole('button', { name: 'Save' }).click();
  await expect(group).toBeHidden();
  await page.goto('/');
  await page.getByLabel('Nickname').fill(NICK);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
}

test('teacher chat: out to the student list and Back while Start over saves the session shows it saved, and Start over then opens one new session', async ({ page }) => {
  await teacherLogin(page);
  await page.locator('.pick button').filter({ hasText: '가브리엘' }).click();
  const log = page.getByRole('log'), own = log.locator('.msg.me'), students = log.locator('.msg.student');
  const input = page.getByRole('textbox', { name: 'Message' }), over = page.getByRole('button', { name: 'Start over', exact: true });
  const session = () => new URL(page.url()).searchParams.get('session');
  await page.getByRole('button', { name: QUESTION }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(students).toHaveCount(2);
  const first = session(), chatUrl = page.url();
  // the end request is slow, and starts are counted
  await page.evaluate(async path => {
    const { teacherApi } = await import(path), end = teacherApi.endSession, start = teacherApi.startSession, seen = Object.assign(globalThis, { starts: 0, letEnd: () => {} });
    teacherApi.endSession = async (id: string) => { await new Promise<void>(r => { seen.letEnd = r; }); return end(id); };
    teacherApi.startSession = (body: unknown) => { seen.starts++; return start(body); };
  }, '/src/apis.ts');
  const starts = () => page.evaluate(() => (globalThis as unknown as { starts: number }).starts);
  await over.click();
  await page.getByRole('dialog', { name: 'Start over?' }).getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByText('Saving this session and starting a new one…')).toBeVisible();

  await page.getByRole('button', { name: 'Other students' }).click();
  await expect(page).toHaveURL('/practice');
  await expect(page.locator('.pick button')).toHaveCount(1);
  await page.goBack();
  await expect(page).toHaveURL(chatUrl);
  const wait = page.getByText('Saving the previous session…');
  await expect(wait).toBeVisible();
  await expect(input).toHaveCount(0);

  await page.evaluate(() => (globalThis as unknown as { letEnd: () => void }).letEnd());
  await expect(page.getByRole('region', { name: 'Session analysis · question types' })).toBeVisible();
  await expect(wait).toBeHidden();
  await expect(own).toHaveCount(1);
  await expect(input).toBeDisabled();
  expect(session()).toBe(first);
  expect(await starts()).toBe(0);

  await over.click();
  await expect(own).toHaveCount(0);
  await expect(students).toHaveCount(1);
  await expect(input).toBeEnabled();
  await expect.poll(session).not.toBe(first);
  expect(await starts()).toBe(1);
});
