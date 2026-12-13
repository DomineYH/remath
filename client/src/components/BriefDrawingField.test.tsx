// @vitest-environment jsdom
// #211: one brief drawing slot in the wizard: generate, regenerate with a note, remove, and the notice when the text moved on.
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as S from '@remath/shared';
import { MOCK_BRIEF_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LangProvider } from '../i18n/index.tsx';
import { BriefDrawingField } from './BriefDrawingField.tsx';

const api = vi.hoisted(() => ({ generateBriefDrawing: vi.fn() }));
vi.mock('../apis.ts', () => ({ adminApi: api, teacherApi: api }));

const FIRST = MOCK_BRIEF_DRAWINGS.solution.first, SECOND = MOCK_BRIEF_DRAWINGS.solution.revised;
const TEXTS = { problem: 'Which ribbon is longer?', student_solution: '65 is more than 7.' };
const STALE = 'The text has changed. Generate the picture again.', FAIL = 'Could not make the drawing.';
type Kind = 'problem' | 'solution';
type Slot = S.BriefSlot;

/** The wizard's part: it owns the texts, the slot and whether a request runs. */
function mount({ kind = 'solution', slot = null, texts = TEXTS }: { kind?: Kind; slot?: Slot; texts?: typeof TEXTS } = {}) {
  const seen: Slot[] = [];
  function Harness() {
    const [tr, setTr] = useState(() => S.Translation.parse({ ...texts, [`${kind}_drawing`]: slot })), [run, setRun] = useState<'running' | 'failed'>();
    return (
      <LangProvider>
        <input data-testid="solution" value={tr.student_solution} onChange={e => setTr({ ...tr, student_solution: e.target.value })} />
        <BriefDrawingField kind={kind} lang="en" tr={tr} run={run} onRun={setRun} onChange={s => { seen.push(s); setTr(t => ({ ...t, [`${kind}_drawing`]: s })); }} />
      </LangProvider>
    );
  }
  render(<Harness />);
  return seen;
}
const button = (name: string | RegExp) => screen.queryByRole('button', { name }) as HTMLButtonElement | null;
const click = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)!); });
const write = (value: string) => fireEvent.change(screen.getByTestId('solution'), { target: { value } });
const note = () => screen.getByLabelText('What to fix (optional)') as HTMLInputElement;
const typeNote = (value: string) => fireEvent.change(note(), { target: { value } });
const picture = () => screen.queryByRole('img', { name: 'Picture of the student’s solution' })?.textContent ?? null;
const drawn = { spec: FIRST, source: TEXTS };

beforeEach(() => { api.generateBriefDrawing.mockReset().mockResolvedValue({ drawing: FIRST }); localStorage.clear(); });
afterEach(cleanup);

describe('BriefDrawingField (#211)', () => {
  it('an empty slot says one is made at save; Generate sends the public text and shows the picture with the text it came from', async () => {
    const seen = mount();
    expect(screen.getByText('No picture yet. If there is text, one is made automatically when you save.')).toBeTruthy();
    expect([button('Regenerate'), button('Remove picture'), screen.queryByLabelText('What to fix (optional)')]).toEqual([null, null, null]);
    await click('Generate picture');
    expect(api.generateBriefDrawing.mock.calls).toEqual([[{ kind: 'solution', lang: 'en', ...TEXTS }]]);
    expect(seen).toEqual([drawn]);
    expect(picture()).toBe('MOCK solution');
    expect(button('Regenerate')).not.toBeNull();
  });
  it('the problem slot is made from the problem alone', async () => {
    api.generateBriefDrawing.mockResolvedValue({ drawing: MOCK_BRIEF_DRAWINGS.problem.first });
    const seen = mount({ kind: 'problem' });
    await click('Generate picture');
    expect(api.generateBriefDrawing.mock.calls).toEqual([[{ kind: 'problem', lang: 'en', problem: TEXTS.problem }]]);
    expect(seen).toEqual([{ spec: MOCK_BRIEF_DRAWINGS.problem.first, source: { problem: TEXTS.problem } }]);
    expect(screen.getByRole('img', { name: 'Picture of the math problem' }).textContent).toBe('MOCK problem');
  });
  it.each([['no picture comes back', () => Promise.resolve({ drawing: null })], ['the request fails', () => Promise.reject(new Error('x'))]])('%s: the failure text, and the slot stays as it was', async (_, reply) => {
    api.generateBriefDrawing.mockImplementation(reply);
    const seen = mount({ slot: drawn });
    await click('Regenerate');
    expect(screen.getByText(FAIL)).toBeTruthy();
    expect([seen, picture(), button('Regenerate')!.disabled]).toEqual([[], 'MOCK solution', false]);
    api.generateBriefDrawing.mockResolvedValue({ drawing: SECOND });
    await click('Regenerate');
    expect([screen.queryByText(FAIL), picture()]).toEqual([null, 'MOCK solution 2']);
  });
  it('Remove marks the slot removed and says a save will not bring it back; Generate does', async () => {
    const seen = mount({ slot: drawn });
    await click('Remove picture');
    expect([seen, picture()]).toEqual([[{ removed: true }], null]);
    expect(screen.getByText('The picture was removed. Saving will not make one automatically. Generate to add one again.')).toBeTruthy();
    await click('Generate picture');
    expect([seen[1], picture()]).toEqual([drawn, 'MOCK solution']);
  });
  it('editing the text keeps the picture and says it is out of date, until it is generated again', async () => {
    const seen = mount({ slot: drawn });
    expect(screen.queryByText(STALE)).toBeNull();
    write('65 is more.');
    expect([!!screen.getByText(STALE), picture()]).toEqual([true, 'MOCK solution']);
    await click('Regenerate');
    expect(screen.queryByText(STALE)).toBeNull();
    expect(seen).toEqual([{ spec: FIRST, source: { ...TEXTS, student_solution: '65 is more.' } }]);
  });
  it('a note goes with the picture it corrects and is cleared once used; an empty note sends neither', async () => {
    mount({ slot: drawn });
    typeNote('  ');
    await click('Regenerate');
    expect(api.generateBriefDrawing.mock.calls[0]).toEqual([{ kind: 'solution', lang: 'en', ...TEXTS }]);
    typeNote('No ticks on the ruler');
    api.generateBriefDrawing.mockResolvedValue({ drawing: SECOND });
    await click('Regenerate');
    expect(api.generateBriefDrawing.mock.calls[1]).toEqual([{ kind: 'solution', lang: 'en', ...TEXTS, note: 'No ticks on the ruler', previous: FIRST }]);
    expect([picture(), note().value]).toEqual(['MOCK solution 2', '']);
  });
  it('while a request runs nothing in the slot can be pressed; text typed meanwhile makes the result out of date at once', async () => {
    let reply!: (v: object) => void;
    api.generateBriefDrawing.mockReturnValue(new Promise(r => { reply = r; }));
    const seen = mount({ slot: drawn });
    await click('Regenerate');
    const busy = button('Making the drawing…')!;
    expect([busy.disabled, button('Remove picture')!.disabled]).toEqual([true, true]);
    fireEvent.click(busy);
    expect(api.generateBriefDrawing).toHaveBeenCalledTimes(1);
    write('newer text');
    await act(async () => reply({ drawing: SECOND }));
    expect(seen).toEqual([{ spec: SECOND, source: TEXTS }]);
    expect([picture(), !!screen.getByText(STALE)]).toEqual(['MOCK solution 2', true]);
  });
  it.each([
    ['problem' as const, { problem: ' ', student_solution: 's' }, /^No picture yet/],
    ['solution' as const, { problem: 'p', student_solution: '' }, 'The solution picture needs both the problem and the student’s solution.'],
    ['solution' as const, { problem: 'x'.repeat(1500), student_solution: 'y'.repeat(501) }, /^The text is over 2000 characters, so no picture is made\./],
  ])('%s: without usable text Generate is off and a hint says why', (kind, texts, hint) => {
    mount({ kind, texts });
    expect(button('Generate picture')!.disabled).toBe(true);
    expect(screen.getByText(hint)).toBeTruthy();
  });
  it('a cleared text keeps the picture with the notice; it can be removed but not regenerated', () => {
    mount({ slot: drawn });
    write('');
    expect([picture(), !!screen.getByText(STALE), button('Regenerate')!.disabled, button('Remove picture')!.disabled]).toEqual(['MOCK solution', true, true, false]);
  });
});
