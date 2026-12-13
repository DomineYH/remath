// #146: measure whether text stays inside its box (pick card, chat header column, modal), switch the UI language (#209), and empty a sample's brief pictures (#214), shared by e2e specs.
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

/** sub-pixel tolerance for text and box edges */
export const TOL = 0.5;

export type Box = { left: number; right: number; top: number; bottom: number };
/** An element's text as measured, with the boxes of its line fragments. */
export type Glyphs = { text: string; lines: number; rects: Box[] };

declare global {
  interface Window { t146text(e: Element): Glyphs; t146content(e: Element): Box; t146settle(): Promise<void> }
}

/** Browser-side helpers, installed before the first navigation: an element's text with its line boxes, an element's
 *  content box, and a settle step (layout, then the fonts that layout asked for). */
export async function install(page: Page) {
  await page.addInitScript(() => {
    const box = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    Object.assign(window, {
      t146text(e: Element) {
        const range = document.createRange();
        range.selectNodeContents(e);
        const rects = [...range.getClientRects()].filter(r => r.width > 0).map(box);
        return { text: e.textContent ?? '', lines: new Set(rects.map(r => Math.round(r.top))).size, rects };
      },
      t146content(e: Element) {
        const r = e.getBoundingClientRect(), cs = getComputedStyle(e), px = (v: string) => parseFloat(v);
        return { left: r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft), right: r.right - px(cs.borderRightWidth) - px(cs.paddingRight), top: r.top, bottom: r.bottom };
      },
      async t146settle() {
        void document.body.offsetWidth;
        await document.fonts.ready;
      },
    });
  });
}

/** Switch the UI language, judged by the rendered language buttons: `<html lang>` is always `en` until the app renders. */
export async function setLang(page: Page, to: 'en' | 'ko') {
  const button = page.getByRole('group', { name: /^(Interface language|화면 언어)$/ }).getByRole('button', { name: to === 'en' ? 'EN' : '한' });
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
  await expect(page.getByRole('group', { name: to === 'en' ? 'Interface language' : '화면 언어' })).toBeVisible();
}

/** Every glyph box of `text` lies inside `box` (with sub-pixel tolerance). */
export function inside(text: Glyphs, box: Box, where: string) {
  expect.soft(text.rects.length, `${where}: text has boxes`).toBeGreaterThan(0);
  expect.soft(Math.min(...text.rects.map(r => r.left)), `${where}: left edge`).toBeGreaterThanOrEqual(box.left - TOL);
  expect.soft(Math.max(...text.rects.map(r => r.right)), `${where}: right edge`).toBeLessThanOrEqual(box.right + TOL);
}

export function apart(a: Box, b: Box) {
  return a.right <= b.left + TOL || b.right <= a.left + TOL || a.bottom <= b.top + TOL || b.bottom <= a.top + TOL;
}

export async function docFits(page: Page, where: string) {
  const d = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect.soft(d.sw, `${where}: document scrollWidth vs clientWidth`).toBeLessThanOrEqual(d.cw);
}

/** The first practice-home pick card: its content box, name, grade line, description and tags. */
export const pickCard = (page: Page) => page.evaluate(async () => {
  await window.t146settle();
  const card = document.querySelector('.pick button')!, [grade, desc] = card.querySelectorAll(':scope > small');
  return {
    card: window.t146content(card),
    name: window.t146text(card.querySelector(':scope > b')!), grade: window.t146text(grade), desc: window.t146text(desc),
    pills: [...card.querySelectorAll('.tags .pill')].map(p => ({ text: p.textContent ?? '', box: (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(p.getBoundingClientRect()) })),
  };
});

/** The chat header: its text column, the visible tools (`.tools` or the ⋯ `.more`), the avatar, name, description, chat box scroll. */
export const chatHead = (page: Page) => page.evaluate(async () => {
  await window.t146settle();
  const h = document.querySelector('.chat-h')!, col = h.querySelector(':scope > div:nth-child(2)')!, chat = document.querySelector('.chat')!;
  const tools = [...h.querySelectorAll(':scope > .tools, :scope > .more')].find(e => getComputedStyle(e).display !== 'none')!;
  const r = (e: Element) => (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(e.getBoundingClientRect());
  return {
    col: r(col), tools: r(tools), av: r(h.querySelector(':scope > .av')!),
    name: window.t146text(col.querySelector('b')!), desc: window.t146text(col.querySelector('small')!),
    chat: { sw: chat.scrollWidth, cw: chat.clientWidth },
  };
});

/** The open modal's title, its content box and its own scroll. */
export const modalTitle = (page: Page) => page.evaluate(async () => {
  await window.t146settle();
  const d = document.querySelector('dialog[open].modal')!;
  return { title: window.t146text(d.querySelector('h3')!), box: window.t146content(d), sw: d.scrollWidth, cw: d.clientWidth };
});

/** The app loads the sample without its own brief pictures (#214) in these editions, so those slots are empty. Call it before the first navigation. */
export const emptySlots = (page: Page, slug: string, langs: ('ko' | 'en')[] = ['ko', 'en']) => page.route(`**/seed/scenarios/${slug}.json*`, route => {
  const sample = JSON.parse(readFileSync(new URL(`../db/seed/scenarios/${slug}.json`, import.meta.url), 'utf8'));
  for (const lang of langs) Object.assign(sample.translations[lang], { problem_drawing: null, solution_drawing: null });
  return route.fulfill({ contentType: 'text/javascript', body: `export default ${JSON.stringify(sample)}` });
});
