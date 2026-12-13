// #211: the brief drawings' slot rules, shared by the server, the mock API, the wizard and the fill command (ADR-0007).
import { describe, expect, it } from 'vitest';
import { briefInput, briefOutcomes, briefSlot, briefSpec, briefStale, briefTodo } from './brief.ts';
import { DRAWING_DESCRIPTION_MAX, Translation } from './api/schemas.ts';
import type { DrawingSpec } from './drawing/spec.ts';

const spec: DrawingSpec = { v: 1, w: 200, h: 100, shapes: [{ kind: 'text', x: 10, y: 20, text: 'a' }] };
const tr = (o: Record<string, unknown> = {}) => Translation.parse({ problem: 'P?', student_solution: 'S!', ...o });
const REMOVED = { removed: true as const };

describe('briefInput: what a picture is made from', () => {
  it('the problem picture uses only the problem; the solution picture uses both texts, verbatim', () => {
    const t = tr({ problem: ' P?\n', student_solution: ' S! ' });
    expect(briefInput('problem', t)).toEqual({ ok: true, problem: ' P?\n' });
    expect(briefInput('solution', t)).toEqual({ ok: true, problem: ' P?\n', student_solution: ' S! ' });
  });
  it('blank text is empty; the solution picture needs both texts', () => {
    expect(briefInput('problem', tr({ problem: ' \n' }))).toEqual({ ok: false, reason: 'empty' });
    expect(briefInput('solution', tr({ problem: '' }))).toEqual({ ok: false, reason: 'empty' });
    expect(briefInput('solution', tr({ student_solution: ' ' }))).toEqual({ ok: false, reason: 'empty' });
  });
  it('the cap counts trimmed text, and the two texts together for the solution picture', () => {
    const max = DRAWING_DESCRIPTION_MAX, x = (n: number) => 'x'.repeat(n);
    expect(briefInput('problem', tr({ problem: ` ${x(max)} ` })).ok).toBe(true);
    expect(briefInput('problem', tr({ problem: x(max + 1) }))).toEqual({ ok: false, reason: 'too_long' });
    expect(briefInput('solution', tr({ problem: ` ${x(max - 1)} `, student_solution: ' y ' })).ok).toBe(true);
    expect(briefInput('solution', tr({ problem: x(max - 1), student_solution: 'yy' }))).toEqual({ ok: false, reason: 'too_long' });
  });
});

describe('briefSlot, briefSpec and briefStale', () => {
  it('a drawn slot remembers exactly the texts the picture was made from', () => {
    expect(briefSlot(spec, { problem: 'P?' })).toEqual({ spec, source: { problem: 'P?' } });
    expect(briefSlot(spec, { problem: 'P?', student_solution: 'S!' })).toEqual({ spec, source: { problem: 'P?', student_solution: 'S!' } });
  });
  it('only a picture has a spec', () => {
    expect([briefSpec(null), briefSpec(REMOVED), briefSpec({ spec, source: { problem: 'P?' } })]).toEqual([null, null, spec]);
  });
  it('a picture is stale when a text it was made from differs, also by whitespace only; a removed or empty slot never is', () => {
    const p = { spec, source: { problem: 'P?' } }, s = { spec, source: { problem: 'P?', student_solution: 'S!' } };
    expect([briefStale('problem', p, tr()), briefStale('solution', s, tr())]).toEqual([false, false]);
    expect(briefStale('problem', p, tr({ student_solution: 'other' }))).toBe(false);
    expect([briefStale('problem', p, tr({ problem: 'P? ' })), briefStale('solution', s, tr({ problem: 'Q?' })), briefStale('solution', s, tr({ student_solution: '' }))]).toEqual([true, true, true]);
    expect([briefStale('problem', null, tr({ problem: '' })), briefStale('problem', REMOVED, tr({ problem: '' }))]).toEqual([false, false]);
  });
});

describe('briefTodo: which slots a save fills, and briefOutcomes: what it reports', () => {
  const long = 'x'.repeat(DRAWING_DESCRIPTION_MAX + 1);
  it('lists the empty slots with text of both editions; drawn (stale or not) and removed slots and blank texts are left out', () => {
    const todo = briefTodo({ translations: {
      ko: tr({ solution_drawing: REMOVED }),
      en: tr({ problem: 'P2?', student_solution: '', problem_drawing: { spec, source: { problem: 'older' } } }),
    } });
    expect(todo).toEqual([{ lang: 'ko', kind: 'problem', input: { ok: true, problem: 'P?' } }]);
    expect(briefTodo({ translations: { ko: tr(), en: tr() } }).map(t => `${t.lang}.${t.kind}`)).toEqual(['ko.problem', 'ko.solution', 'en.problem', 'en.solution']);
  });
  it('reports generated when the stored slot holds a picture, failed when it does not, too_long without a try', () => {
    const before = { translations: { ko: tr(), en: tr({ problem: long, student_solution: '' }) } };
    const after = { translations: { ko: tr({ problem_drawing: { spec, source: { problem: 'P?' } }, solution_drawing: REMOVED }), en: before.translations.en } };
    expect(briefOutcomes(briefTodo(before), after)).toEqual([
      { lang: 'ko', kind: 'problem', outcome: 'generated' }, { lang: 'ko', kind: 'solution', outcome: 'failed' }, { lang: 'en', kind: 'problem', outcome: 'too_long' }]);
  });
});
