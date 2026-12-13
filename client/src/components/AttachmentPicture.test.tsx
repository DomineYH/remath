// @vitest-environment jsdom
// #215: an uploaded picture is fetched through the API client and drawn from an object address, which this component owns and gives back.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LangProvider } from '../i18n/index.tsx';
import { AttachmentPicture } from './AttachmentPicture.tsx';

const FAILED = 'The picture could not be loaded.';
let live: string[];
beforeEach(() => {
  let n = 0;
  live = [];
  URL.createObjectURL = vi.fn(() => { const url = `blob:test/${++n}`; live.push(url); return url; });
  URL.revokeObjectURL = vi.fn(url => { live = live.filter(x => x !== url); });
  localStorage.clear();
});
afterEach(cleanup);

/** Loads that the test answers by hand. */
function loads() {
  const asked: { file: string; ok: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const load = vi.fn((file: string) => new Promise<Blob>((ok, ko) => { asked.push({ file, ok: () => act(async () => ok(new Blob([file]))), fail: () => act(async () => ko(new Error('404'))) }); }));
  return { asked, load };
}
const ui = (file: string, load: (id: string) => Promise<Blob>, alt = 'Two bars') => <LangProvider><AttachmentPicture file={file} alt={alt} load={load} /></LangProvider>;
const src = () => document.querySelector('img')?.getAttribute('src');

it('draws the loaded file with its text, and gives the address back on unmount', async () => {
  const { asked, load } = loads(), { unmount } = render(ui('a.png', load));
  expect(src()).toBeUndefined();
  await asked[0].ok();
  expect(screen.getByRole('img', { name: 'Two bars' }).getAttribute('src')).toBe('blob:test/1');
  unmount();
  expect(live).toEqual([]);
});

it('another file takes the place of the first: the first address is given back, and a late answer about the first is ignored', async () => {
  const { asked, load } = loads(), { rerender } = render(ui('a.png', load));
  await asked[0].ok();
  rerender(ui('b.png', load));
  expect([src(), live]).toEqual([undefined, []]);
  rerender(ui('c.png', load));
  await asked[2].ok();
  await asked[1].ok();
  expect([src(), live]).toEqual(['blob:test/2', ['blob:test/2']]);
});

it('another text does not load the file again', async () => {
  const { asked, load } = loads(), { rerender } = render(ui('a.png', load));
  await asked[0].ok();
  rerender(ui('a.png', load, 'Three bars'));
  expect(screen.getByRole('img', { name: 'Three bars' })).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

it.each(['a refused load', 'a file the browser cannot draw'])('%s shows the text and says so, with no link and no broken picture', async how => {
  const { asked, load } = loads();
  render(ui('a.png', load));
  if (how === 'a refused load') await asked[0].fail();
  else { await asked[0].ok(); fireEvent.error(screen.getByRole('img')); }
  expect([screen.getByText('Two bars'), screen.getByText(FAILED)]).toHaveLength(2);
  expect(document.querySelector('img, a')).toBeNull();
});

it('an answer after unmount makes no address', async () => {
  const { asked, load } = loads(), error = vi.spyOn(console, 'error').mockImplementation(() => {});
  render(ui('a.png', load)).unmount();
  await asked[0].ok();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});
