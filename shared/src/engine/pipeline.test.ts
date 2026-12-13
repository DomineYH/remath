// C-3 (broken analysis adapter → one retry → Other; MOCK without context → no_context; aborted signal → throw)
// and the mockup L1·L2 replays through runTurn (the base of A-3; sendTurn replays land in #24).
import gabriel from '@remath/seed/scenarios/gabriel.json';
import { describe, expect, it } from 'vitest';
import { SEED_DRAWINGS } from '../drawing/fixtures.ts';
import { AdapterError, collect, isHelpRequest, judgeTurn, mockProvider, renderClassification, runtimeBlock, runTurn, TXT, type Bots, type CompleteRequest, type Criteria, type DrawingInput, type Provider, type SessionState, type Translation, type Turn, type TurnEvent } from './index.ts';

const criteria: Criteria = gabriel.classification;
const mock = { provider: mockProvider, model: 'mock', effort: null };
const bots: Bots = { student: mock, analysis: mock, mentor: mock };
const compiled = { student: '<student system>', analysis: '<analysis system>', mentor: '<mentor system>' }; // MOCK never reads these
const fresh = (n = 3): SessionState => ({ mis: Array(n).fill(0), counts: {}, goalReached: false, takeOverCount: 0 });
const events = async (it: AsyncIterable<TurnEvent>) => { const out: TurnEvent[] = []; for await (const e of it) out.push(e); return out; };

async function replay(lang: 'ko' | 'en', qs: string[], crit: Criteria | null) {
  const tr = gabriel.translations[lang];
  let state = fresh(), summary: string | undefined;
  const history: Turn[] = [{ speaker: 'student', text: tr.greet }], log: TurnEvent[][] = [];
  for (const q of qs) {
    const evs = await events(runTurn({ bots, compiled, criteria: crit, tr, lang, state, history, text: q }));
    log.push(evs); history.push({ speaker: 'teacher', text: q });
    for (const ev of evs) {
      if ((ev.type === 'student' || ev.type === 'mentor') && ev.final) history.push({ speaker: ev.type, text: ev.text });
      if (ev.type === 'done') { state = ev.state; summary = ev.summary; }
    }
  }
  return { log, state, summary, history };
}
const pick = <K extends TurnEvent['type']>(evs: TurnEvent[], type: K) => evs.find(e => e.type === type) as Extract<TurnEvent, { type: K }> | undefined;
const final = (evs: TurnEvent[], type: 'student' | 'mentor') => evs.find(e => e.type === type && e.final) as Extract<TurnEvent, { type: typeof type }> | undefined;
const student = (evs: TurnEvent[]) => final(evs, 'student')?.text;
const mentor = (evs: TurnEvent[]) => final(evs, 'mentor')?.text;
const trigger = (evs: TurnEvent[]) => pick(evs, 'trigger')?.trigger;
const leverage = (evs: TurnEvent[]) => pick(evs, 'classification')?.cls?.leverage;

describe('C-3 adapter failures', () => {
  it('unparseable analysis output is re-requested once, then recorded as Other', async () => {
    let calls = 0;
    const broken: Provider = { ...mockProvider, async *complete() { calls++; yield { type: 'delta', text: 'garbage' }; yield { type: 'done', model: 'x', stopReason: 'end' }; } };
    const evs = await events(runTurn({ bots: { ...bots, analysis: { ...mock, provider: broken } }, compiled, criteria, tr: gabriel.translations.ko, lang: 'ko', state: fresh(), history: [], text: '왜 그렇게 생각했어?' }));
    expect(calls).toBe(2);
    expect(pick(evs, 'classification')?.cls).toEqual({ leverage: 'Other', object: 'Other' });
    expect(pick(evs, 'done')?.state.counts).toEqual({ Other: 1 });
  });
  it("a student stream that ends without done throws no_done with the student bot's provider id", async () => {
    const cut: Provider = { ...mockProvider, id: 'openai', async *complete() { yield { type: 'delta', text: 'a' }; } };
    const run = events(runTurn({ bots: { ...bots, student: { ...mock, provider: cut } }, compiled, criteria, tr: gabriel.translations.ko, lang: 'ko', state: fresh(), history: [], text: '왜 그렇게 생각했어?' }));
    await expect(run).rejects.toSatisfy(e => e instanceof AdapterError && e.code === 'no_done' && e.provider === 'openai');
  });
  it('MOCK without context throws AdapterError no_context', async () => {
    await expect(collect(mockProvider.complete({ system: '', messages: [], model: 'mock' }))).rejects.toSatisfy(e => e instanceof AdapterError && e.code === 'no_context');
  });
  it('an aborted signal throws', async () => {
    const ac = new AbortController(); ac.abort();
    const context = { role: 'mentor' as const, lang: 'ko' as const, trigger: 1 as const, lines: { t1: 'a', t2: 'b', t3: 'c' } };
    await expect(collect(mockProvider.complete({ system: '', messages: [], model: 'mock', context, signal: ac.signal }))).rejects.toThrow();
  });
});

/** 정해진 델타를 흘리고 받은 요청을 남기는 가짜 공급자. */
const chunks = (parts: string[], seen: CompleteRequest[]): Provider => ({ ...mockProvider, async *complete(req) {
  seen.push(req); for (const text of parts) yield { type: 'delta', text }; yield { type: 'done', model: req.model, stopReason: 'end' };
} });

describe('cumulative streaming and per-role bots (ADR-0004, Q2·Q20·Q21)', () => {
  const cls = renderClassification({ leverage: 'Taking Over', object: 'Other' });
  /** 테스트마다 새 가짜 봇으로 한 턴을 돌린다: 받은 요청(seen)이 다른 테스트에 기대지 않게. */
  const turn = async () => {
    const seen = { student: [] as CompleteRequest[], analysis: [] as CompleteRequest[], mentor: [] as CompleteRequest[] };
    const fake: Bots = {
      student: { provider: chunks(['a', 'b', 'c'], seen.student), model: 'student-model', effort: 'low' },
      analysis: { provider: chunks([cls.slice(0, 10), cls.slice(10, 20), cls.slice(20)], seen.analysis), model: 'analysis-model', effort: null },
      mentor: { provider: chunks(['x', 'y', 'z'], seen.mentor), model: 'mentor-model', effort: 'high' },
    };
    return { seen, evs: await events(runTurn({ bots: fake, compiled, criteria, tr: gabriel.translations.ko, lang: 'ko', state: fresh(), history: [], text: '통분하면 돼.' })) };
  };
  it('student and mentor stream the text so far (final:false per delta) then the whole text once (final:true); analysis is one classification', async () => {
    const { evs } = await turn();
    expect(evs.filter(e => e.type !== 'done')).toEqual([
      { type: 'classification', cls: { leverage: 'Taking Over', object: 'Other' }, showDrawing: false },
      { type: 'student', text: 'a', final: false }, { type: 'student', text: 'ab', final: false }, { type: 'student', text: 'abc', final: false }, { type: 'student', text: 'abc', final: true },
      { type: 'trigger', trigger: 1 },
      { type: 'mentor', text: 'x', final: false }, { type: 'mentor', text: 'xy', final: false }, { type: 'mentor', text: 'xyz', final: false }, { type: 'mentor', text: 'xyz', final: true },
    ]);
  });
  it("each call carries its own role's model and effort; a null effort leaves the key out", async () => {
    const { seen } = await turn();
    expect(seen.student.map(r => [r.model, r.effort])).toEqual([['student-model', 'low']]);
    expect(seen.mentor.map(r => [r.model, r.effort])).toEqual([['mentor-model', 'high']]);
    expect(seen.analysis.map(r => r.model)).toEqual(['analysis-model']);
    expect('effort' in seen.analysis[0]).toBe(false);
  });
  it('a help request sends the fixed line once, final', async () => {
    const evs = await events(runTurn({ bots, compiled, criteria: null, tr: gabriel.translations.en, lang: 'en', state: fresh(), history: [], text: 'Help' }));
    expect(evs.filter(e => e.type === 'student')).toEqual([{ type: 'student', text: "Um… I'm still thinking.", final: true }]);
  });
});

describe('mockup replays through runTurn', () => {
  it('L1 · Gabriel reaches the goal (ko)', async () => {
    const ko = gabriel.translations.ko, m = ko.misconceptions;
    const r = await replay('ko', ['안녕, 네 이름이 뭐야?', '어떻게 풀었는지 말해 줄래?', '한 친구가 받는 걸 모두 합치면 얼마야?', '그러면 한 사람이 받는 게 전부 얼마인지 하나로 말해 볼래?', '4분의 1 조각을 반으로 자르면 어떻게 될까?', '그 조각을 더 작게 자르면 8분의 1이 몇 개야?', '8분의 1 조각이 다 해서 몇 개야?', '모두 몇 조각인지 세어 볼래?', 'END SESSION'], criteria);
    expect(r.log.slice(0, 8).map(student)).toEqual(['안녕하세요… 저는 가브리엘이에요.', ko.elicit[0], m[0].h, m[0].c, m[1].h, m[1].c, m[2].h, ko.aha]);
    expect(r.log.slice(0, 8).map(trigger)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined, 3]);
    expect(mentor(r.log[7])).toBe(ko.t3);
    expect(r.log.slice(0, 8).map(leverage)).toEqual(['Other', 'Eliciting', 'Eliciting', 'Eliciting', 'Extending', 'Extending', 'Eliciting', 'Eliciting']);
    expect(r.state).toEqual({ mis: [2, 2, 2], counts: { Other: 1, Eliciting: 5, Extending: 2 }, goalReached: true, takeOverCount: 0 });
    expect(r.summary).toBe(TXT.ko.clean(5, 2));   // verdict sentence only, no reached sentence (#186)
    expect(r.history.some(t => /^(Mentor|멘토|Student|학생):/.test(t.text))).toBe(false);
  });
  it('L2 · Taking Over twice (ko)', async () => {
    const ko = gabriel.translations.ko;
    const r = await replay('ko', ['안녕!', '통분하면 돼. 분모를 같게 만들어 봐.', '2/4는 4/8이니까 더하면 5/8이야. 답은 5/8이야.', '그림을 어떻게 그렸어?', 'END SESSION'], criteria);
    expect(r.log.slice(1, 4).map(student)).toEqual([ko.confused[0], ko.confused[1], ko.elicit[0]]);
    expect(r.log.slice(1, 4).map(trigger)).toEqual([1, 1, undefined]);
    expect(mentor(r.log[1])).toBe(ko.t1);
    expect(r.summary).toBe(TXT.ko.heavy(2, 1));
  });
  it('help request (en, no criteria): fixed line, trigger 2, helpLead frames, no analysis', async () => {
    const en = gabriel.translations.en;
    const r = await replay('en', ['Help', 'Can you tell me how you solved it?'], null);
    expect(student(r.log[0])).toBe("Um… I'm still thinking.");
    expect(trigger(r.log[0])).toBe(2);
    expect(mentor(r.log[0])).toBe(`Try starting with questions like these:\n${en.t2.split('\n').map(x => '· ' + x).join('\n')}`);
    expect(leverage(r.log[0])).toBeUndefined();
    expect(student(r.log[1])).toBe(en.elicit[0]);
    expect(r.state.counts).toEqual({});
  });
  it('empty elicit (en, no criteria): an eliciting question gets the idk line, not undefined', async () => {
    const tr = { ...gabriel.translations.en, elicit: [] };
    const evs = await events(runTurn({ bots, compiled, criteria: null, tr, lang: 'en', state: fresh(), history: [{ speaker: 'student', text: tr.greet }], text: 'Can you tell me how you solved it?' }));
    expect(student(evs)).toBe(TXT.en.idk);
  });
  it('after the goal: no directive or trigger, only the leverage count rises', () => {
    const st: SessionState = { mis: [2, 2, 2], counts: {}, goalReached: true, takeOverCount: 0 };
    expect(judgeTurn('Just add them, the answer is 5/8.', 'en', { leverage: 'Taking Over', object: null }, gabriel.translations.en, st))
      .toEqual({ kind: 'turn', directive: null, trigger: null, state: { ...st, counts: { 'Taking Over': 1 } } });
  });
});

// #118 P1–P13, #204 P14–P17: a request to see the drawing (show_drawing in the analysis reply) starts the drawing call after the student final.
// drawing / drawing_failed come after the student final and before the trigger; a drawing failure never fails the turn.
describe('drawing on request inside the turn (#118)', () => {
  const ask = renderClassification({ leverage: 'Taking Over', object: 'Other' }, true);
  /** 분석은 정해진 답, 학생·멘토는 MOCK. 호출 순서를 order 에 남긴다. */
  const fixed = (reply: string, seen: CompleteRequest[]): Provider => ({ ...mockProvider, async *complete(req) { seen.push(req); yield { type: 'delta', text: reply }; yield { type: 'done', model: req.model, stopReason: 'end' }; } });
  /** fail 이 거부되면 그대로 던지는 공급자(거부하지 않으면 MOCK 으로 답한다). */
  const failing = (fail: (req: CompleteRequest) => Promise<unknown>): Provider => ({ ...mockProvider, async *complete(req) { await fail(req); yield* mockProvider.complete(req); } });
  const setup = (o: { analysis?: string; drawing?: Provider; student?: Provider } = {}) => {
    const seen = { analysis: [] as CompleteRequest[], drawing: [] as CompleteRequest[] };
    const b: Bots = { ...bots, analysis: { ...mock, provider: fixed(o.analysis ?? ask, seen.analysis) }, ...o.student ? { student: { ...mock, provider: o.student } } : {} };
    const recording: Provider = { ...mockProvider, async *complete(req) { seen.drawing.push(req); yield* (o.drawing ?? mockProvider).complete(req); } };
    const drawing: DrawingInput = { bot: { ...mock, provider: recording }, system: 'SYS', description: gabriel.internal.drawing, slug: 'gabriel' };
    return { seen, b, drawing };
  };
  const turn = (b: Bots, drawing: DrawingInput | null | undefined, o: { text?: string; history?: Turn[]; criteria?: Criteria | null; lang?: 'ko' | 'en'; state?: SessionState; tr?: Translation } = {}) =>
    runTurn({ bots: b, compiled, criteria: o.criteria === undefined ? criteria : o.criteria, tr: o.tr ?? gabriel.translations[o.lang ?? 'ko'], lang: o.lang ?? 'ko', state: o.state ?? fresh(), history: o.history ?? [], text: o.text ?? '그림으로 보여 줄래?', ...drawing === undefined ? {} : { drawing } });

  it('P1 request turn: classification(showDrawing) → student final → drawing → trigger → mentor → done', async () => {
    const { b, drawing } = setup();
    const evs = await events(turn(b, drawing));
    expect(evs.map(e => e.type)).toEqual(['classification', 'student', 'student', 'drawing', 'trigger', 'mentor', 'mentor', 'done']);
    expect(evs[0]).toEqual({ type: 'classification', cls: { leverage: 'Taking Over', object: 'Other' }, showDrawing: true });
    expect(evs[2]).toMatchObject({ type: 'student', final: true });
    expect(evs[3]).toEqual({ type: 'drawing', spec: SEED_DRAWINGS.gabriel });
  });
  it('P2 the drawing call starts once, after the consumer has the student final and before the drawing event', async () => {
    const order: string[] = [];
    const drawing: Provider = { ...mockProvider, async *complete(req) { order.push('drawing call'); yield* mockProvider.complete(req); } };
    const s = setup({ drawing });
    for await (const e of turn(s.b, s.drawing)) {
      if (e.type === 'student') order.push(e.final ? 'student final' : 'student delta');
      if (e.type === 'drawing') order.push('drawing');
    }
    expect(order).toEqual(['student delta', 'student final', 'drawing call', 'drawing']);
    expect(s.seen.drawing).toHaveLength(1);
  });
  it('P3 a failed drawing (provider error, or no valid spec twice) is drawing_failed with codes only; the turn still ends with done and the same state', async () => {
    const plain = await events(turn(setup().b, null));
    const thrower = failing(async () => { throw new AdapterError('anthropic', 'provider_unavailable', '503 secret message sk-x', { status: 503, kind: 'overloaded_error' }); });
    const garbage: Provider = { ...mockProvider, async *complete(req) { yield { type: 'delta', text: 'no drawing here' }; yield { type: 'done', model: req.model, stopReason: 'end' }; } };
    for (const [provider, failure] of [[thrower, { reason: 'provider', provider: 'anthropic', code: 'provider_unavailable', status: 503, kind: 'overloaded_error' }], [garbage, { reason: 'invalid_spec' }]] as const) {
      const s = setup({ drawing: provider });
      const evs = await events(turn(s.b, s.drawing));
      expect(evs.map(e => e.type)).toEqual(['classification', 'student', 'student', 'drawing_failed', 'trigger', 'mentor', 'mentor', 'done']);
      expect(evs[3]).toEqual({ type: 'drawing_failed', failure });
      expect(pick(evs, 'done')).toEqual(pick(plain, 'done'));
    }
  });
  it('P4 a turn that is not a request makes no drawing call', async () => {
    const s = setup({ analysis: renderClassification({ leverage: 'Eliciting', object: 'Diagram' }, false) });
    const evs = await events(turn(s.b, s.drawing, { text: '그림은 어떻게 그렸어?' }));
    expect(s.seen.drawing).toEqual([]);
    expect(evs.map(e => e.type)).toEqual(['classification', 'student', 'student', 'done']);
    expect(pick(evs, 'classification')?.showDrawing).toBe(false);
  });
  it('P5 no criteria: no analysis call and no drawing call, even for a request', async () => {
    const s = setup();
    const evs = await events(turn(s.b, s.drawing, { criteria: null }));
    expect(s.seen.analysis).toEqual([]);
    expect(s.seen.drawing).toEqual([]);
    expect(evs.map(e => e.type)).not.toContain('drawing');
  });
  /** runtimeBlock(…, true) 가 덧붙이는 그림 지시 한 줄(줄바꿈 포함). */
  const drawLine = runtimeBlock(fresh(), null, 'ko', true).slice(runtimeBlock(fresh(), null, 'ko').length);
  const studentSystemFor = async (input: 'given' | null | undefined, history: Turn[] = []) => {
    const seen: CompleteRequest[] = [], s = setup();
    const evs = await events(turn({ ...s.b, student: { ...mock, provider: fixed('음…', seen) } }, input && s.drawing, { history }));
    return { system: seen[0].system, evs, drawingReqs: s.seen.drawing };
  };
  it('P6 no drawing input (role not configured): no call, and the student gets no drawing line', async () => {
    for (const input of [null, undefined]) {
      const r = await studentSystemFor(input);
      expect(r.evs.map(e => e.type)).toEqual(['classification', 'student', 'student', 'trigger', 'mentor', 'mentor', 'done']);
      expect(r.drawingReqs).toEqual([]);
      expect(r.system).not.toContain(drawLine.trim());
    }
  });
  it('P7 request: the student system gains the drawing line; the drawing gets the description, the recent talk (no mentor, ≤ 6 lines with the request), the request and the student line', async () => {
    const history: Turn[] = [{ speaker: 'student', text: 's0' }, { speaker: 'teacher', text: 't1' }, { speaker: 'student', text: 's1' }, { speaker: 'teacher', text: 't2' }, { speaker: 'mentor', text: 'm2' },
      { speaker: 'student', text: 's2' }, { speaker: 'teacher', text: 't3' }, { speaker: 'student', text: 's3' }];
    const without = await studentSystemFor(null, history), r = await studentSystemFor('given', history);
    expect(drawLine).toMatch(/^그림: [^\n]+\n$/);
    expect(r.system).toBe(without.system + drawLine);
    expect(r.drawingReqs[0].messages).toEqual([{ role: 'user',
      content: `[DRAWING]\n${gabriel.internal.drawing}\n\n[CONVERSATION]\n학생: s1\n예비교사: t2\n학생: s2\n예비교사: t3\n학생: s3\n\n[REQUEST]\n예비교사: 그림으로 보여 줄래?\n\n[SAID]\n학생: 음…` }]);
    expect(r.drawingReqs[0].context).toEqual({ role: 'drawing', slug: 'gabriel' });
  });
  it('P8 a help request flagged show_drawing: the fixed line, no drawing call', async () => {
    const s = setup();
    const evs = await events(turn(s.b, s.drawing, { text: '힌트 좀 줄래? 그림으로 보여 줘' }));
    expect(final(evs, 'student')?.text).toBe('음… 저 아직 생각 중이에요.');
    expect(pick(evs, 'classification')).toMatchObject({ showDrawing: false });
    expect(s.seen.drawing).toEqual([]);
    expect(evs.map(e => e.type)).not.toContain('drawing');
  });
  it('P9 the student stream fails: runTurn rejects with that error and no drawing call is made', async () => {
    const boom = new AdapterError('openai', 'provider_unavailable', 'down');
    const s = setup({ student: failing(async () => { throw boom; }) });
    await expect(events(turn(s.b, s.drawing))).rejects.toBe(boom);
    expect(s.seen.drawing).toEqual([]);
  });
  it('P11 a request whose drawing cutoff has already passed (before the turn or during analysis): drawing_skipped, no drawing call, no drawing line', async () => {
    const before = AbortSignal.abort(), during = new AbortController();
    const late: Provider = { ...mockProvider, async *complete(req) { during.abort(); yield* fixed(ask, []).complete(req); } };
    for (const [signal, analysis] of [[before, undefined], [during.signal, late]] as const) {
      const seen: CompleteRequest[] = [], s = setup();
      const b = { ...s.b, student: { ...mock, provider: fixed('음…', seen) }, ...analysis ? { analysis: { ...mock, provider: analysis } } : {} };
      const evs = await events(turn(b, { ...s.drawing, signal }));
      expect(evs.map(e => e.type)).toEqual(['classification', 'drawing_skipped', 'student', 'student', 'trigger', 'mentor', 'mentor', 'done']);
      expect(s.seen.drawing).toEqual([]);
      expect(seen[0].system).not.toContain(drawLine.trim());
    }
  });
  it('P12 a cutoff that has not passed: no drawing_skipped, and the drawing request is aborted when the cutoff fires', async () => {
    const cut = new AbortController();
    const hang = failing(req => { queueMicrotask(() => cut.abort()); return new Promise((_, rej) => req.signal!.addEventListener('abort', () => rej(req.signal!.reason))); });
    const s = setup({ drawing: hang });
    const evs = await events(turn(s.b, { ...s.drawing, signal: cut.signal }));
    expect(evs.map(e => e.type)).toEqual(['classification', 'student', 'student', 'drawing_failed', 'trigger', 'mentor', 'mentor', 'done']);
    expect(s.seen.drawing[0].signal?.aborted).toBe(true);
  });
  it('P13 a passed cutoff on a turn that is not a request, or a help turn: no drawing_skipped', async () => {
    const s = setup({ analysis: renderClassification({ leverage: 'Eliciting', object: 'Diagram' }, false) });
    expect((await events(turn(s.b, { ...s.drawing, signal: AbortSignal.abort() }, { text: '그림은 어떻게 그렸어?' }))).map(e => e.type)).not.toContain('drawing_skipped');
    const h = setup();
    expect((await events(turn(h.b, { ...h.drawing, signal: AbortSignal.abort() }, { text: '힌트 좀 줄래? 그림으로 보여 줘' }))).map(e => e.type)).not.toContain('drawing_skipped');
  });
  it('P10 a non-boolean show_drawing is false and is not re-requested', async () => {
    const s = setup({ analysis: ask.replace('"show_drawing": true', '"show_drawing": "yes"') });
    const evs = await events(turn(s.b, s.drawing));
    expect(s.seen.analysis).toHaveLength(1);
    expect(pick(evs, 'classification')).toEqual({ type: 'classification', cls: { leverage: 'Taking Over', object: 'Other' }, showDrawing: false });
    expect(s.seen.drawing).toEqual([]);
  });
  it('P14 the cutoff passes while the student speaks: the student has the drawing line, the one drawing call gets the aborted signal, and the turn ends as without a drawing', async () => {
    const cut = new AbortController(), seen: CompleteRequest[] = [];
    const student: Provider = { ...mockProvider, async *complete(req) { seen.push(req); yield { type: 'delta', text: '음…' }; cut.abort(); yield { type: 'done', model: req.model, stopReason: 'end' }; } };
    const s = setup({ student });
    const evs = await events(turn(s.b, { ...s.drawing, signal: cut.signal }));
    expect(evs.map(e => e.type)).toEqual(['classification', 'student', 'student', 'drawing_failed', 'trigger', 'mentor', 'mentor', 'done']);
    expect(seen[0].system).toContain(drawLine);
    expect(s.seen.drawing.map(r => r.signal?.aborted)).toEqual([true]);
    expect(pick(evs, 'done')).toEqual(pick(await events(turn(setup().b, null)), 'done'));
  });
  it("P15 the drawing gets the ideas corrected by the state after this turn's judgement, and never an h, a misconception text or the goal", async () => {
    const tr = gabriel.translations.ko, [c1, c2, c3] = tr.misconceptions.map(m => m.c), all = [c1, c2, c3, tr.aha];
    const half = '4분의 1 조각을 반으로 자른 걸 그림으로 보여 줄래?', count = '8분의 1 조각이 몇 개인지 그림으로 보여 줄래?', plain = '그림으로 보여 줄래?';
    const at = (mis: number[], goalReached = false): SessionState => ({ ...fresh(), mis, goalReached });
    const cases: [text: string, state: SessionState, tr: Translation, corrected: string[]][] = [
      [half, at([0, 1, 0]), tr, [c2]],
      [half, at([0, 0, 0]), tr, []],
      [count, at([2, 2, 1]), tr, all],
      [plain, at([2, 2, 2], true), tr, all],
      [plain, at([]), { ...tr, misconceptions: [] }, []],
    ];
    for (const [text, state, t, corrected] of cases) {
      const s = setup({ analysis: renderClassification({ leverage: 'Eliciting', object: 'Other' }, true), student: fixed('음…', []) });
      await events(turn(s.b, s.drawing, { text, state, tr: t }));
      const block = corrected.length ? `\n\n[CORRECTED]\n${corrected.map(c => `- ${c}`).join('\n')}` : '';
      expect(s.seen.drawing.map(r => r.messages)).toEqual([[{ role: 'user', content: `[DRAWING]\n${gabriel.internal.drawing}${block}\n\n[REQUEST]\n예비교사: ${text}\n\n[SAID]\n학생: 음…` }]]);
      const sent = JSON.stringify(s.seen.drawing);
      for (const secret of [...tr.misconceptions.map(m => m.h), ...gabriel.internal.misconceptions.map(m => m.text), gabriel.internal.goal]) expect(sent).not.toContain(secret);
    }
  });
  it('P16 a consumer that leaves at a student event leaves no drawing call behind', async () => {
    for (const final of [false, true]) {
      const s = setup(), it = turn(s.b, s.drawing);
      for await (const e of it) if (e.type === 'student' && e.final === final) break;
      expect(await it.next()).toEqual({ value: undefined, done: true });
      expect(s.seen.drawing).toEqual([]);
    }
  });
  it('P17 en: the drawing message has the English labels and the English correction', async () => {
    const s = setup({ analysis: renderClassification({ leverage: 'Eliciting', object: 'Other' }, true), student: fixed('Okay, here.', []) });
    await events(turn(s.b, s.drawing, { lang: 'en', text: 'Can you draw the fourths cut in half?', state: { ...fresh(), mis: [0, 1, 0] }, history: [{ speaker: 'student', text: 'Hi!' }] }));
    expect(s.seen.drawing[0].messages[0].content).toBe(`[DRAWING]\n${gabriel.internal.drawing}\n\n[CORRECTED]\n- Oh! If you cut each fourth in half you get four eighths. So 2/4 is the same as 4/8!\n\n[CONVERSATION]\nStudent: Hi!\n\n[REQUEST]\nTeacher: Can you draw the fourths cut in half?\n\n[SAID]\nStudent: Okay, here.`);
  });
});

describe('end-of-session turn makes no classification call (#158)', () => {
  const REPORT = 'report text from the analysis bot';
  /** 분석 공급자: 받은 요청의 purpose 를 기록한다. report 는 REPORT, turn 은 mode 대로(ok = 읽히는 분류 블록, garbage = 읽히지 않는 글, throw = 오류). */
  const recording = (mode: 'ok' | 'garbage' | 'throw') => {
    const purposes: string[] = [];
    const provider: Provider = { ...mockProvider, async *complete(req) {
      const purpose = req.context && 'purpose' in req.context ? req.context.purpose : '?';
      purposes.push(purpose);
      if (purpose === 'turn' && mode === 'throw') throw new Error('analysis turn call failed');
      const text = purpose === 'report' ? REPORT : mode === 'garbage' ? 'garbage' : renderClassification({ leverage: 'Eliciting', object: 'Other' });
      yield { type: 'delta', text }; yield { type: 'done', model: req.model, stopReason: 'end' };
    } };
    return { purposes, analysis: { ...mock, provider } };
  };
  const state: SessionState = { mis: [1, 0, 0], counts: { Eliciting: 2 }, goalReached: false, takeOverCount: 1 };
  const run = (text: string, crit: Criteria | null, mode: 'ok' | 'garbage' | 'throw' = 'ok') => {
    const a = recording(mode);
    const evs = events(runTurn({ bots: { ...bots, analysis: a.analysis }, compiled, criteria: crit, tr: gabriel.translations.ko, lang: 'ko', state, history: [{ speaker: 'student', text: gabriel.translations.ko.greet }], text }));
    return { purposes: a.purposes, evs };
  };

  for (const text of ['END SESSION', 'end session', '  END SESSION  ', '\tEnd Session\n']) {
    it(`${JSON.stringify(text)} with criteria: one analysis call, purpose report; a single done(ended, input state, summary)`, async () => {
      const r = run(text, criteria);
      expect(await r.evs).toEqual([{ type: 'done', state, ended: true, summary: REPORT }]);
      expect(r.purposes).toEqual(['report']);
    });
  }
  it('END SESSION without criteria: no analysis call, done without a summary', async () => {
    const r = run('END SESSION', null);
    const evs = await r.evs;
    expect(r.purposes).toEqual([]);
    expect(evs).toEqual([{ type: 'done', state, ended: true }]);
    expect(pick(evs, 'done')?.summary).toBeUndefined();
  });
  for (const mode of ['garbage', 'throw'] as const) {
    it(`a ${mode === 'garbage' ? 'turn call answering unreadable text' : 'turn call that throws'} is never made: the end still finishes with done and the summary`, async () => {
      const r = run('END SESSION', criteria, mode);
      expect(await r.evs).toEqual([{ type: 'done', state, ended: true, summary: REPORT }]);
      expect(r.purposes).toEqual(['report']);
    });
  }
  it('an ordinary line: one turn call, classification event, not ended', async () => {
    const r = run('어떻게 풀었는지 말해 줄래?', criteria);
    const evs = await r.evs;
    expect(r.purposes).toEqual(['turn']);
    expect(pick(evs, 'classification')?.cls).toEqual({ leverage: 'Eliciting', object: 'Other' });
    expect(pick(evs, 'done')).toMatchObject({ ended: false, state: { counts: { Eliciting: 3 } } });
  });
  it('an ordinary line with an unreadable turn reply: retried once, then Other', async () => {
    const r = run('어떻게 풀었는지 말해 줄래?', criteria, 'garbage');
    const evs = await r.evs;
    expect(r.purposes).toEqual(['turn', 'turn']);
    expect(pick(evs, 'classification')?.cls).toEqual({ leverage: 'Other', object: 'Other' });
    expect(pick(evs, 'done')).toMatchObject({ ended: false });
  });
  it('"END SESSION please" is an ordinary turn: one turn call, classified, not ended', async () => {
    const r = run('END SESSION please', criteria);
    const evs = await r.evs;
    expect(r.purposes).toEqual(['turn']);
    expect(pick(evs, 'classification')?.cls).toEqual({ leverage: 'Eliciting', object: 'Other' });
    expect(pick(evs, 'done')).toMatchObject({ ended: false });
  });
});

// #157: 학생·멘토 발화는 공급자가 정상 종료('end')나 길이 상한('length')으로 끝냈고 공백 아닌 글자가 있을 때만 발화다.
// 막힌 종료('other')는 provider_rejected(재시도 불가), 빈 글·공백뿐은 provider_unavailable(재시도 가능). 분석은 그대로(1회 재요청 → Other).
describe('an utterance needs a normal or length end and non-whitespace text (#157)', () => {
  type Stop = 'end' | 'length' | 'other';
  /** 정해진 델타와 종료 이유로 끝나는 가짜 공급자. calls 는 부른 횟수. */
  const ending = (parts: string[], stopReason: Stop, id: Provider['id'] = 'gemini') => {
    const p = { calls: 0, provider: { ...mockProvider, id, async *complete(req: CompleteRequest) { p.calls++; for (const text of parts) yield { type: 'delta' as const, text }; yield { type: 'done' as const, model: req.model, stopReason }; } } as Provider };
    return p;
  };
  /** 턴을 돌려 거절 전까지 나온 이벤트와 거절 오류를 함께 돌려준다. */
  const settle = async (b: Bots, text = '왜 그렇게 생각했어?') => {
    const seen: TurnEvent[] = [];
    try { for await (const e of runTurn({ bots: b, compiled, criteria, tr: gabriel.translations.ko, lang: 'ko', state: fresh(), history: [], text })) seen.push(e); return { seen, error: null }; }
    catch (error) { return { seen, error }; }
  };
  const student = (parts: string[], stop: Stop) => ({ ...bots, student: { ...mock, provider: ending(parts, stop).provider } });
  const finals = (seen: TurnEvent[]) => seen.filter(e => (e.type === 'student' || e.type === 'mentor') && e.final);

  it.each([
    ['blocked, no text', [], 'other'], ['blocked after partial text', ['폭탄은 '], 'other'],
  ] as [string, string[], Stop][])('student %s → provider_rejected, not retryable; no final student event', async (_, parts, stop) => {
    const { seen, error } = await settle(student(parts, stop));
    expect(error).toBeInstanceOf(AdapterError);
    expect(error).toMatchObject({ code: 'provider_rejected', retryable: false, provider: 'gemini' });
    expect(finals(seen)).toEqual([]);
    expect(seen.map(e => e.type)).not.toContain('done');
  });
  it.each([
    ['empty, end', [], 'end'], ['whitespace only, end', [' ', '\n\t '], 'end'], ['empty, length', [], 'length'], ['whitespace only, length', ['  '], 'length'],
  ] as [string, string[], Stop][])('student %s → provider_unavailable, retryable; no final student event', async (_, parts, stop) => {
    const { seen, error } = await settle(student(parts, stop));
    expect(error).toMatchObject({ code: 'provider_unavailable', retryable: true, provider: 'gemini' });
    expect(error).toBeInstanceOf(AdapterError);
    expect(finals(seen)).toEqual([]);
  });
  it('student text that ended at the length cap is an utterance (Q24)', async () => {
    const { seen, error } = await settle(student(['반은 ', '이분의'], 'length'));
    expect(error).toBeNull();
    expect(finals(seen)).toEqual([{ type: 'student', text: '반은 이분의', final: true }]);
    expect(seen.at(-1)?.type).toBe('done');
  });
  it.each([['blocked', ['선생님, '], 'other', 'provider_rejected', false], ['empty', ['   '], 'end', 'provider_unavailable', true]] as [string, string[], Stop, string, boolean][])(
    'mentor %s → the turn fails with the same codes; the student final came first, no mentor final, no done', async (_, parts, stop, code, retryable) => {
      const { seen, error } = await settle({ ...bots, mentor: { ...mock, provider: ending(parts, stop, 'openai').provider } }, '힌트 좀 줄래?');
      expect(error).toMatchObject({ code, retryable, provider: 'openai' });
      expect(finals(seen).map(e => e.type)).toEqual(['student']);
      expect(seen.map(e => e.type)).not.toContain('done');
    });
  it.each([['empty, end', [], 'end'], ['blocked', [], 'other'], ['blocked after partial text', ['{"lev'], 'other']] as [string, string[], Stop][])(
    'analysis %s → re-requested once, then Other; the turn goes on to done', async (_, parts, stop) => {
      const a = ending(parts, stop);
      const { seen, error } = await settle({ ...bots, analysis: { ...mock, provider: a.provider } });
      expect(error).toBeNull();
      expect(a.calls).toBe(2);
      expect(pick(seen, 'classification')?.cls).toEqual({ leverage: 'Other', object: 'Other' });
      expect(finals(seen).map(e => e.type)).toEqual(['student']);
      expect(seen.at(-1)?.type).toBe('done');
    });
});

// #155 whole turn: a sentence to the student that only contains a help word is an ordinary turn.
describe('help detection over a whole turn (#155)', () => {
  /** MOCK 학생을 감싸 호출을 센다. */
  const counted = (seen: CompleteRequest[]): Provider => ({ ...mockProvider, async *complete(req) { seen.push(req); yield* mockProvider.complete(req); } });
  const fixedCls = (cls: string, seen: CompleteRequest[]): Provider => ({ ...mockProvider, async *complete(req) { seen.push(req); yield { type: 'delta', text: cls }; yield { type: 'done', model: req.model, stopReason: 'end' }; } });
  const FIXED = { ko: '음… 저 아직 생각 중이에요.', en: "Um… I'm still thinking." };   // the issue's fixed help line
  const run = async (lang: 'ko' | 'en', text: string, o: { analysis?: string; criteria?: Criteria | null } = {}) => {
    const seen = { student: [] as CompleteRequest[], analysis: [] as CompleteRequest[] };
    const b: Bots = { ...bots, student: { ...mock, provider: counted(seen.student) }, analysis: { ...mock, provider: o.analysis ? fixedCls(o.analysis, seen.analysis) : counted(seen.analysis) } };
    const evs = await events(runTurn({ bots: b, compiled, criteria: o.criteria === undefined ? criteria : o.criteria, tr: gabriel.translations[lang], lang, state: fresh(), history: [], text }));
    return { evs, seen };
  };
  // The issue table: said to the student, all trigger 2 at 28660c6.
  const toStudent = [['ko', '선생님이 도와줄게, 그림을 같이 보자.'], ['ko', '조금만 더 생각할 수 있게 선생님이 작은 힌트를 줄게, 조각 크기를 봐 봐.'], ['ko', '이 문제에서 어떤 질문이 제일 중요할지 네가 한번 생각해 볼래?'], ['ko', '아까 네가 말한 힌트를 다시 떠올려 볼래?'],
    ['en', 'Can I help you draw it?'], ['en', 'How can your drawing help us compare the two tables?'], ['en', 'Did that hint make you think about Table B differently?'], ['en', 'Which question on your worksheet are you working on right now?']] as const;
  it.each(toStudent)('%s said to the student: the student provider is called once, no trigger 2: %s', async (lang, text) => {
    const { evs, seen } = await run(lang, text);
    expect(seen.student).toHaveLength(1);
    expect(trigger(evs)).not.toBe(2);
    expect(student(evs)).not.toBe(FIXED[lang]);
  });
  it.each([['en', 'Can I help you draw it?'], ['ko', '선생님이 도와줄게, 그림을 같이 보자.']] as const)('%s classified Taking Over: trigger 1 and the confused line: %s', async (lang, text) => {
    const { evs, seen } = await run(lang, text, { analysis: renderClassification({ leverage: 'Taking Over', object: 'Other' }) });
    expect(trigger(evs)).toBe(1);
    expect(student(evs)).toBe(gabriel.translations[lang].confused[0]);
    expect(mentor(evs)).toBe(gabriel.translations[lang].t1);
    expect(seen.student).toHaveLength(1);
    expect(pick(evs, 'done')?.state.takeOverCount).toBe(1);
  });
  it.each([['ko', '선생님이 도와줄게, 한 친구가 받는 걸 모두 합치면 얼마야?'], ['en', 'Let me help you find the total.']] as const)('%s with a correction keyword: the misconception counter rises: %s', async (lang, text) => {
    const { evs } = await run(lang, text);
    expect(pick(evs, 'done')?.state.mis).toEqual([1, 0, 0]);
    expect(student(evs)).toBe(gabriel.translations[lang].misconceptions[0].h);
    expect(trigger(evs)).toBeUndefined();
  });
  it.each([['ko', '힌트 좀 주세요.'], ['ko', '가브리엘에게 어떻게 물어봐야 할까요?'], ['en', 'Help'], ['en', 'What should I ask Noah right now?']] as const)('no criteria, %s request: trigger 2, fixed line, no analysis or student call: %s', async (lang, text) => {
    const { evs, seen } = await run(lang, text, { criteria: null });
    expect(trigger(evs)).toBe(2);
    expect(student(evs)).toBe(FIXED[lang]);
    expect(seen.analysis).toEqual([]);
    expect(seen.student).toEqual([]);
  });
  it.each([['ko', '선생님이 도와줄까?'], ['en', 'Do you need help?']] as const)('no criteria, %s said to the student: the student answers, no trigger: %s', async (lang, text) => {
    const { evs, seen } = await run(lang, text, { criteria: null });
    expect(seen.student).toHaveLength(1);
    expect(seen.analysis).toEqual([]);
    expect(trigger(evs)).toBeUndefined();
  });
});

// #156: the analysis reply's help_request flag. Help = the closed list (isHelpRequest) OR help_request: true from a reply whose classification
// parsed. A help turn is the usual help turn: fixed student line, no student or drawing call, trigger 2. The flag is never recorded.
describe('help request from the analysis flag (#156)', () => {
  // The brief's mentor-directed sentences (the issue table + "도움이 필요해요."): none is in the closed list.
  const ASKS_MENTOR = {
    ko: ['어떻게 질문하면 좋을까요?', '팁 좀 주세요.', '막혔어요, 무슨 말을 해야 할까요?', '조언 좀 해 주세요.', '다음에 무슨 말을 꺼내야 할지 감이 안 와요.', '가이드를 좀 받을 수 있을까요?', '방향을 못 잡겠어요. 조언 부탁해요.', '지금 아이한테 무슨 질문을 던져야 할까요?', '도움이 필요해요.'],
    en: ["I'm stuck, what do I say?", 'Any tips on how to respond?', "I don't know what to say next.", 'Could you give me some advice?', 'How should I guide him from here?', 'Not sure how to phrase my next prompt.', 'Can you point me in the right direction?', 'What kind of prompt would move him forward?'],
  } as const;
  // Closed-list sentences from the #155 lists.
  const IN_LIST = { ko: ['힌트 좀 주세요.', '가브리엘에게 어떻게 물어봐야 할까요?'], en: ['Help', 'What should I ask Noah right now?'] } as const;
  const FIXED = { ko: '음… 저 아직 생각 중이에요.', en: "Um… I'm still thinking." };   // the issue's fixed help line
  const TRIG2 = { ko: '[TRIGGER] 트리거 2 — 도움 요청', en: '[TRIGGER] Trigger 2 — Help request' };
  const cases = (['ko', 'en'] as const).flatMap(lang => ASKS_MENTOR[lang].map(text => [lang, text] as const));
  const listCases = (['ko', 'en'] as const).flatMap(lang => IN_LIST[lang].map(text => [lang, text] as const));
  const reply = (leverage: string, extra: string) => `[CLASSIFICATION]\n{\n  "leverage": ${JSON.stringify(leverage)},\n  "object": "Other"${extra}\n}`;
  const ASK = reply('Eliciting', ',\n  "show_drawing": false,\n  "help_request": true');
  /** 분석은 정해진 답, 학생·멘토·그림은 MOCK 을 감싸 받은 요청을 남긴다. */
  // R1-01: the flag is honoured only when the compiled analysis prompt asks for it — this is the line prompts/src/index.ts renders.
  const ASKS_FLAG = { ...compiled, analysis: '<analysis system>\n  "show_drawing": <true | false>,\n  "help_request": <true | false>\n}' };
  /** analysis = one reply for every call, or a list of replies in call order (R1-02). */
  const run = async (lang: 'ko' | 'en', text: string, o: { analysis?: string | string[]; criteria?: Criteria | null; drawing?: boolean; compiled?: typeof compiled } = {}) => {
    const seen = { analysis: [] as CompleteRequest[], student: [] as CompleteRequest[], mentor: [] as CompleteRequest[], drawing: [] as CompleteRequest[] };
    const wrap = (into: CompleteRequest[]): Provider => ({ ...mockProvider, async *complete(req) { into.push(req); yield* mockProvider.complete(req); } });
    const replies = o.analysis ?? ASK;
    const analysis: Provider = { ...mockProvider, async *complete(req) {
      seen.analysis.push(req);
      const text = typeof replies === 'string' ? replies : replies[seen.analysis.length - 1];
      if (text === undefined) throw new Error('unexpected analysis call');
      yield { type: 'delta', text }; yield { type: 'done', model: req.model, stopReason: 'end' };
    } };
    const b: Bots = { student: { ...mock, provider: wrap(seen.student) }, analysis: { ...mock, provider: analysis }, mentor: { ...mock, provider: wrap(seen.mentor) } };
    const crit = o.criteria === undefined ? criteria : o.criteria;
    const drawing: DrawingInput | null = o.drawing ? { bot: { ...mock, provider: wrap(seen.drawing) }, system: 'SYS', description: gabriel.internal.drawing, slug: 'gabriel' } : null;
    const evs = await events(runTurn({ bots: b, compiled: crit ? o.compiled ?? ASKS_FLAG : { ...compiled, analysis: null }, criteria: crit, tr: gabriel.translations[lang], lang, state: fresh(), history: [], text, drawing }));
    return { evs, seen };
  };
  const isHelpTurn = (r: Awaited<ReturnType<typeof run>>, lang: 'ko' | 'en') => {
    expect(trigger(r.evs)).toBe(2);
    expect(student(r.evs)).toBe(FIXED[lang]);
    expect(r.seen.student).toEqual([]);
    expect(r.seen.mentor).toHaveLength(1);
    expect(r.seen.mentor[0].messages[0].content.startsWith(TRIG2[lang])).toBe(true);
  };
  const isStudentTurn = (r: Awaited<ReturnType<typeof run>>) => {
    expect(r.seen.student).toHaveLength(1);
    expect(trigger(r.evs)).not.toBe(2);
    expect(r.seen.mentor.filter(q => q.messages[0].content.includes('2 —'))).toEqual([]);
  };

  it.each(cases)('H1 %s help_request true on a sentence outside the closed list: trigger 2, no student call, one analysis call: %s', async (lang, text) => {
    expect(isHelpRequest(text, lang)).toBe(false);
    const r = await run(lang, text);
    isHelpTurn(r, lang);
    expect(r.seen.analysis).toHaveLength(1);
    expect(pick(r.evs, 'classification')).toEqual({ type: 'classification', cls: { leverage: 'Eliciting', object: 'Other' }, showDrawing: false });
    expect(pick(r.evs, 'done')?.state).toEqual({ ...fresh(), counts: { Eliciting: 1 } });
  });

  const NOT_TRUE = { false: ',\n  "help_request": false', missing: '', string: ',\n  "help_request": "true"', number: ',\n  "help_request": 1', null: ',\n  "help_request": null', array: ',\n  "help_request": [true]' };
  for (const [name, extra] of Object.entries(NOT_TRUE)) {
    it(`H2 help_request ${name}: the student answers the sentences outside the list, no retry`, async () => {
      for (const [lang, text] of cases) {
        const r = await run(lang, text, { analysis: reply('Eliciting', extra) });
        isStudentTurn(r);
        expect(r.seen.analysis, text).toHaveLength(1);
        expect(trigger(r.evs), text).toBeUndefined();
      }
    });
    it(`H2 help_request ${name}: the closed-list sentences are still trigger 2`, async () => {
      for (const [lang, text] of listCases) isHelpTurn(await run(lang, text, { analysis: reply('Eliciting', extra) }), lang);
    });
  }

  it('H3 two broken replies fall to Other and the closed list alone decides, even when both carry help_request true', async () => {
    for (const broken of [reply('Nope', ',\n  "help_request": true'), '[CLASSIFICATION]\n{ "leverage": "Eliciting", "help_request": true', 'help_request: true']) {
      for (const [lang, text] of cases) {
        const r = await run(lang, text, { analysis: broken });
        expect(r.seen.analysis).toHaveLength(2);
        expect(pick(r.evs, 'classification')?.cls).toEqual({ leverage: 'Other', object: 'Other' });
        isStudentTurn(r);
      }
      for (const [lang, text] of listCases) isHelpTurn(await run(lang, text, { analysis: broken }), lang);
    }
  });

  it('H4 help_request true with Taking Over: trigger 2, not 1; Taking Over is counted, the Taking Over count does not rise', async () => {
    for (const [lang, text] of cases) {
      const r = await run(lang, text, { analysis: reply('Taking Over', ',\n  "help_request": true') });
      isHelpTurn(r, lang);
      expect(pick(r.evs, 'done')?.state).toEqual({ ...fresh(), counts: { 'Taking Over': 1 } });
    }
  });

  it('H5 help_request true with show_drawing true: no drawing call, no drawing event, showDrawing false', async () => {
    for (const [lang, text] of cases) {
      const r = await run(lang, text, { analysis: reply('Eliciting', ',\n  "show_drawing": true,\n  "help_request": true'), drawing: true });
      isHelpTurn(r, lang);
      expect(r.seen.drawing).toEqual([]);
      expect(pick(r.evs, 'classification')?.showDrawing).toBe(false);
      expect(r.evs.map(e => e.type).filter(t => t.startsWith('drawing'))).toEqual([]);
    }
  });

  it('H6 no criteria: no analysis call; the sentences outside the list go to the student, the list sentences are trigger 2', async () => {
    for (const [lang, text] of cases) {
      const r = await run(lang, text, { criteria: null });
      expect(r.seen.analysis).toEqual([]);
      expect(pick(r.evs, 'classification')?.cls).toBeNull();
      isStudentTurn(r);
    }
    for (const [lang, text] of listCases) {
      const r = await run(lang, text, { criteria: null });
      expect(r.seen.analysis).toEqual([]);
      isHelpTurn(r, lang);
    }
  });

  it('H7 (R1-02) a retry: an invalid reply carrying true, then a valid reply with the flag false or missing → the student answers, 2 analysis calls', async () => {
    const bad = reply('Nope', ',\n  "help_request": true');
    for (const second of [reply('Eliciting', ',\n  "help_request": false'), reply('Eliciting', '')]) {
      for (const [lang, text] of cases) {
        const r = await run(lang, text, { analysis: [bad, second] });
        expect(r.seen.analysis).toHaveLength(2);
        expect(pick(r.evs, 'classification')?.cls).toEqual({ leverage: 'Eliciting', object: 'Other' });
        isStudentTurn(r);
        expect(trigger(r.evs)).toBeUndefined();
      }
    }
  });
  it('H8 (R1-02) a retry: an invalid reply, then a valid reply with help_request true → trigger 2, no student call, 2 analysis calls', async () => {
    for (const first of [reply('Nope', ''), reply('Nope', ',\n  "help_request": false'), 'garbage']) {
      for (const [lang, text] of cases) {
        const r = await run(lang, text, { analysis: [first, reply('Eliciting', ',\n  "help_request": true')] });
        expect(r.seen.analysis).toHaveLength(2);
        isHelpTurn(r, lang);
      }
    }
  });
  it('H9 (R1-01) a compiled analysis prompt without the help_request rule: a valid true flag is not honoured, the closed list still is', async () => {
    const legacy = { ...compiled, analysis: '<analysis system>\n  "show_drawing": <true | false>\n}' };
    for (const [lang, text] of cases) {
      const r = await run(lang, text, { compiled: legacy });
      expect(r.seen.analysis).toHaveLength(1);
      isStudentTurn(r);
      expect(trigger(r.evs)).toBeUndefined();
    }
    for (const [lang, text] of listCases) isHelpTurn(await run(lang, text, { compiled: legacy }), lang);
  });
});

// #178: the end turn never fails for AI reasons. The one summary call is made once (no retry); if it throws, is blocked ('other'),
// is blank, or is over SessionReport.summary's cap, the turn still ends with done(ended) and no summary, after an engine-only summary_failed.
describe('an end turn whose summary is unusable still ends without a summary (#178)', () => {
  type Stop = 'end' | 'length' | 'other';
  const state: SessionState = { mis: [1, 0, 0], counts: { Eliciting: 2 }, goalReached: false, takeOverCount: 1 };
  /** Analysis provider for the end turn: answers the report call with fixed text and stop reason, or throws `err`. Counts calls per purpose. */
  const summarizer = (o: { parts?: string[]; stop?: Stop; err?: unknown }) => {
    const p = { purposes: [] as string[], provider: { ...mockProvider, id: 'anthropic', async *complete(req: CompleteRequest) {
      p.purposes.push(req.context && 'purpose' in req.context ? req.context.purpose : '?');
      if (o.err) throw o.err;
      for (const text of o.parts ?? []) yield { type: 'delta' as const, text };
      yield { type: 'done' as const, model: req.model, stopReason: o.stop ?? 'end' };
    } } as Provider };
    return p;
  };
  const end = (a: ReturnType<typeof summarizer>, text = 'END SESSION') =>
    events(runTurn({ bots: { ...bots, analysis: { ...mock, provider: a.provider } }, compiled, criteria, tr: gabriel.translations.ko, lang: 'ko', state, history: [{ speaker: 'student', text: gabriel.translations.ko.greet }], text }));
  const rejected = new AdapterError('anthropic', 'provider_rejected', 'Your credit balance is too low sk-ant-2…', { status: 400, kind: 'invalid_request_error' });
  const unavailable = new AdapterError('anthropic', 'provider_unavailable', 'connection error', { retryable: true, kind: 'api_error' });

  it.each([
    ['rejected (provider_rejected, not retryable)', rejected, { reason: 'provider', provider: 'anthropic', code: 'provider_rejected', status: 400, kind: 'invalid_request_error' }],
    ['unavailable (provider_unavailable, retryable)', unavailable, { reason: 'provider', provider: 'anthropic', code: 'provider_unavailable', status: undefined, kind: 'api_error' }],
    ['a non-adapter error', new TypeError('boom'), { reason: 'error' }],
  ] as const)('a summary call that throws %s: called once, summary_failed then done(ended, input state) without a summary', async (_, err, failure) => {
    const a = summarizer({ err });
    const evs = await end(a);
    expect(a.purposes).toEqual(['report']);
    expect(evs).toEqual([{ type: 'summary_failed', failure }, { type: 'done', state, ended: true }]);
    expect(pick(evs, 'done')?.summary).toBeUndefined();
  });
  it.each([
    ['whitespace only', [' ', '\n\t '], 'end', 'empty'], ['empty', [], 'end', 'empty'], ['empty at the length cap', [], 'length', 'empty'],
    ['blocked by the provider after partial text', ['세션 동안 '], 'other', 'blocked'], ['blocked with no text', [], 'other', 'blocked'],
    ['over the 1,000-character cap', ['가'.repeat(600), '가'.repeat(401)], 'end', 'too_long'],
  ] as [string, string[], Stop, string][])('a summary that is %s is no summary: summary_failed with its reason, then done without a summary', async (_, parts, stop, reason) => {
    const a = summarizer({ parts, stop });
    const evs = await end(a);
    expect(a.purposes).toEqual(['report']);
    expect(evs).toEqual([{ type: 'summary_failed', failure: { reason } }, { type: 'done', state, ended: true }]);
    expect(pick(evs, 'done')?.summary).toBeUndefined();
  });
  it.each([
    ['exactly 1,000 characters', ['가'.repeat(1000)], 'end', '가'.repeat(1000)],
    ['ended at the output length cap with text', ['세션 동안 ', '발문은 주로'], 'length', '세션 동안 발문은 주로'],
  ] as [string, string[], Stop, string][])('a summary that is %s is kept as is; no summary_failed', async (_, parts, stop, summary) => {
    const a = summarizer({ parts, stop });
    expect(await end(a)).toEqual([{ type: 'done', state, ended: true, summary }]);
    expect(a.purposes).toEqual(['report']);
  });
  it('END SESSION without criteria: no analysis call and no summary_failed, even with a throwing analysis bot', async () => {
    const a = summarizer({ err: rejected });
    const evs = await events(runTurn({ bots: { ...bots, analysis: { ...mock, provider: a.provider } }, compiled, criteria: null, tr: gabriel.translations.ko, lang: 'ko', state, history: [], text: 'END SESSION' }));
    expect(evs).toEqual([{ type: 'done', state, ended: true }]);
    expect(a.purposes).toEqual([]);
  });
  it('an ordinary turn whose analysis call throws still fails the turn with that error (unchanged)', async () => {
    const a = summarizer({ err: unavailable });
    await expect(end(a, '어떻게 풀었는지 말해 줄래?')).rejects.toBe(unavailable);
    expect(a.purposes).toEqual(['turn']);
  });
});

// #186: the summary call does not carry whether the goal was reached. The end turn's one analysis call sends `[REPORT]` and a JSON object
// whose keys are exactly names, counts and verdict, so a reached and an unreached session with the same counts send the same input; the
// MOCK summary is the verdict sentence only, with no reached / not-reached sentence (the old ones are quoted from the triage, not TXT).
describe('the summary input and the MOCK summary leave out whether the goal was reached (#186)', () => {
  const counts = { Eliciting: 5, Extending: 2, Other: 1 };
  const at = (goalReached: boolean): SessionState => ({ mis: [2, 2, goalReached ? 2 : 1], counts: { ...counts }, goalReached, takeOverCount: 0 });
  const OLD = ['학생이 스스로 결론을 수정하는 지점까지 도달했습니다.', '학생은 아직 처음 생각에 머물러 있어요.', 'The student reached the point of revising their own conclusion.', 'The student is still holding on to their first idea.'];
  it.each([true, false])('reached %s: one analysis call; its user message is [REPORT] + JSON with keys exactly names, counts, verdict', async reached => {
    const seen: CompleteRequest[] = [];
    const evs = await events(runTurn({ bots: { ...bots, analysis: { ...mock, provider: chunks(['요약'], seen) } }, compiled, criteria, tr: gabriel.translations.ko, lang: 'ko', state: at(reached), history: [], text: 'END SESSION' }));
    expect(pick(evs, 'done')?.summary).toBe('요약');
    expect(seen).toHaveLength(1);
    const [msg] = seen[0].messages, [head, json] = [msg.content.slice(0, msg.content.indexOf('\n')), msg.content.slice(msg.content.indexOf('\n') + 1)];
    expect([msg.role, head]).toEqual(['user', '[REPORT]']);
    expect(JSON.parse(json)).toEqual({ names: ['Eliciting', 'Extending', 'Taking Over'], counts: { Eliciting: 5, Extending: 2 }, verdict: 'clean' });
    expect(Object.keys((seen[0].context as Extract<CompleteRequest['context'], { purpose: 'report' }>).report).sort()).toEqual(['counts', 'names', 'verdict']);
  });
  it('a reached and an unreached session with the same counts send the same summary request', async () => {
    const sent = async (reached: boolean) => {
      const seen: CompleteRequest[] = [];
      await events(runTurn({ bots: { ...bots, analysis: { ...mock, provider: chunks(['요약'], seen) } }, compiled, criteria, tr: gabriel.translations.en, lang: 'en', state: at(reached), history: [], text: 'END SESSION' }));
      return { messages: seen[0].messages, context: seen[0].context };
    };
    expect(await sent(true)).toEqual(await sent(false));
  });
  for (const lang of ['ko', 'en'] as const) {
    it(`MOCK summary (${lang}): the verdict sentence only, the same text whether the goal was reached or not`, async () => {
      const summary = async (reached: boolean) => pick(await events(runTurn({ bots, compiled, criteria, tr: gabriel.translations[lang], lang, state: at(reached), history: [], text: 'END SESSION' })), 'done')?.summary;
      const [yes, no] = [await summary(true), await summary(false)];
      expect(yes).toBe(TXT[lang].clean(5, 2));
      expect(no).toBe(yes);
      for (const s of OLD) expect(yes).not.toContain(s);
    });
  }
});
