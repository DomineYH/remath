// @vitest-environment jsdom
// #213: brief materials in the wizard: each edition keeps its own list, the save sends exactly what is on the screen, and a refused item is named
// with its edition, number and reason, whether the wizard or the API refused it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import * as S from '@remath/shared';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { ApiError } from '../api/index.ts';
import { LangProvider } from '../i18n/index.tsx';
import { ScenarioWizard } from './ScenarioWizard.tsx';

const api = vi.hoisted(() => ({ getScenario: vi.fn(), createScenario: vi.fn(), updateScenario: vi.fn(), publishScenario: vi.fn(), generateBriefDrawing: vi.fn(), uploadAttachment: vi.fn(), getAttachment: vi.fn() }));
vi.mock('../apis.ts', () => ({ teacherApi: api, adminApi: api }));
vi.mock('../session.tsx', () => ({ useMe: () => ({ nickname: 'admin' }), useHomePath: () => '/admin/scenarios' }));

type Input = z.infer<typeof S.ScenarioInput>;
type Tr = Input['translations']['ko'];
const AT = '2026-12-13T00:00:00.000Z', ID = '00000000-0000-4000-8000-000000000001';
const SEO = S.ScenarioInput.parse({ ...seoyeon, lang: 'en' });
const edit = (p: { ko?: Partial<Tr>; en?: Partial<Tr> }): Input => ({ ...SEO, translations: { ko: { ...SEO.translations.ko, ...p.ko }, en: { ...SEO.translations.en, ...p.en } } });
const lists = (ko: S.BriefMaterial[], en: S.BriefMaterial[]) => edit({ ko: { brief_materials: ko }, en: { brief_materials: en } });
const stored = (b: Input) => ({ ...b, id: ID, slug: 'seoyeon', status: 'draft', created_at: AT, updated_at: AT, groups: [], session_count: 0, teacher_session_count: 0, brief_drawings: [] });
type Picture = Extract<S.BriefMaterial, { kind: 'image' }>;
const image = (name: string, o: Partial<Picture> = {}): Picture => ({ kind: 'image', section: 'problem', url: `https://pictures.example/${name}.png`, text: `Picture ${name}`, ...o });
const BLANK = S.Translation.parse({ misconceptions: SEO.translations.ko.misconceptions.map(() => ({ kw: '', h: '', c: '' })) });

async function mount(scenario: Input, lang: 'ko' | 'en' = 'en') {
  localStorage.setItem('remath.ui.lang', lang);
  api.getScenario.mockResolvedValue(stored(scenario));
  render(<LangProvider><MemoryRouter initialEntries={[`/admin/scenarios/${ID}`]}><Routes><Route path="/admin/scenarios" element={null} /><Route path="/admin/scenarios/:id" element={<ScenarioWizard />} /></Routes></MemoryRouter></LangProvider>);
  await screen.findByRole('navigation', { name: lang === 'en' ? 'Wizard steps' : '위자드 단계' });
}
const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const problemStep = () => click('Problem & solution');
const row = (n: number) => within(screen.getByRole('group', { name: `Material ${n}` }));
const pick = (n: number, label: string, value: string) => { fireEvent.change(row(n).getByLabelText(label), { target: { value } }); fireEvent.blur(row(n).getByLabelText(label)); };
const addresses = () => screen.queryAllByLabelText('Address (https)').map(i => (i as HTMLInputElement).value);
/** The two lists of the n-th save, ko then en. */
const sent = (n = 0) => { const { ko, en } = (api.updateScenario.mock.calls[n][1] as Input).translations; return [ko.brief_materials, en.brief_materials]; };
/** The line under the step, not the ones inside the field. */
const general = () => [...document.querySelectorAll('[role="alert"]')].filter(a => !a.closest('fieldset.field')).map(a => a.textContent);
const inRow = (n: number) => row(n).queryAllByRole('alert').map(a => a.textContent);
const current = () => document.querySelector('[aria-current="step"]')!.getAttribute('aria-label');

beforeEach(() => {
  globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  localStorage.clear();
  api.updateScenario.mockImplementation(async (_id: string, b: Input) => stored(b));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('each edition has its own list (box 1)', () => {
  it('a picture and a video added in English are sent in the English edition only; changed and deleted items are gone', async () => {
    await mount(SEO);
    await problemStep();
    for (let i = 0; i < 3; i++) await click('Add material');
    pick(1, 'Section', 'problem'); pick(1, 'Address (https)', 'https://pictures.example/first.png'); pick(1, 'Description', 'Two bars');
    pick(2, 'Address (https)', 'https://pictures.example/gone.png'); pick(2, 'Description', 'Gone');
    pick(3, 'Type', 'video'); pick(3, 'Address (https)', 'https://youtu.be/dQw4w9WgXcQ');
    expect(row(1).getByRole('img', { name: 'Two bars' }).getAttribute('src')).toBe('https://pictures.example/first.png');
    expect(row(3).getByTitle('Brief video').getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    pick(1, 'Address (https)', ' https://pictures.example/second.png ');
    await click('Delete · Material 2');
    await click('Save draft');
    expect(sent()).toEqual([[], [{ kind: 'image', section: 'problem', url: 'https://pictures.example/second.png', text: 'Two bars' }, { kind: 'video', section: 'situation', url: 'https://youtu.be/dQw4w9WgXcQ', text: '' }]]);
  });

  it('a scenario with items in both editions shows the ones of the edition on the screen and sends both back unchanged', async () => {
    const ko = [image('ko', { section: 'solution' })], en = [image('en'), image('en2')];
    await mount(lists(ko, en));
    await problemStep();
    expect(addresses()).toEqual(en.map(m => m.url));
    await click('한국어');
    expect(addresses()).toEqual(ko.map(m => m.url));
    expect(row(1).getByRole('img', { name: 'Picture ko' })).toBeTruthy();
    await click('English');
    expect(addresses()).toEqual(en.map(m => m.url));
    await click('Save draft');
    expect(sent()).toEqual([ko, en]);
  });

  it('switching to a blank edition copies the text but no material', async () => {
    await mount(edit({ ko: BLANK, en: { brief_materials: [image('en')] } }));
    await problemStep();
    await click('한국어');
    expect((screen.getByLabelText(/^Math problem/) as HTMLTextAreaElement).value).toBe(SEO.translations.en.problem);
    expect(addresses()).toEqual([]);
    await click('Save draft');
    expect(sent()).toEqual([[], [image('en')]]);
  });

  it('an edition that holds only materials counts as written: switching to it copies nothing over it', async () => {
    await mount(edit({ ko: { ...BLANK, brief_materials: [image('ko')] } }));
    await problemStep();
    await click('한국어');
    expect((screen.getByLabelText(/^Math problem/) as HTMLTextAreaElement).value).toBe('');
    expect(addresses()).toEqual([image('ko').url]);
  });

  it('a row left wholly blank is not sent', async () => {
    await mount(lists([], [image('en')]));
    await problemStep();
    await click('Add material');
    pick(2, 'Description', '  ');
    await click('Save draft');
    expect(sent()).toEqual([[], [image('en')]]);
  });
});

describe('a bad item stops the save before any request (box 4)', () => {
  const ADDRESS = { en: 'Only a valid address that starts with https:// can be used. http, javascript and data addresses, and addresses with spaces, backslashes or sign-in details (@), are not accepted.',
    ko: 'https://로 시작하는 올바른 주소만 쓸 수 있습니다. http, javascript, data 주소와 공백, 역슬래시, 계정 정보(@)가 든 주소는 쓸 수 없습니다.' };
  const TEXT = { en: 'A picture needs a description (alternative text).', ko: '그림에는 설명 글(대체 텍스트)을 꼭 적어야 합니다.' };
  it.each([['http address', 'http://pictures.example/a.png', ADDRESS], ['javascript address', 'javascript:alert(1)', ADDRESS], ['data address', 'data:image/png;base64,AAAA', ADDRESS],
    ['plain words', 'two bars', ADDRESS], ['no description', null, TEXT]] as const)('%s: the wizard goes to step 2 and says which edition, which item and why, in both languages', async (_, url, why) => {
    await mount(lists([], [image('a'), image('b')]));
    await problemStep();
    if (url) pick(2, 'Address (https)', url); else pick(2, 'Description', ' ');
    await click('Safety review');
    await click('Save draft');
    expect(api.updateScenario).not.toHaveBeenCalled();
    expect(current()).toBe('Problem & solution');
    expect(general()).toEqual([`English edition, brief material 2: ${why.en}`]);
    expect([inRow(1), inRow(2)]).toEqual([[], [why.en]]);
    cleanup();
    await mount({ ...lists([image('a')], []), lang: 'ko' }, 'ko');
    await click('문제·초기 풀이');
    const ko = within(screen.getByRole('group', { name: '자료 1' }));
    fireEvent.change(ko.getByLabelText(url ? '주소 (https)' : '설명 글'), { target: { value: url ?? ' ' } });
    await click('초안 저장');
    expect(general()).toEqual([`한국어 판 안내 자료 1번: ${why.ko}`]);
    expect(api.updateScenario).not.toHaveBeenCalled();
  });

  it('the number is the one on the screen, also after a blank row that is not sent; a corrected item saves', async () => {
    await mount(lists([], [image('a'), image('b')]));
    await problemStep();
    pick(1, 'Address (https)', ''); pick(1, 'Description', '');
    pick(2, 'Address (https)', 'http://pictures.example/b.png');
    await click('Save draft');
    expect(general()[0]).toMatch(/^English edition, brief material 2: /);
    expect([inRow(1), inRow(2)]).toEqual([[], [ADDRESS.en]]);
    pick(2, 'Address (https)', 'https://pictures.example/b.png');
    await click('Save draft');
    expect(sent()).toEqual([[], [image('b')]]);
    expect(general()).toEqual([]);
  });

  it('the line under the step follows the refused item: its present number after a row above is deleted, gone when it is deleted itself', async () => {
    await mount(lists([], [image('a'), image('b')]));
    await problemStep();
    pick(2, 'Address (https)', 'http://pictures.example/b.png');
    await click('Save draft');
    expect(general()).toEqual([`English edition, brief material 2: ${ADDRESS.en}`]);
    await click('Delete · Material 1');
    expect([general(), inRow(1)]).toEqual([[`English edition, brief material 1: ${ADDRESS.en}`], [ADDRESS.en]]);
    await click('Add material');
    expect(general()).toEqual([`English edition, brief material 1: ${ADDRESS.en}`]);
    await click('Delete · Material 1');
    expect(general()).toEqual([]);
  });

  it('with a refused item in each edition the line goes on to the next one only when the first is deleted', async () => {
    await mount(lists([image('k')], [image('a'), image('b')]));
    await problemStep();
    pick(2, 'Address (https)', 'http://pictures.example/b.png');
    await click('한국어');
    pick(1, 'Address (https)', 'http://pictures.example/k.png');
    await click('English');
    await click('Save draft');
    expect(general()).toEqual([`한국어 edition, brief material 1: ${ADDRESS.en}`]);
    await click('Delete · Material 1');
    expect(general()).toEqual([`한국어 edition, brief material 1: ${ADDRESS.en}`]);
    await click('한국어');
    await click('Delete · Material 1');
    expect(general()).toEqual([`English edition, brief material 1: ${ADDRESS.en}`]);
  });

  it('filling the example takes the refused items away, and the line with them', async () => {
    await mount(lists([], [image('b')]));
    await problemStep();
    pick(1, 'Address (https)', 'http://pictures.example/b.png');
    await click('Save draft');
    expect(general()).toHaveLength(1);
    await click('Fill example (Seoyeon)');
    expect(general()).toEqual([]);
  });

  it('more than five items: the list is named, not an item', async () => {
    await mount(SEO);
    api.updateScenario.mockRejectedValueOnce(new ApiError(400, { error: { code: 'validation_failed', message: 'm', details: [{ code: 'too_big', path: ['translations', 'en', 'brief_materials'], message: 'm' }] } }));
    await click('Save draft');
    expect(general()).toEqual(['English edition, brief materials: At most 5 materials are allowed.']);
    expect(screen.getByRole('group', { name: /^Brief materials/ }).textContent).toContain('At most 5 materials are allowed.');
  });
});

describe('a 400 from the API', () => {
  const refuse = (details: unknown) => api.updateScenario.mockRejectedValueOnce(new ApiError(400, { error: { code: 'validation_failed', message: 'm', details } }));
  it.each([['server', '1'], ['mock', 1]])('%s-shaped details about an item give the same message', async (_, index) => {
    await mount(lists([], [image('a'), image('b')]));
    refuse([{ code: 'custom', path: ['translations', 'en', 'brief_materials', index, 'url'], message: 'm' }]);
    await click('Save draft');
    expect(current()).toBe('Problem & solution');
    expect(general()[0]).toMatch(/^English edition, brief material 2: Only a valid address/);
    expect([inRow(1).length, inRow(2).length]).toEqual([0, 1]);
  });
  it('details about something else give the general line, on the step the admin is on', async () => {
    await mount(SEO);
    refuse([{ code: 'custom', path: ['translations', 'en', 'name'], message: 'm' }]);
    await click('Save draft');
    expect(general()).toEqual(['Please check what you entered.']);
    expect(current()).toBe('Student profile');
  });
});

it('the edition notice names the brief materials among what is kept per edition', async () => {
  await mount(SEO);
  expect(document.querySelector('.notice.info')!.textContent).toContain("student's solution, brief materials, student lines");
  cleanup();
  await mount(SEO, 'ko');
  expect(document.querySelector('.notice.info')!.textContent).toContain('학생의 풀이·안내 자료·학생 대사');
});

// #215: the picture of a material is an uploaded file instead of an address.
describe('a picture file', () => {
  const ID1 = '0b8f6a52-3c1d-4e7f-9a2b-5d6c7e8f9012.png', ID2 = 'f3a1c9d4-7b26-4c58-8e90-1a2b3c4d5e6f.gif';
  const PNG = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])], 'bars.png', { type: 'image/png' }), GIF = new File(['GIF89a....'], 'bars.gif', { type: 'image/gif' });
  const file = (id = ID1, text = 'Two bars'): S.BriefMaterial => ({ kind: 'image_file', section: 'problem', file: id, text });
  const TYPE = 'Only picture files (PNG, JPEG, WebP, GIF) can be uploaded.';
  const shown = new Map<string, Blob>();
  beforeEach(() => {
    shown.clear();
    URL.createObjectURL = vi.fn((b: Blob) => { const url = `blob:test/${shown.size + 1}`; shown.set(url, b); return url; });
    URL.revokeObjectURL = vi.fn();
  });
  const input = (n: number) => row(n).getByLabelText(/^(Choose a picture file|Replace with another file)$/) as HTMLInputElement;
  const choose = (n: number, f: File) => act(async () => { fireEvent.change(input(n), { target: { files: [f] } }); });
  const source = (n: number, name: 'Use an address' | 'Upload a file') => act(async () => { fireEvent.click(row(n).getByRole('button', { name })); });
  const picture = (n: number) => { const img = screen.getByRole('group', { name: `Material ${n}` }).querySelector('img'); return img && shown.get(img.getAttribute('src')!); };
  /** A hand-answered upload. */
  const pending = () => { let ok!: (id: string) => Promise<void>, fail!: (e: unknown) => Promise<void>;
    api.uploadAttachment.mockImplementationOnce(() => new Promise((y, n) => { ok = id => act(async () => y({ id })); fail = e => act(async () => n(e)); }));
    return { ok: (id: string) => ok(id), fail: (e: unknown) => fail(e) }; };
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  async function newFileRow() {
    await mount(SEO); await problemStep(); await click('Add material');
    pick(1, 'Section', 'problem'); pick(1, 'Description', 'Two bars'); await source(1, 'Upload a file');
  }

  it('is shown before the upload answers, then sent with its section and text', async () => {
    const up = pending();
    await newFileRow();
    expect([input(1).type, input(1).accept, row(1).queryByLabelText('Address (https)')]).toEqual(['file', 'image/png,image/jpeg,image/webp,image/gif', null]);
    expect(row(1).getByText(/^PNG, JPEG, WebP or GIF, up to 4 MB each\./)).toBeTruthy();
    await choose(1, PNG);
    expect(api.uploadAttachment.mock.calls).toEqual([[PNG]]);
    expect(picture(1)).toBe(PNG);
    expect(row(1).getByText('Uploading…')).toBeTruthy();
    await up.ok(ID1);
    expect([picture(1), row(1).queryByText('Uploading…')]).toEqual([PNG, null]);
    await click('Save draft');
    expect(sent()).toEqual([[], [file()]]);
    expect(api.getAttachment).not.toHaveBeenCalled();
  });

  it('saving, publishing and the example wait for the upload', async () => {
    const up = pending();
    await newFileRow();
    await choose(1, PNG);
    expect([button('Save draft').disabled, button('Fill example (Seoyeon)').disabled]).toEqual([true, true]);
    await click('Safety review');
    for (const c of screen.getAllByRole('checkbox')) fireEvent.click(c);
    await click('Preview & publish');
    expect(button('Publish').disabled).toBe(true);
    await up.ok(ID1);
    expect(['Save draft', 'Fill example (Seoyeon)', 'Publish'].map(name => button(name).disabled)).toEqual([false, false, false]);
    await click('Save draft');
    expect(sent()).toEqual([[], [file()]]);
  });

  it.each([
    ['an SVG named .png', new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'a.png', { type: 'image/png' }), TYPE],
    ['a file over 4 MB', new File([PNG, new Uint8Array(4 * 1024 * 1024 - 9)], 'a.png', { type: 'image/png' }), 'The file is larger than 4 MB.'],
    ['an empty file', new File([], 'a.png', { type: 'image/png' }), 'The file is empty.'],
  ])('%s is refused next to the field and not sent', async (_, f, why) => {
    await mount(lists([], [file()]));
    api.getAttachment.mockResolvedValue(PNG);
    await problemStep();
    await choose(1, f);
    expect(inRow(1)).toEqual([why]);
    expect(api.uploadAttachment).not.toHaveBeenCalled();
    await click('Save draft');
    expect(sent()).toEqual([[], [file()]]);
  });

  it('a refused upload says why and leaves the list as it was; the same row can try again', async () => {
    api.getAttachment.mockResolvedValue(PNG);
    await mount(lists([], [file()]));
    await problemStep();
    api.uploadAttachment.mockRejectedValueOnce(new ApiError(503, { error: { code: 'storage_unavailable', message: 'm' } })).mockResolvedValueOnce({ id: ID2 });
    await choose(1, GIF);
    expect(inRow(1)).toEqual(['The file store is unavailable.']);
    expect(picture(1)).toBe(PNG);
    await choose(1, GIF);
    expect([inRow(1), picture(1)]).toEqual([[], GIF]);
    await click('Save draft');
    expect(sent()).toEqual([[], [file(ID2)]]);
    expect(api.getAttachment.mock.calls).toEqual([[ID1]]);   // nothing is deleted or read again from the screen
  });

  it('a saved file is loaded and shown; removing the row takes the item out of the save', async () => {
    api.getAttachment.mockResolvedValue(PNG);
    await mount(lists([], [file(), image('b')]));
    await problemStep();
    expect(api.getAttachment.mock.calls).toEqual([[ID1]]);
    expect([picture(1), row(1).getByRole('img', { name: 'Two bars' }).tagName]).toEqual([PNG, 'IMG']);
    await click('Delete · Material 1');
    await click('Save draft');
    expect(sent()).toEqual([[], [image('b')]]);
  });

  it('a saved file that is gone shows its text and the line, and can be replaced', async () => {
    api.getAttachment.mockRejectedValue(new ApiError(404, { error: { code: 'not_found', message: 'attachment not found' } }));
    await mount(lists([], [file()]));
    await problemStep();
    expect(row(1).getByText('The picture could not be loaded.')).toBeTruthy();
    expect(row(1).getByText('Two bars')).toBeTruthy();
    api.uploadAttachment.mockResolvedValue({ id: ID2 });
    await choose(1, GIF);
    expect(picture(1)).toBe(GIF);
    await click('Save draft');
    expect(sent()).toEqual([[], [file(ID2)]]);
  });

  it('a late answer lands in its own row and edition, with what was typed meanwhile', async () => {
    const up = pending();
    await mount(lists([image('ko')], [image('a'), image('b')]));
    await problemStep();
    await source(2, 'Upload a file');
    await choose(2, PNG);
    await click('Delete · Material 1');
    pick(1, 'Description', 'Typed meanwhile');
    await click('한국어');
    await click('Student profile');
    await up.ok(ID1);
    await click('Save draft');
    expect(sent()).toEqual([[image('ko')], [file(ID1, 'Typed meanwhile')]]);
  });

  it.each([
    ['the row is deleted', () => click('Delete · Material 1'), []],
    ['the row goes back to an address', async () => { await source(1, 'Use an address'); pick(1, 'Address (https)', image('a').url); }, [image('a', { text: 'Two bars' })]],
    ['the row becomes a video', async () => { pick(1, 'Type', 'video'); pick(1, 'Address (https)', 'https://youtu.be/dQw4w9WgXcQ'); }, [{ kind: 'video', section: 'problem', url: 'https://youtu.be/dQw4w9WgXcQ', text: 'Two bars' }]],
  ] as const)('an answer after %s changes nothing', async (_, act_, left) => {
    const up = pending();
    await newFileRow();
    await choose(1, PNG);
    await act_();
    expect(button('Save draft').disabled).toBe(false);
    await up.ok(ID1);
    await click('Save draft');
    expect(sent()).toEqual([[], left]);
  });

  it('of two files chosen for one row the last one wins', async () => {
    const first = pending(), second = pending();
    await newFileRow();
    await choose(1, PNG);
    await choose(1, GIF);
    await second.ok(ID2);
    await first.ok(ID1);
    await click('Save draft');
    expect(sent()).toEqual([[], [file(ID2)]]);
  });

  it('switching between address and file clears the other one', async () => {
    api.getAttachment.mockResolvedValue(PNG);
    await mount(lists([], [file(), image('b')]));
    await problemStep();
    await source(1, 'Use an address');
    expect((row(1).getByLabelText('Address (https)') as HTMLInputElement).value).toBe('');
    pick(1, 'Address (https)', 'https://pictures.example/a.png');
    await source(2, 'Upload a file');
    expect(picture(2)).toBeNull();
    await source(2, 'Use an address');
    expect((row(2).getByLabelText('Address (https)') as HTMLInputElement).value).toBe('');
  });

  it('a row with a text but no file yet stops the save and asks for the file; a file answers it', async () => {
    api.uploadAttachment.mockResolvedValue({ id: ID1 });
    await newFileRow();
    await click('Save draft');
    expect(api.updateScenario).not.toHaveBeenCalled();
    expect([general(), inRow(1)]).toEqual([['English edition, brief material 1: Choose a picture file'], ['Choose a picture file']]);
    await choose(1, PNG);
    expect([general(), inRow(1)]).toEqual([[], []]);
    await click('Save draft');
    expect(sent()).toEqual([[], [file()]]);
  });

  it('changing the source or the type of a refused row drops the reason about its address or file, and keeps the one about its text', async () => {
    const TEXT = 'A picture needs a description (alternative text).';
    await mount(lists([], [image('a'), image('b')]));
    await problemStep();
    pick(1, 'Description', ''); pick(2, 'Address (https)', 'http://pictures.example/b.png');
    await click('Save draft');
    expect([inRow(1), inRow(2)]).toEqual([[TEXT], [expect.stringMatching(/^Only a valid address/)]]);
    await source(1, 'Upload a file');
    await source(2, 'Upload a file');
    expect([inRow(1), inRow(2)]).toEqual([[TEXT], []]);
    await click('Save draft');
    expect(inRow(2)).toEqual(['Choose a picture file']);
    await source(2, 'Use an address');
    expect(inRow(2)).toEqual([]);
  });

  it('a row set to file and otherwise left blank is not sent', async () => {
    await mount(SEO); await problemStep(); await click('Add material'); await source(1, 'Upload a file');
    await click('Save draft');
    expect(sent()).toEqual([[], []]);
  });

  it('Korean wording', async () => {
    await mount({ ...lists([file()], []), lang: 'ko' }, 'ko');
    api.getAttachment.mockResolvedValue(PNG);
    await click('문제·초기 풀이');
    const ko = within(screen.getByRole('group', { name: '자료 1' }));
    expect([ko.getByRole('button', { name: '주소로 넣기' }), ko.getByRole('button', { name: '파일 올리기' }), ko.getByLabelText('다른 파일로 바꾸기'),
      ko.getByText('PNG, JPEG, WebP, GIF, 파일당 4 MB 이하. 고르면 바로 올라가고, 저장해야 시나리오에 붙습니다.')]).toHaveLength(4);
  });
});
