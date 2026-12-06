// #140: the status pill at the right of a card header row (`Card` badge on the AI settings bot cards, the publish pill on a
// scenario card) never shrinks or wraps: one line, the size of the same pill in the AI settings summary tile, inside the card.
import { expect, test, type Page } from '@playwright/test';

// as in smoke-400: a classic scrollbar, so a 400px screen leaves only 385px of content
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const ANT = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123WXYZ';
/** The long spaced Korean scenario name from the #140 triage. */
const LONG_KO = '분수의 나눗셈을 처음 배우는 학생과 대화하기 연습';
const TOL = 0.5;

async function login(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}

async function setLang(page: Page, lang: 'ko' | 'en') {
  const now = await page.evaluate(() => document.documentElement.lang);
  if (now === lang) return;
  const [group, button] = lang === 'ko' ? ['Interface language', '한'] : ['화면 언어', 'EN'];
  await page.getByRole('group', { name: group }).getByRole('button', { name: button }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
}

type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number; lines: number };

/** Page-side helpers: an element's box and the number of text lines in it, and a card's content box. */
const MEASURE = `
  window.__box = e => {
    const r = e.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(e);
    const tops = new Set([...range.getClientRects()].filter(q => q.width > 0).map(q => Math.round(q.top)));
    const t = range.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, lines: tops.size, textRight: t.right };
  };
  window.__inner = card => {
    const r = card.getBoundingClientRect(), cs = getComputedStyle(card);
    return { left: r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft), right: r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight) };
  };
`;

/** Each AI settings bot card's header pill against the summary tile pill of the same bot. */
async function aiBadges(page: Page, where: string, state: string) {
  await expect(page.locator('.ai-tile .pill')).toHaveText(Array(4).fill(state));
  await expect(page.locator('.ai-grid .card .who .pill')).toHaveText(Array(4).fill(state));
  await page.addScriptTag({ content: MEASURE });
  const m = await page.evaluate(() => {
    const w = window as unknown as { __box: (e: Element) => Box; __inner: (e: Element) => { left: number; right: number } };
    const tiles = [...document.querySelectorAll('.ai-tile .pill')].map(e => w.__box(e));
    const cards = [...document.querySelectorAll('.ai-grid .card')].map(c => ({ badge: w.__box(c.querySelector('.who .pill')!), inner: w.__inner(c) }));
    return { tiles, cards };
  });
  expect(m.cards).toHaveLength(4);
  m.cards.forEach((c, i) => {
    const at = `${where}: bot card ${i + 1} "${state}"`;
    expect(c.badge.lines, `${at}: header pill on one line`).toBe(1);
    expect(Math.abs(c.badge.height - m.tiles[i].height), `${at}: header pill height ${c.badge.height} vs summary tile ${m.tiles[i].height}`).toBeLessThanOrEqual(TOL);
    expect(Math.abs(c.badge.width - m.tiles[i].width), `${at}: header pill width ${c.badge.width} vs summary tile ${m.tiles[i].width}`).toBeLessThanOrEqual(TOL);
    expect(c.badge.right, `${at}: header pill inside the card padding`).toBeLessThanOrEqual(c.inner.right + TOL);
  });
}

async function saveBot(page: Page, name: string, key?: string) {
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
  if (key) await card.getByLabel('Enter API key').fill(key);
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Settings saved.');
}

async function noDocScroll(page: Page, where: string) {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, `${where}: document scrollWidth vs clientWidth ${cw}`).toBeLessThanOrEqual(cw);
}

for (const width of [400, 1280]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('#140: AI settings bot card status pills stay on one line, the size of the summary tile pill', async ({ page }) => {
      await login(page);
      await page.goto('/admin/ai');
      for (const lang of ['ko', 'en'] as const) {
        await setLang(page, lang);
        await aiBadges(page, `${width}px ${lang}`, lang === 'ko' ? '키 필요' : 'Key needed');
        if (width === 400) await noDocScroll(page, `${width}px ${lang} AI settings`);
      }
      await setLang(page, 'en');
      await saveBot(page, 'Student bot', ANT);
      await saveBot(page, 'Mentor bot');
      await saveBot(page, 'Analysis bot');
      await saveBot(page, 'Drawing bot', ANT);
      for (const lang of ['ko', 'en'] as const) {
        await setLang(page, lang);
        await aiBadges(page, `${width}px ${lang}, keys saved`, lang === 'ko' ? '설정 완료' : 'Ready');
        if (width === 400) await noDocScroll(page, `${width}px ${lang} AI settings, keys saved`);
      }
    });

    test('#140: a scenario card with a long spaced name keeps its publish pill on one line and wraps the title', async ({ page }) => {
      await login(page);
      for (const lang of ['ko', 'en'] as const) {
        await page.goto('/admin/scenarios');
        await expect(page.getByRole('article')).toHaveCount(5);
        await setLang(page, lang);
        await page.addScriptTag({ content: MEASURE });
        const m = await page.evaluate(name => {
          const w = window as unknown as { __box: (e: Element) => Box; __inner: (e: Element) => { left: number; right: number } };
          const cards = [...document.querySelectorAll('article.card')];
          const pub = cards.filter(c => c.querySelector('.who .pill.pub'));
          const [card, ref] = pub;
          const pill = card.querySelector('.who .pill')!;
          const before = w.__box(ref.querySelector('.who .pill')!);
          card.querySelector('.who h3')!.textContent = name;
          return { pill: w.__box(pill), text: pill.textContent, ref: before, title: w.__box(card.querySelector('.who h3')!), inner: w.__inner(card) };
        }, LONG_KO);
        const at = `${width}px ${lang}, scenario card titled "${LONG_KO}"`;
        expect(m.text).toBe(lang === 'ko' ? '게시' : 'Published');
        expect(m.pill.lines, `${at}: "${m.text}" on one line`).toBe(1);
        expect(Math.abs(m.pill.height - m.ref.height), `${at}: "${m.text}" height ${m.pill.height} vs a seeded card's ${m.ref.height}`).toBeLessThanOrEqual(TOL);
        expect(Math.abs(m.pill.width - m.ref.width), `${at}: "${m.text}" width ${m.pill.width} vs a seeded card's ${m.ref.width}`).toBeLessThanOrEqual(TOL);
        expect(m.title.lines, `${at}: title wraps`).toBeGreaterThanOrEqual(2);
        expect(m.pill.right, `${at}: pill inside the card padding`).toBeLessThanOrEqual(m.inner.right + TOL);
        if (width === 400) await noDocScroll(page, at);
      }
    });
  });
}
