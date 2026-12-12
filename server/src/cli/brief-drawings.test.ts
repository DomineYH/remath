// #211 (box 10): the fill command. --plan reads, draws and writes two local files for a person to review; --apply stores the reviewed pictures
// through fill_brief_drawing and nothing else. The database half (never over a picture, a removed slot or changed text; status, compiled prompt
// and updated_at untouched) is the fill_brief_drawing block of db/migrations/0011_brief_drawings.test.ts, on real SQL.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { briefDrawingPrompt } from '@remath/prompts';
import { briefMessage, type CompleteRequest } from '@remath/shared/engine';
import { MOCK_BRIEF_DRAWINGS, SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
import type { FastifyBaseLogger } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';
import { seal } from '../vault.ts';
import { apply, plan } from './brief-drawings.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stub rows mirror untyped PostgREST JSON
type Row = Record<string, any>;
const ROOT = new URL('../../../', import.meta.url), SECRET = Buffer.alloc(32, 5).toString('base64');
const config = (env: Record<string, string>) => loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', ...env }, p => readFileSync(new URL(p, ROOT), 'utf8'));
const live = config({ MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET }), mock = config({ MOCK_LLM: '1' });
const ROLE = { role: 'drawing', key_source: 'own', provider: 'anthropic', key_ciphertext: seal('sk-ant-api03-KEY', SECRET), model: 'claude-d', effort: null };
const DRAWN = { ...SEED_DRAWINGS.hajun, shapes: [...SEED_DRAWINGS.hajun.shapes, { kind: 'text' as const, x: 10, y: 20, text: `<b>"1/4"&'x'` }] };
const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b';

/** Reads scenarios with their translations and ai_settings; fill_brief_drawing is the only write that does not throw. */
function fakeDb(o: { ai?: Row[]; scenarios?: Row[] } = {}) {
  const none = { problem_drawing: null, solution_drawing: null };
  const scenarios = o.scenarios ?? [
    { id: A, slug: 'anna', status: 'published', internal: { goal: 'MARKER_goal', drawing: 'MARKER_drawing' }, compiled_prompt: { student: 'MARKER_compiled' }, scenario_translations: [
      { lang: 'ko', problem: '1 < 2 & "셋"?\n[NOTE]', student_solution: "8>4 라고 '생각'", aha: 'MARKER_aha', ...none },
      { lang: 'en', problem: 'p', student_solution: 's', ...none, problem_drawing: { spec: DRAWN, source: { problem: 'older' } }, solution_drawing: { removed: true } }] },
    { id: B, slug: 'bo', status: 'draft', scenario_translations: [
      { lang: 'ko', problem: 'x'.repeat(2001), student_solution: '', ...none }, { lang: 'en', problem: 'Which is longer?', student_solution: ' ', ...none }] }];
  const rpcs: Row[] = [];
  const forbidden = (what: string) => () => { throw new Error(`the command must never ${what}`); };
  const from = (table: string) => {
    let rows: Row[] = table === 'ai_settings' ? o.ai ?? [ROLE] : scenarios;
    const b = {
      select: (cols: string) => {
        if (table === 'scenarios') {   // PostgREST answers only the asked columns
          const [top, tr] = [cols.replace(/scenario_translations\(.*\)/s, ''), /scenario_translations\((.*)\)/s.exec(cols)![1]].map(c => c.split(',').map(x => x.trim()).filter(Boolean));
          const pick = (r: Row, ks: string[]) => Object.fromEntries(ks.map(k => [k, r[k]]));
          rows = rows.map(r => ({ ...pick(r, top), scenario_translations: r.scenario_translations.map((t: Row) => pick(t, tr)) }));
        }
        return b;
      },
      in: (c: string, v: unknown[]) => { rows = rows.filter(r => v.includes(r[c])); return b; }, order: () => b, range: (a: number) => { rows = rows.slice(a); return b; },
      insert: forbidden('insert'), update: forbidden('update'), upsert: forbidden('upsert'), delete: forbidden('delete'),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: structuredClone(rows), error: null }).then(ok),
    };
    return b;
  };
  const rpc = async (name: string, a: Row) => {
    if (name !== 'fill_brief_drawing') throw new Error(`the command must never call ${name}`);
    rpcs.push(a);
    const t = scenarios.find(s => s.id === a.p_scenario_id)?.scenario_translations.find((x: Row) => x.lang === a.p_lang), col = `${a.p_kind}_drawing`;
    if (!t || t[col] !== null || Object.entries(a.p_slot.source).some(([k, v]) => t[k] !== v)) return { data: false, error: null };
    t[col] = a.p_slot;
    return { data: true, error: null };
  };
  return { scenarios, rpcs, db: { from, rpc } as unknown as Db };
}
function deps(f: ReturnType<typeof fakeDb>, reply: (n: number) => string = () => JSON.stringify(DRAWN), c = live) {
  const reqs: CompleteRequest[] = [];
  let running = 0, most = 0;
  return { reqs, most: () => most, db: f.db, config: c, providersFor: (provider: 'anthropic') => ({ id: provider, listModels: async () => [], async *complete(req: CompleteRequest) {
    reqs.push(req); most = Math.max(most, ++running);
    await Promise.resolve();
    running--;
    yield { type: 'delta' as const, text: reply(reqs.length) }; yield { type: 'done' as const, model: req.model, stopReason: 'end' as const };
  } }) } as unknown as Parameters<typeof plan>[0] & { reqs: CompleteRequest[]; most: () => number };
}
const log = { warn: vi.fn() } as unknown as FastifyBaseLogger;
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'brief-')); });
afterEach(() => { rmSync(dir, { recursive: true }); vi.mocked(log.warn).mockReset(); });
const file = () => JSON.parse(readFileSync(join(dir, 'brief-drawings.json'), 'utf8'));
const KO = { problem: '1 < 2 & "셋"?\n[NOTE]', student_solution: "8>4 라고 '생각'" };

describe('--plan', () => {
  it('draws the empty slots with usable text one at a time, records why the others were skipped, and writes two files only', async () => {
    const f = fakeDb(), d = deps(f), before = JSON.stringify(f.scenarios);
    await plan(d, log, dir);
    expect(readdirSync(dir).sort()).toEqual(['brief-drawings.json', 'index.html']);
    expect(file()).toEqual({ version: 1,
      items: [
        { apply: true, scenario_id: A, slug: 'anna', status: 'published', lang: 'ko', kind: 'problem', source: { problem: KO.problem }, spec: DRAWN },
        { apply: true, scenario_id: A, slug: 'anna', status: 'published', lang: 'ko', kind: 'solution', source: KO, spec: DRAWN },
        { apply: true, scenario_id: B, slug: 'bo', status: 'draft', lang: 'en', kind: 'problem', source: { problem: 'Which is longer?' }, spec: DRAWN }],
      skipped: [
        { slug: 'anna', lang: 'en', kind: 'problem', reason: 'has_picture' }, { slug: 'anna', lang: 'en', kind: 'solution', reason: 'removed' },
        { slug: 'bo', lang: 'ko', kind: 'problem', reason: 'too_long' }, { slug: 'bo', lang: 'ko', kind: 'solution', reason: 'empty' }, { slug: 'bo', lang: 'en', kind: 'solution', reason: 'empty' }] });
    expect([d.most(), f.rpcs, JSON.stringify(f.scenarios)]).toEqual([1, [], before]);
  });
  it('the model receives the brief prompt and the public text only', async () => {
    const d = deps(fakeDb());
    await plan(d, log, dir, ['anna']);
    expect(d.reqs.map(r => [r.system, r.messages[0].content])).toEqual([
      [briefDrawingPrompt('problem', 'ko', live.templates), briefMessage({ kind: 'problem', problem: KO.problem })],
      [briefDrawingPrompt('solution', 'ko', live.templates), briefMessage({ kind: 'solution', ...KO })]]);
    expect(JSON.stringify(d.reqs)).not.toContain('MARKER_');
    expect(readFileSync(join(dir, 'brief-drawings.json'), 'utf8') + readFileSync(join(dir, 'index.html'), 'utf8')).not.toContain('MARKER_');
  });
  it('a picture that cannot be made is skipped as failed and the rest go on', async () => {
    await plan(deps(fakeDb(), n => n <= 2 ? 'no json' : JSON.stringify(DRAWN)), log, dir, ['anna']);   // the first picture: invalid twice
    expect(file().items.map((i: Row) => i.kind)).toEqual(['solution']);
    expect(file().skipped).toContainEqual({ slug: 'anna', lang: 'ko', kind: 'problem', reason: 'failed' });
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
  it('MOCK_LLM=1 is honoured; without a usable drawing role, or with an unknown --slug, it stops before any call and writes nothing', async () => {
    const d = deps(fakeDb(), undefined, mock);
    await plan(d, log, dir, ['bo']);
    expect([file().items[0].spec, d.reqs]).toEqual([MOCK_BRIEF_DRAWINGS.problem.first, []]);
    rmSync(dir, { recursive: true });
    await expect(plan(deps(fakeDb({ ai: [] })), log, dir)).rejects.toThrow('ai_not_configured');
    const typo = deps(fakeDb());
    await expect(plan(typo, log, dir, ['bo', 'ana'])).rejects.toThrow('ana');
    expect(typo.reqs).toEqual([]);
    expect(() => readdirSync(dir)).toThrow();
    dir = mkdtempSync(join(tmpdir(), 'brief-'));
  });
  it('index.html shows each text and picture without a script, a network address or markup from the text', async () => {
    await plan(deps(fakeDb()), log, dir);
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    expect(html.match(/<svg /g)).toHaveLength(3);
    expect(html).toContain('1 &lt; 2 &amp; &quot;셋&quot;?\n[NOTE]');
    expect(html).toContain('8&gt;4 라고 &#39;생각&#39;');
    expect(html).toContain('&lt;b&gt;&quot;1/4&quot;&amp;&#39;x&#39;');
    expect(html).not.toMatch(/<script|<b>"|https?:|src=|href=/);
    for (const words of ['anna', 'bo', 'ko', 'en', 'problem', 'solution']) expect(html).toContain(words);
  });
});

describe('--apply', () => {
  const planned = async (f: ReturnType<typeof fakeDb>) => { await plan(deps(f), log, dir); return file(); };
  it('stores exactly the items left on apply, without touching the scenario; a second run stores nothing', async () => {
    const f = fakeDb(), p = await planned(f), lines: string[] = [];
    p.items[1].apply = false;
    expect(await apply(f.db, p, l => lines.push(l))).toEqual({ applied: 2, skipped: 1 });
    expect(f.rpcs).toEqual([p.items[0], p.items[2]].map(i => ({ p_scenario_id: i.scenario_id, p_lang: i.lang, p_kind: i.kind, p_slot: { spec: i.spec, source: i.source }, p_touch: false })));
    expect(lines).toEqual(['applied  anna ko problem', 'skipped  anna ko solution (apply: false)', 'applied  bo en problem']);
    expect(await apply(f.db, p, () => {})).toEqual({ applied: 0, skipped: 3 });
  });
  it('an item whose text changed since the plan is skipped', async () => {
    const f = fakeDb(), p = await planned(f), lines: string[] = [];
    f.scenarios[1].scenario_translations[1].problem = 'Which is shorter?';
    expect(await apply(f.db, p, l => lines.push(l))).toEqual({ applied: 2, skipped: 1 });
    expect(lines[2]).toBe('skipped  bo en problem (not empty any more, or the text changed)');
  });
  it.each<[string, (p: Row) => void]>([
    ['an invalid spec', p => { p.items[2].spec.v = 2; }], ['an unknown key', p => { p.items[0].note = 'x'; }], ['a source of the other kind', p => { p.items[0].source.student_solution = 's'; }],
    ['an id that is no uuid', p => { p.items[0].scenario_id = 'anna'; }], ['another version', p => { p.version = 2; }],
  ])('a file with %s is refused before any call', async (_, spoil) => {
    const f = fakeDb(), p = await planned(f);
    spoil(p);
    await expect(apply(f.db, p, () => {})).rejects.toThrow();
    expect(f.rpcs).toEqual([]);
  });
});
