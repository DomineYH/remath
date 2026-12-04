// #117 G1–G8: generateDrawing turns a drawing description into a DrawingSpec through the adapter boundary.
// Plain JSON + DrawingSpec validation, one re-request with the reason, then null. Never throws: { drawing, failure }, failure non-null exactly when drawing is null.
import { describe, expect, it } from 'vitest';
import { MOCK_DRAWING, SEED_DRAWINGS } from '../drawing/fixtures.ts';
import { DrawingSpec } from '../drawing/spec.ts';
import { AdapterError, DRAWING_MAX_OUTPUT_TOKENS, generateDrawing, mockProvider, type BotCfg, type CompleteRequest, type Effort } from './index.ts';

const DESC = '원을 십자로 4등분하고 한 조각을 칠함.';
/** A provider that answers the n-th call with replies[n] (anything but a string is thrown instead), recording every request. */
function scripted(replies: unknown[], effort: Effort | null = 'low') {
  const reqs: CompleteRequest[] = [];
  const bot: BotCfg = { model: 'claude-x', effort, provider: { id: 'anthropic', listModels: async () => [], async *complete(req) {
    reqs.push(req);
    const r = replies[reqs.length - 1];
    if (typeof r !== 'string') throw r;
    yield { type: 'delta', text: r };
    yield { type: 'done', model: req.model, stopReason: 'end' };
  } } };
  return { bot, reqs };
}
const run = (bot: BotCfg, slug: string | null = 'hajun') => generateDrawing({ bot, system: 'SYS', description: DESC, slug });
const spec = SEED_DRAWINGS.hajun, json = JSON.stringify(spec);
const purple = JSON.stringify({ ...spec, shapes: [{ kind: 'circle', cx: 10, cy: 10, r: 5, fill: 'purple' }] });

describe('G generateDrawing', () => {
  it('G1 a valid reply is the spec: one call with the system, the description, the output cap and the drawing context', async () => {
    const s = scripted([json]);
    expect(await run(s.bot)).toEqual({ drawing: spec, failure: null });
    expect(s.reqs).toHaveLength(1);
    expect(s.reqs[0]).toMatchObject({ system: 'SYS', model: 'claude-x', effort: 'low', maxOutputTokens: 8192, context: { role: 'drawing', slug: 'hajun' },
      messages: [{ role: 'user', content: `[DRAWING]\n${DESC}` }] });
    expect(DRAWING_MAX_OUTPUT_TOKENS).toBe(8192);
    const n = scripted([json], null);
    await run(n.bot);
    expect(n.reqs[0]).not.toHaveProperty('effort');
  });
  it('G2 JSON inside a code fence or surrounding prose is read in one call', async () => {
    for (const reply of ['```json\n' + json + '\n```', `Here is the drawing:\n${JSON.stringify(spec, null, 2)}\nDone.`]) {
      const s = scripted([reply]);
      expect((await run(s.bot)).drawing).toEqual(spec);
      expect(s.reqs).toHaveLength(1);
    }
  });
  it('G3 an invalid spec is re-requested once with the reply and the reason; a valid second reply is the spec', async () => {
    const s = scripted([purple, json]);
    expect(await run(s.bot)).toEqual({ drawing: spec, failure: null });
    expect(s.reqs).toHaveLength(2);
    const [first, reply, retry] = s.reqs[1].messages;
    expect([first, reply]).toEqual([s.reqs[0].messages[0], { role: 'assistant', content: purple }]);
    expect(retry.role).toBe('user');
    expect(retry.content).toMatch(/^\[RETRY\]\n/);
    expect(retry.content).toContain('shapes.0.fill');
    expect(s.reqs[1]).toMatchObject({ system: 'SYS', maxOutputTokens: 8192, context: { role: 'drawing', slug: 'hajun' } });
    const t = scripted(['no json here', json]);
    expect((await run(t.bot)).drawing).toEqual(spec);
    expect(t.reqs[1].messages[2].content).toContain('not valid JSON');
  });
  it('G4 invalid twice → null with an invalid_spec failure, exactly two calls', async () => {
    const s = scripted([purple, '{"v": 1']);
    expect(await run(s.bot)).toEqual({ drawing: null, failure: { reason: 'invalid_spec' } });
    expect(s.reqs).toHaveLength(2);
  });
  it('G5 an AdapterError → null without a retry; the failure carries provider, code, status and kind, never the message', async () => {
    const s = scripted([new AdapterError('anthropic', 'provider_rejected', '401 invalid x-api-key sk-ant-api03-secretKEY', { status: 401, kind: 'authentication_error' })]);
    const r = await run(s.bot);
    expect(r).toEqual({ drawing: null, failure: { reason: 'provider', provider: 'anthropic', code: 'provider_rejected', status: 401, kind: 'authentication_error' } });
    expect(s.reqs).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('sk-ant');
  });
  it('G6 any other throw → null (never throws), reported as error with only a well-formed name and never the thrown value', async () => {
    const named = (name: string) => Object.assign(new Error('sk-ant-secretKEY'), { name });
    const cases: [unknown, object][] = [
      [new TypeError('fetch failed sk-ant-secretKEY'), { reason: 'error', name: 'TypeError' }],
      [new DOMException('sk-ant-secretKEY', 'TimeoutError'), { reason: 'error', name: 'TimeoutError' }],
      [new (class Weird_1 {})(), { reason: 'error', name: 'Weird_1' }],
      [named('A' + 'b'.repeat(39)), { reason: 'error', name: 'A' + 'b'.repeat(39) }],
      [named('A' + 'b'.repeat(40)), { reason: 'error' }],
      [named('Error: sk-ant-secretKEY'), { reason: 'error' }],
      [named('1Error'), { reason: 'error' }],
      ['sk-ant-secretKEY', { reason: 'error' }],
      [undefined, { reason: 'error' }],
      [{ get name() { throw new Error('sk-ant-secretKEY'); } }, { reason: 'error' }],
    ];
    for (const [thrown, failure] of cases) {
      const r = await run(scripted([thrown]).bot);
      expect(r, String(thrown)).toStrictEqual({ drawing: null, failure });
      expect(JSON.stringify(r)).not.toContain('sk-ant');
    }
  });
  it('G7 MOCK_LLM: the mock provider answers a seed slug with its fixture and anything else with MOCK_DRAWING', async () => {
    const mock = { provider: mockProvider, model: 'mock', effort: null };
    for (const slug of Object.keys(SEED_DRAWINGS) as (keyof typeof SEED_DRAWINGS)[]) expect(await run(mock, slug), slug).toEqual({ drawing: SEED_DRAWINGS[slug], failure: null });
    for (const slug of ['nobody', null, 'constructor', '__proto__']) expect(await run(mock, slug), String(slug)).toEqual({ drawing: MOCK_DRAWING, failure: null });
    expect(DrawingSpec.parse(MOCK_DRAWING)).toEqual(MOCK_DRAWING);
  });
  it('G8 a blank first reply is re-requested with the first message alone', async () => {
    const s = scripted(['  \n', json]);
    expect((await run(s.bot)).drawing).toEqual(spec);
    expect(s.reqs[1].messages).toEqual(s.reqs[0].messages);
  });
});
