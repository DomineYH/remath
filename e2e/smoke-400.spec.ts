// #28 · B-4: at 400×800 every screen fits the viewport (no document-level horizontal scroll) with a one-line top bar;
// the ⋯ menu, the account dropdown and the panel <details> open and close by keyboard; the scenario brief panel (#110) sits above the chat
// and never overlaps the internal panel; dark mode flips data-theme;
// EN↔한 changes the interface copy but not the chatbot lines.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { apart, chatHead, docFits, emptySlots, inside, install, modalTitle, pickCard, TOL } from './text-in-box';

// Headless Chromium hides scrollbars; drop that flag so long screens get a 15px classic scrollbar (only 385px of content).
test.use({ viewport: { width: 400, height: 800 }, launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const PW = 'abcd1234';
/** A 16-character nickname (the maximum) in the widest script, so the account button must shrink. */
const NICK = '가나다라마바사아자차카타파하거너';
const GREET = '안녕하세요… 저는 가브리엘이에요.';

/** `a` ends above `b` and the two boxes do not intersect. */
async function above(a: Locator, b: Locator) {
  const [p, q] = [await a.boundingBox(), await b.boundingBox()];
  if (!p || !q) throw new Error('above: a box is missing');
  expect(p.y + p.height).toBeLessThanOrEqual(q.y);
}

/** No document-level horizontal scroll (I-54), the top bar on one line (ticket 17 #3 / #33: all bar items share one centre line
 *  and the bar is no taller than one row of its tallest item)
 *  a label on every form control (I-55) and no mockup-only demo element (I-41). */
async function fits(page: Page, where: string) {
  await expect(page.locator('.top')).toBeVisible();
  await brandIntact(page, false);
  await expect(page.locator('.top .in > *').last()).toBeVisible();
  // The bar can re-render between the checks above and the measurement (seen right after the teacher login), leaving
  // `.top .in` empty for a moment: measure again until the bar is there; the assertions below run once, on that measurement.
  const measure = () => page.evaluate(() => {
    const top = document.querySelector('.top'), inner = document.querySelector('.top .in'), items = [...document.querySelectorAll('.top .in > *')];
    if (!top || !inner || !items.length) return null;
    return {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      lastRight: items.at(-1)!.getBoundingClientRect().right,
      mids: items.map(e => e.getBoundingClientRect()).filter(r => r.height > 0).map(r => r.top + r.height / 2),
      bar: (() => {
        const cs = getComputedStyle(inner);
        const tallest = Math.max(...[...inner.children].map(e => e.getBoundingClientRect().height));
        return { height: top.getBoundingClientRect().height, oneLine: tallest + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(getComputedStyle(top).borderBottomWidth) };
      })(),
      small: [...top.querySelectorAll('button, a')].map(e => e.getBoundingClientRect()).filter(r => r.width < 24 || r.height < 24).map(r => `${r.width}×${r.height}`),
      // fractional widths: scrollWidth/clientWidth round both to whole pixels and miss a cut of under 1px (#128)
      brand: [...document.querySelectorAll('.brand b')].map(e => {
        const text = document.createRange();
        text.selectNodeContents(e);
        return { text: text.getBoundingClientRect().width, box: e.getBoundingClientRect().width };
      }),
      demo: /\bdemo\b|데모/i.test(document.body.innerText),
      unlabelled: [...document.querySelectorAll<HTMLInputElement>('input, select, textarea')]
        .filter(e => !e.labels?.length && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby')).map(e => e.outerHTML.slice(0, 80)),
    };
  });
  let m = null as Awaited<ReturnType<typeof measure>>;
  await expect.poll(async () => (m = await measure()) !== null, { message: `${where}: top bar items present` }).toBe(true);
  if (!m) throw new Error(`${where}: no measurement`);
  // against clientWidth, not 400: a classic scrollbar leaves only 385px, and a bar running under it must fail
  expect(m.sw, `${where}: scrollWidth`).toBeLessThanOrEqual(m.cw);
  expect(m.lastRight, `${where}: last top-bar item inside the viewport`).toBeLessThanOrEqual(m.cw);
  expect(Math.max(...m.mids) - Math.min(...m.mids), `${where}: top bar on one line`).toBeLessThan(4);
  expect(m.bar.height, `${where}: top bar height = one line`).toBeLessThanOrEqual(m.bar.oneLine + 0.5);
  // #130: the bar keeps its height at every width, and every control in it stays at least 24×24
  expect(m.bar.height, `${where}: top bar height`).toBe(61);
  expect(m.small, `${where}: top-bar controls under 24×24`).toEqual([]);
  for (const b of m.brand) expect(b.text, `${where}: the brand word "PReMTA" fits its box (text width vs box width)`).toBeLessThanOrEqual(b.box + 0.01);
  expect(m.demo, `${where}: mockup-only demo element (I-41)`).toBe(false);
  expect(m.unlabelled, `${where}: form controls without a label`).toEqual([]);
}

/** #108: the brand is one direct-child link of the bar holding the logo, one bold name and the subtitle, so the
 *  "brand is cut" checks never run on an empty selector; the subtitle shows only on wide screens. */
async function brandIntact(page: Page, wide: boolean) {
  const brand = page.locator('.top .in > a.brand');
  await expect(brand).toHaveCount(1);
  await expect(brand.locator('> svg.logo')).toHaveCount(1);
  await expect(brand.locator('> b')).toHaveCount(1);
  await expect(brand.locator('> .sub')).toHaveCount(1);
  if (wide) await expect(brand.locator('> .sub')).toBeVisible();
  else await expect(brand.locator('> .sub')).toBeHidden();
}

/** #130: the account button shows its role's icon (✏️ teacher, 🔑 admin) whole inside its border, clipped by nothing, and sits
 *  between the brand and the language toggle without covering either. */
async function acctFits(page: Page, where: string, icon: '✏️' | '🔑') {
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  const m = await page.evaluate(icon => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const btn = document.querySelector('.top .acct-name')!, b = btn.getBoundingClientRect(), cs = getComputedStyle(btn);
    // the icon glyph wherever the markup puts it, with the box of every element between it and the button that clips it
    const walk = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
    type Box = { left: number; right: number; top: number; bottom: number };
    const edges = (r: DOMRect): Box => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    let glyph = null as null | Box & { width: number; height: number; clips: Box[] };
    for (let n = walk.nextNode() as Text | null; n && !glyph; n = walk.nextNode() as Text | null) {
      const i = n.data.indexOf(icon);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(n, i);
      range.setEnd(n, i + icon.length);
      const clips = [];
      for (let e = n.parentElement; e && e !== btn; e = e.parentElement) {
        const ecs = getComputedStyle(e);
        if (ecs.overflowX !== 'visible' || ecs.overflowY !== 'visible') clips.push(edges(e.getBoundingClientRect()));
      }
      const r = range.getBoundingClientRect();
      glyph = { ...edges(r), width: r.width, height: r.height, clips };
    }
    return {
      brandRight: box('.top .in > a.brand').right, segLeft: box('.top .ui-seg').left, left: b.left, right: b.right,
      inner: { left: b.left + parseFloat(cs.borderLeftWidth), right: b.right - parseFloat(cs.borderRightWidth), top: b.top + parseFloat(cs.borderTopWidth), bottom: b.bottom - parseFloat(cs.borderBottomWidth) },
      glyph,
    };
  }, icon);
  expect(m.brandRight, `${where}: brand ends before the account button`).toBeLessThanOrEqual(m.left);
  expect(m.right, `${where}: account button ends before the language toggle`).toBeLessThanOrEqual(m.segLeft);
  if (!m.glyph) throw new Error(`${where}: no ${icon} icon in the account button`);
  expect(m.glyph.width, `${where}: account icon width`).toBeGreaterThan(0);
  expect(m.glyph.height, `${where}: account icon height`).toBeGreaterThan(0);
  expect(m.glyph.left, `${where}: account icon inside the button's left border`).toBeGreaterThanOrEqual(m.inner.left);
  expect(m.glyph.right, `${where}: account icon inside the button's right border`).toBeLessThanOrEqual(m.inner.right);
  expect(m.glyph.top, `${where}: account icon inside the button's top border`).toBeGreaterThanOrEqual(m.inner.top);
  expect(m.glyph.bottom, `${where}: account icon inside the button's bottom border`).toBeLessThanOrEqual(m.inner.bottom);
  for (const c of m.glyph.clips) {
    expect(m.glyph.left, `${where}: account icon not clipped on the left`).toBeGreaterThanOrEqual(c.left);
    expect(m.glyph.right, `${where}: account icon not clipped on the right`).toBeLessThanOrEqual(c.right);
    expect(m.glyph.top, `${where}: account icon not clipped at the top`).toBeGreaterThanOrEqual(c.top);
    expect(m.glyph.bottom, `${where}: account icon not clipped at the bottom`).toBeLessThanOrEqual(c.bottom);
  }
}

/** #130: the account menu opens inside the viewport. */
async function acctMenuInside(page: Page, where: string) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const m = await menu.evaluate(e => ({ left: e.getBoundingClientRect().left, right: e.getBoundingClientRect().right, cw: document.documentElement.clientWidth }));
  expect(m.left, `${where}: account menu's left edge in the viewport`).toBeGreaterThanOrEqual(0);
  expect(m.right, `${where}: account menu's right edge in the viewport`).toBeLessThanOrEqual(m.cw);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

/** #130: at 320px the account button and its menu fit in light and dark, with no scrollbar and with a 15px classic one.
 *  Both are forced with `::-webkit-scrollbar` (headless Chromium on macOS draws none even without --hide-scrollbars), and the
 *  viewport is 400px tall so every screen scrolls; a new scrollbar style applies at the next viewport layout. */
async function narrowBar(page: Page, where: string, icon: '✏️' | '🔑') {
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const flip = async () => {
    const was = await theme();
    await page.getByRole('banner').getByRole('button', { name: was === 'dark' ? 'Light mode' : 'Dark mode' }).click();
    await expect.poll(theme).not.toBe(was);
  };
  for (const pass of [0, 1]) {
    if (pass) await flip();
    for (const scrollbar of [0, 15]) {
      const at = `${where} at 320px, ${await theme()}, ${scrollbar}px scrollbar`;
      const style = await page.addStyleTag({ content: `::-webkit-scrollbar{width:${scrollbar}px}` });
      await page.setViewportSize({ width: 320, height: 399 });
      await page.setViewportSize({ width: 320, height: 400 });
      expect(await page.evaluate(() => document.documentElement.clientWidth), `${at}: viewport width`).toBe(320 - scrollbar);
      await fits(page, at);
      await acctFits(page, at, icon);
      await acctMenuInside(page, at);
      await style.evaluate(e => (e as HTMLStyleElement).remove());
    }
  }
  await flip();
}

/** A menu button: Enter opens it (aria-expanded), Esc closes it and returns focus, an outside click closes it too. */
async function menuByKeyboard(page: Page, button: ReturnType<Page['getByRole']>) {
  const menu = page.getByRole('menu');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
  await page.keyboard.press('Space');
  await expect(menu).toBeVisible();
  // outside = the top bar's left padding, which holds nothing: a fixed point in the page (e.g. 200,700) lands on a different
  // control with each platform's fonts (on macOS: a card's "View prompt", whose dialog then blocks the rest of the test)
  await page.locator('.top').click({ position: { x: 2, y: 2 } });
  await expect(menu).toHaveCount(0);
}

async function saveGroup(page: Page, name: string, ticks: string[]) {
  await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Group name').fill(name);
  for (const label of ticks) await dialog.getByRole('checkbox', { name: label }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

test('B-4: 400px smoke over every screen, menus by keyboard, dark mode, EN↔한', async ({ page }) => {
  test.slow();
  // teacher sign-in and create-account tabs
  await page.goto('/');
  await fits(page, 'login');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await fits(page, 'signup');

  // admin login → scenarios: the workflow strip is hidden, the account dropdown works by keyboard
  await page.goto('/admin');
  await fits(page, 'admin login');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(page.getByRole('article')).toHaveCount(5);
  await fits(page, 'scenarios');
  await expect(page.locator('.flow')).toBeHidden();
  // the admin label may be cut too, so its full text stays in the title
  await expect(page.getByRole('button', { name: 'Account menu' })).toHaveAttribute('title', 'Admin');
  await menuByKeyboard(page, page.getByRole('button', { name: 'Account menu' }));
  // #130: the admin's 🔑 account button follows the same rules at 320px
  await narrowBar(page, 'scenarios', '🔑');
  await page.setViewportSize({ width: 400, height: 800 });

  // wizard: number circles only (each with an aria-label), every step fits; step 5 rows keep their placeholders
  await page.getByRole('button', { name: '＋ New scenario' }).click();
  await page.getByRole('button', { name: 'Fill example (Seoyeon)' }).click();
  const steps = page.locator('.steps button');
  await expect(steps).toHaveCount(7);
  for (let i = 0; i < 7; i++) {
    await expect(steps.nth(i).locator('.lbl')).toBeHidden();
    await expect(steps.nth(i)).toHaveAttribute('aria-label', /\S/);
    await steps.nth(i).click();
    await expect(steps.nth(i)).toHaveAttribute('aria-current', 'step');
    await fits(page, `wizard step ${i + 1}`);
  }
  await steps.nth(4).click();
  const row = page.locator('.clsrow:not(.head)').first();
  for (const input of await row.locator('input, textarea').all()) await expect(input).toHaveAttribute('placeholder', /\S/);

  // users and groups: a teacher in a group with Gabriel
  // modal focus rules (I-55): first input focused, Esc closes and restores focus to the opener
  await page.goto('/admin/users');
  const opener = page.getByRole('button', { name: '＋ Add user' });
  const add = page.getByRole('dialog', { name: 'Add user' });
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(add.getByLabel('Nickname')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(add).toBeHidden();
  await expect(opener).toBeFocused();
  await opener.click();
  await add.getByLabel('Nickname').fill(NICK);
  await add.getByLabel('Password', { exact: true }).fill(PW);
  await add.getByLabel('Confirm password').fill(PW);
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add).toBeHidden();
  await fits(page, 'users');
  await page.goto('/admin/groups');
  await saveGroup(page, 'A반', [NICK, '🧑 가브리엘']);
  await fits(page, 'groups');

  // admin test chat: the panel is a closed <details> above the chat; it and the ⋯ menu work by keyboard
  await page.goto('/admin/scenarios');
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: 'Test chat' }).click();
  await expect(page.getByRole('log').locator('.msg.student').first()).toContainText(GREET);
  await fits(page, 'admin test chat');
  const details = page.locator('details.rail-d');
  await expect(details).not.toHaveAttribute('open');
  expect(await details.evaluate(d => !!(d.compareDocumentPosition(document.querySelector('.chat')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await expect(page.locator('details.rail-d')).toHaveCount(1);
  const brief = page.locator('details.brief');
  await expect(brief).toHaveAttribute('open');
  await expect(brief.getByRole('region', { name: 'Teaching situation' })).toBeVisible();
  await details.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open');
  await expect(page.getByRole('complementary', { name: 'Internal state' })).toBeVisible();
  await fits(page, 'admin test chat, panel open');
  // #110: internal panel, then the brief panel, then the chat, one under the other
  await above(details, brief);
  await above(page.getByRole('complementary', { name: 'Internal state' }), brief);
  await above(brief, page.locator('.chat'));
  await page.keyboard.press('Enter');
  await expect(details).not.toHaveAttribute('open');
  await expect(page.locator('.chat-h .tools')).toBeHidden();
  await menuByKeyboard(page, page.getByRole('button', { name: 'Chat tools' }));
  await page.getByRole('button', { name: 'Chat tools' }).click();
  await page.getByRole('menuitem', { name: 'End session' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeDisabled();

  await page.goto('/admin/logs');
  await expect(page.getByRole('table')).toContainText('가브리엘');
  await fits(page, 'logs');
  await page.goto('/admin/ai');
  await fits(page, 'ai settings');
  // KO: the long screens (classic scrollbar) keep a one-line bar too
  await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
  await fits(page, 'ai settings (ko)');
  for (const path of ['/admin/scenarios', '/admin/scenarios/new', '/admin/logs']) {
    await page.goto(path);
    await fits(page, `${path} (ko)`);
  }
  await page.getByRole('group', { name: '화면 언어' }).getByRole('button', { name: 'EN' }).click();

  // teacher: practice home → chat → history
  await page.goto('/');
  await page.getByLabel('Nickname').fill(NICK);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/practice');
  await fits(page, 'practice home');
  // #128: from the narrowest phone to the widest, the long nickname is what shrinks, never the brand
  for (const width of [320, 430]) {
    await page.setViewportSize({ width, height: 800 });
    await fits(page, `practice home at ${width}px`);
  }
  await narrowBar(page, 'practice home', '✏️');
  // #130: with the webfonts blocked the fallback serif widens the brand by about 5px; the bar must still fit
  const webfonts = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
  await page.route(webfonts, r => r.abort());
  await page.reload();
  await narrowBar(page, 'practice home, webfonts blocked', '✏️');
  await page.unroute(webfonts);
  await page.reload();
  await page.setViewportSize({ width: 400, height: 800 });
  await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
  await fits(page, 'practice home (ko)');
  await page.getByRole('group', { name: '화면 언어' }).getByRole('button', { name: 'EN' }).click();
  // the long nickname shows, cut with an ellipsis; the full nickname stays in the title
  const acct = page.getByRole('button', { name: 'Account menu' });
  await expect(acct).toHaveAttribute('title', NICK);
  const name = await acct.locator('.acct-label').evaluate(e => ({ width: e.getBoundingClientRect().width, cut: getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth }));
  expect(name.width, 'practice home: nickname part of the account button has a width').toBeGreaterThan(0);
  expect(name.cut, 'practice home: nickname cut with an ellipsis').toBe(true);
  await expect(page.locator('.band')).toHaveCSS('padding', '24px');
  await page.locator('.pick button').filter({ hasText: '가브리엘' }).click();
  const students = page.getByRole('log').locator('.msg.student');
  await expect(students.first()).toContainText(GREET);
  await fits(page, 'teacher chat');
  // #110: the brief panel is a <details> above the chat (open, as the admin left it: one key for both screens); closed by keyboard (Enter) it still fits; Space opens it again
  await expect(brief).toHaveAttribute('open');
  await expect(brief.getByRole('region', { name: 'Teaching situation' })).toBeVisible();
  await expect(brief.getByRole('region', { name: 'Student’s solution' })).toBeVisible();
  await above(brief, page.locator('.chat'));
  await brief.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(brief).not.toHaveAttribute('open');
  await above(brief, page.locator('.chat'));
  await fits(page, 'teacher chat, brief closed');
  await page.keyboard.press(' ');
  await expect(brief).toHaveAttribute('open');
  await expect(brief.locator('summary')).toHaveText('Hide scenario brief');
  await menuByKeyboard(page, page.getByRole('button', { name: 'Chat tools' }));
  await page.getByRole('button', { name: '안녕, 네 이름이 뭐야?' }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(students).toHaveCount(2);
  const lines = await page.getByRole('log').locator('.bub').allTextContents();

  // EN → 한: interface copy changes, chatbot lines stay; then back
  const ui = page.getByRole('group', { name: 'Interface language' });
  await ui.getByRole('button', { name: '한' }).click();
  await expect(page.getByRole('button', { name: '보내기' })).toBeVisible();
  await expect(page.getByRole('log').locator('.bub')).toHaveText(lines);
  await fits(page, 'teacher chat (ko)');
  await page.getByRole('group', { name: '화면 언어' }).getByRole('button', { name: 'EN' }).click();
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await expect(page.getByRole('log').locator('.bub')).toHaveText(lines);

  // dark mode flips data-theme
  const html = page.locator('html');
  const dark = (await html.getAttribute('data-theme')) === 'dark' || await page.evaluate(() => !document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  await page.getByRole('banner').getByRole('button', { name: dark ? 'Light mode' : 'Dark mode' }).click();
  await expect(html).toHaveAttribute('data-theme', dark ? 'light' : 'dark');
  await fits(page, 'teacher chat (theme flipped)');

  await page.getByRole('button', { name: 'Chat tools' }).click();
  await page.getByRole('menuitem', { name: 'End session' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeDisabled();
  await page.goto('/practice/history');
  await expect(page.getByRole('table')).toContainText('가브리엘');
  await fits(page, 'history');
  expect(await page.locator('table.tbl').evaluate(t => getComputedStyle(t).minWidth)).not.toBe('860px');
});

// #146: a 48-char unbroken scenario name and two 40-char unbroken group names, saved for real, render inside the teacher's
// pick card, the chat header column (clear of the ⋯ button) and modal titles, with no document scroll on the pick and chat screens.
test('B-4 · #146: saved long unbroken scenario and group names stay inside the pick card, chat header and modal titles', async ({ page }) => {
  test.slow();
  const LONG = 'Supercalifragilisticexpialidocious_scenario_name', G40 = 'Supercalifragilisticexpialidocious_group', W40 = 'W'.repeat(40);
  const TEACHER = 'longname146';
  await install(page);
  await emptySlots(page, 'gabriel');
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');

  // Gabriel renamed in the wizard and published again
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: 'Edit' }).click();
  await page.locator('#f-name').fill(LONG);
  await page.locator('.steps button').nth(5).click();
  for (const check of await page.locator('fieldset.checks input[type="checkbox"]').all()) await check.check();
  await page.locator('.steps button').nth(6).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('.notice.warn figure')).not.toHaveCount(0);   // stopped once for the new brief pictures (#211)
  await page.locator('.steps button').nth(6).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await expect(page.getByRole('heading', { name: LONG })).toBeVisible();

  // a teacher given that scenario by two 40-char unbroken groups
  await page.goto('/admin/users');
  await page.getByRole('button', { name: '＋ Add user' }).click();
  const add = page.getByRole('dialog', { name: 'Add user' });
  await add.getByLabel('Nickname').fill(TEACHER);
  await add.getByLabel('Password', { exact: true }).fill(PW);
  await add.getByLabel('Confirm password').fill(PW);
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add).toBeHidden();
  await page.goto('/admin/groups');
  for (const group of [G40, W40]) await saveGroup(page, group, [TEACHER, LONG]);

  const modal = async (where: string, name: string) => {
    await expect(page.locator('dialog[open].modal h3')).toBeVisible();
    const m = await modalTitle(page);
    expect(m.title.text, `${where}: title text`).toContain(name);
    inside(m.title, m.box, `${where}: title`);
    expect.soft(m.sw, `${where}: modal scrollWidth vs clientWidth`).toBeLessThanOrEqual(m.cw);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open].modal')).toHaveCount(0);
  };
  for (const group of [G40, W40]) {
    await page.locator('.card').filter({ hasText: group }).getByRole('button', { name: 'Edit' }).click();
    await modal(`group edit ${group.slice(0, 6)}…`, group);
  }
  await page.goto('/admin/scenarios');
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: LONG }) }).getByRole('button', { name: 'View prompt' }).click();
  await modal('prompt view', LONG);

  await page.goto('/');
  await page.getByLabel('Nickname').fill(TEACHER);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/practice');
  await expect(page.locator('.pick button')).toHaveCount(1);
  const pick = await pickCard(page);
  expect(pick.name.text, 'pick card: name text').toBe(LONG);
  inside(pick.name, pick.card, 'pick card: name');
  for (const group of [G40, W40]) expect(pick.pills.some(p => p.text.includes(group)), `pick card: tag with ${group.slice(0, 6)}…`).toBe(true);
  for (const p of pick.pills) {
    expect.soft(p.box.left, `pick card: tag "${p.text.slice(0, 20)}…" left edge`).toBeGreaterThanOrEqual(pick.card.left - TOL);
    expect.soft(p.box.right, `pick card: tag "${p.text.slice(0, 20)}…" right edge`).toBeLessThanOrEqual(pick.card.right + TOL);
  }
  await docFits(page, 'pick card');

  await page.locator('.pick button').first().click();
  await expect(page.getByRole('log').locator('.msg.student').first()).toContainText(GREET);
  const head = await chatHead(page);
  expect(head.name.text, 'teacher chat: name text').toBe(LONG);
  inside(head.name, head.col, 'teacher chat: name in its column');
  expect.soft(apart(head.col, head.tools), 'teacher chat: column clear of the ⋯ button').toBe(true);
  for (const r of head.name.rects) expect.soft(apart(r, head.tools), 'teacher chat: name clear of the ⋯ button').toBe(true);
  expect.soft(head.name.lines, 'teacher chat: name lines').toBeGreaterThanOrEqual(2);
  await docFits(page, 'teacher chat');
});

// #167: at 400px the typing bubble and the "preparing the report" line fit without horizontal scroll, read in light and dark
// (dots and line text on --fg-2), and the dots stop under prefers-reduced-motion. The mock answers within microtasks, so the
// test holds async-generator steps (the mock turn stream included) until it lets go: every step, or only a step that yields a
// given event type (to stop between the trigger and the mentor line). Test-only, in the page.
declare global { interface Window { __hold167?: { gate: Promise<void>; type?: string } | null; __let167?: () => void } }

/** Contrast ratio (WCAG) of an element's colour property against the background of `bgOf`. */
const contrast = (page: Page, sel: string, prop: 'color' | 'background-color', bgOf: string) => page.evaluate(([sel, prop, bgOf]) => {
  const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const lum = (c: string) => {
    const [r, g, b] = rgb(c).map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const fg = getComputedStyle(document.querySelector(sel)!).getPropertyValue(prop), bg = getComputedStyle(document.querySelector(bgOf)!).backgroundColor;
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}, [sel, prop, bgOf] as const);

test('#167: typing bubble and report line at 400px, light and dark, reduced motion', async ({ page }) => {
  await page.addInitScript(() => {
    const proto = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})())) as AsyncGenerator;
    const next = proto.next;
    proto.next = async function (this: AsyncGenerator, ...a: [] | [unknown]) {
      while (window.__hold167 && !window.__hold167.type) await window.__hold167.gate;
      const r = await next.apply(this, a);
      while (window.__hold167?.type && (r.value as { type?: string } | undefined)?.type === window.__hold167.type) await window.__hold167.gate;
      return r;
    };
  });
  const hold = (type?: string) => page.evaluate(type => { let go!: () => void; window.__hold167 = { gate: new Promise(r => { go = r; }), type }; window.__let167 = go; }, type);
  const release = () => page.evaluate(() => { const go = window.__let167; window.__hold167 = null; go?.(); });

  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '가브리엘' }) }).getByRole('button', { name: 'Test chat' }).click();
  const log = page.getByRole('log');
  await expect(log.locator('.msg.student').first()).toContainText(GREET);

  await hold();
  await page.getByRole('button', { name: '안녕, 네 이름이 뭐야?' }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  const typing = log.locator('.msg.student').last();
  await expect(typing.locator('.dots')).toBeVisible();
  await expect(typing.locator('.dots')).toHaveAttribute('aria-hidden', 'true');
  await expect(typing.locator('.nm')).toHaveText('🧑 가브리엘');
  await expect(typing.locator('.sr')).toHaveText('Typing…');
  await fits(page, 'chat, typing bubble');
  const html = page.locator('html');
  /** The theme button names the theme it switches to; with no data-theme yet the page follows the OS, so it can take two clicks. */
  const setTheme = async (theme: 'light' | 'dark') => {
    for (let i = 0; i < 2 && (await html.getAttribute('data-theme')) !== theme; i++) await page.getByRole('banner').getByRole('button', { name: /^(Dark|Light) mode$/ }).click();
    await expect(html).toHaveAttribute('data-theme', theme);
  };
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(theme);
    // dot and background from the same waiting row (R1 F2)
    expect(await contrast(page, '.log .msg.student:has(.dots) .dots i', 'background-color', '.log .msg.student:has(.dots) .bub'), `${theme}: dots vs student bubble`).toBeGreaterThanOrEqual(3);
    await fits(page, `chat, typing bubble (${theme})`);
  }
  const dot = typing.locator('.dots i').first();
  await expect(dot).toHaveCSS('animation-name', 'dot-bounce');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(dot).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await release();
  await expect(log.locator('.dots')).toHaveCount(0);
  await expect(log.locator('.msg.student')).toHaveCount(2);

  // help turn held between the trigger and the mentor line: the mentor seat waits, readable in both themes
  await hold('mentor');
  await page.getByRole('button', { name: '도와줘' }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  const mentorWait = log.locator('.msg.mentor:has(.dots)');
  await expect(mentorWait).toHaveCount(1);
  await expect(mentorWait.locator('.sr')).toHaveText('Typing…');
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(theme);
    expect(await contrast(page, '.log .msg.mentor:has(.dots) .dots i', 'background-color', '.log .msg.mentor:has(.dots) .bub'), `${theme}: dots vs mentor bubble`).toBeGreaterThanOrEqual(3);
    await fits(page, `chat, mentor typing bubble (${theme})`);
  }
  await release();
  await expect(log.locator('.dots')).toHaveCount(0);

  await hold();
  await page.getByRole('button', { name: 'Chat tools' }).click();
  await page.getByRole('menuitem', { name: 'End session' }).click();
  const wait = log.locator('.sys.wait');
  await expect(wait).toHaveText('Preparing the session report…');
  await expect(wait.locator('.dots')).toHaveAttribute('aria-hidden', 'true');
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(theme);
    expect(await contrast(page, '.log .sys.wait', 'color', '.log .sys.wait'), `${theme}: report line text`).toBeGreaterThanOrEqual(4.5);
    await fits(page, `chat, report line (${theme})`);
  }
  await release();
  await expect(log.getByRole('region', { name: 'Session analysis · question types' })).toBeVisible();
  await expect(wait).toHaveCount(0);
});

test.describe('1280px', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  // #33: the no-wrap/shrink rules leave the desktop bar as it was: one line, nothing cut, 14px gaps,
  // the brand at the left padding and the theme button at the right one.
  test('desktop top bar layout is unchanged', async ({ page }) => {
    await page.goto('/admin');
    await page.getByLabel('Admin ID').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
    await page.getByRole('button', { name: 'Sign in as admin' }).click();
    await expect(page).toHaveURL('/admin/scenarios');
    await fits1280(page);
    await page.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: '한' }).click();
    await fits1280(page);
  });
});

async function fits1280(page: Page) {
  await expect(page.locator('.brand .sub')).toBeVisible();
  await brandIntact(page, true);
  await expect(page.locator('.top .acct-name')).toBeVisible();
  // as in fits(): the bar can re-render before the measurement (an empty `.acct` is display:none, a 0×0 box at the
  // corner), so measure again until every bar item has a box; the assertions below run once, on that measurement
  const measure = () => page.evaluate(() => {
    const top = document.querySelector('.top'), inner = document.querySelector('.top .in');
    if (!top || !inner) return null;
    const box = inner.getBoundingClientRect(), kids = [...inner.children].map(e => e.getBoundingClientRect());
    if (!kids.length || kids.some(r => r.width === 0)) return null;
    return {
      lefts: kids.map(r => Math.round(r.left - box.left)), rights: kids.map(r => Math.round(box.right - r.right)),
      gaps: kids.slice(1, -1).map((r, i) => Math.round(kids[i + 2].left - r.right)),
      mids: kids.map(r => r.top + r.height / 2),
      cut: [...document.querySelectorAll('.brand b, .acct-name span')].some(e => e.scrollWidth > e.clientWidth),
      height: top.getBoundingClientRect().height,
      small: [...top.querySelectorAll('button, a')].map(e => e.getBoundingClientRect()).filter(r => r.width < 24 || r.height < 24).map(r => `${r.width}×${r.height}`),
    };
  });
  let m = null as Awaited<ReturnType<typeof measure>>;
  await expect.poll(async () => (m = await measure()) !== null, { message: '1280: every top-bar item has a box' }).toBe(true);
  if (!m) throw new Error('1280: no measurement');
  expect(m.lefts[0]).toBe(16);
  expect(m.rights.at(-1)).toBe(16);
  expect(m.gaps).toEqual([14, 14]);
  expect(Math.max(...m.mids) - Math.min(...m.mids)).toBeLessThan(1);
  expect(m.cut).toBe(false);
  // #130: the same bar height and control size as fits() at every width
  expect(m.height, '1280: top bar height').toBe(61);
  expect(m.small, '1280: top-bar controls under 24×24').toEqual([]);
}
