// @vitest-environment jsdom
// #213: the wizard's list of brief materials of one edition: add, edit in place, preview, delete, and the reasons a save was refused.
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { BriefMaterial } from '@remath/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MaterialError } from '../briefMaterialErrors.ts';
import { LangProvider } from '../i18n/index.tsx';
import { BriefMaterialsField } from './BriefMaterialsField.tsx';

const picture = (n: number): Extract<BriefMaterial, { kind: 'image' }> => ({ kind: 'image', section: 'problem', url: `https://pictures.example/${n}.png`, text: `Picture ${n}` });
const err = (index: number | null, reason: MaterialError['reason']): MaterialError => ({ lang: 'en', index, reason });

/** The wizard's part: it owns the list and the errors of the last save. */
function mount(start: BriefMaterial[] = [], startErrors: MaterialError[] = []) {
  const now = { items: start };
  function Harness() {
    const [items, setItems] = useState(start), [errors, setErrors] = useState(startErrors);
    return <LangProvider><BriefMaterialsField items={items} errors={errors} onChange={x => { now.items = x; setItems(x); }} onErrors={setErrors} files={[]} onFiles={() => {}} onFile={() => {}} loadFile={() => Promise.reject(new Error('no file here'))} /></LangProvider>;
  }
  render(<Harness />);
  return now;
}
const row = (n: number) => within(screen.getByRole('group', { name: `Material ${n}` }));
const rows = () => screen.queryAllByRole('group', { name: /^Material \d$/ });
const pick = (n: number, label: string, value: string) => fireEvent.change(row(n).getByLabelText(label), { target: { value } });
const address = (n: number, value: string) => { pick(n, 'Address (https)', value); };
const leave = (n: number) => fireEvent.blur(row(n).getByLabelText('Address (https)'));
const add = () => screen.getByRole('button', { name: 'Add material' }) as HTMLButtonElement;
const del = (n: number) => fireEvent.click(screen.getByRole('button', { name: `Delete · Material ${n}` }));
const BAD = /^Only a valid address that starts with https:\/\/ can be used\./;
const EMPTY = 'Enter an address and leave the field to see the preview.';

beforeEach(() => { localStorage.clear(); localStorage.setItem('remath.ui.lang', 'en'); });
afterEach(cleanup);

describe('adding and editing', () => {
  it('a picture and a video, each with its section', () => {
    const now = mount();
    expect(rows()).toHaveLength(0);
    fireEvent.click(add());
    expect(now.items).toEqual([{ kind: 'image', section: 'situation', url: '', text: '' }]);
    expect([...row(1).getByLabelText('Section').querySelectorAll('option')].map(o => o.textContent)).toEqual(['Teaching situation', 'Math problem', 'Student’s solution']);
    pick(1, 'Section', 'solution'); address(1, 'https://pictures.example/a.png'); pick(1, 'Description', 'Two bars');
    fireEvent.click(add());
    pick(2, 'Type', 'video'); pick(2, 'Section', 'problem'); address(2, 'https://youtu.be/dQw4w9WgXcQ');
    expect(now.items).toEqual([{ kind: 'image', section: 'solution', url: 'https://pictures.example/a.png', text: 'Two bars' }, { kind: 'video', section: 'problem', url: 'https://youtu.be/dQw4w9WgXcQ', text: '' }]);
    expect(row(1).getByText(/^The picture's alternative text\. Required\./)).toBeTruthy();
    expect(row(2).getByText(/^Used as the name of the video frame/)).toBeTruthy();
  });

  it('five is the limit: the count says 5 of 5 and Add is off until one is deleted', () => {
    mount([1, 2, 3, 4].map(picture));
    expect(screen.getByRole('group', { name: /Brief materials/ }).textContent).toContain('4 of 5');
    fireEvent.click(add());
    expect(screen.getByRole('group', { name: /Brief materials/ }).textContent).toContain('5 of 5');
    expect(add().disabled).toBe(true);
    expect(screen.getByText('Each language edition can hold up to 5 materials.')).toBeTruthy();
    del(5);
    expect(add().disabled).toBe(false);
    expect(screen.queryByText('Each language edition can hold up to 5 materials.')).toBeNull();
  });

  it('Delete takes out that row only; the others keep their preview', () => {
    const now = mount([1, 2, 3].map(picture));
    del(2);
    expect(now.items).toEqual([picture(1), picture(3)]);
    expect(screen.getAllByRole('img').map(i => i.getAttribute('src'))).toEqual([picture(1).url, picture(3).url]);
  });
});

describe('preview', () => {
  it('follows the address only when the field is left, so nothing is requested while typing', () => {
    mount();
    fireEvent.click(add());
    expect(row(1).getByText(EMPTY)).toBeTruthy();
    pick(1, 'Description', 'Two bars');
    for (const part of ['https://p', 'https://pictures.example/a', 'https://pictures.example/a.png']) { address(1, part); expect(row(1).queryByRole('img')).toBeNull(); }
    leave(1);
    const img = row(1).getByRole('img', { name: 'Two bars' });
    expect([img.getAttribute('src'), img.getAttribute('referrerpolicy')]).toEqual(['https://pictures.example/a.png', 'no-referrer']);
    address(1, 'https://pictures.example/b.png');
    expect(row(1).getByRole('img').getAttribute('src')).toBe('https://pictures.example/a.png');
    leave(1);
    expect(row(1).getByRole('img').getAttribute('src')).toBe('https://pictures.example/b.png');
  });

  it('a shown video keeps its frame while another address is typed, also through text that is no address; leaving the field decides', () => {
    mount([{ kind: 'video', section: 'problem', url: 'https://vimeo.com/76979871', text: 'Lesson' }]);
    const frame = row(1).getByTitle('Lesson');
    for (const part of ['', 'h', 'https://you', 'http://vimeo.com/1', 'https://youtu.be/dQw4w9WgXcQ']) { address(1, part); expect(row(1).getByTitle('Lesson')).toBe(frame); }
    expect(row(1).queryByText(BAD)).toBeNull();
    leave(1);
    expect(row(1).getByTitle('Lesson').getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    address(1, 'h'); leave(1);
    expect(row(1).getByText(BAD)).toBeTruthy();
    expect(row(1).queryByTitle('Lesson')).toBeNull();
  });

  it('a loaded item is shown at once; a video plays in the panel\'s frame; another video address says it becomes a link', () => {
    mount([picture(1), { kind: 'video', section: 'problem', url: 'https://vimeo.com/76979871', text: 'Lesson' }, { kind: 'video', section: 'problem', url: 'https://school.example/v', text: '' }]);
    expect(row(1).getByRole('img', { name: 'Picture 1' })).toBeTruthy();
    expect(row(2).getByTitle('Lesson').getAttribute('src')).toBe('https://player.vimeo.com/video/76979871?dnt=1');
    expect(row(3).getByRole('link', { name: 'Brief video (opens in a new tab)' }).getAttribute('href')).toBe('https://school.example/v');
    const note = 'This is not a YouTube or Vimeo video address, so it is shown as a link that opens in a new tab.';
    expect([1, 2, 3].map(n => row(n).queryByText(note) !== null)).toEqual([false, false, true]);
  });

  it.each(['http://pictures.example/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'two bars'])('%s: the reason is shown in place of the preview', bad => {
    mount([picture(1)]);
    address(1, bad); leave(1);
    expect(row(1).getByText(BAD)).toBeTruthy();
    expect(document.querySelector('img, iframe, a')).toBeNull();
    address(1, ' https://pictures.example/b.png '); leave(1);   // the save drops the spaces around an address, so the preview does too
    expect(row(1).queryByText(BAD)).toBeNull();
    expect(row(1).getByRole('img').getAttribute('src')).toBe('https://pictures.example/b.png');
  });
});

describe('the reasons a save was refused', () => {
  const alerts = () => screen.queryAllByRole('alert').map(a => [a.closest('[role="group"]')?.querySelector('b')?.textContent ?? null, a.textContent]);
  it('each is under its own row, the one about the list under the list', () => {
    mount([1, 2].map(picture), [err(1, 'address_long'), err(1, 'text_long'), err(null, 'too_many'), err(0, 'text_required')]);
    expect(alerts()).toEqual([['Material 1', 'A picture needs a description (alternative text).'], ['Material 2', 'The address is longer than 2048 characters.'],
      ['Material 2', 'The description is longer than 300 characters.'], [null, 'At most 5 materials are allowed.']]);
  });
  it('a refused address is explained once, not again in place of the preview', () => {
    mount([{ ...picture(1), url: 'http://pictures.example/1.png' }], [err(0, 'address')]);
    expect(row(1).getAllByText(BAD)).toHaveLength(1);
    address(1, 'https://pictures.example/1.png'); leave(1);
    expect(row(1).getByRole('img', { name: 'Picture 1' })).toBeTruthy();
  });
  it('a reason goes with its row when a row is deleted, and does not land on a new one', () => {
    mount([1, 2, 3].map(picture), [err(0, 'text_required'), err(2, 'address')]);
    del(1);
    expect(alerts().map(([head]) => head)).toEqual(['Material 2']);
    del(2);
    expect(alerts()).toEqual([]);
    fireEvent.click(add());
    expect(alerts()).toEqual([]);
  });
});

it('Korean wording', () => {
  localStorage.setItem('remath.ui.lang', 'ko');
  mount([picture(1)], [err(0, 'address'), err(null, 'too_many')]);
  expect(screen.getByRole('group', { name: /^안내 자료 \(그림·영상 링크\)/ }).textContent).toContain('1/5개');
  expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual([
    'https://로 시작하는 올바른 주소만 쓸 수 있습니다. http, javascript, data 주소와 공백, 역슬래시, 계정 정보(@)가 든 주소는 쓸 수 없습니다.', '자료는 5개까지 넣을 수 있습니다.']);
  for (const label of ['종류', '붙일 구역', '주소 (https)', '설명 글']) expect(screen.getByLabelText(label)).toBeTruthy();
});
