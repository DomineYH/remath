// #146: a long unbroken Latin/digit/underscore name wraps inside its box at every width, in the practice-home pick card
// (name, grade line, description, group tag), the chat header (name and description column, clear of the tools / ⋯ button)
// and modal titles (prompt view, transcript view, group edit, group delete). Names that fit stay on one line; nothing is cut.
// Scenario name, grade and description are replaced in the page (no length limit); group names are saved for real (≤40).
import { expect, test, type Page } from '@playwright/test';

// as in smoke-400: headless Chromium hides scrollbars; drop that flag so a long screen gets a classic scrollbar
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const PW = 'abcd1234';
const NICK = 'longnames';
const LONG = 'Supercalifragilisticexpialidocious_scenario_name';
const FITS = 'Gabriel_fraction_div';
const W40 = 'W'.repeat(40);
const G40 = 'Supercalifragilisticexpialidocious_group';
/** sub-pixel tolerance for text and box edges */
const TOL = 0.5;

type Box = { left: number; right: number; top: number; bottom: number };
type Glyphs = { lines: number; rects: Box[] };

async function lang(page: Page, to: 'en' | 'ko') {
  const button = page.getByRole('group', { name: /^(Interface language|화면 언어)$/ }).getByRole('button', { name: to === 'en' ? 'EN' : '한' });
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
  await expect(page.getByRole('group', { name: to === 'en' ? 'Interface language' : '화면 언어' })).toBeVisible();
}

/** Replace the text of every element matching `sel` (the page only; nothing is saved). */
async function put(page: Page, sel: string, text: string) {
  await page.locator(sel).evaluateAll((es, text) => es.forEach(e => { e.textContent = text; }), text);
}

/** Every glyph box of `text` lies inside `box` (with sub-pixel tolerance). */
function inside(text: Glyphs, box: Box, where: string) {
  expect.soft(text.rects.length, `${where}: text has boxes`).toBeGreaterThan(0);
  expect.soft(Math.min(...text.rects.map(r => r.left)), `${where}: left edge`).toBeGreaterThanOrEqual(box.left - TOL);
  expect.soft(Math.max(...text.rects.map(r => r.right)), `${where}: right edge`).toBeLessThanOrEqual(box.right + TOL);
}

function apart(a: Box, b: Box) {
  return a.right <= b.left + TOL || b.right <= a.left + TOL || a.bottom <= b.top + TOL || b.bottom <= a.top + TOL;
}

/** Browser-side helpers, installed once per page: the line boxes of an element's text and its content box. */
async function install(page: Page) {
  await page.addInitScript(() => {
    const box = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    Object.assign(window, {
      t146text(e: Element) {
        const range = document.createRange();
        range.selectNodeContents(e);
        const rects = [...range.getClientRects()].filter(r => r.width > 0).map(box);
        return { lines: new Set(rects.map(r => Math.round(r.top))).size, rects };
      },
      t146content(e: Element) {
        const r = e.getBoundingClientRect(), cs = getComputedStyle(e), px = (v: string) => parseFloat(v);
        return { left: r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft), right: r.right - px(cs.borderRightWidth) - px(cs.paddingRight), top: r.top, bottom: r.bottom };
      },
    });
  });
}
declare global {
  interface Window { t146text(e: Element): Glyphs; t146content(e: Element): Box }
}

async function docFits(page: Page, where: string) {
  const d = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect.soft(d.sw, `${where}: document scrollWidth vs clientWidth`).toBeLessThanOrEqual(d.cw);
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
  await page.goto('/admin/groups');
  for (const [name, ticks] of [[W40, [NICK, '🧑 가브리엘']], [G40, []]] as const) {
    await page.getByRole('button', { name: '＋ New group' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Group name').fill(name);
    for (const label of ticks) await dialog.getByRole('checkbox', { name: label }).check();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
  }
}

async function teacher(page: Page) {
  await page.goto('/');
  await lang(page, 'en');
  await page.getByLabel('Nickname').fill(NICK);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/practice');
}

const pickCard = (page: Page) => page.evaluate(() => {
  const card = document.querySelector('.pick button')!, [grade, desc] = card.querySelectorAll(':scope > small');
  return {
    card: window.t146content(card),
    name: window.t146text(card.querySelector(':scope > b')!), grade: window.t146text(grade), desc: window.t146text(desc),
    pills: [...card.querySelectorAll('.tags .pill')].map(p => ({ text: p.textContent ?? '', box: (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(p.getBoundingClientRect()) })),
  };
});

const chatHead = (page: Page) => page.evaluate(() => {
  const h = document.querySelector('.chat-h')!, col = h.querySelector(':scope > div:nth-child(2)')!, chat = document.querySelector('.chat')!;
  const tools = [...h.querySelectorAll(':scope > .tools, :scope > .more')].find(e => getComputedStyle(e).display !== 'none')!;
  const r = (e: Element) => (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(e.getBoundingClientRect());
  return {
    col: r(col), tools: r(tools), av: r(h.querySelector(':scope > .av')!),
    name: window.t146text(col.querySelector('b')!), desc: window.t146text(col.querySelector('small')!),
    chat: { sw: chat.scrollWidth, cw: chat.clientWidth },
  };
});

const modalTitle = (page: Page) => page.evaluate(() => {
  const d = document.querySelector('dialog[open].modal')!;
  return { title: window.t146text(d.querySelector('h3')!), box: window.t146content(d), sw: d.scrollWidth, cw: d.clientWidth };
});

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
        expect.soft((await pickCard(page)).name.lines, `${at}: 20-char name lines`).toBe(1);
        await put(page, '.pick button > b', LONG);
        await put(page, '.pick button > small', LONG);
        const m = await pickCard(page);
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
        expect.soft((await chatHead(page)).name.lines, `${at}: 20-char name lines`).toBe(1);
        await put(page, '.chat-h b', LONG);
        await put(page, '.chat-h small', LONG);
        const m = await chatHead(page);
        inside(m.name, m.col, `${at}: 48-char name in its column`);
        inside(m.desc, m.col, `${at}: 48-char description in its column`);
        expect.soft(apart(m.col, m.tools), `${at}: column clear of the tools`).toBe(true);
        for (const r of [...m.name.rects, ...m.desc.rects]) expect.soft(apart(r, m.tools), `${at}: text clear of the tools`).toBe(true);
        // the tools stay on the avatar's row (no layout change)
        const mid = (b: Box) => (b.top + b.bottom) / 2;
        expect.soft(Math.abs(mid(m.tools) - mid(m.av)), `${at}: tools on the avatar's row`).toBeLessThan((m.av.bottom - m.av.top) / 2);
        expect.soft(m.chat.sw, `${at}: chat box scrollWidth vs clientWidth`).toBeLessThanOrEqual(m.chat.cw);
        if (width === 1280) expect.soft(m.name.lines, `${at}: 48-char name lines`).toBe(2);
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
      const check = async (at: string) => {
        await expect(page.locator('dialog[open].modal h3')).toBeVisible();
        const m = await modalTitle(page);
        inside(m.title, m.box, `${at}: title`);
        expect.soft(m.sw, `${at}: modal scrollWidth vs clientWidth`).toBeLessThanOrEqual(m.cw);
        await docFits(page, at);
        await page.keyboard.press('Escape');
        await expect(page.locator('dialog[open].modal')).toHaveCount(0);
      };
      for (const l of ['en', 'ko'] as const) {
        await page.goto('/admin/scenarios');
        await lang(page, l);
        await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: /^(View prompt|프롬프트 보기)$/ }).click();
        await page.locator('dialog[open].modal h3').evaluate((e, long) => { e.textContent = e.textContent!.replace('가브리엘', long); }, LONG);
        await expect(page.locator('dialog[open].modal h3')).toContainText(LONG);
        await check(`prompt view ${width}px ${l}`);
        await page.goto('/admin/groups');
        await lang(page, l);
        for (const g of [W40, G40]) {
          const card = page.locator('.card').filter({ hasText: g });
          for (const action of [/^(Edit|편집)$/, /^(Delete|삭제)$/]) {
            await card.getByRole('button', { name: action }).click();
            await expect(page.locator('dialog[open].modal h3')).toContainText(g);
            await check(`group ${action.source.includes('Edit') ? 'edit' : 'delete'} ${g.slice(0, 6)}… ${width}px ${l}`);
          }
        }
      }
      await teacher(page);
      await page.locator('.pick button').first().click();
      await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
      await page.goto('/practice/history');
      await page.getByRole('table').getByRole('button', { name: /^View · / }).first().click();
      await page.locator('dialog[open].modal h3').evaluate((e, long) => { e.textContent = long; }, LONG);
      await check(`transcript view ${width}px en`);
    });
  });
}
