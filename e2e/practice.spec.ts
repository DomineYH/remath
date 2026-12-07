// #25 · B-1 (no group → no scenario → visible), B-2 (account → chat → report → My history shows the same report),
// B-3 (no internal panel DOM on the teacher chat), #110 (the scenario brief panel: gabriel's public texts, collapse kept over a reload). Both realms are signed in side by side in one browser (separate cookies).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const PW = 'abcd1234';
const MIS = ['하나의 분수로 합칠 필요성을 느끼지 못함', '2/4와 4/8이 같은 양임을 모름(조각 크기 비교)', '같은 크기 조각을 세어 합하는 절차를 모름'];
const T3 = '좋은 발문이었어요. 가브리엘이 자기 그림을 바탕으로 2/4 = 4/8에 스스로 도달했네요.';
const SITUATION = '초등학교 4학년 가브리엘이 아래 문제를 혼자 풀었습니다. 가브리엘과 일대일로 이야기하며 어떻게 생각했는지 알아보세요.';
const SOLUTION = '팝타르트 4개를 각각 4조각으로 잘라 친구마다 2/4씩 주었습니다.\n마지막 1개는 8조각으로 잘라 친구마다 1/8씩 주었습니다.\n답: "2/4와 1/8"';
const PROBLEM = '8명의 친구들이 5개의 팝타르트를 똑같이 나누어 먹으려고 합니다. 각 친구는 얼마만큼을 가져야 할까요?';
const L1 = ['한 친구가 받는 걸 모두 합치면 얼마야?', '그러면 한 사람이 받는 게 전부 얼마인지 하나로 말해 볼래?', '4분의 1 조각을 반으로 자르면 어떻게 될까?', '그 조각을 더 작게 자르면 8분의 1이 몇 개야?', '8분의 1 조각이 다 해서 몇 개야?', '모두 몇 조각인지 세어 볼래?'];

async function adminLogin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}

/** Groups tab → new group or edit, then tick members and scenarios by their visible label. */
async function saveGroup(page: Page, name: string, ticks: string[], edit = false) {
  await page.goto('/admin/groups');
  if (edit) await page.getByRole('article').filter({ has: page.getByRole('heading', { name }) }).getByRole('button', { name: 'Edit' }).click();
  else await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  if (!edit) await dialog.getByLabel('Group name').fill(name);
  for (const label of ticks) await dialog.getByRole('checkbox', { name: label }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

test('B-1: admin adds a user; the teacher sees no group → no scenario → only the assigned published scenario', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('navigation', { name: 'Admin menu' }).getByRole('link', { name: 'Users' }).click();
  await expect(page.getByRole('table', { name: 'Users' })).toContainText('No users yet.');

  // AddUserModal: nickname · live password rules · group checklist (none yet)
  await page.getByRole('button', { name: '＋ Add user' }).click();
  const add = page.getByRole('dialog', { name: 'Add user' });
  await expect(add).toContainText('No groups yet.');
  await add.getByLabel('Nickname').fill('Bora');
  await add.getByLabel('Password', { exact: true }).fill('abcd');
  await expect(add.locator('.pwrules li').nth(0)).toHaveClass('no');
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add.getByRole('alert')).toHaveText('Passwords need 8+ characters with both letters and numbers, and no spaces.');
  await add.getByLabel('Password', { exact: true }).fill(PW);
  await add.getByLabel('Confirm password').fill(PW);
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add).toBeHidden();
  const row = page.getByRole('row').filter({ hasText: 'Bora' });
  await expect(row).toContainText('No group');
  await expect(row).toContainText('No access');

  // the teacher signs in: no group
  await page.goto('/');
  await page.getByLabel('Nickname').fill('Bora');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/practice');
  await expect(page.getByText('Bora is not in any group')).toBeVisible();

  // a group with Bora but no scenario: the card warns, the teacher gets the other notice
  await saveGroup(page, 'B반', ['Bora']);
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'B반' }) });
  await expect(card).toContainText('1 member');
  await expect(card).toContainText('No scenarios assigned · no access');
  await page.goto('/practice');
  await expect(page.getByText("No scenarios are assigned to Bora's groups.")).toBeVisible();
  await expect(page.getByText('Bora is not in any group')).toHaveCount(0);

  // assign Seoyeon → only Seoyeon shows, through B반
  await saveGroup(page, 'B반', ['👩‍🦱 서연'], true);
  await expect(card.locator('.pill.lang')).toHaveText(['서연']);
  await page.goto('/practice');
  const picks = page.locator('.pick button');
  await expect(picks).toHaveCount(1);
  await expect(picks).toContainText('서연');
  await expect(picks).toContainText('Group: B반');
  await expect(picks).toContainText('Question analysis at the end');
  await expect(page.locator('.notice')).toHaveCount(0);

  // admin: the row now shows the group; a password reset signs the teacher out; delete removes the row
  await page.goto('/admin/users');
  await expect(row).toContainText('B반');
  await expect(row).toContainText('1 scenario');
  await row.getByRole('button', { name: 'Password · Bora' }).click();
  const pw = page.getByRole('dialog', { name: 'Change password · Bora' });
  await pw.getByLabel('Password', { exact: true }).fill('efgh5678');
  await pw.getByLabel('Confirm password').fill('efgh5678');
  await pw.getByRole('button', { name: 'Save' }).click();
  await expect(pw).toBeHidden();
  await page.goto('/practice');
  await expect(page).toHaveURL('/');
  await page.goto('/admin/users');
  await row.getByRole('button', { name: 'Delete · Bora' }).click();
  const del = page.getByRole('dialog', { name: 'Delete user Bora' });
  await expect(del).toContainText('This also deletes 0 conversation records');
  await expect(del.getByRole('button', { name: 'Download CSV first' })).toHaveCount(0);
  await del.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('table', { name: 'Users' })).toContainText('No users yet.');
});

test('B-2/B-3: create account → chat → goal → end → report; reload keeps it; My history shows the same report; no panel DOM', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByLabel('Nickname').fill('a@b');
  await expect(page.getByRole('alert')).toContainText('look like an email or phone number');
  await page.getByLabel('Nickname').fill('Haneul');
  const rules = page.locator('.pwrules li');
  await page.getByLabel('Password', { exact: true }).fill('abcdefgh');
  await expect(rules.nth(0)).toHaveClass('ok');
  await expect(rules.nth(1)).toHaveClass('no');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await expect(rules.nth(1)).toHaveClass('ok');
  await page.getByLabel('Confirm password').fill(PW);
  await page.getByRole('button', { name: 'Create account and start' }).click();
  await expect(page).toHaveURL('/practice');

  await adminLogin(page);
  await saveGroup(page, 'A반', ['Haneul', '🧑 가브리엘', '👦 하준']);
  await page.goto('/practice');
  await expect(page.locator('.pick button')).toHaveCount(2);
  await page.locator('.pick button').filter({ hasText: '가브리엘' }).click();
  await expect(page).toHaveURL(/\/practice\/[0-9a-f-]+\?session=[0-9a-f-]+$/);
  const chatUrl = page.url();

  const log = page.getByRole('log'), students = log.locator('.msg.student');
  const input = page.getByRole('textbox', { name: 'Message' }), send = page.getByRole('button', { name: 'Send' });
  await expect(students.first()).toContainText('안녕하세요… 저는 가브리엘이에요.');
  // B-3: the teacher chat has no internal-state panel in the DOM at all
  await expect(page.locator('.rail, .rail-d, aside')).toHaveCount(0);
  await expect(page.getByText('Internal state')).toHaveCount(0);

  // #110: the scenario brief panel, open on the first visit, beside the chat: gabriel's situation, the problem once, the solution line by line
  const brief = page.locator('details.brief'), summary = brief.locator('summary');
  await expect(brief).toHaveAttribute('open');
  await expect(brief.getByRole('region', { name: 'Teaching situation' })).toContainText(SITUATION);
  await expect(page.getByText(PROBLEM)).toHaveCount(1);
  await expect(brief.getByRole('region', { name: 'Teaching situation' }).getByText(PROBLEM)).toBeVisible();
  expect(await brief.getByRole('region', { name: 'Student’s solution' }).locator('p').innerText()).toBe(SOLUTION);
  const [side, chat] = [await brief.boundingBox(), await page.locator('.chat').boundingBox()];
  expect(side!.x + side!.width).toBeLessThanOrEqual(chat!.x);
  // #110: at 901px, the narrowest width with the panel beside the chat, the chat title keeps its width and the composer stays inside the chat
  await page.setViewportSize({ width: 901, height: 800 });
  const [chat901, title901, compose901] = await Promise.all(['.chat', '.chat-h > div:nth-child(2)', '.compose'].map(s => page.locator(s).boundingBox()));
  expect(title901!.width).toBeGreaterThanOrEqual(150);
  expect(compose901!.y + compose901!.height).toBeLessThanOrEqual(chat901!.y + chat901!.height + 1);
  await page.setViewportSize({ width: 1280, height: 720 });
  // hidden stays hidden over a reload right after the click; shown again stays shown (#110: stored on the click itself)
  await expect(summary).toHaveText('Hide scenario brief');
  await summary.click();
  await page.reload();
  await expect(students.first()).toContainText('안녕하세요… 저는 가브리엘이에요.');
  await expect(brief).not.toHaveAttribute('open');
  await expect(summary).toHaveText('Show scenario brief');
  await expect(brief.getByRole('region', { name: 'Teaching situation' })).toBeHidden();
  await summary.click();
  await page.reload();
  await expect(students.first()).toContainText('안녕하세요… 저는 가브리엘이에요.');
  await expect(brief).toHaveAttribute('open');
  await expect(summary).toHaveText('Hide scenario brief');
  await expect(brief.getByRole('region', { name: 'Student’s solution' })).toBeVisible();

  await page.getByRole('button', { name: '안녕, 네 이름이 뭐야?' }).click();
  await expect(input).toHaveValue('안녕, 네 이름이 뭐야?');
  await send.click();
  await expect(students).toHaveCount(2);
  // #107: the teacher's own bubbles are named You (ko 나), not Teacher
  const own = log.locator('.msg.me .nm');
  await expect(own).toHaveText(['You']);
  await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
  await expect(own).toHaveText(['나']);
  // #110: section titles and the control follow the screen language; the content stays in the chatbot edition
  await expect(brief.getByRole('region', { name: '수업 상황' })).toContainText(SITUATION);
  await expect(brief.getByRole('region', { name: '학생의 풀이' })).toBeVisible();
  await expect(summary).toHaveText('시나리오 안내 접기');
  await page.getByRole('group', { name: '화면 언어' }).getByRole('button', { name: 'EN' }).click();
  await expect(own).toHaveText(['You']);
  const blocks = log.getByText('[CLASSIFICATION]');
  await expect(blocks.first()).toBeHidden();
  await page.getByLabel('Show [CLASSIFICATION] blocks').check();
  await expect(blocks.first()).toBeVisible();
  await page.getByLabel('Show [CLASSIFICATION] blocks').uncheck();
  await expect(blocks.first()).toBeHidden();

  // picking another student mid-session: end-first notice, then back to the session in progress
  await page.getByRole('button', { name: 'Other students' }).click();
  await expect(page).toHaveURL('/practice');
  await page.locator('.pick button').filter({ hasText: '하준' }).click();
  await expect(page.getByText('A practice session is already in progress.')).toBeVisible();
  await page.getByRole('button', { name: 'Go to the session in progress' }).click();
  await expect(students).toHaveCount(2);
  await expect(page.locator('.chat-h')).toContainText('가브리엘');

  await page.getByRole('button', { name: '어떻게 풀었는지 말해 줄래?' }).click();
  await send.click();
  await expect(students).toHaveCount(3);
  for (const [i, q] of L1.entries()) {
    await input.fill(q);
    await input.press('Enter');
    await expect(students).toHaveCount(4 + i);
  }
  await expect(log.locator('.msg.mentor')).toContainText(T3);
  await expect(page.locator('.rail, .rail-d, aside')).toHaveCount(0);

  await page.getByRole('button', { name: 'End session', exact: true }).click();
  const report = page.getByRole('region', { name: 'Session analysis · question types' });
  await expect(report).toContainText('8 turns');
  await expect(report).toContainText('세션 내내 학생의 생각을 끌어내는 질문(Eliciting 5회)과 확장하는 질문(Extending 2회)으로만 진행했어요.');
  await expect(report).not.toContainText('학생이 스스로 결론을 수정하는 지점까지 도달했습니다.');   // #186: no reached sentence
  await expect(report.getByRole('listitem')).toHaveCount(8);
  for (const m of MIS) await expect(page.locator('main')).not.toContainText(m);
  const shown = await report.innerText();

  await page.reload();
  await expect(report).toContainText('8 turns');
  await expect(input).toBeDisabled();
  expect(page.url()).toBe(chatUrl);

  // My history → View: the same report, the whole conversation with leverage tags
  await page.getByRole('button', { name: 'Other students' }).click();
  await page.getByRole('link', { name: 'My history →' }).click();
  await expect(page).toHaveURL('/practice/history');
  const rows = page.getByRole('table', { name: 'My history' }).getByRole('row');
  await expect(rows).toHaveCount(2);   // header + one session
  await expect(rows.nth(1)).toContainText('가브리엘');
  await expect(rows.nth(1)).toContainText('Reached');
  await expect(rows.nth(1)).toContainText('8');
  await rows.nth(1).getByRole('button', { name: /^View/ }).click();
  const dialog = page.getByRole('dialog', { name: '가브리엘' });
  await expect(dialog.locator('.tx .ln')).toHaveCount(18);
  await expect(dialog.locator('.tx .ln.teacher').first()).toContainText('[Other');
  expect(await dialog.getByRole('region', { name: 'Session analysis · question types' }).innerText()).toBe(shown);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // B-2 tail (#27): admin Conversations → View shows the same transcript and report; the CSV file keeps the BOM and the C13 header
  await page.goto('/admin/logs');
  const logs = page.getByRole('table', { name: 'Conversation logs' }).getByRole('row');
  await expect(logs).toHaveCount(2);
  await expect(logs.nth(1)).toContainText('Haneul');
  await expect(logs.nth(1)).toContainText('한국어');
  await page.getByLabel('Scenario').selectOption({ label: '하준' });
  await expect(logs.nth(1)).toContainText('No conversations match these filters.');
  await expect(page.getByRole('button', { name: 'Download CSV (0)' })).toBeDisabled();
  await page.getByLabel('Scenario').selectOption({ label: '가브리엘' });
  await page.getByLabel('User').selectOption({ label: 'Haneul' });
  await logs.nth(1).getByRole('button', { name: /^View/ }).click();
  const adminView = page.getByRole('dialog', { name: 'Haneul · 가브리엘' });
  await expect(adminView.locator('.tx .ln')).toHaveCount(18);
  await expect(adminView.locator('.tx .ln.teacher').first()).toContainText('[Other');
  await expect(adminView.locator('.tx .ln.teacher .sp').first()).toHaveText(/^\d+\. Teacher \[/);   // #107: the admin transcript keeps Teacher
  expect(await adminView.getByRole('region', { name: 'Session analysis · question types' }).innerText()).toBe(shown);
  await page.keyboard.press('Escape');
  await expect(adminView).toBeHidden();
  // #107: in ko the admin transcript keeps 예비교사 (only the chat's own bubbles became 나)
  await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
  await page.getByRole('button', { name: /^보기/ }).click();
  const adminViewKo = page.getByRole('dialog');
  await expect(adminViewKo.locator('.tx .ln.teacher .sp').first()).toHaveText(/^\d+\. 예비교사 \[/);
  await page.keyboard.press('Escape');
  await expect(adminViewKo).toBeHidden();
  await page.getByRole('group', { name: '화면 언어' }).getByRole('button', { name: 'EN' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download CSV (1)' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^premta_conversations_Haneul_gabriel_\d{8}\.csv$/);
  const file = readFileSync((await download.path())!);
  expect([...file.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csvLines = file.subarray(3).toString('utf8').split('\r\n');
  expect(csvLines[0]).toBe('session_id,started_at,nickname,scenario,lang,seq,speaker,text,leverage,object,trigger,drawing');
  expect(csvLines).toHaveLength(1 + 18);
});
