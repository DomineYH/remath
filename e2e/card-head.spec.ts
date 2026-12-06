// #140: the status pill at the right of a card header row (`Card` badge on the AI settings bot cards, the publish pill on a
// scenario card) never shrinks or wraps: one line, the size of the same pill in the AI settings summary tile, inside the card.
// #144: the header title and the small line under it wrap inside the card even for a long word with no break opportunity
// (Latin letters, digits, underscores), on group cards and scenario cards; no document horizontal scroll at 400px.
import { expect, test, type Page } from '@playwright/test';

// as in smoke-400: a classic scrollbar, so a 400px screen leaves only 385px of content
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const ANT = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123WXYZ';
/** The long spaced Korean scenario name from the #140 triage. */
const LONG_KO = '분수의 나눗셈을 처음 배우는 학생과 대화하기 연습';
const TOL = 0.5;
/** Long unbroken words from the #144 triage: a 48-character scenario name, the 40-character group name maximum, and wide glyphs. */
const SUPER_SCN = 'Supercalifragilisticexpialidocious_scenario_name', SUPER_GRP = 'Supercalifragilisticexpialidocious_group', W40 = 'W'.repeat(40);
/** A 40-character Hangul name with no spaces: it already wraps between syllables before the #144 fix. */
const HANGUL40 = '가'.repeat(40);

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

type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number; lines: number; textRight: number };
type Inner = { left: number; right: number };
/** `normalLines`: the title's line count with `overflow-wrap: normal`, the value before the #144 fix. */
type Head = { title: Box & { normalLines: number }; small: Box | null; pill: Box | null; inner: Inner };
type Measure = { __box: (e: Element) => Box; __inner: (e: Element) => Inner; __head: (card: Element) => Head };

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
  window.__head = card => {
    const who = card.querySelector('.who'), h3 = who.querySelector('h3'), small = who.querySelector('small'), pill = who.querySelector('.pill');
    const title = __box(h3);
    h3.style.overflowWrap = 'normal';
    title.normalLines = __box(h3).lines;
    h3.style.overflowWrap = '';
    return { title, small: small && __box(small), pill: pill && __box(pill), inner: __inner(card) };
  };
`;

/** Load the page-side helpers once the web fonts are in, so line counts do not depend on a fallback font. */
async function measuring(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.addScriptTag({ content: MEASURE });
}

/** Each AI settings bot card's header pill against the summary tile pill of the same bot. */
async function aiBadges(page: Page, where: string, state: string) {
  await expect(page.locator('.ai-tile .pill')).toHaveText(Array(4).fill(state));
  await expect(page.locator('.ai-grid .card .who .pill')).toHaveText(Array(4).fill(state));
  await measuring(page);
  const m = await page.evaluate(() => {
    const w = window as unknown as Measure;
    const tiles = [...document.querySelectorAll('.ai-tile .pill')].map(e => w.__box(e));
    const cards = [...document.querySelectorAll('.ai-grid .card')].map(c => ({ badge: w.__box(c.querySelector('.who .pill')!), title: w.__box(c.querySelector('.who h3')!), inner: w.__inner(c) }));
    return { tiles, cards };
  });
  expect(m.cards).toHaveLength(4);
  m.cards.forEach((c, i) => {
    const at = `${where}: bot card ${i + 1} "${state}"`;
    expect(c.badge.lines, `${at}: header pill on one line`).toBe(1);
    expect(Math.abs(c.badge.height - m.tiles[i].height), `${at}: header pill height ${c.badge.height} vs summary tile ${m.tiles[i].height}`).toBeLessThanOrEqual(TOL);
    expect(Math.abs(c.badge.width - m.tiles[i].width), `${at}: header pill width ${c.badge.width} vs summary tile ${m.tiles[i].width}`).toBeLessThanOrEqual(TOL);
    expect(c.badge.right, `${at}: header pill inside the card padding`).toBeLessThanOrEqual(c.inner.right + TOL);
    expect(c.title.lines, `${at}: title on one line (#144)`).toBe(1);
  });
}

async function saveBot(page: Page, name: string, key?: string) {
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
  if (key) await card.getByLabel('Enter API key').fill(key);
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Settings saved.');
}

/** #144: the header's title, small line and pill end inside the card padding, as element boxes and as text. */
function headInside(h: Head, at: string) {
  const parts = [['title', h.title], ['small line', h.small], ['pill', h.pill]] as const;
  for (const [name, b] of parts) {
    if (!b) continue;
    expect(b.right, `${at}: ${name} box right edge vs card padding ${h.inner.right}`).toBeLessThanOrEqual(h.inner.right + TOL);
    expect(b.textRight, `${at}: ${name} text right edge vs card padding ${h.inner.right}`).toBeLessThanOrEqual(h.inner.right + TOL);
    expect(b.left, `${at}: ${name} left edge vs card padding ${h.inner.left}`).toBeGreaterThanOrEqual(h.inner.left - TOL);
  }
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
        await measuring(page);
        const m = await page.evaluate(name => {
          const w = window as unknown as Measure;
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

    test('#144: a scenario card title and grade line with a long unbroken word wrap inside the card', async ({ page }) => {
      await login(page);
      for (const lang of ['ko', 'en'] as const) {
        for (const name of [SUPER_SCN, W40]) {
          await page.goto('/admin/scenarios');
          await expect(page.getByRole('article')).toHaveCount(5);
          await setLang(page, lang);
          await measuring(page);
          const h = await page.evaluate(name => {
            const w = window as unknown as Measure, card = document.querySelector('article.card')!;
            card.querySelector('.who h3')!.textContent = name;
            card.querySelector('.who small')!.textContent = name;
            return w.__head(card);
          }, name);
          const at = `${width}px ${lang}, scenario card title and grade "${name}"`;
          headInside(h, at);
          expect(h.title.lines, `${at}: title wraps`).toBeGreaterThanOrEqual(2);
          if (width === 400) await noDocScroll(page, at);
        }
      }
    });

    test('#144: unchanged: seeded scenario titles, a long spaced name and an unspaced Hangul name keep their line counts', async ({ page }) => {
      await login(page);
      for (const lang of ['ko', 'en'] as const) {
        for (const name of [null, LONG_KO, HANGUL40]) {
          await page.goto('/admin/scenarios');
          await expect(page.getByRole('article')).toHaveCount(5);
          await setLang(page, lang);
          await measuring(page);
          const heads = await page.evaluate(name => {
            const w = window as unknown as Measure, cards = [...document.querySelectorAll('article.card')];
            if (name) cards[0].querySelector('.who h3')!.textContent = name;
            return (name ? cards.slice(0, 1) : cards).map(c => w.__head(c));
          }, name);
          heads.forEach((h, i) => {
            const at = `${width}px ${lang}, scenario card ${name ? `titled "${name}"` : `${i + 1} (seed)`}`;
            if (!name) expect(h.title.lines, `${at}: title on one line`).toBe(1);
            expect(h.title.lines, `${at}: title lines vs overflow-wrap:normal`).toBe(h.title.normalLines);
            headInside(h, at);
          });
        }
      }
    });

    test('#144: a group saved with a 40-character unbroken name wraps its title inside the card', async ({ page }) => {
      await login(page);
      await page.goto('/admin/groups');
      for (const name of [SUPER_GRP, W40, HANGUL40]) {
        await page.getByRole('button', { name: '＋ New group' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('Group name').fill(name);
        await dialog.getByRole('button', { name: 'Save' }).click();
        await expect(dialog).toBeHidden();
      }
      for (const lang of ['ko', 'en'] as const) {
        await setLang(page, lang);
        await expect(page.getByRole('article')).toHaveCount(3);
        await measuring(page);
        const heads = await page.evaluate(() => {
          const w = window as unknown as Measure;
          return [...document.querySelectorAll('article.card')].map(c => ({ name: c.querySelector('.who h3')!.textContent!, ...w.__head(c) }));
        });
        expect(heads.map(h => h.name).sort()).toEqual([SUPER_GRP, W40, HANGUL40].sort());
        for (const h of heads) {
          const at = `${width}px ${lang}, group card "${h.name}"`;
          headInside(h, at);
          if (h.name === HANGUL40) expect(h.title.lines, `${at}: title lines vs overflow-wrap:normal`).toBe(h.title.normalLines);
          else expect(h.title.lines, `${at}: title wraps`).toBeGreaterThanOrEqual(2);
        }
        if (width === 400) await noDocScroll(page, `${width}px ${lang} groups`);
      }
    });
  });
}
