// @vitest-environment jsdom
// #101: after a turn the message input gets focus back, unless the session is locked (ended / turn limit).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatScreen } from './ChatScreen.tsx';

const api = vi.hoisted(() => ({ getSession: vi.fn(), getCurrentSession: vi.fn(), startSession: vi.fn(), getPractice: vi.fn(), sendTurn: vi.fn(), endSession: vi.fn() }));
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
