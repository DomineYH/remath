// #27 · AI settings (I-48): prefix detection → save → masked KeyBox only, a model's own effort list as a radiogroup, sharing a key;
// and the scenario card "Chats CSV" (I-43) once the scenario has a session.
import { expect, test } from '@playwright/test';

const ANT = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123WXYZ', GEM = 'AIzaSyabcdefghijklmnopqrstuvwxyz012345GGGG';

test.beforeEach(async ({ page }) => {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
});

test('AI settings: key → provider → model → effort; save keeps only the mask; another bot shares the key', async ({ page }) => {
  await page.getByRole('navigation', { name: 'Admin menu' }).getByRole('link', { name: 'AI settings' }).click();
  await expect(page).toHaveURL('/admin/ai');
  const tiles = page.locator('.ai-tile');
  await expect(tiles).toHaveText([/Student bot.*Not set.*Key needed/, /Mentor bot.*Not set/, /Analysis bot.*Not set/, /Drawing bot.*Not set/]);

  const student = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Student bot' }) });
  const key = student.getByLabel('Enter API key');
  await key.fill('pk-nope-123456789');
  await expect(student.getByText('Unrecognized key format.', { exact: false })).toBeVisible();
  await expect(student.getByRole('button', { name: 'Save' })).toBeDisabled();
  await key.fill(ANT);
  await expect(student.getByText('Recognized as Anthropic key')).toBeVisible();
  const model = student.getByLabel(/^Model/);
  await expect(model).toHaveValue('claude-fable-5-2');                                   // recommended first pick
  await expect(model.locator('option', { hasText: 'recommended' })).toHaveText('claude-fable-5-2 · recommended');
  const effort = student.getByRole('radiogroup', { name: 'Effort' });
  await expect(effort.getByRole('radio')).toHaveText(['low', 'medium', 'highdefault', 'xhigh', 'max']);
  await expect(effort.getByRole('radio', { checked: true })).toHaveText('highdefault');
  await model.selectOption('claude-haiku-5-5');
  await effort.getByRole('radio', { name: 'low' }).click();
  await effort.getByRole('radio', { name: 'low' }).press('ArrowRight');
  await expect(effort.getByRole('radio', { name: /medium/ })).toBeFocused();
  await expect(effort.getByRole('radio', { checked: true })).toHaveText('mediumdefault');
  await student.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Settings saved.');

  await expect(student.getByLabel('Enter API key')).toHaveCount(0);                      // the input is gone; only the mask remains
  await expect(student.locator('.keybox')).toContainText('sk-ant-…WXYZ');
  await expect(page.locator('main')).not.toContainText(ANT);
  expect(await page.evaluate(() => localStorage.getItem('remath.mock.v1'))).not.toContain(ANT);
  await expect(tiles.nth(0)).toContainText('Anthropic · claude-haiku-5-5 · medium');
  await expect(tiles.nth(0)).toContainText('Ready');

  // the mentor shares the student's key: Anthropic models, custom model → the provider-wide effort set
  const mentor = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Mentor bot' }) });
  await expect(mentor.getByText('Sharing Student bot’s key')).toBeVisible();
  await mentor.getByLabel(/^Model/).selectOption({ label: 'Custom' });
  await mentor.getByLabel('Custom').fill('claude-next-6');
  await mentor.getByRole('radiogroup', { name: 'Effort' }).getByRole('radio', { name: 'xhigh' }).click();
  await mentor.getByRole('button', { name: 'Save' }).click();
  await expect(tiles.nth(1)).toContainText('Anthropic · claude-next-6 · xhigh');
});

test('scenario card "Chats CSV" downloads that scenario once it has a session', async ({ page }) => {
  const gabriel = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) });
  await expect(gabriel.getByRole('button', { name: 'Chats CSV (0)' })).toBeDisabled();
  await gabriel.getByRole('button', { name: 'Test chat' }).click();
  await expect(page.getByRole('log').locator('.msg.student')).toHaveCount(1);
  await page.goto('/admin/scenarios');
  const [download] = await Promise.all([page.waitForEvent('download'), gabriel.getByRole('button', { name: 'Chats CSV (1)' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^premta_scenario_gabriel_\d{8}\.csv$/);
});

// #33: on a fresh state no key was ever registered, so the sharing bots name the bot that has no key yet (not "gone").
test('AI settings, fresh state: the bots sharing the Student bot key say it has no key yet', async ({ page }) => {
  await page.goto('/admin/ai');
  for (const bot of ['Mentor bot', 'Analysis bot']) {
    await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: bot }) }))
      .toContainText('Student bot has no key yet. Register a key there, or choose its own key.');
  }
  await expect(page.locator('body')).not.toContainText('gone');
  await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: '멘토 챗봇' }) }))
    .toContainText('학생 챗봇에 아직 키가 없습니다. 그 봇에서 키를 등록하거나 자체 키를 선택하세요.');
  await expect(page.locator('body')).not.toContainText('함께 쓰던 키가 없습니다');
});

// #117: the fourth bot. Its card recommends a Claude key; it saves its own key like the others and another bot can share it.
test('AI settings: the Drawing bot recommends a Claude key, saves its own key, and the mentor can share it', async ({ page }) => {
  await page.goto('/admin/ai');
  const card = (name: string) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
  const drawing = card('Drawing bot');
  await expect(drawing).toContainText('Recommended: an Anthropic (Claude) key. An OpenAI or Gemini key, or another chatbot’s key, also works.');
  await expect(drawing.getByLabel('API key', { exact: true })).toHaveValue('own');
  await drawing.getByLabel('Enter API key').fill(ANT);
  await expect(drawing.getByText('Recognized as Anthropic key')).toBeVisible();
  await drawing.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Settings saved.');
  await expect(drawing.locator('.keybox')).toContainText('sk-ant-…WXYZ');
  await expect(page.locator('.ai-tile').nth(3)).toContainText('Anthropic · claude-fable-5-2 · high');

  const mentor = card('Mentor bot');
  await mentor.getByLabel('API key', { exact: true }).selectOption({ label: 'Same key as Drawing bot' });
  await expect(mentor.getByText('Sharing Drawing bot’s key')).toBeVisible();
  await mentor.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.ai-tile').nth(1)).toContainText('Anthropic · claude-fable-5-2');
});

// #115: the 2026-12 list. Gemini recommends Carbon, Neon takes xhigh, and a saved model that left the list (gemini-4-argon) shows as a custom ID.
test('AI settings: Gemini 4 list; a saved model that is not listed shows as Custom with the provider-wide efforts', async ({ page }) => {
  await page.goto('/admin/ai');
  const student = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Student bot' }) });
  await student.getByLabel('Enter API key').fill(GEM);
  await expect(student.getByText('Recognized as Google Gemini key')).toBeVisible();
  const model = student.getByLabel(/^Model/), effort = student.getByRole('radiogroup', { name: 'Effort' });
  await expect(model).toHaveValue('gemini-4-carbon');                                    // recommended first pick
  await expect(model.locator('option').first()).toHaveText('gemini-4-carbon · recommended');
  await expect(effort.getByRole('radio')).toHaveText(['low', 'mediumdefault', 'high']);
  await model.selectOption('gemini-4-neon');
  await expect(effort.getByRole('radio')).toHaveText(['low', 'medium', 'highdefault', 'xhigh']);
  await model.selectOption({ label: 'Custom' });
  await expect(student.getByLabel('Custom')).toHaveAttribute('placeholder', 'Enter model ID (e.g., gpt-5.5-2026-04-23)');
  await student.getByLabel('Custom').fill('gemini-4-argon');
  await expect(effort.getByRole('radio')).toHaveText(['minimal', 'low', 'medium', 'high', 'xhigh']);
  await effort.getByRole('radio', { name: 'low' }).click();
  await student.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Settings saved.');

  await page.reload();                                                                   // the saved setting, read back
  await expect(page.locator('.ai-tile').nth(0)).toContainText('Google Gemini · gemini-4-argon · low');
  await expect(student.getByLabel(/^Model/)).toHaveValue('__custom');
  await expect(student.getByLabel('Custom')).toHaveValue('gemini-4-argon');
  await expect(student.getByRole('radiogroup', { name: 'Effort' }).getByRole('radio', { checked: true })).toHaveText('low');
});

// #136: the student and mentor bots wear human faces (🧒, 👩‍💼) like the scenarios and chats; analysis and drawing keep 📊 and 🎨.
// Each icon is decorative (aria-hidden) and the card is still named by its title, in both languages.
test('AI settings: each bot card shows its role icon, hidden from screen readers, and is named by its title (en, ko)', async ({ page }) => {
  await page.goto('/admin/ai');
  const expectIcons = async (names: string[]) => {
    for (const [i, icon] of ['🧒', '👩‍💼', '📊', '🎨'].entries()) {
      const card = page.getByRole('article', { name: names[i], exact: true });
      await expect(card).toHaveCount(1);
      const av = card.locator('.who .av');
      await expect(av).toHaveText(icon);
      await expect(av).toHaveAttribute('aria-hidden', 'true');
    }
  };
  await expectIcons(['Student bot', 'Mentor bot', 'Analysis bot', 'Drawing bot']);
  await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
  await expectIcons(['학생 챗봇', '멘토 챗봇', '분석 챗봇', '그림 챗봇']);
});
