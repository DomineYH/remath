// #26 · B-1: admin → /admin/scenarios/new → "Fill example" (Seoyeon) → 7 steps → review 9 PASS + 4 confirmations → publish
// → add user → group (member, scenario) → the teacher sees only that scenario; no group / no scenario notices on the way.
// Then Edit → Save draft takes it off the teacher screen (user story 52).
// The bot language is switched to English, so the new scenario ("Seoyeon") is told apart from the seeded Korean "서연".
import { expect, test, type Page } from '@playwright/test';
import defaults from '../db/seed/classification.json' with { type: 'json' };
import seoyeon from '../db/seed/scenarios/seoyeon.json' with { type: 'json' };
import { emptySlots } from './text-in-box';

const PW = 'abcd1234';
const STEPS = ['Student profile', 'Problem & solution', 'Misconceptions & rules', 'Mentor triggers', 'Classification', 'Safety review', 'Preview & publish'];

async function adminLogin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}
/** First call signs Bora in; later calls just open the practice home (both realms stay signed in side by side). */
let signedIn = false;
async function teacherHome(page: Page) {
  if (signedIn) { await page.goto('/practice'); return; }
  await page.goto('/');
  await page.getByLabel('Nickname').fill('Bora');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/practice');
  signedIn = true;
}

test('B-1: wizard → fill example → review → publish → user and group → the teacher sees only the new scenario', async ({ page }) => {
  test.slow();   // the longest journey in the suite: it neared the 30 s default under parallel workers
  await adminLogin(page);
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  await expect(page).toHaveURL('/admin/scenarios/new');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('New scenario');
  const steps = page.getByRole('navigation', { name: 'Wizard steps' }).getByRole('button');
  await expect(steps).toHaveCount(7);
  await expect(steps.nth(0)).toHaveAttribute('aria-current', 'step');

  // empty form: step 7 cannot publish
  await steps.nth(6).click();
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next →' })).toHaveCount(0);
  await steps.nth(0).click();

  // fill example = Seoyeon seed, both editions; chips only next to spine fields (none beside the mentor emoji)
  await page.getByRole('button', { name: 'Fill example (Seoyeon)' }).click();
  await expect(page.locator('#f-name')).toHaveValue('서연');
  await expect(page.locator('label[for="f-name"] .spine')).toHaveText('STUDENT_NAME');
  await expect(page.locator('label[for="f-prefix"] .spine')).toHaveText('STUDENT_PREFIX');
  await expect(page.locator('label[for="f-mprefix"] .spine')).toHaveCount(0);
  await expect(page.locator('label[for="f-greet"] .spine')).toHaveCount(0);

  // bot language → English: language fields swap, internal settings stay, untouched default classification rows follow the language (#227)
  await page.getByRole('group', { name: 'Bot language' }).getByRole('button', { name: 'English' }).click();
  await expect(page.locator('#f-name')).toHaveValue('Seoyeon');
  await expect(page.locator('.notice.info')).toContainText('You are editing the English dialogue set');
  await expect(page.locator('.notice.info')).toContainText('The saved 한국어 set is kept as well.');
  await expect(page.locator('.notice.info')).toContainText('In step 5, the default categories you had not changed were switched to the English default set.');

  // walk all seven steps with Next
  for (let i = 0; i < 6; i++) {
    await expect(steps.nth(i)).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.panel h3')).toHaveText(`${i + 1}. ${['Student profile', 'Problem & initial solution', 'Reasoning, misconceptions & progression', 'Mentor triggers', 'Classification criteria', 'Safety & quality review'][i]}`);
    if (i === 1) await expect(page.getByRole('img', { name: /^Picture of/ })).toHaveCount(2);
    if (i === 2) {
      await expect(page.locator('#f-goal')).toHaveValue(seoyeon.internal.goal);
      await expect(page.locator('.mis')).toHaveCount(3);
      await expect(page.locator('#m-kw-0')).toHaveValue(seoyeon.translations.en.misconceptions[0].kw);
    }
    if (i === 4) {
      await expect(page.locator('.notice.ok')).toContainText('Classification on · 4 leverage / 9 object categories.');
      await expect(page.getByLabel('Leverage 1 · When it applies')).toHaveValue(defaults.en.leverage[0].desc);
    }
    if (i < 5) await page.getByRole('button', { name: 'Next →' }).click();
  }
  for (const [i, name] of STEPS.entries()) await expect(steps.nth(i)).toHaveAccessibleName(name);

  // step 6: nine automatic checks pass, four confirmations
  await expect(page.getByRole('list', { name: 'Automatic checks' }).locator('.st')).toHaveText(Array(9).fill('PASS'));
  const manual = page.getByRole('group', { name: 'Admin confirmation' }).getByRole('checkbox');
  await expect(manual).toHaveCount(4);
  for (const c of await manual.all()) await c.check();
  await page.getByRole('button', { name: 'Next →' }).click();

  // step 7: publish notice + student → analysis → mentor prompts of the English edition
  await expect(steps.nth(6)).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('.notice.ok')).toHaveText('Review complete. Once published, it appears on the teacher screen.');
  await expect(page.locator('.prompt-part h4')).toHaveText(['Student', 'Analysis', 'Mentor']);
  await expect(page.locator('pre.prompt').first()).toContainText('Seoyeon');
  // the example brings its four brief pictures (#214): the save makes none, so the first press publishes
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Seoyeon' }) });
  await expect(card.locator('.pill').first()).toHaveText('Published');
  await expect(card).toContainText('English');
  await expect(card).toContainText('No group assigned');

  // add a user; the teacher has no group yet
  await page.getByRole('navigation', { name: 'Admin menu' }).getByRole('link', { name: 'Users' }).click();
  await page.getByRole('button', { name: '＋ Add user' }).click();
  const add = page.getByRole('dialog', { name: 'Add user' });
  await add.getByLabel('Nickname').fill('Bora');
  await add.getByLabel('Password', { exact: true }).fill(PW);
  await add.getByLabel('Confirm password').fill(PW);
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add).toBeHidden();
  await teacherHome(page);
  await expect(page.getByText('Bora is not in any group')).toBeVisible();

  // group with Bora only → "no scenario"; then assign the new scenario → only it shows
  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Group name').fill('B반');
  await dialog.getByRole('checkbox', { name: 'Bora' }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await teacherHome(page);
  await expect(page.getByText("No scenarios are assigned to Bora's groups.")).toBeVisible();
  await page.goto('/admin/groups');
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'B반' }) }).getByRole('button', { name: 'Edit' }).click();
  await dialog.getByRole('checkbox', { name: '👩‍🦱 Seoyeon' }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await teacherHome(page);
  const picks = page.locator('.pick button');
  await expect(picks).toHaveCount(1);
  await expect(picks).toContainText('Seoyeon');
  await expect(picks).toContainText('Group: B반');

  // Edit → the unpublish notice → Save draft: the card turns Draft and the teacher loses it
  await page.goto('/admin/scenarios');
  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Edit scenario · Seoyeon');
  await expect(page.locator('.notice.warn').first()).toContainText('Saving a draft unpublishes it');
  await expect(page.locator('#f-name')).toHaveValue('Seoyeon');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(card.locator('.pill').first()).toHaveText('Draft');
  await teacherHome(page);
  await expect(page.getByText("No scenarios are assigned to Bora's groups.")).toBeVisible();
});

// #202: a blank student solution next to a Taking Over category warns at step 6 (c8 INFO) and does not block publishing.
test('a blank student solution → step 6 shows the c8 warning in both screen languages → publish still works', async ({ page }) => {
  await emptySlots(page, 'seoyeon');
  await adminLogin(page);
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  await page.getByRole('group', { name: 'Bot language' }).getByRole('button', { name: 'English' }).click();
  await page.getByRole('button', { name: 'Fill example (Seoyeon)' }).click();
  const steps = page.getByRole('navigation', { name: 'Wizard steps' }).getByRole('button');
  await steps.nth(1).click();
  await page.getByLabel("Student's solution").fill('   ');
  await steps.nth(5).click();
  const checks = page.getByRole('list', { name: 'Automatic checks' });
  await expect(checks.locator('.st')).toHaveText([...Array(7).fill('PASS'), 'INFO', 'PASS']);
  await expect(checks.getByRole('listitem').nth(7)).toContainText('"Student\'s solution" is empty. An utterance in which the teacher restates the student\'s solution to check it may be misclassified as Taking Over. Fill it in at step 2 (can still publish)');

  await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
  await expect(page.getByRole('list', { name: '자동 점검' }).getByRole('listitem').nth(7))
    .toContainText('"학생의 풀이"가 비어 있음. 예비교사가 학생의 풀이를 되말해 확인하는 발화가 Taking Over로 잘못 분류될 수 있음. 2단계에서 채우면 됨 (게시 가능)');
  await page.getByRole('group', { name: '화면 언어' }).getByRole('button', { name: 'EN' }).click();

  for (const c of await page.getByRole('group', { name: 'Admin confirmation' }).getByRole('checkbox').all()) await c.check();
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.notice.ok')).toContainText('Review complete');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  // stopped once for the new pictures (#211): both problems, and no solution picture for the blank solution
  await expect(page.locator('.notice.warn figcaption')).toHaveText(['한국어 · Problem picture', '한국어 · Solution picture', 'English · Problem picture']);
  await steps.nth(6).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Seoyeon' }) }).locator('.pill').first()).toHaveText('Published');
});

// #227: the report shows the category descriptions as stored, so they have to be in the bot language from the wizard on.
test('English → fill example → save draft → test chat → one question → End session: the report describes the categories in English', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  await page.getByRole('group', { name: 'Bot language' }).getByRole('button', { name: 'English' }).click();
  await page.getByRole('button', { name: 'Fill example (Seoyeon)' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Seoyeon' }) }).getByRole('button', { name: 'Test chat' }).click();
  await expect(page).toHaveURL(/\/test\?session=/);

  const students = page.getByRole('log').locator('.msg.student'), before = await students.count();
  await page.getByRole('textbox', { name: 'Message' }).fill('Can you tell me how you solved it?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(students).toHaveCount(before + 1);
  await page.getByRole('button', { name: 'End session', exact: true }).click();
  const descriptions = page.getByRole('region', { name: 'Session analysis · question types' }).locator('.rdesc');
  await expect(descriptions).toHaveText(defaults.en.leverage.map(r => r.desc));
  for (const text of await descriptions.allTextContents()) expect(text).not.toMatch(/\p{Script=Hangul}/u);
});

// #31: a scenario made from scratch has no elicit lines; the wizard save fills the mockup defaults,
// so the MOCK student answers an eliciting question with them instead of "I'm still thinking".
test('wizard from scratch → save draft fills default elicit → the MOCK student replies with them, not idk', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  await page.locator('#f-name').fill('민지');
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.locator('#f-baseline').fill('- 1/2 + 1/3 = 2/5 라고 답함.\n- 분모끼리 더함.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '민지' }) }).getByRole('button', { name: 'Test chat' }).click();
  await expect(page).toHaveURL(/\/test\?session=/);

  const students = page.getByRole('log').locator('.msg.student');
  const input = page.getByRole('textbox', { name: 'Message' }), send = page.getByRole('button', { name: 'Send' });
  const before = await students.count();
  for (const [i, line] of ['음… 저는 제 그림대로 생각했어요.', '1/2 + 1/3 = 2/5 라고 답함.'].entries()) {
    await input.fill('어떻게 풀었는지 말해 줄래?');
    await send.click();
    await expect(students).toHaveCount(before + i + 1);
    await expect(students.last()).toContainText(line);
  }
});

// Repair of #31 (F2): switching a saved ko scenario to a blank English edition copies the form, not the ko elicit lines,
// so the save fills the English defaults and the MOCK student answers in English.
test('saved ko scenario → switch to a blank English edition → save → the MOCK student replies with the English defaults', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  await page.locator('#f-name').fill('지호');
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.locator('#f-baseline').fill('- 0.7 이 0.65 보다 짧다고 답함.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '지호' }) });
  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#f-name')).toHaveValue('지호');
  await page.getByRole('group', { name: 'Bot language' }).getByRole('button', { name: 'English' }).click();
  await expect(page.locator('.notice.info')).toContainText('You are editing the English dialogue set');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(card).toContainText('English');
  await card.getByRole('button', { name: 'Test chat' }).click();
  await expect(page).toHaveURL(/\/test\?session=/);

  const students = page.getByRole('log').locator('.msg.student');
  const input = page.getByRole('textbox', { name: 'Message' }), send = page.getByRole('button', { name: 'Send' });
  const before = await students.count();
  for (const [i, line] of ['Um… I just did it the way I drew it.', "I'm pretty sure my answer is right."].entries()) {
    await input.fill('Can you tell me how you solved it?');
    await send.click();
    await expect(students).toHaveCount(before + i + 1);
    await expect(students.last()).toContainText(line);
  }
});

// #33: a scenario made with "Fill example" shares the seeded name 서연, so both pickers add the slug to those two names only.
test('fill example → save draft → the group modal and the logs filter tell the two 서연 apart by slug', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  await page.getByRole('button', { name: 'Fill example (Seoyeon)' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: '서연' }) })).toHaveCount(2);

  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox', { name: /^👩‍🦱 서연 · seoyeon$/ })).toHaveCount(1);
  await expect(dialog.getByRole('checkbox', { name: /^👩‍🦱 서연 · scenario-[0-9a-f]{8}\b/ })).toHaveCount(1);
  await expect(dialog.getByRole('checkbox', { name: '🧑 가브리엘', exact: true })).toHaveCount(1);

  await page.goto('/admin/logs');
  const options = page.getByLabel('Scenario').locator('option');
  await expect(options.filter({ hasText: /^서연 · seoyeon$/ })).toHaveCount(1);
  await expect(options.filter({ hasText: /^서연 · scenario-[0-9a-f]{8}$/ })).toHaveCount(1);
  await expect(options.filter({ hasText: /^가브리엘$/ })).toHaveCount(1);
});

// #117: step 2 previews the drawing description. MOCK_LLM: a seeded scenario shows its fixture, a new one the "MOCK" placeholder.
test('drawing preview: the seeded 가브리엘 shows its drawing; a new scenario shows the mock placeholder', async ({ page }) => {
  await adminLogin(page);
  const steps = page.getByRole('navigation', { name: 'Wizard steps' }).getByRole('button');
  const preview = page.getByRole('button', { name: 'Preview drawing' });
  const picture = page.getByRole('img', { name: 'Preview of the student’s drawing' });

  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: 'Edit' }).click();
  await steps.nth(1).click();
  await preview.click();
  await expect(picture.locator(':scope > *')).toHaveCount(85);
  await expect(page.getByText('Not saved. Each press generates again, so the result can differ.')).toBeVisible();

  await page.goto('/admin/scenarios/new');
  await steps.nth(1).click();
  await expect(preview).toBeDisabled();
  await page.getByRole('button', { name: 'Fill example (Seoyeon)' }).click();
  await preview.click();
  await expect(picture).toContainText('MOCK');
});

// #110: step 2 has the two public texts (shown to teachers). "Fill draft" fills only the empty ones of the active edition from the
// one-line intro and the initial solution; a language switch copies them, and an edition with only a public text is not blank.
test('public texts: labels and hint, fill draft fills only empty fields, language switch and blank check include them, fill example', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  const steps = page.getByRole('navigation', { name: 'Wizard steps' }).getByRole('button');
  const situation = page.getByLabel('Teaching situation'), solution = page.getByLabel("Student's solution");
  const fill = page.getByRole('button', { name: 'Fill draft' }), notice = page.locator('.notice.info');
  await page.locator('#f-desc').fill('A 4th grader who compares decimals with a ruler');
  await steps.nth(1).click();
  await expect(situation).toHaveValue('');
  await expect(solution).toHaveValue('');
  await expect(page.locator('.field').filter({ has: situation }).locator('.hint')).toContainText('Teachers see this');
  await expect(page.locator('.field').filter({ has: solution }).locator('.hint')).toContainText('Teachers see this');
  await expect(page.locator('.field').filter({ has: solution }).locator('.hint')).toContainText("The analysis bot also reads it to tell whether a teacher's utterance restates the student's solution.");
  await expect(page.locator('.panel .lead')).toContainText('Fill draft');

  // fill draft: the written situation stays, the empty solution takes the trimmed baseline with its lines
  await page.locator('#f-baseline').fill('\n- Wrote "7" and "65" on the ruler.\n- Answer: 0.65 m is longer.\n');
  await situation.fill('My own situation');
  await fill.click();
  await expect(situation).toHaveValue('My own situation');
  await expect(solution).toHaveValue('- Wrote "7" and "65" on the ruler.\n- Answer: 0.65 m is longer.');
  await solution.fill('Edited solution');
  await situation.fill('   ');
  await fill.click();
  await expect(situation).toHaveValue('A 4th grader who compares decimals with a ruler');
  await expect(solution).toHaveValue('Edited solution');

  // a switch to the blank English edition copies both fields
  const lang = page.getByRole('group', { name: 'Bot language' });
  await lang.getByRole('button', { name: 'English' }).click();
  await expect(notice).toContainText('was copied over');
  await expect(situation).toHaveValue('A 4th grader who compares decimals with a ruler');
  await expect(solution).toHaveValue('Edited solution');

  // blank check: a new scenario whose Korean edition has only a situation is not blank, so it is kept on the way back
  await page.goto('/admin/scenarios/new');
  await steps.nth(1).click();
  await situation.fill('상황만');
  await lang.getByRole('button', { name: 'English' }).click();
  await expect(situation).toHaveValue('상황만');
  await situation.fill('Situation only');
  await lang.getByRole('button', { name: '한국어' }).click();
  await expect(notice).not.toContainText('copied');
  await expect(notice).toContainText('The saved English set is kept as well.');
  await expect(situation).toHaveValue('상황만');

  // fill example = the Seoyeon seed's public texts
  await page.getByRole('button', { name: 'Fill example (Seoyeon)' }).click();
  await expect(situation).toHaveValue(seoyeon.translations.ko.situation);
  await expect(solution).toHaveValue(seoyeon.translations.ko.student_solution);

  // the screen language switches the labels
  await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
  await expect(page.getByLabel('수업 상황')).toHaveValue(seoyeon.translations.ko.situation);
  const solutionKo = page.getByRole('textbox', { name: '학생의 풀이' });   // the picture's name has these words too
  await expect(solutionKo).toHaveValue(seoyeon.translations.ko.student_solution);
  await expect(page.getByRole('button', { name: '초안 채우기' })).toBeVisible();
  await expect(page.locator('.field').filter({ has: solutionKo }).locator('.hint')).toContainText('예비교사에게 보입니다');
  await expect(page.locator('.field').filter({ has: solutionKo }).locator('.hint')).toContainText('분석 챗봇도 이 내용을 읽고, 예비교사의 발화가 학생의 풀이를 되말하는 것인지 판단합니다.');
});

// #131: a scenario saved before the human-face presets keeps its emojis. The wizard shows the stored value as the selected option,
// and saving without touching the selects writes it back unchanged.
test('a scenario with non-preset emojis opens with them selected and keeps them after save', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  const values = (id: string) => page.locator(`#${id} option`).evaluateAll(os => os.map(o => (o as HTMLOptionElement).value));
  await expect(page.locator('#f-prefix')).toHaveValue('👧');
  await expect(page.locator('#f-mprefix')).toHaveValue('👩‍💼');
  expect(await values('f-prefix')).toEqual(['👧', '👦', '🧑', '👱‍♂️', '👩‍🦱']);
  expect(await values('f-mprefix')).toEqual(['👩‍💼']);
  await page.locator('#f-name').fill('도윤');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  const stored = () => page.evaluate(() => (JSON.parse(localStorage.getItem('remath.mock.v1')!).scenarios as { translations: { ko: { name: string } }; student_prefix: string; mentor_prefix: string }[])
    .filter(s => s.translations.ko.name === '도윤').map(s => [s.student_prefix, s.mentor_prefix]));
  await page.evaluate(() => {   // a row written before #131, as a deployed database still holds it
    const db = JSON.parse(localStorage.getItem('remath.mock.v1')!);
    for (const s of db.scenarios) if (s.translations.ko.name === '도윤') Object.assign(s, { student_prefix: '🐰', mentor_prefix: '🦉' });
    localStorage.setItem('remath.mock.v1', JSON.stringify(db));
  });
  await page.reload();
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '도윤' }) });
  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#f-prefix')).toHaveValue('🐰');
  await expect(page.locator('#f-mprefix')).toHaveValue('🦉');
  expect(await values('f-prefix')).toEqual(['🐰', '👧', '👦', '🧑', '👱‍♂️', '👩‍🦱']);
  expect(await values('f-mprefix')).toEqual(['🦉', '👩‍💼']);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await page.reload();
  expect(await stored()).toEqual([['🐰', '🦉']]);
  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#f-prefix')).toHaveValue('🐰');
  await expect(page.locator('#f-mprefix')).toHaveValue('🦉');
});

// #216: the browser's history can jump from one editor straight to another. The save goes to the scenario on the screen.
test('Gabriel → list → Noah → back two entries → save draft: Gabriel is saved and Noah stays', async ({ page }) => {
  await adminLogin(page);
  const names = page.locator('.cards h3'), title = page.getByRole('heading', { level: 2 });
  const edit = (name: string) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) }).getByRole('button', { name: 'Edit' }).click();
  await expect(names.filter({ hasText: 'Noah' })).toHaveCount(1);
  const before = (await names.allTextContents()).sort();
  await edit('가브리엘');
  await expect(title).toHaveText('Edit scenario · 가브리엘');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await edit('Noah');
  await expect(title).toHaveText('Edit scenario · Noah');
  await page.evaluate(() => history.go(-2));
  await expect(title).toHaveText('Edit scenario · 가브리엘');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await expect.poll(async () => (await names.allTextContents()).sort()).toEqual(before);
});
