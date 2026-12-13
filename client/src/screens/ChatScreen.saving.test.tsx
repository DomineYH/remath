// @vitest-environment jsdom
// #219: a chat entered while a session of this tab is still being saved waits for that save, showing one line, and then enters as usual.
import { Profiler, StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/index.ts';
import { dict } from '../i18n/dict.ts';
import { ChatScreen, type Saves } from './ChatScreen.tsx';

const api = vi.hoisted(() => ({ getSession: vi.fn(), getCurrentSession: vi.fn(), startSession: vi.fn(), getPractice: vi.fn(), sendTurn: vi.fn(), endSession: vi.fn(), getScenario: vi.fn(), getAdminSession: vi.fn(), getAiSettings: vi.fn() }));
const me = vi.hoisted(() => ({ id: 'u1' }));
vi.mock('../apis.ts', () => ({ teacherApi: api, adminApi: api }));
vi.mock('../session.tsx', () => ({ useMe: () => ({ id: me.id, nickname: 'tester' }), useHomePath: () => '/practice' }));

const WAIT = 'Saving the previous session…', NOTICE = /^A practice session is already in progress\./;
const AT = '2026-11-01T00:00:00.000Z';
const sc = (id: string, name: string) => ({ id, lang: 'en', name, description: 'd', problem: 'p', situation: '', student_solution: '', student_prefix: '🙂', mentor_prefix: '🧑‍🏫', classification: { leverage: [], object: [] } });
const turn = (seq: number, speaker: 'teacher' | 'student', text: string) => ({ seq, speaker, text, leverage: null, object: null, trigger: null, drawing: null, created_at: AT });
const REPORT = { total: 1, reached: false, verdict: 'clean', rows: [{ name: 'Probing', desc: 'asks', count: 1, turns: [{ seq: 2, text: 'old question' }] }], summary: 'sum' };
const GREETING = turn(1, 'student', 'hi, I am your student');
const OLD = [GREETING, turn(2, 'teacher', 'old question'), turn(3, 'student', 'old answer')];
const tr = { name: 'Mina', description: 'd', problem: 'p', chars: '', greet: '', aha: '', t1: '', t2: '', t3: '', confused: [], elicit: [], misconceptions: [], situation: '', student_solution: '' };
const adminScenario = {
  id: 'sc1', slug: 'mina', status: 'published', lang: 'en', student_prefix: '🙂', mentor_prefix: '🧑‍🏫', grade: '3',
  internal: { baseline: '', drawing: '', reasoning: '', never: '', goal: 'g', prog: '', misconceptions: [{ text: 'mis-a' }] }, classification: { leverage: [{ name: 'Probing', desc: 'asks' }], object: [] },
  translations: { ko: tr, en: tr }, created_at: AT, updated_at: AT, groups: [], session_count: 0, teacher_session_count: 0,
};
const rejected = (status: number, code: string, details?: object) => new ApiError(status, { error: { code, message: 'x', details } } as ConstructorParameters<typeof ApiError>[1]);

// The pretend server: sessions by id, at most one in progress per user. A save holds the turn lock until the test answers it.
let sessions: Record<string, { user: string; scenario_id: string; ended: boolean; turns: ReturnType<typeof turn>[]; count: number }>, saving: boolean, next: number;
/** Every request in the order it went out, e.g. 'getSession s1'. */
let asked: string[];
const starts = () => asked.filter(x => x.startsWith('startSession'));
const row = (id: string) => {
  const s = sessions[id];
  return { session: { id, scenario_id: s.scenario_id, scenario_name: 'Mina', lang: 'en', user_id: s.user, nickname: 'tester', started_at: AT, ended_at: s.ended ? AT : null, goal_reached: false, turn_count: s.count }, turns: s.turns, report: s.ended ? REPORT : null, turn_limit: 10 };
};
const active = () => Object.keys(sessions).find(id => sessions[id].user === me.id && !sessions[id].ended);

/** A request the test answers: `ok()` lets it through, `fail(e)` loses it. */
function gate() {
  let open!: () => void, shut!: (e: unknown) => void;
  const wait = new Promise<void>((ok, no) => { open = ok; shut = no; });
  return { wait, ok: () => act(async () => open()), fail: (e: unknown) => act(async () => shut(e)) };
}
let held: Partial<Record<'getSession' | 'startSession', ReturnType<typeof gate>>>;
const hold = (name: keyof typeof held) => (held[name] = gate());
const pass = async (name: keyof typeof held) => { const g = held[name]; delete held[name]; await g?.wait; };
/** The held save. `errorEvent` makes an END SESSION stream answer with an error event instead. */
let save: ReturnType<typeof gate>, errorEvent: boolean;
async function endOnServer(id: string) {
  if (sessions[id].ended) throw rejected(409, 'session_ended');
  if (saving) throw rejected(409, 'turn_in_progress');
  saving = true;
  try { await save.wait; } finally { saving = false; }
  if (!errorEvent) sessions[id].ended = true;
}

let saves: Saves;
/** What each commit put on screen: the text of the status region and whether the notice was there. */
let commits: { status: string; notice: boolean }[];
function Where() {
  const l = useLocation(), how = useNavigationType(), go = useNavigate();
  return <><span data-testid="where">{l.pathname + l.search}</span><span data-testid="how">{how}</span><button data-testid="back" onClick={() => go(-1)} /><input data-testid="go" onChange={e => { const url = e.target.value; e.target.value = ''; go(url); }} /></>;
}
const where = () => screen.getByTestId('where').textContent;
const how = () => screen.getByTestId('how').textContent;
const settled = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
const goNow = (url: string) => fireEvent.change(screen.getByTestId('go'), { target: { value: url } });
const backNow = () => fireEvent.click(screen.getByTestId('back'));
const back = async () => { backNow(); await settled(); };
const toList = async () => { goNow('/list'); await settled(); expect(screen.queryByTestId('list')).not.toBeNull(); };

const input = () => screen.queryByRole('textbox', { name: 'Message' }) as HTMLInputElement | null;
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const status = () => document.querySelector('[role="status"]')?.textContent ?? '';

async function enter(url: string, strict = false) {
  const tree = (
    <MemoryRouter initialEntries={[url]}><Where /><Profiler id="chat" onRender={() => { commits.push({ status: status(), notice: !!screen.queryByText(NOTICE) }); }}><Routes>
      <Route path="/practice/:id" element={<ChatScreen isAdminTest={false} saves={saves} />} />
      <Route path="/admin/scenarios/:id/test" element={<ChatScreen isAdminTest saves={saves} />} />
      <Route path="*" element={<span data-testid="list" />} />
    </Routes></Profiler></MemoryRouter>
  );
  render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  await settled();
}

const KINDS = {
  teacher: { path: '/practice/sc1', view: () => ['getPractice'] },
  admin: { path: '/admin/scenarios/sc1/test', view: (sid: string) => ['getScenario sc1', `getAdminSession ${sid}`] },
};
type Kind = keyof typeof KINDS;
const TRIGGERS = {
  'Start over': () => { fireEvent.click(button('Start over')); fireEvent.click(within(screen.getByRole('dialog', { name: 'Start over?' })).getByRole('button', { name: 'Start over' })); },
  'End session button': () => fireEvent.click(button('End session')),
  'END SESSION': () => { fireEvent.change(input()!, { target: { value: 'END SESSION' } }); fireEvent.submit(input()!.form!); },
};
type Trigger = keyof typeof TRIGGERS;
const ALL = Object.keys(TRIGGERS) as Trigger[];
const EACH = (Object.keys(KINDS) as Kind[]).flatMap(kind => ALL.map(trigger => [kind, trigger] as const));
/** What the screen that was left still reads once its save is answered: an End reads its session again, a start-over that was left reads nothing. */
const leftReads = (trigger: Trigger) => trigger === 'Start over' ? [] : ['getSession s1'];

/** Enters s1, presses the trigger while the save is held, and goes to the list. From here `asked` counts anew. */
async function leaveWhileSaving(trigger: Trigger, kind: Kind = 'teacher', strict = false) {
  await enter(`${KINDS[kind].path}?session=s1`, strict);
  TRIGGERS[trigger](); await settled();
  expect(saving).toBe(true);
  await toList();
  asked = []; commits = [];
}
/** The wait line and nothing else of a chat, and no request of the entry. */
function onlyWaits() {
  expect(asked).toEqual([]);
  expect(screen.getByRole('status').textContent).toBe(WAIT);
  expect(screen.queryByRole('log')).toBeNull();
  expect(input()).toBeNull();
  expect(screen.queryByText(NOTICE)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
}
function showsEnded(path: string) {
  expect(within(screen.getByRole('log')).queryByText('old answer')).not.toBeNull();
  expect(screen.queryByRole('region', { name: 'Session analysis · question types' })).not.toBeNull();
  expect(input()!.disabled).toBe(true);
  expect(button('Start over').disabled).toBe(false);
  expect(screen.queryByText(WAIT)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(where()).toBe(`${path}?session=s1`);
}
function showsInProgress() {
  expect(within(screen.getByRole('log')).queryByText('old answer')).not.toBeNull();
  expect(screen.queryByRole('region', { name: 'Session analysis · question types' })).toBeNull();
  expect(input()!.disabled).toBe(false);
  expect(button('End session').disabled).toBe(false);
  expect(button('Start over').disabled).toBe(false);
  expect(screen.queryByText(WAIT)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(where()).toBe('/practice/sc1?session=s1');
}
/** A session with the greeting only, its id put in the address by replace. */
function showsNew(path: string, sid = 's2') {
  expect(within(screen.getByRole('log')).queryByText(GREETING.text)).not.toBeNull();
  expect(screen.queryByText('old answer')).toBeNull();
  expect(input()!.disabled).toBe(false);
  expect(screen.queryByText(WAIT)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(where()).toBe(`${path}?session=${sid}`);
  expect(how()).toBe('REPLACE');
}

beforeEach(() => {
  vi.resetAllMocks();
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  me.id = 'u1';
  sessions = { s1: { user: 'u1', scenario_id: 'sc1', ended: false, turns: OLD, count: 1 } };
  saving = false; next = 2; asked = []; commits = []; held = {}; save = gate(); errorEvent = false; saves = { current: new Map() };
  api.getSession.mockImplementation(async (id: string) => { asked.push(`getSession ${id}`); await pass('getSession'); return row(id); });
  api.getCurrentSession.mockImplementation(async () => { asked.push('getCurrentSession'); const id = active(); return id ? row(id) : null; });
  api.startSession.mockImplementation(async ({ scenario_id }: { scenario_id: string }) => {
    asked.push(`startSession ${scenario_id}`);
    await pass('startSession');
    const a = active();
    if (a) throw rejected(409, 'session_active', { session_id: a });
    const id = `s${next++}`;
    sessions[id] = { user: me.id, scenario_id, ended: false, turns: [GREETING], count: 0 };
    return row(id);
  });
  api.endSession.mockImplementation(async (id: string) => { asked.push(`endSession ${id}`); await endOnServer(id); return REPORT; });
  api.sendTurn.mockImplementation((id: string, { text }: { text: string }) => (async function* () {
    asked.push(`sendTurn ${text}`);
    await endOnServer(id);
    yield errorEvent ? { type: 'error', code: 'llm_failed', message: 'x', retryable: false } : { type: 'done', ended: true, report: REPORT };
  })());
  api.getPractice.mockImplementation(async () => { asked.push('getPractice'); return { groups: [], scenarios: [sc('sc1', 'Mina'), sc('sc2', 'Noah')] }; });
  api.getScenario.mockImplementation(async (id: string) => { asked.push(`getScenario ${id}`); return adminScenario; });
  api.getAdminSession.mockImplementation(async (id: string) => { asked.push(`getAdminSession ${id}`); return { ...row(id), state: { mis: [0], counts: {}, goal_reached: false, last_trigger: null } }; });
  api.getAiSettings.mockReturnValue(new Promise(() => {}));
});
afterEach(() => { cleanup(); document.body.replaceChildren(); });

describe('ChatScreen entered while a session is being saved (#219)', () => {
  it.each(EACH)('R1 R3 R4 · %s, %s, list, Back: only the wait line, then the ended session with its report', async (kind, trigger) => {
    const { path, view } = KINDS[kind];
    await leaveWhileSaving(trigger, kind);
    await back();
    onlyWaits();
    await save.ok(); await settled();
    showsEnded(path);
    expect(asked).toEqual([...leftReads(trigger), 'getSession s1', ...view('s1')]);
  });

  it.each(Object.keys(KINDS) as Kind[])('R2 · %s, Start over, list, Back: one press on the returned screen opens the new session', async kind => {
    const { path, view } = KINDS[kind];
    await leaveWhileSaving('Start over', kind);
    await back();
    onlyWaits();
    await save.ok(); await settled();
    showsEnded(path);
    asked = [];
    fireEvent.click(button('Start over')); await settled();
    showsNew(path);
    expect(document.activeElement).toBe(input());
    expect(asked).toEqual(['startSession sc1', ...view('s2')]);
  });

  it.each([['teacher', 'Start over'], ['admin', 'Start over'], ['teacher', 'End session button'], ['teacher', 'END SESSION']] as const)('R5 R6 · %s, %s, list, the same student again: a new session once the save is over, started once', async (kind, trigger) => {
    const { path, view } = KINDS[kind];
    await leaveWhileSaving(trigger, kind);
    goNow(path); await settled();
    onlyWaits();
    await save.ok(); await settled();
    showsNew(path);
    expect(asked).toEqual([...leftReads(trigger), 'getCurrentSession', 'startSession sc1', ...view('s2')]);
  });

  it.each(ALL)('R7 · %s, list, a different student: that student’s new session, and never the notice', async trigger => {
    await leaveWhileSaving(trigger);
    goNow('/practice/sc2'); await settled();
    onlyWaits();
    await save.ok(); await settled();
    showsNew('/practice/sc2');
    expect(commits.some(c => c.notice)).toBe(false);
    expect(asked).toEqual([...leftReads(trigger), 'getCurrentSession', 'startSession sc2', 'getPractice']);
  });

  describe('Start over left while its start request is held', () => {
    /** The end has been answered, the start request has gone out; the user is on the list. */
    async function leaveWhileStarting() {
      const start = hold('startSession');
      await enter('/practice/sc1?session=s1');
      TRIGGERS['Start over'](); await settled();
      await save.ok(); await settled();
      expect(starts()).toEqual(['startSession sc1']);
      await toList();
      asked = [];
      return start;
    }
    const OUTCOMES = [['succeeds', true], ['fails with 500', false]] as const;
    const answer = (start: Awaited<ReturnType<typeof leaveWhileStarting>>, ok: boolean) => ok ? start.ok() : start.fail(rejected(500, 'internal'));

    it.each(OUTCOMES)('R8 · Back, the start %s: the ended session, and one press shows the new one', async (_, ok) => {
      const start = await leaveWhileStarting();
      await back();
      onlyWaits();
      await answer(start, ok); await settled();
      showsEnded('/practice/sc1');
      expect(asked).toEqual(['getSession s1', 'getPractice']);
      fireEvent.click(button('Start over')); await settled();
      showsNew('/practice/sc1');
    });

    it.each(OUTCOMES)('R9 · the same student again, the start %s: one new session is shown', async (_, ok) => {
      const start = await leaveWhileStarting();
      goNow('/practice/sc1'); await settled();
      onlyWaits();
      await answer(start, ok); await settled();
      showsNew('/practice/sc1');
      expect(asked).toEqual(['getCurrentSession', ...(ok ? [] : ['startSession sc1']), 'getPractice']);
      expect(Object.keys(sessions)).toEqual(['s1', 's2']);
    });

    it('R10 · a different student, the start succeeds: the notice, which is true, and its button leads to the session started', async () => {
      const start = await leaveWhileStarting();
      goNow('/practice/sc2'); await settled();
      onlyWaits();
      await start.ok(); await settled();
      expect(screen.queryByText(NOTICE)).not.toBeNull();
      expect(asked).toEqual(['getCurrentSession']);
      fireEvent.click(button('Go to the session in progress')); await settled();
      showsNew('/practice/sc1');
      expect(starts()).toEqual([]);
    });
  });

  const FAILURES = [
    ['turn_in_progress', () => save.fail(rejected(409, 'turn_in_progress'))],
    ['a network error', () => save.fail(new TypeError('network error'))],
    ['provider_unavailable', () => save.fail(rejected(502, 'provider_unavailable'))],
    ['an error event', () => { errorEvent = true; return save.ok(); }],
  ] as const;
  const failing = (trigger: Trigger) => FAILURES.filter(([how]) => how !== (trigger === 'END SESSION' ? 'provider_unavailable' : 'an error event'));
  it.each(ALL.flatMap(trigger => failing(trigger).map(([how, fail]) => [trigger, how, fail] as const)))('R11 · teacher, %s, list, Back, the save fails with %s: the conversation goes on, without an error', async (trigger, failure, fail) => {
    await leaveWhileSaving(trigger);
    await back();
    onlyWaits();
    await fail(); await settled();
    showsInProgress();
    expect(asked).toEqual([...(failure === 'an error event' ? [] : leftReads(trigger)), 'getSession s1', 'getPractice']);
  });
  it.each(failing('Start over'))('R11 · admin, Start over, list, Back, the save fails with %s: the conversation goes on, without an error', async (_, fail) => {
    await leaveWhileSaving('Start over', 'admin');
    await back();
    onlyWaits();
    await fail(); await settled();
    expect(within(screen.getByRole('log')).queryByText('old answer')).not.toBeNull();
    expect(input()!.disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(asked).toEqual(['getSession s1', 'getScenario sc1', 'getAdminSession s1']);
  });

  it.each(ALL)('R12 · %s, list, the same student again, the save fails: the session in progress is resumed', async trigger => {
    await leaveWhileSaving(trigger);
    goNow('/practice/sc1'); await settled();
    onlyWaits();
    await save.fail(rejected(409, 'turn_in_progress')); await settled();
    showsInProgress();
    expect(how()).toBe('REPLACE');
    expect(asked).toEqual([...leftReads(trigger), 'getCurrentSession', 'getPractice']);
  });

  it.each(ALL)('R13 · %s, list, a different student, the save fails: the notice, which is true, without an error', async trigger => {
    await leaveWhileSaving(trigger);
    goNow('/practice/sc2'); await settled();
    onlyWaits();
    await save.fail(rejected(409, 'turn_in_progress')); await settled();
    expect(screen.queryByText(NOTICE)).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(asked).toEqual([...leftReads(trigger), 'getCurrentSession']);
  });

  const WAYS = [
    ['Back', backNow, () => 'getSession s1'],
    ['the same student', (kind: Kind) => goNow(KINDS[kind].path), () => 'getCurrentSession'],
    ['a different student', () => goNow('/practice/sc2'), () => 'getCurrentSession'],
  ] as const;
  it.each(EACH.flatMap(([kind, trigger]) => WAYS.filter(([way]) => kind === 'teacher' || way !== 'a different student').map(([way, go, first]) => [kind, trigger, way, go, first] as const)))(
    'R14 · %s, %s, the save is over before the return by %s: no wait line in any commit', async (kind, trigger, way, go, first) => {
      await leaveWhileSaving(trigger, kind);
      await save.ok(); await settled();
      asked = []; commits = [];
      go(kind);
      expect(asked).toEqual([first()]);
      await settled();
      expect(commits.length).toBeGreaterThan(0);
      expect(commits.filter(c => c.status !== '')).toEqual([]);
      if (way === 'Back') showsEnded(KINDS[kind].path);
      else showsNew(way === 'a different student' ? '/practice/sc2' : KINDS[kind].path);
    });

  it.each([['teacher', 'admin'], ['admin', 'teacher']] as const)('R15 · a save of the %s chat does not hold up the %s chat', async (kind, other) => {
    sessions.s9 = { user: 'u1', scenario_id: 'sc1', ended: false, turns: [GREETING], count: 0 };
    await leaveWhileSaving('End session button', kind);
    goNow(`${KINDS[other].path}?session=s9`); await settled();
    expect(saving).toBe(true);
    expect(asked).toEqual(['getSession s9', ...KINDS[other].view('s9')]);
    expect(input()!.disabled).toBe(false);
    expect(commits.filter(c => c.status !== '')).toEqual([]);
  });

  it('R16 · another user of the same tab does not wait for the save; its own user does', async () => {
    await leaveWhileSaving('End session button');
    me.id = 'u2';
    goNow('/practice/sc1'); await settled();
    expect(saving).toBe(true);
    expect(asked).toEqual(['getCurrentSession', 'startSession sc1', 'getPractice']);
    showsNew('/practice/sc1');
    expect(commits.filter(c => c.status !== '')).toEqual([]);

    await toList();
    me.id = 'u1'; asked = [];
    goNow('/practice/sc1'); await settled();
    onlyWaits();
    await save.ok(); await settled();
    showsNew('/practice/sc1', 's3');
    expect(asked).toEqual(['getSession s1', 'getCurrentSession', 'startSession sc1', 'getPractice']);
  });

  it('R17 · Back, list and Back again while waiting: only the last entry reads, once', async () => {
    await leaveWhileSaving('End session button');
    await back();
    onlyWaits();
    await toList();
    await back();
    onlyWaits();
    await save.ok(); await settled();
    showsEnded('/practice/sc1');
    expect(asked).toEqual(['getSession s1', 'getSession s1', 'getPractice']);
  });

  /** Enters sc2 while s1 of sc1 is in progress and goes to s1 by the notice: one mounted screen, with sc2 behind it in the history. */
  async function enterByNotice() {
    await enter('/practice/sc2');
    fireEvent.click(button('Go to the session in progress')); await settled();
    expect(where()).toBe('/practice/sc1?session=s1');
  }

  it('R17 · Back once more while waiting, to the chat of another student: that chat waits too and is the only one to read', async () => {
    await enterByNotice();
    TRIGGERS['End session button'](); await settled();
    await toList();
    asked = [];
    await back();
    expect(where()).toBe('/practice/sc1?session=s1');
    onlyWaits();
    await back();
    expect(where()).toBe('/practice/sc2');
    onlyWaits();
    await save.ok(); await settled();
    showsNew('/practice/sc2');
    expect(asked).toEqual(['getSession s1', 'getCurrentSession', 'startSession sc2', 'getPractice']);
  });

  it.each(['Start over', 'End session button'] as const)('R18 · StrictMode, %s, list, Back: the entry reads once, after the save', async trigger => {
    await leaveWhileSaving(trigger, 'teacher', true);
    await back();
    onlyWaits();
    await save.ok(); await settled();
    showsEnded('/practice/sc1');
    expect(asked).toEqual([...leftReads(trigger), 'getSession s1', 'getPractice']);
  });

  it('R19 · the user stays for the report: the screen is as before, and a later return does not wait', async () => {
    await enter('/practice/sc1?session=s1');
    TRIGGERS['End session button'](); await settled();
    expect(within(screen.getByRole('log')).queryByText('Preparing the session report…')).not.toBeNull();
    await save.ok(); await settled();
    showsEnded('/practice/sc1');
    await toList();
    asked = []; commits = [];
    backNow();
    expect(asked).toEqual(['getSession s1']);
    await settled();
    showsEnded('/practice/sc1');
    expect(commits.filter(c => c.status !== '')).toEqual([]);
  });

  it('R20 · End, then Back on the same mounted screen: that page does not wait for the End, as before', async () => {
    await enterByNotice();
    TRIGGERS['End session button'](); await settled();
    asked = []; commits = [];
    await back();
    expect(saving).toBe(true);
    expect(asked).toEqual(['getCurrentSession']);
    expect(screen.queryByText(NOTICE)).not.toBeNull();
    fireEvent.click(button('Go to the session in progress')); await settled();
    expect(input()!.disabled).toBe(true);
    await save.ok(); await settled();
    showsEnded('/practice/sc1');
    expect(commits.filter(c => c.status !== '')).toEqual([]);
  });

  it.each([['succeeds', true], ['fails', false]] as const)('R21 · the End is answered but the left screen still reads: the entry waits for that read too, which %s', async (_, ok) => {
    await enter('/practice/sc1?session=s1');
    TRIGGERS['End session button'](); await settled();
    const reread = hold('getSession');
    await save.ok(); await settled();
    await toList();
    asked = [];
    await back();
    onlyWaits();
    await (ok ? reread.ok() : reread.fail(new TypeError('network error'))); await settled();
    showsEnded('/practice/sc1');
    expect(asked).toEqual(['getSession s1', 'getPractice']);
  });

  it('R22 · the wait line is announced as a status, and exists in Korean and English', async () => {
    expect(dict.saveWait).toEqual({ ko: '이전 세션을 저장하는 중…', en: 'Saving the previous session…' });
    await leaveWhileSaving('Start over');
    await back();
    onlyWaits();
    expect(document.querySelector('.chat')).toBeNull();
  });
});
