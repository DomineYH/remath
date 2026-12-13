// @vitest-environment jsdom
// #101: after a turn the message input gets focus back, unless the session is locked (ended / turn limit).
import { readFileSync } from 'node:fs';
import { StrictMode, useLayoutEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/index.ts';
import { ChatScreen } from './ChatScreen.tsx';

const api = vi.hoisted(() => ({ getSession: vi.fn(), getCurrentSession: vi.fn(), startSession: vi.fn(), getPractice: vi.fn(), sendTurn: vi.fn(), endSession: vi.fn(), getScenario: vi.fn(), getAdminSession: vi.fn(), getAiSettings: vi.fn() }));
vi.mock('../apis.ts', () => ({ teacherApi: api, adminApi: api }));
vi.mock('../session.tsx', () => ({ useMe: () => ({ nickname: 'tester' }), useHomePath: () => '/practice' }));

const AT = '2026-11-01T00:00:00.000Z';
const scenario = { id: 'sc1', lang: 'en', name: 'Mina', description: 'd', problem: 'p', situation: '', student_solution: '', student_prefix: '🙂', mentor_prefix: '🧑‍🏫', classification: { leverage: [], object: [] } };
const turn = (seq: number, speaker: 'teacher' | 'student' | 'mentor', text: string) => ({ seq, speaker, text, leverage: null as string | null, object: null, trigger: null as number | null, drawing: null as object | null, created_at: AT });
const detail = (turnCount: number, turnLimit: number, turns: ReturnType<typeof turn>[] = []) => ({
  session: { id: 's1', scenario_id: 'sc1', scenario_name: 'Mina', lang: 'en', user_id: 'u1', nickname: 'tester', started_at: AT, ended_at: null, goal_reached: false, turn_count: turnCount },
  turns, report: null, turn_limit: turnLimit,
});

/** A turn stream that waits for `open()` before yielding, so the test can observe the busy (disabled) state. */
function gated(events: object[]) {
  let open!: () => void;
  const gate = new Promise<void>(r => { open = r; });
  async function* stream() { await gate; yield* events; }
  return { stream: stream(), open };
}

const input = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLInputElement;

async function mount() {
  render(<MemoryRouter initialEntries={['/practice/sc1?session=s1']}><Routes><Route path="/practice/:id" element={<ChatScreen isAdminTest={false} />} /></Routes></MemoryRouter>);
  await screen.findByRole('textbox', { name: 'Message' });
}

/** Types and sends, then mimics the browser dropping focus from the input once it is disabled (jsdom keeps it, and blur() on a disabled input is a no-op). */
async function sendAndWaitBusy(text: string) {
  input().focus();
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.submit(input().form!);
  await waitFor(() => expect(input().disabled).toBe(true));
  const away = document.body.appendChild(document.createElement('button'));
  act(() => away.focus());
  expect(document.activeElement).not.toBe(input());
}

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };   // jsdom has none; the log watches its size (#203)
  globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  api.getSession.mockResolvedValue(detail(0, 10));
  api.getPractice.mockResolvedValue({ groups: [], scenarios: [scenario] });
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.clearAllMocks(); });

describe('ChatScreen composer focus (#101)', () => {
  it('focuses the input again when the turn completes', async () => {
    await mount();
    const g = gated([{ type: 'student', text: 'hi teacher', final: true }, { type: 'done', ended: false, turns: [turn(1, 'teacher', 'hello'), turn(2, 'student', 'hi teacher')] }]);
    api.sendTurn.mockReturnValue(g.stream);
    await sendAndWaitBusy('hello');
    await act(async () => g.open());
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe('');
  });

  it('puts the text back and focuses the input when the turn fails', async () => {
    await mount();
    const g = gated([{ type: 'error', code: 'llm_failed', message: 'x', retryable: false }]);
    api.sendTurn.mockReturnValue(g.stream);
    await sendAndWaitBusy('hello');
    await act(async () => g.open());
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe('hello');
    expect(document.activeElement).toBe(input());
  });

  it('does not move focus when the turn limit is reached', async () => {
    api.getSession.mockResolvedValue(detail(0, 1));
    await mount();
    const g = gated([{ type: 'done', ended: false, turns: [turn(1, 'teacher', 'hello'), turn(2, 'student', 'bye')] }]);
    api.sendTurn.mockReturnValue(g.stream);
    await sendAndWaitBusy('hello');
    await act(async () => g.open());
    await screen.findByText(/^Turn limit \(1\) reached/);
    expect(input().disabled).toBe(true);
    expect(document.activeElement).not.toBe(input());
  });

  it('does not move focus when the session has ended', async () => {
    await mount();
    const g = gated([{ type: 'done', ended: true, report: null }]);
    api.sendTurn.mockReturnValue(g.stream);
    api.getSession.mockResolvedValue({ ...detail(1, 10), session: { ...detail(1, 10).session, ended_at: AT } });
    await sendAndWaitBusy('END SESSION');
    await act(async () => g.open());
    await screen.findByText(/^Session ended/);
    expect(input().disabled).toBe(true);
    expect(document.activeElement).not.toBe(input());
  });
});

// #118: the drawing shown on request sits under the student's bubble, live and after the turn is recorded or the page reloads.
describe('ChatScreen student drawing (#118)', () => {
  const spec = { v: 1, w: 200, h: 100, shapes: [{ kind: 'rect', x: 10, y: 10, w: 50, h: 30, fill: 'gray' }, { kind: 'line', x1: 0, y1: 0, x2: 10, y2: 10 }] };
  const drawingOf = (bubbleText: string) => screen.getByText(bubbleText).closest('.msg')!.querySelector('svg[role="img"]');

  it('a drawing event shows the picture under the live student bubble, and it stays after done', async () => {
    await mount();
    const g = gated([{ type: 'student', text: 'here is my picture', final: true }, { type: 'drawing', spec }]);
    let finish!: () => void;
    const after = new Promise<void>(r => { finish = r; });
    async function* stream() { yield* g.stream; await after; yield { type: 'done', ended: false, turns: [turn(1, 'teacher', 'show me'), { ...turn(2, 'student', 'here is my picture'), drawing: spec }] }; }
    api.sendTurn.mockReturnValue(stream());
    await sendAndWaitBusy('show me');
    await act(async () => g.open());
    await waitFor(() => expect(drawingOf('here is my picture')).not.toBeNull());
    expect(screen.getByRole('img', { name: 'Mina’s drawing' }).children).toHaveLength(2);
    await act(async () => finish());
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(screen.getAllByRole('img', { name: 'Mina’s drawing' })).toHaveLength(1);
    expect(drawingOf('here is my picture')).not.toBeNull();
  });

  it('a loaded session shows the stored drawing on its student row only', async () => {
    api.getSession.mockResolvedValue(detail(1, 10, [turn(1, 'student', 'hi'), turn(2, 'teacher', 'show me'), { ...turn(3, 'student', 'look'), drawing: spec }]));
    await mount();
    expect(screen.getAllByRole('img', { name: 'Mina’s drawing' })).toHaveLength(1);
    expect(drawingOf('look')).not.toBeNull();
    expect(drawingOf('hi')).toBeNull();
  });
});

// #131: each student utterance shows a feeling beside its bubble, decided from its turn's teacher text, leverage and mentor trigger.
// The emoji is decorative (aria-hidden); a screen reader hears the feeling's name. A greeting turn and the opening line show none.
describe('ChatScreen student feeling (#131)', () => {
  const row = (seq: number, speaker: 'teacher' | 'student' | 'mentor', text: string, o: { leverage?: string; trigger?: 1 | 2 | 3 } = {}) => ({ ...turn(seq, speaker, text), leverage: o.leverage ?? null, trigger: o.trigger ?? null });
  const feelOf = (bubbleText: string) => {
    const f = screen.getByText(bubbleText).closest('.msg')!.querySelector('.feel');
    return f && { emoji: f.querySelector('[aria-hidden="true"]')?.textContent, said: f.textContent!.replace(f.querySelector('[aria-hidden="true"]')?.textContent ?? '', '').trim() };
  };
  const loaded = [
    row(1, 'student', 'Hi, I am Mina.'),
    row(2, 'teacher', 'Hi Mina!'), row(3, 'student', 's-greet'),
    row(4, 'teacher', 'Good job! Why do you think so?', { leverage: 'Eliciting' }), row(5, 'student', 's-praise'),
    row(6, 'teacher', 'How did you solve it?', { leverage: 'Eliciting' }), row(7, 'student', 's-eliciting'),
    row(8, 'teacher', 'What if there were 3 friends?', { leverage: 'Extending' }), row(9, 'student', 's-extending'),
    row(10, 'teacher', 'Can you give me a hint?'), row(11, 'student', 's-help'), row(12, 'mentor', 'Try asking how.', { trigger: 2 }),
    row(13, 'teacher', 'Great, the answer is 5/8.', { leverage: 'Taking Over' }), row(14, 'student', 's-confused'), row(15, 'mentor', 'You took over.', { trigger: 1 }),
    row(16, 'teacher', 'This is a fractions problem.', { leverage: 'Other' }), row(17, 'student', 's-other'),
    row(18, 'teacher', 'Count the pieces again?', { leverage: 'Eliciting' }), row(19, 'student', 's-aha'), row(20, 'mentor', 'Goal reached.', { trigger: 3 }),
  ];

  it('a loaded session shows each student row its feeling, and none on the opening line or the greeting turn', async () => {
    api.getSession.mockResolvedValue(detail(9, 20, loaded));
    await mount();
    expect(feelOf('Hi, I am Mina.')).toBeNull();
    expect(feelOf('s-greet')).toBeNull();
    expect(feelOf('s-praise')).toEqual({ emoji: '😄', said: 'Pleased' });
    expect(feelOf('s-eliciting')).toEqual({ emoji: '🤔', said: 'Thinking' });
    expect(feelOf('s-extending')).toEqual({ emoji: '🤔', said: 'Thinking' });
    expect(feelOf('s-help')).toEqual({ emoji: '🤔', said: 'Thinking' });
    expect(feelOf('s-confused')).toEqual({ emoji: '😕', said: 'Confused' });
    expect(feelOf('s-other')).toEqual({ emoji: '😐', said: 'Unsure' });
    expect(feelOf('s-aha')).toEqual({ emoji: '🤩', said: 'Got it' });
    for (const text of ['Hi Mina!', 'Try asking how.', 'Goal reached.']) expect(feelOf(text)).toBeNull();
  });

  it('a live turn shows the same feeling once its done event arrives, taking the trigger from the mentor row', async () => {
    api.getSession.mockResolvedValue(detail(8, 20, loaded.slice(0, 17)));
    await mount();
    const g = gated([
      { type: 'classification', leverage: 'Eliciting', object: null }, { type: 'student', text: 's-aha', final: true }, { type: 'trigger', trigger: 3 }, { type: 'mentor', text: 'Goal reached.', final: true },
    ]);
    let finish!: () => void;
    const after = new Promise<void>(r => { finish = r; });
    async function* stream() { yield* g.stream; await after; yield { type: 'done', ended: false, turns: loaded.slice(17) }; }
    api.sendTurn.mockReturnValue(stream());
    await sendAndWaitBusy('Count the pieces again?');
    await act(async () => g.open());
    expect((await screen.findByText('Goal reached.')).closest('.msg.mentor')).not.toBeNull();
    expect(screen.getByText('s-aha').closest('.msg.student')).not.toBeNull();
    expect(input().disabled).toBe(true);
    expect(feelOf('s-aha')).toBeNull();
    await act(async () => finish());
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(feelOf('s-aha')).toEqual({ emoji: '🤩', said: 'Got it' });
    expect(feelOf('s-other')).toEqual({ emoji: '😐', said: 'Unsure' });
  });

  it('judges in the session language and student name, not the scenario view switched since (ko session, en view)', async () => {
    const d = detail(2, 20, [
      row(1, 'student', '안녕하세요, 저는 민아예요.'),
      row(2, 'teacher', '안녕, 민아야!'), row(3, 'student', 's-greet-ko'),
      row(4, 'teacher', '잘했어! 어떻게 생각했어?', { leverage: 'Eliciting' }), row(5, 'student', 's-praise-ko'),
    ]);
    api.getSession.mockResolvedValue({ ...d, session: { ...d.session, lang: 'ko', scenario_name: '민아' } });
    await mount();
    expect(feelOf('s-greet-ko')).toBeNull();
    expect(feelOf('s-praise-ko')).toEqual({ emoji: '😄', said: 'Pleased' });
  });
});

// #160: one entry (the screen mounts or the scenario id changes) runs initialisation once; the ?session=<id> the screen writes
// itself (replace, no new history entry) does not run it again, so a turn sent once the input shows stays on screen.
describe('ChatScreen initialisation runs once per entry (#160)', () => {
  const tr = { name: 'Mina', description: 'd', problem: 'p', chars: '', greet: '', aha: '', t1: '', t2: '', t3: '', confused: [], elicit: [], misconceptions: [], situation: '', student_solution: '' };
  const adminScenario = {
    id: 'sc1', slug: 'mina', status: 'published', lang: 'en', student_prefix: '🙂', mentor_prefix: '🧑‍🏫', grade: '3',
    internal: { baseline: '', drawing: '', reasoning: '', never: '', goal: 'g', prog: '', misconceptions: [] }, classification: { leverage: [], object: [] },
    translations: { ko: tr, en: tr }, created_at: AT, updated_at: AT, groups: [], session_count: 0, teacher_session_count: 0,
  };
  const DONE = [{ type: 'student', text: 'hi teacher', final: true }, { type: 'done', ended: false, turns: [turn(1, 'teacher', 'hello'), turn(2, 'student', 'hi teacher')] }];
  const old = () => detail(1, 10, [turn(1, 'teacher', 'old question'), turn(2, 'student', 'old answer')]);
  const other = () => ({ ...detail(0, 10), session: { ...detail(0, 10).session, scenario_id: 'sc2' } });
  const sessionActive = () => new ApiError(409, { error: { code: 'session_active', message: 'x', details: { session_id: 's1' } } });

  function Where() { const l = useLocation(), how = useNavigationType(); return <output data-testid="where" data-how={how}>{l.pathname + l.search}</output>; }
  const where = () => screen.getByTestId('where');
  async function enter(url: string, o: { strict?: boolean; admin?: boolean } = {}) {
    const tree = (
      <MemoryRouter initialEntries={[url]}><Where /><Routes>
        <Route path="/practice/:id" element={<ChatScreen isAdminTest={false} />} />
        <Route path="/admin/scenarios/:id/test" element={<ChatScreen isAdminTest />} />
      </Routes></MemoryRouter>
    );
    render(o.strict ? <StrictMode>{tree}</StrictMode> : tree);
    await screen.findByRole('textbox', { name: 'Message' });
  }
  /** Lets every pending promise and timer-free effect run. */
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 50)); });
  /** A promise that stays pending until `open()`: stands in for a slow request. */
  function held<V>(value: V) { let open!: () => void; const p = new Promise<V>(r => { open = () => r(value); }); return { p, open }; }
  async function sendQuickTurn(text: string, events: object[]) {
    api.sendTurn.mockReturnValue((async function* () { yield* events; })());
    fireEvent.change(input(), { target: { value: text } });
    fireEvent.submit(input().form!);
    await waitFor(() => expect(screen.queryByText('hi teacher')).not.toBeNull());
    await waitFor(() => expect(input().disabled).toBe(false));
  }
  const n = (f: { mock: { calls: unknown[] } }) => f.mock.calls.length;
  const calls = () => ({ current: n(api.getCurrentSession), start: n(api.startSession), get: n(api.getSession), practice: n(api.getPractice) });

  beforeEach(() => {
    vi.resetAllMocks();
    globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
    api.getSession.mockResolvedValue(detail(0, 10));
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [scenario] });
    api.getCurrentSession.mockResolvedValueOnce(null).mockResolvedValue(detail(0, 10));   // none yet, then the one just started
    api.startSession.mockResolvedValue(detail(0, 10));
    api.getScenario.mockResolvedValue(adminScenario);
    api.getAdminSession.mockResolvedValue({ ...detail(0, 10), state: { mis: [], counts: {}, goal_reached: false, last_trigger: null } });
    api.getAiSettings.mockReturnValue(new Promise(() => {}));   // the admin panel's model list is not under test
  });

  it('new session without ?session=: one current-session lookup, one start, one scenario view, and the URL becomes ?session=<id> by replace', async () => {
    await enter('/practice/sc1'); await settle();
    expect(calls()).toEqual({ current: 1, start: 1, get: 0, practice: 1 });
    expect(where().textContent).toBe('/practice/sc1?session=s1');
    expect(where().dataset.how).toBe('REPLACE');
  });

  it('resumed session without ?session=: one current-session lookup, no start, one scenario view', async () => {
    api.getCurrentSession.mockReset().mockResolvedValue(old());
    await enter('/practice/sc1'); await settle();
    expect(calls()).toEqual({ current: 1, start: 0, get: 0, practice: 1 });
    expect(where().textContent).toBe('/practice/sc1?session=s1');
  });

  it('new session: a turn sent as soon as the input shows stays on screen after all async work settles', async () => {
    const slow = held({ groups: [], scenarios: [scenario] });
    api.getPractice.mockReset().mockResolvedValueOnce({ groups: [], scenarios: [scenario] }).mockReturnValue(slow.p);   // any later view load ends after the turn
    await enter('/practice/sc1');
    await sendQuickTurn('hello', DONE);
    await act(async () => slow.open()); await settle();
    expect(screen.queryByText('hello')).not.toBeNull();
    expect(screen.queryByText('hi teacher')).not.toBeNull();
  });

  it('resumed session: a quick turn stays on screen after all async work settles, and the earlier turns stay too', async () => {
    api.getCurrentSession.mockReset().mockResolvedValue(old());
    const slow = held({ groups: [], scenarios: [scenario] });
    api.getPractice.mockReset().mockResolvedValueOnce({ groups: [], scenarios: [scenario] }).mockReturnValue(slow.p);
    await enter('/practice/sc1');
    expect(screen.queryByText('old question')).not.toBeNull();
    await sendQuickTurn('hello', [{ type: 'student', text: 'hi teacher', final: true }, { type: 'done', ended: false, turns: [turn(3, 'teacher', 'hello'), turn(4, 'student', 'hi teacher')] }]);
    await act(async () => slow.open()); await settle();
    for (const text of ['old question', 'old answer', 'hello', 'hi teacher']) expect(screen.queryByText(text)).not.toBeNull();
  });

  it('admin test chat without ?session=: initialises once and a quick turn stays on screen', async () => {
    const slow = held(adminScenario);
    api.getScenario.mockReset().mockResolvedValueOnce(adminScenario).mockReturnValue(slow.p);
    await enter('/admin/scenarios/sc1/test');
    await sendQuickTurn('hello', DONE);
    await act(async () => slow.open()); await settle();
    expect(screen.queryByText('hello')).not.toBeNull();
    expect(screen.queryByText('hi teacher')).not.toBeNull();
    expect({ current: n(api.getCurrentSession), start: n(api.startSession), scenario: n(api.getScenario), state: n(api.getAdminSession) }).toEqual({ current: 1, start: 1, scenario: 1, state: 1 });
    expect(where().textContent).toBe('/admin/scenarios/sc1/test?session=s1');
  });

  it('StrictMode: the screen still shows, the URL becomes ?session=<id>, at most two current-session lookups, and a 409 session_active start reuses that session', async () => {
    api.getCurrentSession.mockReset().mockResolvedValue(null);
    api.startSession.mockReset().mockResolvedValueOnce(detail(0, 10)).mockRejectedValue(sessionActive());
    await enter('/practice/sc1', { strict: true }); await settle();
    expect(where().textContent).toBe('/practice/sc1?session=s1');
    expect(n(api.getCurrentSession)).toBeLessThanOrEqual(2);
    expect(api.getSession).toHaveBeenCalledWith('s1');
  });

  it('entry with ?session= is unchanged: one session read, no current-session lookup, no start', async () => {
    await enter('/practice/sc1?session=s1'); await settle();
    expect(calls()).toEqual({ current: 0, start: 0, get: 1, practice: 1 });
    expect(where().textContent).toBe('/practice/sc1?session=s1');
  });

  it('another scenario in progress: shows the notice, and "go to the session in progress" initialises that scenario once', async () => {
    api.getCurrentSession.mockReset().mockResolvedValue(other());
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [scenario, { ...scenario, id: 'sc2', name: 'Jun' }] });
    render(<MemoryRouter initialEntries={['/practice/sc1']}><Where /><Routes><Route path="/practice/:id" element={<ChatScreen isAdminTest={false} />} /></Routes></MemoryRouter>);
    const go = await screen.findByRole('button', { name: 'Go to the session in progress' });
    expect(screen.getByText(/A practice session is already in progress\./)).not.toBeNull();
    expect(calls()).toEqual({ current: 1, start: 0, get: 0, practice: 0 });
    fireEvent.click(go);
    await screen.findByRole('textbox', { name: 'Message' }); await settle();
    expect(where().textContent).toBe('/practice/sc2?session=s1');
    expect(calls()).toEqual({ current: 2, start: 0, get: 0, practice: 1 });
  });
});

// #167: while a reply is on its way the seat that will answer shows a typing bubble; an end waits with one "report being prepared" line.
describe('ChatScreen typing indicator (#167)', () => {
  /** A turn stream the test feeds one event at a time; `drop()` ends it with a network error, `close()` ends it normally. */
  function channel() {
    const queue: (object | Error | null)[] = [];
    let wake: (() => void) | null = null;
    const put = (x: object | Error | null) => { queue.push(x); wake?.(); };
    async function* stream() {
      for (;;) {
        while (!queue.length) await new Promise<void>(r => { wake = r; });
        const x = queue.shift()!;
        if (x === null) return;
        if (x instanceof Error) throw x;
        yield x;
      }
    }
    return { stream: stream(), push: (ev: object) => act(async () => put(ev)), drop: () => act(async () => put(new TypeError('network error'))), close: () => act(async () => put(null)) };
  }
  const log = () => screen.getByRole('log');
  /** The bubble rows of one seat inside the conversation log. */
  const rows = (seat: 'student' | 'mentor') => [...log().querySelectorAll(`.msg.${seat}`)] as HTMLElement[];
  const typingIn = (row: HTMLElement | undefined) => !!row && row.textContent!.includes('Typing…');
  const anyTyping = () => log().textContent!.includes('Typing…');
  const report = { total: 1, reached: false, verdict: 'clean', rows: [{ name: 'Probing', desc: 'asks', count: 1, turns: [{ seq: 1, text: 'hello' }] }], summary: null };
  const endedWithReport = () => ({ ...detail(1, 10), session: { ...detail(1, 10).session, ended_at: AT }, report });

  async function sendText(text: string) {
    fireEvent.change(input(), { target: { value: text } });
    fireEvent.submit(input().form!);
    await waitFor(() => expect(input().disabled).toBe(true));
  }

  it('right after sending, the student seat (avatar + name) shows a typing bubble; the first partial line replaces it', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('hello');
    const seat = rows('student').at(-1);
    expect(typingIn(seat)).toBe(true);
    expect(seat!.querySelector('.pf')!.textContent).toBe('🙂');
    expect(seat!.querySelector('.nm')!.textContent).toBe('🙂 Mina');
    const bub = seat!.querySelector('.bub');
    await c.push({ type: 'student', text: 'I think', final: false });
    expect(anyTyping()).toBe(false);
    expect(rows('student')).toHaveLength(1);
    expect(rows('student')[0].querySelector('.bub')!.textContent).toBe('I think');
    // replaced in place: the typing row and its bubble are the same DOM nodes that now hold the line (no remount)
    expect(rows('student')[0]).toBe(seat);
    expect(rows('student')[0].querySelector('.bub')).toBe(bub);
    await c.push({ type: 'done', ended: false, turns: [turn(1, 'teacher', 'hello'), turn(2, 'student', 'I think so')] });
    await c.close();
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(anyTyping()).toBe(false);
  });

  it('help turn: after the fixed student line and the trigger, the mentor seat shows a typing bubble until the mentor line', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('Help');
    await c.push({ type: 'student', text: 'Let me ask my mentor.', final: true });
    expect(anyTyping()).toBe(false);
    expect(rows('mentor')).toHaveLength(0);
    await c.push({ type: 'trigger', trigger: 2 });
    const seat = rows('mentor').at(-1);
    expect(typingIn(seat)).toBe(true);
    expect(seat!.querySelector('.pf')!.textContent).toBe('🧑‍🏫');
    expect(seat!.querySelector('.nm')!.textContent).toBe('🧑‍🏫 Mentor');
    expect(rows('student').some(typingIn)).toBe(false);
    const bub = seat!.querySelector('.bub');
    await c.push({ type: 'mentor', text: 'Try asking', final: false });
    expect(anyTyping()).toBe(false);
    expect(rows('mentor')).toHaveLength(1);
    expect(rows('mentor')[0].querySelector('.bub')!.textContent).toBe('Try asking');
    expect(rows('mentor')[0]).toBe(seat);
    expect(rows('mentor')[0].querySelector('.bub')).toBe(bub);
    await c.close();
  });

  it('an error event leaves no typing bubble and returns the text to the input', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('hello');
    expect(anyTyping()).toBe(true);
    await c.push({ type: 'error', code: 'llm_failed', message: 'x', retryable: false });
    await c.close();
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe('hello');
    expect(anyTyping()).toBe(false);
  });

  it('a dropped stream (nothing recorded) leaves no typing bubble and returns the text to the input', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('hello');
    expect(anyTyping()).toBe(true);
    await c.drop();
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe('hello');
    expect(anyTyping()).toBe(false);
  });

  it('a dropped trigger turn leaves no mentor typing bubble', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('Help');
    await c.push({ type: 'student', text: 'Let me ask my mentor.', final: true });
    await c.push({ type: 'trigger', trigger: 2 });
    expect(anyTyping()).toBe(true);
    await c.drop();
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(anyTyping()).toBe(false);
  });

  it('an error event after the trigger leaves no mentor typing bubble and returns the text to the input', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('Help');
    await c.push({ type: 'student', text: 'Let me ask my mentor.', final: true });
    await c.push({ type: 'trigger', trigger: 2 });
    expect(typingIn(rows('mentor').at(-1))).toBe(true);
    await c.push({ type: 'error', code: 'provider_unavailable', message: 'x', retryable: true });
    expect(anyTyping()).toBe(false);
    expect(input().value).toBe('Help');
    await c.close();
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(anyTyping()).toBe(false);
  });

  // R1 F1: the report line goes as soon as the end is known to have failed, while the screen stays locked until cleanup.
  const waitLine = () => log().querySelector('.sys.wait');
  it('a typed END SESSION whose error frame arrives (stream still open) drops the report line at once', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('END SESSION');
    expect(waitLine()).not.toBeNull();
    await c.push({ type: 'error', code: 'provider_unavailable', message: 'turn failed', retryable: true });
    expect(input().value).toBe('END SESSION');
    expect(screen.getByText(/^No response was received\./)).toBeTruthy();
    expect(input().disabled).toBe(true);
    expect(waitLine()).toBeNull();
    await c.close();
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(waitLine()).toBeNull();
  });

  it('an End button rejected with 409 turn_in_progress drops the report line while the session refetch is still pending', async () => {
    await mount();
    let rejectEnd!: (e: ApiError) => void, finishRefetch!: (d: ReturnType<typeof detail>) => void;
    api.endSession.mockReturnValue(new Promise((_, reject) => { rejectEnd = reject; }));
    api.getSession.mockReturnValueOnce(new Promise(r => { finishRefetch = r; }));
    fireEvent.click(screen.getAllByRole('button', { name: 'End session' })[0]);
    expect(waitLine()).not.toBeNull();
    await act(async () => rejectEnd(new ApiError(409, { error: { code: 'turn_in_progress', message: 'turn in progress' } })));
    expect(screen.getByText(/^Your previous message is still being processed\./)).toBeTruthy();
    expect(api.getSession).toHaveBeenCalledTimes(2);
    expect(input().disabled).toBe(true);
    expect(waitLine()).toBeNull();
    await act(async () => finishRefetch(detail(0, 10)));
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(waitLine()).toBeNull();
  });

  it('the end button shows the "preparing the report" line until the report renders, then the line goes', async () => {
    await mount();
    let finish!: (r: typeof report) => void;
    api.endSession.mockReturnValue(new Promise(r => { finish = r; }));
    fireEvent.click(screen.getAllByRole('button', { name: 'End session' })[0]);
    expect(await within(log()).findByText('Preparing the session report…')).toBeTruthy();
    expect(anyTyping()).toBe(false);
    api.getSession.mockResolvedValue(endedWithReport());
    await act(async () => finish(report));
    await screen.findByText('Session analysis · question types');
    expect(within(log()).queryByText('Preparing the session report…')).toBeNull();
    expect(screen.getByText('The summary could not be generated. The classification above is complete.')).toBeTruthy();   // summary: null (#178)
  });

  it('a typed END SESSION shows the "preparing the report" line, not a student typing bubble, until the report renders', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('END SESSION');
    expect(within(log()).getByText('Preparing the session report…')).toBeTruthy();
    expect(anyTyping()).toBe(false);
    api.getSession.mockResolvedValue(endedWithReport());
    await c.push({ type: 'done', ended: true, report });
    await c.close();
    await screen.findByText('Session analysis · question types');
    expect(within(log()).queryByText('Preparing the session report…')).toBeNull();
  });

  it('the typing bubble carries screen-reader text once, its dots are aria-hidden, and reduced motion stops them', async () => {
    await mount();
    const c = channel();
    api.sendTurn.mockReturnValue(c.stream);
    await sendText('hello');
    const seat = rows('student').at(-1)!;
    expect(within(seat).getAllByText('Typing…')).toHaveLength(1);
    const dots = seat.querySelector('.dots');
    expect(dots).not.toBeNull();
    expect(dots!.getAttribute('aria-hidden')).toBe('true');
    expect(dots!.textContent).not.toContain('Typing');
    // jsdom does not apply media queries: the stylesheet must stop the dots under prefers-reduced-motion: reduce
    // read from the repo root (vitest's root; under jsdom import.meta.url is not a file URL, and CSS imports come back empty)
    const css = readFileSync('client/src/styles/components.css', 'utf8').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.dots i\s*\{[^}]*animation:/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: ?reduce\) ?\{[^@]*\.dots i\s*\{[^}]*animation: ?none/);
    await c.close();
  });
});

// #211: opening a chat shows the stored pictures and asks no model for one, however often it is opened.
describe('ChatScreen brief pictures (#211)', () => {
  const picture = (text: string) => ({ v: 1, w: 200, h: 100, shapes: [{ kind: 'text', x: 10, y: 20, text }] });
  const slots = { problem_drawing: picture('P'), solution_drawing: picture('S') };
  const draws = { generateBriefDrawing: vi.fn(), previewDrawing: vi.fn() };
  const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/practice/:id" element={<ChatScreen isAdminTest={false} />} /><Route path="/admin/scenarios/:id/test" element={<ChatScreen isAdminTest />} />
  </Routes></MemoryRouter>);
  const pictures = async () => [(await screen.findByRole('img', { name: 'Picture of the math problem' })).textContent, screen.getByRole('img', { name: 'Picture of the student’s solution' }).textContent];
  beforeEach(() => {
    Object.assign(api, draws);
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [{ ...scenario, student_solution: 's', ...slots }] });
    const { problem, situation, name, description } = scenario, tr = { name, description, problem, situation, student_solution: 's' };
    api.getScenario.mockResolvedValue({ ...scenario, status: 'draft', internal: { goal: '', baseline: '', drawing: '', misconceptions: [] },
      translations: { en: { ...tr, problem_drawing: { spec: slots.problem_drawing, source: { problem } }, solution_drawing: { spec: slots.solution_drawing, source: { problem, student_solution: 's' } } }, ko: tr } });
    api.getCurrentSession.mockResolvedValue(null);
    api.startSession.mockResolvedValue(detail(0, 10));
    api.getAdminSession.mockResolvedValue({ ...detail(0, 10), state: { mis: [], counts: {}, goal_reached: false } });
  });

  it.each([['the teacher chat', '/practice/sc1'], ['the admin test chat', '/admin/scenarios/sc1/test']])('%s: first open, reload and a new session show both pictures and generate none', async (_, path) => {
    for (const url of [path, `${path}?session=s1`, path]) {
      open(url);
      expect(await pictures()).toEqual(['P', 'S']);
      cleanup();
    }
    expect(draws.generateBriefDrawing).not.toHaveBeenCalled();
    expect(draws.previewDrawing).not.toHaveBeenCalled();
  });
});

// #212: "Start over" ends and saves the session on screen, then shows a new session of the same scenario in place.
describe('ChatScreen start over (#212)', () => {
  type Turns = ReturnType<typeof turn>[];
  const REPORT = { total: 1, reached: false, verdict: 'clean', rows: [{ name: 'Probing', desc: 'asks', count: 1, turns: [{ seq: 2, text: 'old question' }] }], summary: 'sum' };
  /** Another session than s1, or s1 with other columns. */
  const session = (id: string, turnCount: number, turns: Turns, o: { scenario_id?: string; ended_at?: string | null; report?: object | null; limit?: number } = {}) => {
    const { report = null, limit = 10, ...columns } = o, d = detail(turnCount, limit, turns);
    return { ...d, report, session: { ...d.session, id, ...columns } };
  };
  const GREETING = turn(1, 'student', 'hi, I am Mina');
  const OLD = [GREETING, turn(2, 'teacher', 'old question'), turn(3, 'student', 'old answer')];
  const running = () => session('s1', 1, OLD);
  const over = () => session('s1', 1, OLD, { ended_at: AT, report: REPORT });
  const fresh = (id = 's2') => session(id, 0, [GREETING]);
  const tr = { name: 'Mina', description: 'd', problem: 'p', chars: '', greet: '', aha: '', t1: '', t2: '', t3: '', confused: [], elicit: [], misconceptions: [], situation: '', student_solution: '' };
  const adminScenario = {
    id: 'sc1', slug: 'mina', status: 'published', lang: 'en', student_prefix: '🙂', mentor_prefix: '🧑‍🏫', grade: '3',
    internal: { baseline: '', drawing: '', reasoning: '', never: '', goal: 'g', prog: '', misconceptions: [{ text: 'mis-a' }] }, classification: { leverage: [{ name: 'Probing', desc: 'asks' }], object: [] },
    translations: { ko: tr, en: tr }, created_at: AT, updated_at: AT, groups: [], session_count: 0, teacher_session_count: 0,
  };

  /** A request the test settles by hand. */
  function pending<V>() {
    let resolve!: (v: V) => void, reject!: (e: unknown) => void;
    const p = new Promise<V>((a, b) => { resolve = a; reject = b; });
    return { p, resolve: (v: V) => act(async () => resolve(v)), reject: (e: unknown) => act(async () => reject(e)) };
  }
  function Where() {
    const l = useLocation(), how = useNavigationType(), go = useNavigate();
    return <><output data-testid="where" data-how={how}>{l.pathname + l.search}</output><button data-testid="leave" onClick={() => go('/elsewhere')} /><button data-testid="sc2" onClick={() => go('/practice/sc2')} /><button data-testid="back" onClick={() => go(-1)} /><button data-testid="forward" onClick={() => go(1)} /></>;
  }
  const where = () => screen.getByTestId('where');
  async function enter(url = '/practice/sc1?session=s1', o: { strict?: boolean } = {}) {
    const tree = (
      <MemoryRouter initialEntries={[url]}><Where /><Routes>
        <Route path="/practice/:id" element={<ChatScreen isAdminTest={false} />} />
        <Route path="/admin/scenarios/:id/test" element={<ChatScreen isAdminTest />} />
        <Route path="*" element={null} />
      </Routes></MemoryRouter>
    );
    render(o.strict ? <StrictMode>{tree}</StrictMode> : tree);
    await screen.findByRole('textbox', { name: 'Message' });
  }
  const log = () => within(screen.getByRole('log'));
  const bubbles = (seat = 'student') => [...screen.getByRole('log').querySelectorAll(`.msg.${seat}`)];
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  const press = () => fireEvent.click(button('Start over'));
  const dialog = () => screen.queryByRole('dialog', { name: 'Start over?' });
  const confirm = () => fireEvent.click(within(dialog()!).getByRole('button', { name: 'Start over' }));
  const NOTICE = /^A practice session is already in progress\./;
  const WAIT = 'Saving this session and starting a new one…', WAIT_ENDED = 'Starting a new session…';
  /** The new session s2 is on screen, and nothing of the old one is. */
  const showsNew = () => waitFor(() => {
    expect(bubbles()).toHaveLength(1);
    expect(bubbles('me')).toHaveLength(0);
    expect(input().disabled).toBe(false);
    expect(where().textContent).toMatch(/\?session=s2$/);
  });

  beforeEach(() => {
    vi.resetAllMocks();
    globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
    // jsdom has no showModal/close on <dialog>: open and close by the attribute.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
    api.getSession.mockResolvedValue(running());
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [scenario] });
    api.endSession.mockResolvedValue(REPORT);
    api.startSession.mockResolvedValue(fresh());
    api.getScenario.mockResolvedValue(adminScenario);
    api.getAiSettings.mockReturnValue(new Promise(() => {}));   // the admin panel's model list is not under test
  });

  it.each([
    ['in progress without a teacher turn', () => session('s1', 0, [GREETING]), false, false],
    ['in progress with one teacher turn', running, true, false],
    ['at the turn limit', () => session('s1', 1, OLD, { limit: 1 }), true, true],
    ['ended', over, true, true],
  ])('%s: the button is enabled or not, whatever the input is', async (_, loaded, enabled, inputLocked) => {
    api.getSession.mockResolvedValue(loaded());
    await enter();
    expect(button('Start over').disabled).toBe(!enabled);
    expect(input().disabled).toBe(inputLocked);
  });

  it('cancel: the dialog says where the conversation is saved, and nothing is requested', async () => {
    await enter();
    press();
    expect(dialog()!.textContent).toContain('saved to My history');
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Cancel' }));
    expect(dialog()).toBeNull();
    expect(api.endSession).not.toHaveBeenCalled();
    expect(api.startSession).not.toHaveBeenCalled();
    expect(log().queryByText('old question')).not.toBeNull();
  });

  it('confirm: everything is locked behind a waiting line, then the new session replaces the old one, address included', async () => {
    const end = pending<typeof REPORT>();
    api.endSession.mockReturnValue(end.p);
    await enter();
    fireEvent.change(input(), { target: { value: 'half a sentence' } });
    press(); confirm();
    expect(dialog()).toBeNull();
    expect(log().queryByText(WAIT)).not.toBeNull();
    expect(log().queryByText('Preparing the session report…')).toBeNull();
    expect(log().queryByText('old question')).not.toBeNull();
    expect(input().disabled).toBe(true);
    for (const name of ['Help', 'End session', 'Start over']) expect(button(name).disabled).toBe(true);
    expect(api.startSession).not.toHaveBeenCalled();
    await end.resolve(REPORT);
    await showsNew();
    expect(api.endSession.mock.calls).toEqual([['s1']]);
    expect(api.startSession.mock.calls).toEqual([[{ scenario_id: 'sc1' }]]);
    expect(log().queryByText(WAIT)).toBeNull();
    expect(input().value).toBe('');
    expect(document.activeElement).toBe(input());
    expect(button('Start over').disabled).toBe(true);
    expect(where().textContent).toBe('/practice/sc1?session=s2');
    expect(where().dataset.how).toBe('REPLACE');
    expect(api.getPractice).toHaveBeenCalledTimes(2);
    expect(api.getSession).toHaveBeenCalledTimes(1);
    expect(api.getCurrentSession).not.toHaveBeenCalled();
  });

  it('header and brief show the scenario as it is now, not as it was at entry', async () => {
    await enter();
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [{ ...scenario, description: 'new description', problem: 'new problem' }] });
    press(); confirm();
    await showsNew();
    expect(screen.queryByText('new description')).not.toBeNull();
    expect(screen.queryByText('new problem')).not.toBeNull();
  });

  it('the brief pictures follow the session on screen: after a start-over as they are now, after Back those of the other scenario, with none left over (#211)', async () => {
    const picture = (text: string) => ({ v: 1, w: 200, h: 100, shapes: [{ kind: 'text', x: 10, y: 20, text }] });
    const mina = (text: string) => ({ ...scenario, student_solution: 's', problem_drawing: picture(`problem ${text}`), solution_drawing: picture(`solution ${text}`) });
    const jun = { ...scenario, id: 'sc2', name: 'Jun', student_solution: 's', problem_drawing: picture('problem Jun'), solution_drawing: null };
    const pictures = () => screen.queryAllByRole('img', { name: /^Picture of/ }).map(x => x.textContent);
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [jun, mina('Mina')] });
    await enterByNotice();
    await waitFor(() => expect(pictures()).toEqual(['problem Mina', 'solution Mina']));
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [jun, mina('Mina, redrawn')] });
    press(); confirm();
    await showsNew();
    expect(pictures()).toEqual(['problem Mina, redrawn', 'solution Mina, redrawn']);
    api.getCurrentSession.mockResolvedValue(session('s9', 0, [turn(1, 'student', 'hi, I am Jun')], { scenario_id: 'sc2' }));
    fireEvent.click(screen.getByTestId('back'));
    await waitFor(() => expect(log().queryByText('hi, I am Jun')).not.toBeNull());
    expect(pictures()).toEqual(['problem Jun']);
  });

  it('starts the scenario of the session on screen, not the one in the address', async () => {
    await enter('/practice/scX?session=s1');
    press(); confirm();
    await showsNew();
    expect(api.startSession.mock.calls).toEqual([[{ scenario_id: 'sc1' }]]);
    expect(where().textContent).toBe('/practice/scX?session=s2');
  });

  it('admin test chat: the dialog names Conversations and the internal panel shows the new session’s state', async () => {
    api.getAdminSession.mockImplementation(async (id: string) => id === 's2'
      ? { ...fresh(), state: { mis: [0], counts: {}, goal_reached: false, last_trigger: null } }
      : { ...running(), state: { mis: [2], counts: { Probing: 1 }, goal_reached: true, last_trigger: 3 } });
    await enter('/admin/scenarios/sc1/test?session=s1');
    const panel = () => screen.getByRole('complementary', { name: 'Internal state' }).textContent;
    expect(panel()).toContain('Trigger 3 · Goal reached');
    press();
    expect(dialog()!.textContent).toContain('saved to Conversations');
    confirm();
    await showsNew();
    expect(api.getScenario).toHaveBeenCalledTimes(2);
    expect(api.getAdminSession.mock.calls).toEqual([['s1'], ['s2']]);
    expect(panel()).toContain('None yet');
    expect(panel()).toContain('0/2mis-a');
    expect(panel()).toContain('Probing0');
    expect(where().textContent).toBe('/admin/scenarios/sc1/test?session=s2');
  });

  it('ended screen: one press starts the new session without a dialog and without another end', async () => {
    api.getSession.mockResolvedValue(over());
    const start = pending<ReturnType<typeof fresh>>();
    api.startSession.mockReturnValue(start.p);
    await enter();
    press();
    expect(dialog()).toBeNull();
    expect(log().queryByText(WAIT_ENDED)).not.toBeNull();
    expect(button('Start over').disabled).toBe(true);
    await start.resolve(fresh());
    await showsNew();
    expect(screen.queryByText('Session analysis · question types')).toBeNull();
    expect(api.endSession).not.toHaveBeenCalled();
    expect(api.startSession).toHaveBeenCalledTimes(1);
  });

  it('an end whose summary could not be made still leads to the new session (#178)', async () => {
    api.endSession.mockResolvedValue({ ...REPORT, summary: null });
    await enter();
    press(); confirm();
    await showsNew();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('StrictMode: the new session shows and its id is in the address', async () => {
    await enter(undefined, { strict: true });
    press(); confirm();
    await showsNew();
    expect(api.endSession).toHaveBeenCalledTimes(1);
    expect(api.startSession).toHaveBeenCalledTimes(1);
  });

  it('the new greeting is a new row in the log, not the old one reused', async () => {
    await enter();
    const before = bubbles()[0];
    press(); confirm();
    await showsNew();
    expect(bubbles()[0].textContent).toBe(before.textContent);
    expect(bubbles()[0]).not.toBe(before);
  });

  const rejected = (status: number, code: string, details?: object) => new ApiError(status, { error: { code, message: 'x', details } } as ConstructorParameters<typeof ApiError>[1]);
  const alert = () => screen.queryByRole('alert')?.textContent;
  const FAILED = 'The new session could not be started. Your previous conversation is saved. Press "Start over" to try again.';
  /** The old conversation is still on screen, ended, with its report. */
  const showsOldEnded = () => waitFor(() => {
    expect(button('Start over').disabled).toBe(false);
    expect(log().queryByText('old answer')).not.toBeNull();
    expect(log().queryByText('Session analysis · question types')).not.toBeNull();
    expect(log().queryByText(/^Session ended/)).not.toBeNull();
  });

  it('end rejected with turn_in_progress: the End button’s notice, no start, the session stays in progress', async () => {
    const end = pending<never>(), reread = pending<ReturnType<typeof running>>();
    api.endSession.mockReturnValue(end.p);
    await enter();
    api.getSession.mockReturnValue(reread.p);
    press(); confirm();
    await end.reject(rejected(409, 'turn_in_progress'));
    expect(alert()).toMatch(/^Your previous message is still being processed\./);
    expect(log().queryByText(WAIT)).toBeNull();
    expect(input().disabled).toBe(true);
    await reread.resolve(running());
    expect(button('Start over').disabled).toBe(false);
    expect(document.activeElement).toBe(input());
    expect(log().queryByText(/^Session ended/)).toBeNull();
    expect(api.startSession).not.toHaveBeenCalled();
    expect(where().textContent).toBe('/practice/sc1?session=s1');
  });

  it('end lost on the network: an error and no start; if the session turns out ended, the next press only starts', async () => {
    await enter();
    api.endSession.mockRejectedValue(new TypeError('network error'));
    api.getSession.mockResolvedValue(over());
    press(); confirm();
    await showsOldEnded();
    expect(alert()).toBeTruthy();
    expect(api.startSession).not.toHaveBeenCalled();
    press();
    expect(dialog()).toBeNull();
    await showsNew();
    expect(api.endSession).toHaveBeenCalledTimes(1);
    expect(alert()).toBeUndefined();
  });

  it('end answered with session_ended (ended in another tab): goes on to the new session', async () => {
    api.endSession.mockRejectedValue(rejected(409, 'session_ended'));
    await enter();
    press(); confirm();
    await showsNew();
    expect(alert()).toBeUndefined();
    expect(api.startSession).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a server error', () => rejected(500, 'internal')],
    ['a lost network', () => new TypeError('network error')],
    ['session_active without a session id', () => rejected(409, 'session_active')],
  ])('start fails with %s: the old conversation shows ended with its report, and the next press only starts again', async (_, failure) => {
    await enter();
    api.startSession.mockRejectedValueOnce(failure());
    api.getSession.mockResolvedValue(over());
    press(); confirm();
    await showsOldEnded();
    expect(alert()).toBe(FAILED);
    expect(log().queryByText(WAIT)).toBeNull();
    expect(document.activeElement).toBe(button('Start over'));
    expect(screen.queryByRole('button', { name: 'Choose a student' })).toBeNull();
    press();
    expect(dialog()).toBeNull();
    await showsNew();
    expect(alert()).toBeUndefined();
    expect(api.endSession).toHaveBeenCalledTimes(1);
    expect(api.startSession).toHaveBeenCalledTimes(2);
  });

  it('start and the re-read both fail: the old conversation stays with the error, and the next attempt gets past session_ended', async () => {
    await enter();
    api.startSession.mockRejectedValueOnce(new TypeError('network error'));
    api.getSession.mockRejectedValue(new TypeError('network error'));
    press(); confirm();
    await waitFor(() => expect(button('Start over').disabled).toBe(false));
    expect(alert()).toBe(FAILED);
    expect(log().queryByText('old answer')).not.toBeNull();
    api.endSession.mockRejectedValue(rejected(409, 'session_ended'));
    press(); confirm();
    await showsNew();
  });

  it.each([['forbidden', 403], ['not_found', 404]] as const)('teacher, start rejected with %s: says why and leads to the student list', async (code, status) => {
    await enter();
    api.startSession.mockRejectedValue(rejected(status, code));
    api.getSession.mockResolvedValue(over());
    press(); confirm();
    await showsOldEnded();
    expect(alert()).toMatch(/^A new session with this student cannot be started right now:.* saved in My history\.$/);
    fireEvent.click(button('Choose a student'));
    expect(where().textContent).toBe('/practice');
  });

  it('admin test chat, start rejected with not_found: says why and leads to the scenario list', async () => {
    api.getAdminSession.mockResolvedValue({ ...running(), state: { mis: [0], counts: {}, goal_reached: false, last_trigger: null } });
    await enter('/admin/scenarios/sc1/test?session=s1');
    api.startSession.mockRejectedValue(rejected(404, 'not_found'));
    api.getSession.mockResolvedValue(over());
    press(); confirm();
    await showsOldEnded();
    expect(alert()).toBe('A new session cannot be started for this scenario. It may have been deleted.');
    fireEvent.click(button('Back to scenarios'));
    expect(where().textContent).toBe('/admin/scenarios');
  });

  it('start rejected with session_active for the same scenario: that session is shown and is in the address', async () => {
    await enter();
    api.startSession.mockRejectedValue(rejected(409, 'session_active', { session_id: 's9' }));
    api.getSession.mockImplementation(async (id: string) => session(id, 1, [GREETING, turn(2, 'teacher', 'asked in the other tab')]));
    press(); confirm();
    await waitFor(() => expect(where().textContent).toBe('/practice/sc1?session=s9'));
    expect(log().queryByText('asked in the other tab')).not.toBeNull();
    expect(log().queryByText('old question')).toBeNull();
    expect(button('Start over').disabled).toBe(false);
    expect(alert()).toBeUndefined();
  });

  it('teacher, start rejected with session_active for another scenario: the notice, and its button opens the session in progress, not the old one', async () => {
    const other = () => session('s9', 0, [turn(1, 'student', 'hi, I am Jun')], { scenario_id: 'sc2' }), current = pending<ReturnType<typeof other>>();
    await enter();
    api.startSession.mockRejectedValue(rejected(409, 'session_active', { session_id: 's9' }));
    api.getSession.mockResolvedValue(other());
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [scenario, { ...scenario, id: 'sc2', name: 'Jun' }] });
    api.getCurrentSession.mockReturnValue(current.p);
    fireEvent.change(input(), { target: { value: 'half a sentence' } });
    press(); confirm();
    fireEvent.click(await screen.findByRole('button', { name: 'Go to the session in progress' }));
    expect(screen.queryByText('old question')).toBeNull();
    await current.resolve(other());
    await waitFor(() => expect(log().queryByText('hi, I am Jun')).not.toBeNull());
    expect(where().textContent).toBe('/practice/sc2?session=s9');
    expect(api.getSession.mock.calls).toEqual([['s1'], ['s9']]);
    expect(input().value).toBe('');
  });

  it('the view fails to load after the start: the next press shows the session already started, not a third one', async () => {
    await enter();
    api.getPractice.mockRejectedValueOnce(new TypeError('network error'));
    api.startSession.mockReset().mockResolvedValueOnce(fresh()).mockRejectedValue(rejected(409, 'session_active', { session_id: 's2' }));
    api.getSession.mockImplementation(async (id: string) => id === 's2' ? fresh() : over());
    press(); confirm();
    await showsOldEnded();
    expect(alert()).toBe(FAILED);
    expect(where().textContent).toBe('/practice/sc1?session=s1');
    press();
    await showsNew();
    expect(api.startSession).toHaveBeenCalledTimes(2);
    expect(api.endSession).toHaveBeenCalledTimes(1);
  });

  it('two presses on the dialog’s button in a row: one end and one start', async () => {
    await enter();
    press();
    const yes = within(dialog()!).getByRole('button', { name: 'Start over' });
    await act(async () => { yes.click(); yes.click(); });
    await showsNew();
    expect(api.endSession).toHaveBeenCalledTimes(1);
    expect(api.startSession).toHaveBeenCalledTimes(1);
  });

  it('two presses in a row on an ended screen: one start', async () => {
    api.getSession.mockResolvedValue(over());
    await enter();
    const b = button('Start over');
    await act(async () => { b.click(); b.click(); });
    await showsNew();
    expect(api.endSession).not.toHaveBeenCalled();
    expect(api.startSession).toHaveBeenCalledTimes(1);
  });

  it('a change of scenario in the address afterwards does not bring the old session back', async () => {
    await enter();
    press(); confirm();
    await showsNew();
    api.getCurrentSession.mockResolvedValue(fresh());
    fireEvent.click(screen.getByTestId('sc2'));
    await screen.findByText(NOTICE);
    expect(screen.queryByText('old question')).toBeNull();
    expect(where().textContent).toBe('/practice/sc2');
  });

  it('leaving during the end: no session is started', async () => {
    const end = pending<typeof REPORT>();
    api.endSession.mockReturnValue(end.p);
    await enter();
    press(); confirm();
    fireEvent.click(screen.getByTestId('leave'));
    await end.resolve(REPORT);
    expect(api.startSession).not.toHaveBeenCalled();
    expect(where().textContent).toBe('/elsewhere');
  });

  it('leaving during the start: the address of the next page is left alone', async () => {
    const start = pending<ReturnType<typeof fresh>>();
    api.startSession.mockReturnValue(start.p);
    await enter();
    press(); confirm();
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('leave'));
    await start.resolve(fresh());
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(where().textContent).toBe('/elsewhere');
  });

  /** Enters sc2 while sc1/s1 is in progress and goes to s1 by the notice: the same route, so Back leads to another scenario on the same screen. */
  async function enterByNotice(sibling?: ReactNode) {
    api.getCurrentSession.mockResolvedValue(running());
    render(<MemoryRouter initialEntries={['/practice/sc2']}><Where /><Routes><Route path="/practice/:id" element={<ChatScreen isAdminTest={false} />} /></Routes>{sibling}</MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Go to the session in progress' }));
    await waitFor(() => expect(where().textContent).toBe('/practice/sc1?session=s1'));
  }
  const settled = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

  it('Back to another scenario during the end: no session is started, and that page is a fresh entry', async () => {
    const end = pending<typeof REPORT>();
    api.endSession.mockReturnValue(end.p);
    await enterByNotice();
    press(); confirm();
    fireEvent.click(screen.getByTestId('back'));
    await end.resolve(REPORT); await settled();
    expect(api.startSession).not.toHaveBeenCalled();
    expect(where().textContent).toBe('/practice/sc2');
    expect(screen.queryByText(NOTICE)).not.toBeNull();
    expect(screen.queryByText('old question')).toBeNull();
  });

  it('Back to another scenario during the start: the address of that page is left alone', async () => {
    const start = pending<ReturnType<typeof fresh>>();
    api.startSession.mockReturnValue(start.p);
    await enterByNotice();
    press(); confirm();
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('back'));
    await start.resolve(fresh()); await settled();
    expect(where().textContent).toBe('/practice/sc2');
    expect(screen.queryByText(NOTICE)).not.toBeNull();
    expect(screen.queryByText('old question')).toBeNull();
  });

  /** Back to sc2, where the notice shows because s1 is still in progress. */
  async function goBack() {
    fireEvent.click(screen.getByTestId('back'));
    await screen.findByText(NOTICE);
    expect(where().textContent).toBe('/practice/sc2');
  }
  /** Back to sc2 while a start-over runs: that page waits for it, so the old conversation stays, locked. */
  async function backWhileStarting() {
    fireEvent.click(screen.getByTestId('back')); await settled();
    expect(where().textContent).toBe('/practice/sc2');
    expect(log().queryByText('old question')).not.toBeNull();
    expect(input().disabled).toBe(true);
  }
  const goToActive = () => fireEvent.click(screen.getByRole('button', { name: 'Go to the session in progress' }));

  it('Back and return during an ordinary turn: the controls stay locked and the reply appears', async () => {
    await enterByNotice();
    const g = gated([{ type: 'student', text: 'latest reply', final: true }, { type: 'done', ended: false, turns: [turn(4, 'teacher', 'late'), turn(5, 'student', 'latest reply')] }]);
    api.sendTurn.mockReturnValue(g.stream);
    await sendAndWaitBusy('late');
    await goBack(); goToActive(); await settled();
    expect(where().textContent).toBe('/practice/sc1?session=s1');
    expect(input().disabled).toBe(true);
    expect(button('Start over').disabled).toBe(true);
    await act(async () => g.open()); await settled();
    expect(log().queryByText('latest reply')).not.toBeNull();
    expect(input().disabled).toBe(false);
  });

  it('Back and return during End: the controls stay locked, then the ended session and its report appear', async () => {
    const end = pending<typeof REPORT>();
    api.endSession.mockReturnValue(end.p);
    await enterByNotice();
    fireEvent.click(button('End session'));
    await goBack(); goToActive(); await settled();
    expect(input().disabled).toBe(true);
    expect(button('Start over').disabled).toBe(true);
    api.getSession.mockResolvedValue(over());
    await end.resolve(REPORT);
    await showsOldEnded();
    expect(input().disabled).toBe(true);
  });

  it('Back and return during a start-over: nothing is read meanwhile, then the session in the address shows as it now is, and Start over opens the new one', async () => {
    const end = pending<typeof REPORT>();
    api.endSession.mockReturnValue(end.p);
    await enterByNotice();
    api.getCurrentSession.mockClear();
    press(); confirm();
    await backWhileStarting();
    fireEvent.click(screen.getByTestId('forward')); await settled();
    expect(log().queryByText(WAIT)).not.toBeNull();
    expect(input().disabled).toBe(true);
    expect(api.getCurrentSession).not.toHaveBeenCalled();
    expect(api.getSession).not.toHaveBeenCalled();
    api.getSession.mockResolvedValue(over());
    await end.resolve(REPORT);
    await showsOldEnded(); await settled();
    expect(where().textContent).toBe('/practice/sc1?session=s1');
    expect(alert()).toBeUndefined();
    expect(api.startSession).not.toHaveBeenCalled();
    press();
    await showsNew(); await settled();
    expect(where().textContent).toBe('/practice/sc1?session=s2');
    expect(log().queryByText('old question')).toBeNull();
    expect(document.activeElement).toBe(input());
    expect(api.startSession.mock.calls).toEqual([[{ scenario_id: 'sc1' }]]);
  });

  it.each([
    ['answered', (s: ReturnType<typeof pending<ReturnType<typeof fresh>>>) => s.resolve(fresh())],
    ['rejected with session_active', (s: ReturnType<typeof pending<ReturnType<typeof fresh>>>) => s.reject(rejected(409, 'session_active', { session_id: 's2' }))],
    ['lost', (s: ReturnType<typeof pending<ReturnType<typeof fresh>>>) => s.reject(new TypeError('network error'))],
  ])('a start %s after Back: nothing more is read for the student just left', async (_, settle) => {
    const start = pending<ReturnType<typeof fresh>>();
    api.startSession.mockReturnValue(start.p);
    await enterByNotice();
    press(); confirm();
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    await backWhileStarting();
    api.getPractice.mockClear(); api.getSession.mockClear();
    await settle(start); await settled();
    expect(api.getPractice).not.toHaveBeenCalled();
    expect(api.getSession).not.toHaveBeenCalled();
    expect(where().textContent).toBe('/practice/sc2');
    expect(screen.queryByText(NOTICE)).not.toBeNull();
  });

  it('an end rejected after Back shows nothing, and the conversation can be used again on return', async () => {
    const end = pending<never>();
    api.endSession.mockReturnValue(end.p);
    await enterByNotice();
    press(); confirm();
    await backWhileStarting();
    await end.reject(rejected(409, 'turn_in_progress')); await screen.findByText(NOTICE);
    expect(screen.queryByRole('alert')).toBeNull();
    goToActive(); await settled();
    expect(alert()).toBeUndefined();
    expect(input().disabled).toBe(false);
    expect(button('Start over').disabled).toBe(false);
  });

  it('Back while the dialog is open: it does not open again on return', async () => {
    await enterByNotice();
    press();
    await goBack(); goToActive(); await settled();
    expect(log().queryByText('old question')).not.toBeNull();
    expect(dialog()).toBeNull();
  });

  it('a failed start-over leaves no error on the chat of another student', async () => {
    const jun = () => session('s9', 0, [turn(1, 'student', 'hi, I am Jun')], { scenario_id: 'sc2' });
    await enterByNotice();
    api.startSession.mockRejectedValueOnce(rejected(403, 'forbidden')).mockResolvedValue(jun());
    api.getSession.mockResolvedValue(over());
    api.getCurrentSession.mockResolvedValue(null);
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [scenario, { ...scenario, id: 'sc2', name: 'Jun' }] });
    press(); confirm();
    await showsOldEnded();
    expect(alert()).toBeTruthy();
    fireEvent.click(screen.getByTestId('back'));
    await waitFor(() => expect(log().queryByText('hi, I am Jun')).not.toBeNull());
    expect(where().textContent).toBe('/practice/sc2?session=s9');
    expect(alert()).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Choose a student' })).toBeNull();
  });

  it('Back during the view load of the new session: the address of that page is left alone', async () => {
    const load = pending<object>();
    await enterByNotice();
    api.getPractice.mockReturnValue(load.p);
    press(); confirm();
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    await backWhileStarting();
    await load.resolve({ groups: [], scenarios: [scenario] }); await settled();
    expect(where().textContent).toBe('/practice/sc2');
    expect(screen.queryByText(NOTICE)).not.toBeNull();
  });

  it('Back while a failed start-over reads the old session again: the other student’s chat shows nothing of it and keeps its focus', async () => {
    const reread = pending<ReturnType<typeof over>>();
    await enterByNotice();
    api.startSession.mockRejectedValueOnce(new TypeError('network error')).mockResolvedValue(session('s9', 0, [turn(1, 'student', 'hi, I am Jun')], { scenario_id: 'sc2' }));
    api.getSession.mockReturnValue(reread.p);
    api.getCurrentSession.mockResolvedValue(null);
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [scenario, { ...scenario, id: 'sc2', name: 'Jun' }] });
    press(); confirm();
    await waitFor(() => expect(alert()).toBe(FAILED));
    await backWhileStarting();
    act(() => button('Other students').focus());
    await reread.resolve(over());
    await waitFor(() => expect(log().queryByText('hi, I am Jun')).not.toBeNull());
    expect(log().queryByText(WAIT)).toBeNull();
    expect(log().queryByText('old question')).toBeNull();
    expect(alert()).toBeUndefined();
    expect(input().disabled).toBe(false);
    expect(document.activeElement).toBe(button('Other students'));
  });

  it('return during a start-over that meets another scenario’s session: the notice, with no old conversation behind it', async () => {
    const end = pending<typeof REPORT>();
    api.endSession.mockReturnValue(end.p);
    await enterByNotice();
    press(); confirm();
    await backWhileStarting();
    api.getSession.mockResolvedValueOnce(over()).mockResolvedValue(session('s9', 0, [turn(1, 'student', 'hi, I am Jun')], { scenario_id: 'sc2' }));
    api.startSession.mockRejectedValue(rejected(409, 'session_active', { session_id: 's9' }));
    fireEvent.click(screen.getByTestId('forward')); await settled();
    await end.resolve(REPORT);
    await showsOldEnded();
    press();
    await screen.findByText(NOTICE); await settled();
    api.getCurrentSession.mockReturnValue(new Promise(() => {}));
    goToActive();
    expect(screen.queryByText('old question')).toBeNull();
  });

  it.each([
    ['fails', (s: ReturnType<typeof pending<ReturnType<typeof fresh>>>) => s.reject(rejected(500, 'internal')), () => api.startSession.mockResolvedValue(fresh())],
    ['succeeds', (s: ReturnType<typeof pending<ReturnType<typeof fresh>>>) => s.resolve(fresh()), () => api.startSession.mockRejectedValue(rejected(409, 'session_active', { session_id: 's2' }))],
  ])('return during a start-over whose start %s: the ended session without an error, no start by itself, and the next press opens the new one', async (_, settle, then) => {
    const start = pending<ReturnType<typeof fresh>>();
    api.startSession.mockReturnValue(start.p);
    await enterByNotice();
    press(); confirm();
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    await backWhileStarting();
    fireEvent.click(screen.getByTestId('forward')); await settled();
    api.getSession.mockImplementation(async (id: string) => id === 's1' ? over() : fresh());
    await settle(start);
    await showsOldEnded(); await settled();
    expect(alert()).toBeUndefined();
    expect(input().disabled).toBe(true);
    expect(where().textContent).toBe('/practice/sc1?session=s1');
    expect(api.startSession).toHaveBeenCalledTimes(1);
    then(); press();
    expect(dialog()).toBeNull();
    await showsNew();
    expect(api.startSession).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['returns', 'forward', '/practice/sc1?session=s1'],
    ['leaves', 'back', '/practice/sc2'],
  ])('the new session arrives as the user %s, after the page is drawn and before its effects: page and address agree', async (_, way, drawn) => {
    let load!: (v: object) => void, atCommit = () => {};
    /** A commit that takes longer than React's time slice, so its effects run in a later task, and the answer that arrives in between. */
    function SlowCommit() {
      const { pathname, search } = useLocation();
      useLayoutEffect(() => {
        if (pathname + search !== drawn) return;
        for (const t0 = performance.now(); performance.now() - t0 < 10;);
        atCommit();
      }, [pathname, search]);
      return null;
    }
    await enterByNotice(<SlowCommit />);
    api.getPractice.mockReturnValueOnce(new Promise(r => { load = r; }));
    press(); confirm();
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    if (way === 'forward') await backWhileStarting();
    api.getSession.mockResolvedValue(over());
    api.getCurrentSession.mockResolvedValue(fresh());
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;   // act would run the effects with the commit
    atCommit = () => load({ groups: [], scenarios: [scenario] });
    try { screen.getByTestId(way).click(); await new Promise(r => setTimeout(r, 100)); } finally { env.IS_REACT_ACT_ENVIRONMENT = true; }
    if (way === 'back') { expect(where().textContent).toBe('/practice/sc2'); expect(screen.queryByText(NOTICE)).not.toBeNull(); return; }
    expect(where().textContent).toBe('/practice/sc1?session=s1');
    await showsOldEnded();
  });

  it('admin test chat: leaving during the scenario load or the state read of the new session: no further read, and the next page keeps its address', async () => {
    const load = pending<typeof adminScenario>(), state = pending<object>(), first = { ...running(), state: { mis: [0], counts: {}, goal_reached: false, last_trigger: null } };
    api.getAdminSession.mockResolvedValue(first);
    await enter('/admin/scenarios/sc1/test?session=s1');
    api.getScenario.mockReturnValueOnce(load.p);
    press(); confirm();
    await waitFor(() => expect(api.getScenario).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('leave'));
    await load.resolve(adminScenario); await settled();
    expect(api.getAdminSession.mock.calls).toEqual([['s1']]);

    cleanup();
    await enter('/admin/scenarios/sc1/test?session=s1');
    api.getAdminSession.mockClear().mockReturnValue(state.p);
    press(); confirm();
    await waitFor(() => expect(api.getAdminSession.mock.calls).toEqual([['s2']]));
    fireEvent.click(screen.getByTestId('leave'));
    await state.resolve(first); await settled();
    expect(where().textContent).toBe('/elsewhere');
  });

  it('Back and return while a failed start-over reads the old session again: the ended session, without the error of the start-over that was left', async () => {
    const reread = pending<ReturnType<typeof over>>();
    await enterByNotice();
    api.startSession.mockRejectedValueOnce(new TypeError('network error'));
    api.getSession.mockReturnValueOnce(reread.p);
    press(); confirm();
    await waitFor(() => expect(alert()).toBe(FAILED));
    await backWhileStarting();
    fireEvent.click(screen.getByTestId('forward')); await settled();
    api.getSession.mockResolvedValue(over());
    await reread.resolve(over());
    await showsOldEnded(); await settled();
    expect(alert()).toBeUndefined();
  });

  it('Back while a failed start-over reads the old session again: what it read is not shown while the next page loads', async () => {
    const reread = pending<ReturnType<typeof over>>();
    await enterByNotice();
    api.startSession.mockRejectedValueOnce(new TypeError('network error'));
    api.getSession.mockReturnValueOnce(reread.p);
    api.getCurrentSession.mockReturnValue(new Promise(() => {}));
    press(); confirm();
    await waitFor(() => expect(alert()).toBe(FAILED));
    await backWhileStarting();
    await reread.resolve(over()); await settled();
    expect(log().queryByText('Session analysis · question types')).toBeNull();
  });

  it.each([
    ['lost', new TypeError('offline')],
    ['rejected with session_active', rejected(409, 'session_active', { session_id: 's9' })],
  ])('a page left while its own start runs, the start %s: no error and no read for it on the next page', async (_, reason) => {
    const start = pending<never>();
    await enterByNotice();
    api.getCurrentSession.mockResolvedValue(null);
    api.startSession.mockReturnValue(start.p);
    fireEvent.click(screen.getByTestId('back'));
    await waitFor(() => expect(api.startSession.mock.calls).toEqual([[{ scenario_id: 'sc2' }]]));
    fireEvent.click(screen.getByTestId('forward')); await settled();
    api.getSession.mockClear();
    await start.reject(reason); await settled();
    expect(alert()).toBeUndefined();
    expect(log().queryByText('old question')).not.toBeNull();
    expect(api.getSession).not.toHaveBeenCalled();
  });

  it('Back, return and Back during a start-over: only the last page reads, once', async () => {
    const end = pending<typeof REPORT>();
    api.endSession.mockReturnValue(end.p);
    await enterByNotice();
    api.getCurrentSession.mockClear();
    press(); confirm();
    for (const way of ['back', 'forward', 'back']) { fireEvent.click(screen.getByTestId(way)); await settled(); }
    await end.resolve(REPORT);
    await screen.findByText(NOTICE); await settled();
    expect(api.getCurrentSession).toHaveBeenCalledTimes(1);
    expect(api.getSession).not.toHaveBeenCalled();
  });

  it('Start over waits for the read of the address on screen', async () => {
    await enterByNotice(); await settled();
    expect(button('Start over').disabled).toBe(false);
    api.getCurrentSession.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByTestId('back')); await settled();
    expect(button('Start over').disabled).toBe(true);
  });

  it.each([
    ['an ordinary turn', async () => {
      const g = gated([{ type: 'student', text: 'latest reply', final: true }, { type: 'done', ended: false, turns: [turn(4, 'teacher', 'late'), turn(5, 'student', 'latest reply')] }]);
      api.sendTurn.mockReturnValue(g.stream);
      await sendAndWaitBusy('late');
      return async () => act(async () => g.open());
    }],
    ['End', async () => {
      const end = pending<typeof REPORT>();
      api.endSession.mockReturnValue(end.p);
      fireEvent.click(button('End session'));
      return () => end.resolve(REPORT);
    }],
  ])('%s finishing after the read of the next address failed: the error stays in place of the conversation, until the next address', async (_, begin) => {
    await enterByNotice();
    const finish = await begin();
    api.getCurrentSession.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(screen.getByTestId('back'));
    await waitFor(() => expect(alert()).toBeTruthy());
    expect(screen.queryByRole('log')).toBeNull();
    await finish(); await settled();
    expect(alert()).toBeTruthy();
    expect(screen.queryByRole('log')).toBeNull();
    fireEvent.click(screen.getByTestId('forward')); await settled();
    expect(alert()).toBeUndefined();
    expect(log().queryByText('old question')).not.toBeNull();
    expect(button('Start over').disabled).toBe(false);
  });

  it('End finishing on the chat of another student: Start over is not offered for the conversation it brings back', async () => {
    const end = pending<typeof REPORT>();
    api.endSession.mockReturnValue(end.p);
    await enterByNotice();
    fireEvent.click(button('End session'));
    api.getCurrentSession.mockResolvedValue(null);
    api.startSession.mockResolvedValue(session('s9', 0, [turn(1, 'student', 'hi, I am Jun')], { scenario_id: 'sc2' }));
    api.getPractice.mockResolvedValue({ groups: [], scenarios: [scenario, { ...scenario, id: 'sc2', name: 'Jun' }] });
    fireEvent.click(screen.getByTestId('back'));
    await waitFor(() => expect(where().textContent).toBe('/practice/sc2?session=s9'));
    api.getSession.mockResolvedValue(over());
    await end.resolve(REPORT); await settled();
    expect(button('Start over').disabled).toBe(true);
  });

  it('the read for a page left behind answers during a start-over: it starts nothing', async () => {
    const current = pending<null>(), start = pending<ReturnType<typeof fresh>>();
    await enterByNotice();
    api.getCurrentSession.mockReturnValue(current.p);
    api.startSession.mockReturnValue(start.p);
    fireEvent.click(screen.getByTestId('back')); await settled();
    fireEvent.click(screen.getByTestId('forward')); await settled();
    press(); confirm(); await settled();
    await current.resolve(null); await settled();
    expect(api.startSession.mock.calls).toEqual([[{ scenario_id: 'sc1' }]]);
    await start.resolve(fresh());
    await showsNew();
  });

  // The invariant behind the single cases: one pretend server, every request held, and the user leaves while a given request of the start-over is held.
  // The pressed session is always sc1/s3; the path says what lies before it in the history.
  const PRESSED = '/practice/sc1?session=s3';
  const PATHS = {
    'stays': { history: [], moves: [] },
    'goes Back': { history: ['/practice/sc2'], moves: ['back'] },
    'goes Back to a saved session': { history: ['/practice/sc2?session=s9'], moves: ['back'] },
    'goes Back and Forward': { history: ['/practice/sc2'], moves: ['back', 'forward'] },
    'goes Back and returns by the notice': { history: ['/practice/sc2'], moves: ['back', 'notice'] },
    'goes Back twice, to another session of the same scenario': { history: ['/practice/sc1?session=s1', '/practice/sc2'], moves: ['back', 'back'] },
    'goes Back twice, to a third scenario': { history: ['/practice/sc3?session=s4', '/practice/sc2'], moves: ['back', 'back'] },
  };
  /** The requests a start-over makes in each outcome, in order: the moments at which it can be left. A `get` is the read for an adoption or after a failure. */
  const OUTCOMES = {
    'the end fails': ['end', 'get'],
    'the start succeeds': ['end', 'start', 'practice'],
    'the start fails': ['end', 'start', 'get'],
    'another tab started the same scenario': ['end', 'start', 'get', 'practice'],
    'another tab started another scenario': ['end', 'start', 'get'],
  };
  type Outcome = keyof typeof OUTCOMES;
  /** The notice shows on sc2 only while a session of sc1 is in progress. */
  const hasNotice = (o: Outcome, leftAt: string) => o === 'the end fails' || (leftAt !== 'end' && (o === 'the start succeeds' || o === 'another tab started the same scenario'));
  const ROWS = (Object.keys(OUTCOMES) as Outcome[]).flatMap(o => (Object.keys(PATHS) as (keyof typeof PATHS)[]).flatMap((path): [Outcome, keyof typeof PATHS, string, string][] => {
    if (path === 'stays') return [[o, path, 'nothing', 'is not made']];
    return OUTCOMES[o].filter(at => path !== 'goes Back and returns by the notice' || hasNotice(o, at)).flatMap(at => ['succeeds', 'fails'].map((read): [Outcome, keyof typeof PATHS, string, string] => [o, path, at, read]));
  }));
  it.each(ROWS)('%s, the user %s (held: %s), the read of that address %s: page and address agree', async (outcome, path, leftAt, read) => {
    const { history, moves } = PATHS[path], scenarios = ['sc1', 'sc2', 'sc3'].map(id => ({ ...scenario, id, name: id }));
    const talk = (id: string, scenario_id: string, asked: boolean, ended: boolean) => session(id, asked ? 1 : 0, [turn(1, 'student', `greeting ${id}`), ...(asked ? [turn(2, 'teacher', `question ${id}`)] : [])], { scenario_id, ...(ended ? { ended_at: AT, report: REPORT } : {}) });
    for (const order of ['oldest', 'newest']) for (const pace of moves.length > 1 ? ['at once', 'one per reply', 'one per settled page'] : ['at once']) {
      const at = `${order} reply first, moves ${pace}`;
      const db: Record<string, ReturnType<typeof session>> = { s1: talk('s1', 'sc1', true, true), s3: talk('s3', 'sc1', true, false), s4: talk('s4', 'sc3', true, true), s9: talk('s9', 'sc2', true, true) };
      const active = () => Object.values(db).find(d => !d.session.ended_at) ?? null;
      const add = (scenario_id: string) => { const id = `n${Object.keys(db).length}`; return db[id] = talk(id, scenario_id, false, false); };
      const queue: { name: string; reply: () => void }[] = [], sent: { name: string; arg: string; from: string }[] = [];
      let firstPress = true, failRead = false;
      const serve = (name: string, answer: (arg: string) => unknown) => (a?: string | { scenario_id: string }) => {
        const arg = typeof a === 'object' ? a.scenario_id : a ?? '';
        sent.push({ name, arg, from: where().textContent! });
        const lost = failRead && (name === 'get' || name === 'current');
        if (lost) failRead = false;
        return new Promise((resolve, reject) => queue.push({ name, reply: () => { try { if (lost) throw new TypeError('offline'); resolve(answer(arg)); } catch (e) { reject(e); } } }));
      };
      api.getCurrentSession.mockImplementation(serve('current', active));
      api.getSession.mockImplementation(serve('get', id => db[id]));
      api.getPractice.mockImplementation(serve('practice', () => ({ groups: [], scenarios })));
      api.endSession.mockImplementation(serve('end', id => {
        if (firstPress && outcome === 'the end fails') throw rejected(409, 'turn_in_progress');
        if (db[id].session.ended_at) throw rejected(409, 'session_ended');
        const { scenario_id } = db[id].session;
        db[id] = talk(id, scenario_id, true, true); return REPORT;
      }));
      api.startSession.mockImplementation(serve('start', scenario_id => {
        if (firstPress && scenario_id === 'sc1') {
          if (outcome === 'the start fails') throw rejected(500, 'internal');
          if (outcome === 'another tab started the same scenario') add('sc1');
          if (outcome === 'another tab started another scenario') add('sc2');
        }
        const a = active();
        if (a) throw rejected(409, 'session_active', { session_id: a.session.id });
        return add(scenario_id);
      }));
      const settleOne = () => act(async () => { (order === 'oldest' ? queue.shift() : queue.pop())?.reply(); await new Promise(r => setTimeout(r, 0)); });
      const settleAll = async () => { while (queue.length) await settleOne(); };
      const scenarioOf = (address: string) => new URL(address, 'http://x').pathname.split('/').at(-1);
      /** The address and the page after everything has settled. Returns the conversation on screen, if there is one. */
      const agree = (when: string) => {
        const address = where().textContent!, d = db[new URL(address, 'http://x').searchParams.get('session')!];
        if (screen.queryByRole('log') === null) {
          if (screen.queryByText(NOTICE)) expect(active() && active()!.session.scenario_id !== scenarioOf(address), `${at}, ${when}: the notice is true`).toBe(true);
          else expect(alert(), `${at}, ${when}: an error in place of the conversation`).toBeTruthy();
          return undefined;
        }
        expect(d?.session.scenario_id, `${at}, ${when}: the address names a session of its scenario`).toBe(scenarioOf(address));
        expect([...screen.getByRole('log').querySelectorAll('.msg .bub')].map(b => b.textContent), `${at}, ${when}: its conversation`).toEqual(d.turns.map(x => x.text));
        expect(!!log().queryByText('Session analysis · question types'), `${at}, ${when}: its report`).toBe(!!d.report);
        expect(input().disabled, `${at}, ${when}: locked only when ended`).toBe(!!d.session.ended_at);
        expect(button('Start over').disabled, `${at}, ${when}: Start over`).toBe(!d.session.ended_at && d.session.turn_count === 0);
        expect(screen.getByRole('log').querySelector('.sys.wait'), `${at}, ${when}: nothing is waiting`).toBeNull();
        return d;
      };

      render(<MemoryRouter initialEntries={[...history, PRESSED]}><Where /><Routes><Route path="/practice/:id" element={<ChatScreen isAdminTest={false} />} /></Routes></MemoryRouter>);
      await settleAll();
      press(); confirm(); await act(async () => {});
      const todo = [...moves];
      const move = async () => {
        const way = todo.shift()!;
        if (way === 'notice') { await settleAll(); failRead = read === 'fails'; goToActive(); } else { failRead = read === 'fails' && !todo.length; fireEvent.click(screen.getByTestId(way)); }
        await act(async () => {});
      };
      while (todo.length && !queue.some(q => q.name === leftAt)) { expect(queue.length, `${at}: the moment to leave comes`).toBeGreaterThan(0); await settleOne(); }
      const before = sent.length;
      while (todo.length) { await move(); if (pace === 'one per reply') await settleOne(); else if (pace === 'one per settled page') await settleAll(); }
      await settleAll();

      expect(sent.filter(x => x.name === 'start' && x.arg === 'sc1').length, `${at}: starts of the pressed scenario`).toBeLessThanOrEqual(1);
      for (const x of sent.slice(before)) if (moves.length) {
        if (x.name === 'start') expect(x.from, `${at}: a start only for the address on screen, when it names no session`).toBe(`/practice/${x.arg}`);
        if (x.name === 'get') expect(db[x.arg].session.scenario_id, `${at}: no read for a student left`).toBe(scenarioOf(x.from));
      }
      const shown = agree('settled');
      if (read === 'fails') expect(screen.queryByRole('log'), `${at}: a failed read shows no conversation`).toBeNull();
      else if (moves.length) expect(alert(), `${at}: nothing of the start-over left behind`).toBeUndefined();
      else expect(!!alert(), `${at}: a failure is said`).toBe(outcome === 'the end fails' || outcome === 'the start fails');

      if (shown && !button('Start over').disabled) {
        firstPress = false; sent.length = 0;
        const scenarioId = scenarioOf(where().textContent!);
        press(); if (dialog()) confirm();
        await settleAll();
        expect(sent.filter(x => x.name === 'end').map(x => x.arg), `${at}, again: ends the session on screen`).toEqual(shown.session.ended_at ? [] : [shown.session.id]);
        expect(sent.filter(x => x.name === 'start').map(x => x.arg), `${at}, again: starts the scenario in the address`).toEqual([scenarioId]);
        const next = agree('again');
        if (next) expect(next.session.ended_at, `${at}, again: a session in progress`).toBeNull();
      }
      cleanup();
    }
  });
});
