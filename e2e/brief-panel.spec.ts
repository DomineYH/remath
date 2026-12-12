// #203: beside the teacher chat (≥901px) the scenario brief panel collapses sideways to a 44px handle and the conversation fills the freed width.
// ≤900px and the admin test chat keep the panel above the chat with the vertical collapse (#110).
import { expect, test, type Page } from '@playwright/test';

const PW = 'abcd1234';
const LABEL = { ko: { show: '시나리오 안내 펼치기', hide: '시나리오 안내 접기' }, en: { show: 'Show scenario brief', hide: 'Hide scenario brief' } };
type Lang = keyof typeof LABEL;

const brief = (page: Page) => page.locator('details.brief');
const handle = (page: Page) => page.locator('details.brief > summary');

async function adminLogin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Admin ID').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('E2eAdmin123');
  await page.getByRole('button', { name: 'Sign in as admin' }).click();
  await expect(page).toHaveURL('/admin/scenarios');
}

/** New account → a group with 가브리엘 → the teacher chat, brief open. */
async function teacherChat(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByLabel('Nickname').fill('Haneul');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByLabel('Confirm password').fill(PW);
  await page.getByRole('button', { name: 'Create account and start' }).click();
  await expect(page).toHaveURL('/practice');
  await adminLogin(page);
  await page.goto('/admin/groups');
  await page.getByRole('button', { name: '＋ New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Group name').fill('A반');
  for (const name of ['Haneul', '🧑 가브리엘']) await dialog.getByRole('checkbox', { name }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/practice');
  await page.locator('.pick button').filter({ hasText: '가브리엘' }).click();
  await expect(page.getByRole('log').locator('.msg.student').first()).toBeVisible();
  await expect(brief(page)).toHaveAttribute('open');
}

const setLang = (page: Page, lang: Lang) => page.locator('.ui-seg').getByRole('button', { name: lang === 'ko' ? '한' : 'EN' }).click();

/** Clicks the handle and waits until the panel and the conversation have stopped moving. */
async function toggle(page: Page) {
  const was = await brief(page).evaluate((d: HTMLDetailsElement) => d.open);
  await handle(page).click();
  await expect(brief(page)).toHaveJSProperty('open', !was);
  await settled(page);
}
const settled = (page: Page) => page.evaluate(async () => {
  await new Promise(requestAnimationFrame);
  await Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
});

const layout = (page: Page) => page.evaluate(() => {
  const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
  const panel = box('details.brief'), sum = box('details.brief > summary'), chat = box('.chat'), compose = box('.compose');
  return {
    panel: panel.width, gap: chat.left - panel.right, chat: chat.width, sameTop: panel.top === chat.top, panelAbove: panel.bottom <= chat.top,
    handle: { w: sum.width, h: sum.height }, panelHeight: panel.height, title: box('.chat-h > div:nth-child(2)').width,
    composeInside: compose.left >= chat.left && compose.right <= chat.right && compose.bottom <= chat.bottom,
    sideScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
});

test('1280px and 901px: the panel collapses to the same 44px handle in ko and en, and the conversation takes the rest', async ({ page }) => {
  await teacherChat(page);
  for (const { width, open, closed } of [{ width: 1280, open: 828, closed: 1084 }, { width: 901, open: 549, closed: 805 }]) {
    await page.setViewportSize({ width, height: 800 });
    for (const lang of ['ko', 'en'] as const) {
      const at = `${width}px ${lang}`;
      await setLang(page, lang);
      await settled(page);
      const before = await layout(page);
      expect.soft(before, `${at} open`).toMatchObject({ panel: 300, gap: 20, chat: open, sameTop: true, composeInside: true, sideScroll: false });
      await toggle(page);
      const after = await layout(page);
      expect.soft(after, `${at} closed`).toMatchObject({ panel: 44, gap: 20, chat: closed, sameTop: true, composeInside: true, sideScroll: false });
      for (const [state, m] of [['open', before], ['closed', after]] as const) {
        expect.soft(m.handle.w, `${at} ${state} handle width`).toBeGreaterThanOrEqual(44);
        expect.soft(m.handle.h, `${at} ${state} handle height`).toBeGreaterThanOrEqual(44);
        expect.soft(m.title, `${at} ${state} chat title width`).toBeGreaterThanOrEqual(150);
      }
      await toggle(page);
      expect.soft(await layout(page), `${at} open again`).toMatchObject({ panel: 300, gap: 20, chat: open });
    }
  }
});

test('the arrow is whole inside the handle and points right when closed, left when open', async ({ page }) => {
  await teacherChat(page);
  const arrow = () => page.evaluate(() => {
    const svg = document.querySelector<SVGSVGElement>('details.brief > summary svg'), sum = document.querySelector('details.brief > summary')!.getBoundingClientRect();
    if (!svg) return null;
    const line = svg.querySelector('path')!, m = line.getScreenCTM()!;
    const x = (at: number) => line.getPointAtLength(at).matrixTransform(m).x;
    const b = svg.getBoundingClientRect();
    const end = x(0), tip = x(line.getTotalLength() / 2);
    return { points: tip > end ? 'right' : 'left', shown: b.width > 0, inside: b.left >= sum.left && b.right <= sum.left + 44 && b.top >= sum.top && b.bottom <= sum.bottom };
  });
  for (const width of [1280, 901]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await arrow(), `${width}px open`).toEqual({ points: 'left', shown: true, inside: true });
    await toggle(page);
    expect(await arrow(), `${width}px closed`).toEqual({ points: 'right', shown: true, inside: true });
    await toggle(page);
  }
});

test('the control keeps its exact name and expanded state, works with Enter and Space, keeps focus, and the state survives a reload', async ({ page }) => {
  await teacherChat(page);
  const control = async () => {
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    await cdp.detach();
    return nodes.filter(n => n.role?.value === 'DisclosureTriangle').map(n => ({ name: n.name?.value, expanded: n.properties?.find(p => p.name === 'expanded')?.value.value }));
  };
  for (const lang of ['ko', 'en'] as const) {
    await setLang(page, lang);
    await handle(page).focus();
    for (const key of ['Enter', 'Space']) {
      expect(await control(), `${lang} open`).toEqual([{ name: LABEL[lang].hide, expanded: true }]);
      await page.keyboard.press(key);
      await expect(brief(page)).not.toHaveAttribute('open');
      await expect(handle(page)).toBeFocused();
      expect(await control(), `${lang} closed`).toEqual([{ name: LABEL[lang].show, expanded: false }]);
      await page.keyboard.press(key);
      await expect(brief(page)).toHaveAttribute('open');
      await expect(handle(page)).toBeFocused();
    }
  }
  await page.keyboard.press('Enter');
  await expect(brief(page)).not.toHaveAttribute('open');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => ({ inPanel: !!document.activeElement!.closest('details.brief'), inChat: !!document.activeElement!.closest('.chat') }))).toEqual({ inPanel: false, inChat: true });

  await page.reload();
  await expect(brief(page)).not.toHaveAttribute('open');
  expect(await layout(page)).toMatchObject({ panel: 44, chat: 1084 });
  await toggle(page);
  await page.reload();
  await expect(brief(page)).toHaveAttribute('open');
  expect(await layout(page)).toMatchObject({ panel: 300, chat: 828 });
});

const LINES = ['한 친구가 받는 걸 모두 합치면 얼마야?', '그러면 한 사람이 받는 게 전부 얼마인지 하나로 말해 볼래?', '4분의 1 조각을 반으로 자르면 어떻게 될까?', '그 조각을 더 작게 자르면 8분의 1이 몇 개야?', '8분의 1 조각이 다 해서 몇 개야?'];

/** Talks until the log scrolls by a good margin. */
async function talk(page: Page) {
  const students = page.getByRole('log').locator('.msg.student');
  for (const [i, line] of LINES.entries()) {
    await page.getByRole('textbox', { name: 'Message' }).fill(line);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(students).toHaveCount(i + 2);
  }
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeEnabled();
  expect(await page.getByRole('log').evaluate(l => l.scrollHeight - l.clientHeight)).toBeGreaterThan(200);
}
const fromBottom = (page: Page) => page.getByRole('log').evaluate(l => l.scrollHeight - l.scrollTop - l.clientHeight);
/** Scrolls by the wheel, as a teacher does: after a scroll from script the browser keeps the bottom by itself, which would hide a lost bottom. */
async function wheel(page: Page, up: number) {
  const log = page.getByRole('log');
  await log.hover();
  await page.mouse.wheel(0, -400);
  await expect.poll(() => fromBottom(page)).toBeGreaterThan(100);
  await page.mouse.wheel(0, 5000);
  await expect.poll(() => fromBottom(page)).toBeLessThanOrEqual(1);
  if (up) {
    await page.mouse.wheel(0, -up);
    await expect.poll(() => fromBottom(page)).toBeGreaterThanOrEqual(up - 1);
  }
  await settled(page);
}

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`901px, motion ${reducedMotion}: a log at the bottom is still at the bottom after collapsing and expanding`, async ({ page }) => {
    await page.setViewportSize({ width: 901, height: 800 });
    await page.emulateMedia({ reducedMotion });
    await teacherChat(page);
    await talk(page);
    for (const step of ['collapse', 'expand', 'collapse again', 'expand again']) {
      await wheel(page, 0);
      await toggle(page);
      expect.soft(Math.abs(await fromBottom(page)), step).toBeLessThanOrEqual(1);
    }
    // and with no scrolling in between
    for (const step of ['collapse', 'expand']) {
      await toggle(page);
      expect.soft(Math.abs(await fromBottom(page)), `${step}, untouched log`).toBeLessThanOrEqual(1);
    }
  });

  test(`901px, motion ${reducedMotion}: a log that is not at the bottom is not moved to it`, async ({ page }) => {
    await page.setViewportSize({ width: 901, height: 800 });
    await page.emulateMedia({ reducedMotion });
    await teacherChat(page);
    await talk(page);
    await wheel(page, 300);
    for (const step of ['collapse', 'expand']) {
      await toggle(page);
      expect(await fromBottom(page), step).toBeGreaterThan(100);
    }
    await page.getByRole('log').hover();
    await page.mouse.wheel(0, -5000);
    await expect.poll(() => page.getByRole('log').evaluate(l => l.scrollTop)).toBe(0);
    for (const step of ['collapse', 'expand']) {
      await toggle(page);
      expect(await page.getByRole('log').evaluate(l => l.scrollTop), `${step}, log at the top`).toBe(0);
    }
  });
}
