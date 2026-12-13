// @vitest-environment jsdom
// #211: what the wizard does with the brief drawings of a save: one publish stop for pictures the admin has not seen, notices for the ones that
// could not be made, and a locked screen while the save runs.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as S from '@remath/shared';
import { MOCK_BRIEF_DRAWINGS } from '@remath/shared/drawing-fixtures';
import defaults from '@remath/seed/classification.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { Toast } from '../components/Toast.tsx';
import { LangProvider } from '../i18n/index.tsx';
import { AdminScenariosScreen } from './AdminScenariosScreen.tsx';
import { ScenarioWizard } from './ScenarioWizard.tsx';

const api = vi.hoisted(() => ({ getScenario: vi.fn(), createScenario: vi.fn(), updateScenario: vi.fn(), publishScenario: vi.fn(), listScenarios: vi.fn(), generateBriefDrawing: vi.fn() }));
vi.mock('../apis.ts', () => ({ teacherApi: api, adminApi: api }));
vi.mock('../session.tsx', () => ({ useMe: () => ({ nickname: 'admin' }), useHomePath: () => '/admin/scenarios' }));

type Input = z.infer<typeof S.ScenarioInput>;
type Tr = Input['translations']['ko'];
type Outcome = z.infer<typeof S.ScenarioSaved>['brief_drawings'][number];
const AT = '2026-12-12T00:00:00.000Z', ID = '00000000-0000-4000-8000-000000000001';
const EXAMPLE = S.ScenarioInput.parse({ ...seoyeon, lang: 'en' }), EMPTY = { problem_drawing: null, solution_drawing: null };
/** The sample without its own pictures (#214): every slot is empty. */
const SEO: Input = { ...EXAMPLE, translations: { ko: { ...EXAMPLE.translations.ko, ...EMPTY }, en: { ...EXAMPLE.translations.en, ...EMPTY } } };
const slots = ({ problem, student_solution }: Tr) => ({ problem_drawing: { spec: MOCK_BRIEF_DRAWINGS.problem.first, source: { problem } }, solution_drawing: { spec: MOCK_BRIEF_DRAWINGS.solution.first, source: { problem, student_solution } } });
const edit = (p: { ko?: Partial<Tr>; en?: Partial<Tr> }, from = SEO): Input => ({ ...from, translations: { ko: { ...from.translations.ko, ...p.ko }, en: { ...from.translations.en, ...p.en } } });
const DRAWN = edit({ ko: slots(SEO.translations.ko), en: slots(SEO.translations.en) });
const stored = (b: Input, brief_drawings: Outcome[] = []) => ({ ...b, id: ID, slug: 'seoyeon', status: 'draft', created_at: AT, updated_at: AT, groups: [], session_count: 0, teacher_session_count: 0, brief_drawings });
const of = (outcome: Outcome['outcome'], ...at: string[]) => at.map(a => { const [lang, kind] = a.split(' '); return { lang, kind, outcome } as Outcome; });

const Url = () => <output data-testid="url">{useLocation().pathname + JSON.stringify(useLocation().state)}</output>;
const url = () => screen.getByTestId('url').textContent;
let navigate: NavigateFunction;
const History = () => { const n = useNavigate(); useEffect(() => { navigate = n; }, [n]); return null; };
/** The browser's history: jumps straight from one address to another, without the list in between. */
const go = (n: number) => act(async () => { await navigate(n); });
async function mount(scenario?: Input, entries = [scenario ? `/admin/scenarios/${ID}` : '/admin/scenarios/new']) {
  if (scenario) api.getScenario.mockResolvedValue(stored(scenario));
  render(<LangProvider><MemoryRouter initialEntries={entries}>
    <Routes><Route path="/admin/scenarios" element={<AdminScenariosScreen />} /><Route path="/admin/scenarios/new" element={<ScenarioWizard />} /><Route path="/admin/scenarios/:id" element={<ScenarioWizard />} /></Routes><Url /><History /><Toast />
  </MemoryRouter></LangProvider>);
  await screen.findByRole('navigation', { name: 'Wizard steps' });
}
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const step = (name: string) => click(name);
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const PROBLEM = /^Math problem/;
const slot = (name: 'Problem picture' | 'Solution picture') => within(screen.getByRole('group', { name }));
async function pressPublish() {
  await step('Safety review');
  for (const box of screen.getAllByRole('checkbox') as HTMLInputElement[]) if (!box.checked) fireEvent.click(box);
  await step('Preview & publish');
  await click('Publish');
}
const waiting = () => document.querySelector('.wiz [role="status"]')!.textContent;
const toast = () => document.querySelector('.toast')!.textContent;
const FAILED = /brief picture\(s\) could not be made/;

beforeEach(() => {
  globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  localStorage.clear();
  localStorage.setItem('remath.ui.lang', 'en');
  api.listScenarios.mockResolvedValue([]);
  api.updateScenario.mockImplementation(async (_id: string, b: Input) => stored(b));
  api.createScenario.mockImplementation(async (b: Input) => stored(b));
  api.publishScenario.mockResolvedValue(stored(SEO));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('publish stops once for new pictures (box 3-1)', () => {
  it('a save that made pictures does not publish: step 2 shows them for both editions; the second press publishes', async () => {
    await mount(SEO);
    api.updateScenario.mockResolvedValueOnce(stored(DRAWN, of('generated', 'ko problem', 'en solution')));
    await pressPublish();
    expect(api.publishScenario).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Problem & solution' }).getAttribute('aria-current')).toBe('step');
    const notice = screen.getByText(/^2 new brief picture\(s\) were made\. Nothing is published yet/).closest('.notice') as HTMLElement;
    expect(within(notice).getAllByRole('figure').map(f => [f.querySelector('figcaption')!.textContent, f.querySelector('svg')!.textContent]))
      .toEqual([['한국어 · Problem picture', 'MOCK problem'], ['English · Solution picture', 'MOCK solution']]);
    expect(document.activeElement).toBe(notice.parentElement);   // brought into view and read out
    expect(url()).toBe(`/admin/scenarios/${ID}null`);

    await pressPublish();
    expect(api.updateScenario.mock.calls[1][1].translations).toEqual(DRAWN.translations);   // the slots of the first response went back
    expect(api.publishScenario).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(url()).toBe('/admin/scenariosnull'));
    expect(screen.queryByText(FAILED)).toBeNull();
  });
  it('failures alone do not stop it: published at the first press, and the list says what is missing', async () => {
    await mount(SEO);
    api.updateScenario.mockResolvedValueOnce(stored(SEO, of('failed', 'ko problem', 'en problem')));
    await pressPublish();
    expect(api.publishScenario).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('2 brief picture(s) could not be made. The scenario was saved and those places show text only. You can generate them in step 2 of the editor.')).toBeTruthy();
  });
});

describe('save draft', () => {
  it('failed and over-cap slots: the list shows both once; the history entry no longer carries them', async () => {
    await mount(SEO);
    api.updateScenario.mockResolvedValueOnce(stored(SEO, [...of('failed', 'ko problem'), ...of('too_long', 'en problem', 'en solution'), ...of('generated', 'ko solution')]));
    await click('Save draft');
    const notice = (await screen.findByText(FAILED)).closest('.notice')!;
    expect(notice.className).toContain('warn');
    expect(notice.textContent).toContain('1 brief picture(s) could not be made.');
    expect(notice.textContent).toContain('2 brief picture(s) were not made because the text is over 2000 characters.');
    expect(toast()).toBe('Draft saved. 1 brief picture(s) made.');
    await waitFor(() => expect(url()).toBe('/admin/scenariosnull'));
    expect(screen.getByText(FAILED)).toBeTruthy();
  });
  it('only new pictures: the toast counts them and there is no notice; none: the old toast', async () => {
    await mount(SEO);
    api.updateScenario.mockResolvedValueOnce(stored(DRAWN, of('generated', 'ko problem', 'ko solution', 'en problem', 'en solution')));
    await click('Save draft');
    await waitFor(() => expect(toast()).toBe('Draft saved. 4 brief picture(s) made.'));
    expect(document.querySelector('.notice.warn')).toBeNull();
    cleanup();
    await mount(DRAWN);
    await click('Save draft');
    await waitFor(() => expect(toast()).toBe('Draft saved.'));
  });
});

describe('while a save runs the wizard is locked', () => {
  it('fields, steps, language and buttons are off and the wait is announced; a failed save unlocks them', async () => {
    let fail!: (e: Error) => void;
    await mount(SEO);
    await step('Problem & solution');
    const locked = () => [screen.getByLabelText(PROBLEM), ...['Student profile', '한국어', 'Fill example (Seoyeon)', 'Back to list', 'Save draft', 'Next →'].map(name => screen.getByRole('button', { name })),
      ...slot('Problem picture').getAllByRole('button')].map(x => x.matches(':disabled'));
    expect(new Set(locked())).toEqual(new Set([false]));
    expect(waiting()).toBe('');
    api.updateScenario.mockReturnValueOnce(new Promise((_, no) => { fail = no; }));
    await click('Save draft');
    expect(new Set(locked())).toEqual(new Set([true]));
    expect(waiting()).toBe('Saving. Making the brief pictures can take up to about 2 minutes.');
    await act(async () => fail(new Error('x')));
    expect(new Set(locked())).toEqual(new Set([false]));
    expect(waiting()).toBe('');
  });
});

describe('a picture belongs to its edition', () => {
  it('switching to a blank edition copies the text but no picture', async () => {
    await mount(edit({ ko: S.Translation.parse({ misconceptions: SEO.translations.ko.misconceptions.map(() => ({ kw: '', h: '', c: '' })) }) }, DRAWN));
    await click('한국어');
    await click('Save draft');
    const { ko, en } = api.updateScenario.mock.calls[0][1].translations;
    expect([ko.problem, ko.problem_drawing, ko.solution_drawing]).toEqual([SEO.translations.en.problem, null, null]);
    expect(en.problem_drawing).toEqual(DRAWN.translations.en.problem_drawing);
  });
  it('an edition left with only a removed picture is not overwritten when the admin comes back to it (box 4)', async () => {
    const bare = S.Translation.parse({ problem: 'last text', misconceptions: SEO.translations.ko.misconceptions.map(() => ({ kw: '', h: '', c: '' })) });
    await mount(edit({ en: { ...bare, ...slots(bare) } }));
    await step('Problem & solution');
    await act(async () => fireEvent.click(slot('Problem picture').getByRole('button', { name: 'Remove picture' })));
    await act(async () => fireEvent.click(slot('Solution picture').getByRole('button', { name: 'Remove picture' })));
    type(PROBLEM, '');
    await click('한국어');
    await click('English');
    expect((screen.getByLabelText(PROBLEM) as HTMLTextAreaElement).value).toBe('');
    expect(screen.getAllByText(/^The picture was removed\./)).toHaveLength(2);
  });
  it('every save sends the key of all four slots, also for a new scenario and an empty edition: the server fills only the slots it was sent', async () => {
    const sent = (body: Input) => { const { ko, en } = JSON.parse(JSON.stringify(body)).translations; return [ko, en].map(t => [t.problem, t.problem_drawing, t.solution_drawing]); };
    await mount();
    fireEvent.change(document.querySelector('#f-name')!, { target: { value: 'Cora' } });
    await click('Save draft');
    expect(sent(api.createScenario.mock.calls[0][0])).toEqual([['', null, null], ['', null, null]]);
    cleanup();
    await mount();
    await click('Fill example (Seoyeon)');
    await click('Save draft');
    expect(sent(api.createScenario.mock.calls[1][0])).toEqual(sent(EXAMPLE));   // with the sample's own pictures (#214)
    cleanup();
    await mount(SEO);
    await click('Save draft');
    expect(sent(api.updateScenario.mock.calls[0][1])).toEqual([[SEO.translations.ko.problem, null, null], [SEO.translations.en.problem, null, null]]);
  });
  it('a removed picture is sent as removed, and stays removed after a publish stop', async () => {
    await mount(DRAWN);
    await step('Problem & solution');
    await act(async () => fireEvent.click(slot('Problem picture').getByRole('button', { name: 'Remove picture' })));
    api.updateScenario.mockImplementationOnce(async (_: string, b: Input) => stored(b, of('generated', 'ko problem')));
    await pressPublish();
    expect(api.updateScenario.mock.calls[0][1].translations.en.problem_drawing).toEqual({ removed: true });
    expect(slot('Problem picture').getByText(/^The picture was removed\./)).toBeTruthy();
  });
  it('a scenario whose text differs from the picture\'s opens with the notice (box 8)', async () => {
    await mount(edit({ en: { problem: 'a newer problem' } }, DRAWN));
    await step('Problem & solution');
    expect(screen.getAllByText('The text has changed. Generate the picture again.')).toHaveLength(2);
    await click('한국어');
    expect(screen.queryByText('The text has changed. Generate the picture again.')).toBeNull();
  });
});

describe('generating from the wizard', () => {
  it('a result goes to the edition it was asked for and changes nothing else typed meanwhile; saving waits for it', async () => {
    const replies: ((v: object) => void)[] = [];
    api.generateBriefDrawing.mockImplementation(() => new Promise(r => { replies.push(r); }));
    await mount(SEO);
    await step('Problem & solution');
    for (const s of ['Problem picture', 'Solution picture'] as const) await act(async () => fireEvent.click(slot(s).getByRole('button', { name: 'Generate picture' })));
    expect(api.generateBriefDrawing.mock.calls.map(([b]) => [b.kind, b.lang])).toEqual([['problem', 'en'], ['solution', 'en']]);
    expect(screen.getByRole('button', { name: 'Save draft' }).matches(':disabled')).toBe(true);
    type(/^Teaching situation/, 'typed while waiting');
    await click('한국어');
    expect(slot('Problem picture').getByRole('button', { name: 'Generate picture' }).matches(':disabled')).toBe(false);
    await act(async () => replies[1]({ drawing: MOCK_BRIEF_DRAWINGS.solution.first }));
    await act(async () => replies[0]({ drawing: MOCK_BRIEF_DRAWINGS.problem.first }));
    expect(screen.queryByRole('img')).toBeNull();
    await click('English');
    expect(screen.getAllByRole('img').map(i => i.textContent)).toEqual(['MOCK problem', 'MOCK solution']);
    await click('Save draft');
    expect(api.updateScenario.mock.calls[0][1]).toEqual({ ...edit({ en: { ...slots(SEO.translations.en), situation: 'typed while waiting' } }), classification: defaults.en });
  });
  it('a request keeps running, and stays locked, when the admin looks at another step; its failure is shown on return', async () => {
    let reply!: (v: object) => void;
    api.generateBriefDrawing.mockReturnValue(new Promise(r => { reply = r; }));
    await mount(SEO);
    await step('Problem & solution');
    await act(async () => fireEvent.click(slot('Problem picture').getByRole('button', { name: 'Generate picture' })));
    await step('Safety review');
    await step('Problem & solution');
    expect(slot('Problem picture').getByRole('button', { name: 'Making the drawing…' }).matches(':disabled')).toBe(true);
    await step('Safety review');
    await act(async () => reply({ drawing: null }));
    await step('Problem & solution');
    expect(slot('Problem picture').getByText('Could not make the drawing.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save draft' }).matches(':disabled')).toBe(false);
  });
  it('Fill example waits for the request, so its picture cannot land in the example', async () => {
    let reply!: (v: object) => void;
    api.generateBriefDrawing.mockReturnValue(new Promise(r => { reply = r; }));
    await mount(edit({ en: { problem: 'OTHER PROBLEM' } }));
    await step('Problem & solution');
    await act(async () => fireEvent.click(slot('Problem picture').getByRole('button', { name: 'Generate picture' })));
    const example = 'Fill example (Seoyeon)';
    expect(screen.getByRole('button', { name: example }).matches(':disabled')).toBe(true);
    await click(example);
    await act(async () => reply({ drawing: MOCK_BRIEF_DRAWINGS.problem.first }));
    expect(slot('Problem picture').getByRole('img').textContent).toBe('MOCK problem');
    await click(example);
    await click('Save draft');
    const { en } = api.updateScenario.mock.calls[0][1].translations;
    expect([en.problem, en.problem_drawing]).toEqual([EXAMPLE.translations.en.problem, EXAMPLE.translations.en.problem_drawing]);
  });
  it('an edition cleared while its picture is being made is not refilled from the other one, so the picture stays with its own edition', async () => {
    let reply!: (v: object) => void;
    api.generateBriefDrawing.mockReturnValue(new Promise(r => { reply = r; }));
    await mount(edit({ en: S.Translation.parse({ problem: 'last text', misconceptions: SEO.translations.en.misconceptions.map(() => ({ kw: '', h: '', c: '' })) }) }));
    await step('Problem & solution');
    await act(async () => fireEvent.click(slot('Problem picture').getByRole('button', { name: 'Generate picture' })));
    type(PROBLEM, '');
    await click('한국어');
    await click('English');
    await act(async () => reply({ drawing: MOCK_BRIEF_DRAWINGS.problem.first }));
    expect((screen.getByLabelText(PROBLEM) as HTMLTextAreaElement).value).toBe('');
    expect(slot('Problem picture').getByText('The text has changed. Generate the picture again.')).toBeTruthy();
  });
});

describe('the editor belongs to one address (#216)', () => {
  const A = ID, B = '00000000-0000-4000-8000-000000000002', NEW = '/admin/scenarios/new', LIST = '/admin/scenarios';
  const NAMED: Record<string, Input> = { [A]: edit({ en: { name: 'Anna', problem: 'A only' } }), [B]: edit({ en: { name: 'Ben', problem: 'B only', problem_drawing: { removed: true } } }) };
  const title = () => screen.getByRole('heading', { level: 2 }).textContent;
  /** Opens the last of three history entries; the first one is the other editor. */
  async function open(first: string, last: string) {
    api.getScenario.mockImplementation(async (id: string) => ({ ...stored(NAMED[id]), id }));
    api.updateScenario.mockImplementation(async (id: string, b: Input) => ({ ...stored(b), id }));
    const at = (x: string) => x === NEW ? NEW : `${LIST}/${x}`;
    await mount(undefined, [at(first), LIST, at(last)]);
  }
  const sent = () => api.updateScenario.mock.calls.map(([id, b]) => [id, b.translations.en.name]);

  it('a picture asked for in A does not reach B: the slot removed in B stays removed (F4)', async () => {
    let reply!: (v: object) => void;
    api.generateBriefDrawing.mockReturnValue(new Promise(r => { reply = r; }));
    await open(A, B);
    await go(-2);
    await step('Problem & solution');
    await act(async () => fireEvent.click(slot('Problem picture').getByRole('button', { name: 'Generate picture' })));
    await go(2);
    await act(async () => reply({ drawing: MOCK_BRIEF_DRAWINGS.problem.first }));
    await click('Save draft');
    const [id, { translations: { en } }] = api.updateScenario.mock.calls[0];
    expect([id, en.problem, en.problem_drawing]).toEqual([B, 'B only', { removed: true }]);
  });
  it('from one editor to another: step, confirmations and stop notice start fresh, and Save goes to the scenario on the screen', async () => {
    await open(B, A);
    api.updateScenario.mockImplementationOnce(async (id: string, b: Input) => ({ ...stored({ ...b, translations: DRAWN.translations }, of('generated', 'en problem')), id }));
    await pressPublish();
    expect(screen.getByText(/Nothing is published yet/)).toBeTruthy();
    await go(-2);
    expect([title(), screen.getByRole('button', { name: 'Student profile' }).getAttribute('aria-current')]).toEqual(['Edit scenario · Ben', 'step']);
    await step('Problem & solution');
    expect(screen.queryByText(/Nothing is published yet/)).toBeNull();
    await step('Safety review');
    expect((screen.getAllByRole('checkbox') as HTMLInputElement[]).map(x => x.checked)).toEqual([false, false, false, false]);
    api.updateScenario.mockClear();
    await click('Save draft');
    expect(sent()).toEqual([[B, 'Ben']]);
    expect(url()).toBe('/admin/scenariosnull');
  });
  it('from a new scenario to an editor: Save updates that scenario and creates none', async () => {
    await open(A, NEW);
    await go(-2);
    expect(title()).toBe('Edit scenario · Anna');
    await click('Save draft');
    expect([sent(), api.createScenario.mock.calls]).toEqual([[[A, 'Anna']], []]);
  });
  it('from an editor to a new scenario: the form is empty and Save creates', async () => {
    await open(NEW, A);
    await go(-2);
    expect([title(), (document.querySelector('#f-name') as HTMLInputElement).value]).toEqual(['New scenario', '']);
    fireEvent.change(document.querySelector('#f-name')!, { target: { value: 'Cora' } });
    await click('Save draft');
    expect([sent(), api.createScenario.mock.calls.map(([b]) => b.translations.ko.name)]).toEqual([[], ['Cora']]);
  });
  it('a new scenario whose publish fails keeps its form and its id: the second press updates it', async () => {
    await mount();
    await click('Fill example (Seoyeon)');
    api.publishScenario.mockRejectedValueOnce(new Error('x'));
    await pressPublish();
    expect(url()).toBe('/admin/scenarios/newnull');
    await click('Publish');
    expect([api.createScenario.mock.calls.length, api.updateScenario.mock.calls.map(([id]) => id), url()]).toEqual([1, [ID], '/admin/scenariosnull']);
  });

  describe('leaving while a save runs: it goes on, and its end is a toast that leaves the admin\'s screen alone', () => {
    const MISSING = '1 brief picture(s) could not be made. The scenario was saved and those places show text only. You can generate them in step 2 of the editor.';
    const LONG = '2 brief picture(s) were not made because the text is over 2000 characters.', ERROR = 'Something went wrong. Please try again.';
    /** Presses Save draft or Publish in A and holds the answer; the returned function gives it. */
    async function held(press: () => Promise<void>) {
      let end!: { ok: (v: object) => void; no: (e: Error) => void };
      await open(B, A);
      api.updateScenario.mockReturnValueOnce(new Promise((ok, no) => { end = { ok, no }; }));
      await press();
      return (outcomes: Outcome[] | Error) => act(async () => { if (outcomes instanceof Error) end.no(outcomes); else end.ok(stored(NAMED[A], outcomes)); });
    }
    const saveDraft = () => click('Save draft');
    it.each<[string, () => Promise<void>, Outcome[] | Error, string, number]>([
      ['a saved draft', saveDraft, of('generated', 'ko problem'), 'Draft saved. 1 brief picture(s) made.', 0],
      ['a saved draft with pictures missing', saveDraft, [...of('failed', 'ko problem'), ...of('too_long', 'en problem', 'en solution')], `Draft saved. ${MISSING} ${LONG}`, 0],
      ['a failed save', saveDraft, new Error('x'), ERROR, 0],
      ['a publish that stops for new pictures', pressPublish, [...of('generated', 'ko problem', 'en problem'), ...of('failed', 'ko solution')], `Draft saved. 2 brief picture(s) made. ${MISSING}`, 0],
      ['a publish', pressPublish, [], 'Published.', 1],
      ['a publish with a picture missing', pressPublish, of('failed', 'ko problem'), `Published. ${MISSING}`, 1],
    ])('%s, by history to another editor: the address and the text typed there stay', async (_, press, outcomes, text, published) => {
      const answer = await held(press);
      await go(-2);
      await step('Problem & solution');
      type(PROBLEM, 'typed in B');
      await answer(outcomes);
      expect([url(), title(), (screen.getByLabelText(PROBLEM) as HTMLTextAreaElement).value, toast()]).toEqual([`${LIST}/${B}null`, 'Edit scenario · Ben', 'typed in B', text]);
      expect([api.publishScenario.mock.calls.map(([id]) => id), screen.queryByText(ERROR, { selector: '.err' })]).toEqual([Array(published).fill(A), null]);
    });
    it('a saved draft with a picture missing, by the menu to the list: the toast says it', async () => {
      const answer = await held(saveDraft);
      await act(async () => { fireEvent.click(within(screen.getByRole('navigation', { name: 'Admin menu' })).getByRole('link', { name: /scenario/i })); });
      await answer(of('failed', 'ko problem'));
      expect([url(), title(), toast()]).toEqual([`${LIST}null`, 'Scenarios', `Draft saved. ${MISSING}`]);
    });
  });
});
