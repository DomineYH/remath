// #146: a long unbroken Latin/digit/underscore name wraps inside its box at every width, in the practice-home pick card
// (name, grade line, description, group tag), the chat header (name and description column, clear of the tools / ⋯ button)
// and modal titles (prompt view, transcript view, group edit, group delete). Names that fit stay on one line; nothing is cut.
// Scenario name, grade and description are replaced in the page (no length limit); group names are saved for real (≤40).
// #150: the admin scenario card's group line wraps a group name wider than the line inside the card padding.
// #165: the scenario brief's problem box wraps a long unbroken problem text inside its padding (teacher chat, admin test chat).
import { expect, test, type Page } from '@playwright/test';
import { apart, chatHead, docFits, inside, install, modalTitle, pickCard, TOL, type Box } from './text-in-box';

// as in smoke-400: headless Chromium hides scrollbars; drop that flag so a long screen gets a classic scrollbar
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const PW = 'abcd1234';
const NICK = 'longnames';
const LONG = 'Supercalifragilisticexpialidocious_scenario_name';
const FITS = 'Gabriel_fraction_div';
const W40 = 'W'.repeat(40);
const G40 = 'Supercalifragilisticexpialidocious_group';

async function lang(page: Page, to: 'en' | 'ko') {
  const button = page.getByRole('group', { name: /^(Interface language|화면 언어)$/ }).getByRole('button', { name: to === 'en' ? 'EN' : '한' });
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
  await expect(page.getByRole('group', { name: to === 'en' ? 'Interface language' : '화면 언어' })).toBeVisible();
}

/** Replace the text of every element matching `sel` (the page only; nothing is saved). */
async function put(page: Page, sel: string, text: string) {
  await page.locator(sel).evaluateAll((es, text) => es.forEach(e => { e.textContent = text; }), text);
}

/** Admin: a teacher, a saved W×40 group giving it Gabriel, and a saved 40-char unbroken group. */
async function setup(page: Page) {
  await install(page);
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
  for (const [name, ticks] of [[W40, [NICK, '🧑 가브리엘']], [G40, []]] as const) await group(page, name, ticks);
}

/** Admin groups page: save a new group named `name` (or, with `edit`, the existing one) with these boxes ticked
 *  (`'all'`: every user and scenario). */
async function group(page: Page, name: string, ticks: readonly (string | RegExp)[] | 'all', edit = false) {
  await page.goto('/admin/groups');
  await lang(page, 'en');
  if (edit) await page.locator('.card').filter({ hasText: name }).getByRole('button', { name: 'Edit' }).click();
  else await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  if (!edit) await dialog.getByLabel('Group name').fill(name);
  if (ticks === 'all') for (const box of await dialog.getByRole('checkbox').all()) await box.check();
  else for (const label of ticks) await dialog.getByRole('checkbox', { name: label }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

/** Every card on the admin scenario list: its name, border box, content box, the group line's label and its group text. */
const accessLines = (page: Page) => page.evaluate(async () => {
  await window.t146settle();
  const r = (e: Element) => (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(e.getBoundingClientRect());
  return [...document.querySelectorAll('.cards .card')].map(card => {
    const line = card.querySelector('.access')!, node = [...line.childNodes].find(n => n.nodeType === Node.TEXT_NODE);
    const range = document.createRange();
    if (node) range.selectNodeContents(node);
    const rects = node ? [...range.getClientRects()].filter(x => x.width > 0).map(x => ({ left: x.left, right: x.right, top: x.top, bottom: x.bottom })) : [];
    return {
      name: card.querySelector('h3')!.textContent ?? '', card: r(card), content: window.t146content(card),
      label: line.querySelector('.eyebrow') ? r(line.querySelector('.eyebrow')!) : null,
      text: { text: node?.textContent ?? '', lines: new Set(rects.map(x => Math.round(x.top))).size, rects },
    };
  });
});

/** The scenario brief's problem box: its content box and the problem text (the paragraph after the eyebrow). */
const problemBox = (page: Page) => page.evaluate(async () => {
  await window.t146settle();
  const box = document.querySelector('.brief .problem')!;
  return { box: window.t146content(box), text: window.t146text(box.querySelector(':scope > p:not(.eyebrow)')!) };
});

async function teacher(page: Page) {
  await page.goto('/');
  await lang(page, 'en');
  await page.getByLabel('Nickname').fill(NICK);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/practice');
}

for (const width of [400, 1280]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });
    test.slow();

    test('pick card: name, grade, description and group tag wrap inside the card', async ({ page }) => {
      await setup(page);
      await teacher(page);
      for (const l of ['en', 'ko'] as const) {
        await page.goto('/practice');
        await lang(page, l);
        await expect(page.locator('.pick button')).toHaveCount(1);
        await page.evaluate(() => document.fonts.ready);
        const at = `pick card ${width}px ${l}`;
        // the seed name and a 20-char Latin name fit the card on one line and stay there
        expect.soft((await pickCard(page)).name.lines, `${at}: seed name lines`).toBe(1);
        await put(page, '.pick button > b', FITS);
        const fits = await pickCard(page);
        expect(fits.name.text, `${at}: 20-char name text`).toBe(FITS);
        expect.soft(fits.name.lines, `${at}: 20-char name lines`).toBe(1);
        await put(page, '.pick button > b', LONG);
        await put(page, '.pick button > small', LONG);
        const m = await pickCard(page);
        expect([m.name.text, m.grade.text, m.desc.text], `${at}: name, grade and description text`).toEqual([LONG, LONG, LONG]);
        inside(m.name, m.card, `${at}: 48-char name`);
        expect.soft(m.name.lines, `${at}: 48-char name lines`).toBeGreaterThanOrEqual(2);
        inside(m.grade, m.card, `${at}: 48-char grade line`);
        inside(m.desc, m.card, `${at}: 48-char description`);
        expect.soft(m.pills.some(p => p.text.includes(W40)), `${at}: the W×40 group tag is shown`).toBe(true);
        for (const p of m.pills) {
          expect.soft(p.box.left, `${at}: tag "${p.text.slice(0, 20)}…" left edge`).toBeGreaterThanOrEqual(m.card.left - TOL);
          expect.soft(p.box.right, `${at}: tag "${p.text.slice(0, 20)}…" right edge`).toBeLessThanOrEqual(m.card.right + TOL);
        }
        await docFits(page, at);
      }
    });

    test('chat header: name and description wrap inside their column, clear of the tools', async ({ page }) => {
      await setup(page);
      const check = async (at: string) => {
        await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        expect.soft((await chatHead(page)).name.lines, `${at}: seed name lines`).toBe(1);
        await put(page, '.chat-h b', FITS);
        const fits = await chatHead(page);
        expect(fits.name.text, `${at}: 20-char name text`).toBe(FITS);
        expect.soft(fits.name.lines, `${at}: 20-char name lines`).toBe(1);
        await put(page, '.chat-h b', LONG);
        await put(page, '.chat-h small', LONG);
        const m = await chatHead(page);
        expect([m.name.text, m.desc.text], `${at}: name and description text`).toEqual([LONG, LONG]);
        inside(m.name, m.col, `${at}: 48-char name in its column`);
        inside(m.desc, m.col, `${at}: 48-char description in its column`);
        expect.soft(apart(m.col, m.tools), `${at}: column clear of the tools`).toBe(true);
        for (const r of [...m.name.rects, ...m.desc.rects]) expect.soft(apart(r, m.tools), `${at}: text clear of the tools`).toBe(true);
        // the tools stay on the avatar's row (no layout change)
        const mid = (b: Box) => (b.top + b.bottom) / 2;
        expect.soft(Math.abs(mid(m.tools) - mid(m.av)), `${at}: tools on the avatar's row`).toBeLessThan((m.av.bottom - m.av.top) / 2);
        expect.soft(m.chat.sw, `${at}: chat box scrollWidth vs clientWidth`).toBeLessThanOrEqual(m.chat.cw);
        if (width === 1280) expect.soft(m.name.lines, `${at}: 48-char name lines`).toBe(2);
        else expect.soft(m.name.lines, `${at}: 48-char name lines`).toBeGreaterThanOrEqual(2);
        await docFits(page, at);
      };
      for (const l of ['en', 'ko'] as const) {
        await page.goto('/admin/scenarios');
        await lang(page, 'en');
        await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: 'Test chat' }).click();
        await lang(page, l);
        await check(`admin test chat ${width}px ${l}`);
      }
      await teacher(page);
      for (const l of ['en', 'ko'] as const) {
        await page.goto('/practice');
        await page.locator('.pick button').first().click();
        await lang(page, l);
        await check(`teacher chat ${width}px ${l}`);
      }
    });

    test('modal titles wrap inside the modal: prompt view, group edit and delete, transcript view', async ({ page }) => {
      await setup(page);
      const check = async (at: string, name: string) => {
        await expect(page.locator('dialog[open].modal h3')).toBeVisible();
        const m = await modalTitle(page);
        expect(m.title.text, `${at}: title text`).toContain(name);
        inside(m.title, m.box, `${at}: title`);
        expect.soft(m.sw, `${at}: modal scrollWidth vs clientWidth`).toBeLessThanOrEqual(m.cw);
        await page.keyboard.press('Escape');
        await expect(page.locator('dialog[open].modal')).toHaveCount(0);
      };
      for (const l of ['en', 'ko'] as const) {
        await page.goto('/admin/scenarios');
        await lang(page, l);
        await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: /^(View prompt|프롬프트 보기)$/ }).click();
        await page.locator('dialog[open].modal h3').evaluate((e, long) => { e.textContent = e.textContent!.replace('가브리엘', long); }, LONG);
        await expect(page.locator('dialog[open].modal h3')).toContainText(LONG);
        // the scenario list behind it no longer overflows from the W×40 group line (#150)
        await docFits(page, `scenario list behind the prompt view ${width}px ${l}`);
        await check(`prompt view ${width}px ${l}`, LONG);
        await page.goto('/admin/groups');
        await lang(page, l);
        for (const g of [W40, G40]) {
          const card = page.locator('.card').filter({ hasText: g });
          for (const action of [/^(Edit|편집)$/, /^(Delete|삭제)$/]) {
            await card.getByRole('button', { name: action }).click();
            await expect(page.locator('dialog[open].modal h3')).toContainText(g);
            await check(`group ${action.source.includes('Edit') ? 'edit' : 'delete'} ${g.slice(0, 6)}… ${width}px ${l}`, g);
          }
        }
      }
      await teacher(page);
      await page.locator('.pick button').first().click();
      await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
      await page.goto('/practice/history');
      await page.getByRole('table').getByRole('button', { name: /^View · / }).first().click();
      await page.locator('dialog[open].modal h3').evaluate((e, long) => { e.textContent = long; }, LONG);
      await check(`transcript view ${width}px en`, LONG);
    });

    test('scenario card group line: a group name wider than the line wraps inside the card, one that fits stays beside the label (#150)', async ({ page }) => {
      await setup(page);
      const list = async (l: 'en' | 'ko') => {
        await page.goto('/admin/scenarios');
        await lang(page, l);
        await expect(page.locator('.cards .card .access')).toHaveCount(5);
        return accessLines(page);
      };
      const named = (cards: Awaited<ReturnType<typeof accessLines>>, name: string) => cards.find(c => c.name === name)!;
      // the W×40 group alone (saved with 가브리엘): 2+ lines inside the card padding, no document scroll
      for (const l of ['en', 'ko'] as const) {
        const at = `scenario list ${width}px ${l}`, g = named(await list(l), '가브리엘');
        expect(g.text.text, `${at}: 가브리엘 group text`).toBe(W40);
        inside(g.text, g.content, `${at}: W×40 group name`);
        expect.soft(g.text.lines, `${at}: W×40 group name lines`).toBeGreaterThanOrEqual(2);
        await docFits(page, at);
      }
      // a 40-char unbroken name that fits the line (G40 alone, on Noah) stays on one line beside the label
      await group(page, G40, [/ Noah$/], true);
      for (const l of ['en', 'ko'] as const) {
        const at = `scenario list ${width}px ${l}`, n = named(await list(l), 'Noah');
        expect(n.text.text, `${at}: Noah group text`).toBe(G40);
        inside(n.text, n.content, `${at}: 40-char group name that fits`);
        expect.soft(n.text.lines, `${at}: 40-char group name that fits, lines`).toBe(1);
        expect.soft(n.text.rects[0].top < n.label!.bottom && n.text.rects[0].bottom > n.label!.top, `${at}: 40-char group name on the label's row`).toBe(true);
      }
      // several groups on one card, one of them W×40: every line inside the card padding
      for (const name of ['A', 'B']) await group(page, name, ['🧑 가브리엘']);
      await group(page, G40, ['🧑 가브리엘'], true);
      for (const l of ['en', 'ko'] as const) {
        const at = `scenario list ${width}px ${l} 4 groups`, g = named(await list(l), '가브리엘');
        expect(g.text.text.split(', ').sort(), `${at}: 가브리엘 group text`).toEqual(['A', 'B', G40, W40].sort());
        inside(g.text, g.content, `${at}: group names`);
        await docFits(page, at);
      }
      // W×40 on every scenario: each group line inside its own card, clear of every other card, no document scroll
      await group(page, W40, 'all', true);
      for (const l of ['en', 'ko'] as const) {
        const at = `scenario list ${width}px ${l} W×40 everywhere`, cards = await list(l);
        for (const c of cards) {
          expect.soft(c.text.text, `${at}: ${c.name} group text`).toContain(W40);
          inside(c.text, c.content, `${at}: ${c.name} group names`);
          for (const o of cards) if (o !== c) for (const r of c.text.rects) expect.soft(apart(r, o.card), `${at}: ${c.name} group line clear of the ${o.name} card`).toBe(true);
        }
        await docFits(page, at);
      }
    });

    test('scenario brief problem box: a long unbroken problem text wraps inside the box (#165)', async ({ page }) => {
      await setup(page);
      // twoLines: the 48-char text is wider than the box (teacher chat at both widths, admin test chat at 400; the admin panel
      // at 1280 sits above the chat and is wide enough for it)
      const check = async (at: string, twoLines: boolean) => {
        await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
        await expect(page.locator('details.brief[open] .problem')).toBeVisible();
        const seed = await problemBox(page);
        inside(seed.text, seed.box, `${at}: seed problem`);
        // a problem that fits the box on one line stays on one line
        await put(page, '.brief .problem > p:not(.eyebrow)', FITS);
        const fits = await problemBox(page);
        expect(fits.text.text, `${at}: 20-char problem text`).toBe(FITS);
        expect.soft(fits.text.lines, `${at}: 20-char problem lines`).toBe(1);
        await put(page, '.brief .problem > p:not(.eyebrow)', LONG);
        const m = await problemBox(page);
        expect(m.text.text, `${at}: 48-char problem text`).toBe(LONG);
        inside(m.text, m.box, `${at}: 48-char problem`);
        if (twoLines) expect.soft(m.text.lines, `${at}: 48-char problem lines`).toBeGreaterThanOrEqual(2);
        await docFits(page, at);
      };
      await page.goto('/admin/scenarios');
      await lang(page, 'en');
      await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: 'Test chat' }).click();
      await check(`admin test chat ${width}px`, width === 400);
      await teacher(page);
      await page.locator('.pick button').first().click();
      await check(`teacher chat ${width}px`, true);
    });
  });
}
