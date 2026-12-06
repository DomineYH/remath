// #162 (R1 F1): PUT /api/admin/ai/:role refuses a key in the model field through the route's body schema, so the value never
// reaches a provider call, the ai_settings write, the audit row, a log line or the response. MOCK_LLM=1 and MOCK_LLM=0 alike.
// The whole route runs (Fastify validation, admin cookie, handler); the DB and the providers are fakes that record every call.
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import type { CompleteRequest } from '@remath/shared/engine';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import { sha256 } from '../auth.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';
import { leaksKey } from '../providers/testkit.ts';
import type { ProvidersFor } from '../providers/types.ts';

const ROOT = new URL('../../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const CONFIG = {
  mock: loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '1' }, read),
  live: loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '0', KEY_VAULT_SECRET: Buffer.alloc(32, 7).toString('base64') }, read),
};
const ANT = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123WXYZ';
const OA = 'sk-proj-' + 'abcdefghijklmnopqrstuvwxyz0123QRST';
const GG = 'AIza' + 'Syabcdefghijklmnopqrstuvwxyz0123UVW';
// student has a key of its own (so a role can share it); the others have none yet.
const ROWS = ['student', 'mentor', 'analysis', 'drawing'].map(role => ({ role, key_source: 'own', provider: role === 'student' ? 'anthropic' : null,
  key_masked: role === 'student' ? 'sk-ant-…0000' : null, key_added_at: role === 'student' ? '2026-11-01T00:00:00.000Z' : null, model: null, effort: null }));

/** auth_sessions (the admin cookie 'adm'), ai_settings and audit_log. Every query is recorded as `op table`, every written payload as JSON. */
function fakeDb() {
  const calls: string[] = [], payloads: string[] = [], later = new Date(Date.now() + 3600_000).toISOString();
  const from = (table: string) => {
    let op = 'select', hash = '';
    const run = async () => {
      calls.push(`${op} ${table}`);
      if (table === 'ai_settings') return { data: structuredClone(ROWS), error: null };
      if (table === 'auth_sessions' && hash === sha256('adm')) return { data: { realm: 'admin', expires_at: later, user: { id: 'a', nickname: 'admin', role: 'admin', pw_updated_at: later, password_hash: 'x' } }, error: null };
      return { data: null, error: null };
    };
    const b = {
      select: () => b, eq: (_c: string, v: string) => { hash = v; return b; }, maybeSingle: () => b, single: () => b,
      insert: (v: unknown) => { op = 'insert'; payloads.push(JSON.stringify(v)); return b; }, upsert: (v: unknown) => { op = 'upsert'; payloads.push(JSON.stringify(v)); return b; },
      update: (v: unknown) => { op = 'update'; payloads.push(JSON.stringify(v)); return b; }, delete: () => { op = 'delete'; return b; },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => run().then(ok, ko),
    };
    return b;
  };
  return { calls, payloads, db: { from, rpc: (fn: string) => { calls.push(`rpc ${fn}`); return Promise.resolve({ data: null, error: null }); } } as unknown as Db };
}

/** A provider that accepts any key and answers the probe; records every factory call, listModels and complete. */
function fakeProviders() {
  const calls: string[] = [], reqs: CompleteRequest[] = [];
  const providersFor: ProvidersFor = provider => {
    calls.push(`providersFor ${provider}`);
    return { id: provider, listModels: async () => { calls.push('listModels'); return []; }, async *complete(req) {
      calls.push('complete'); reqs.push(req);
      yield { type: 'delta', text: 'OK' }; yield { type: 'done', model: req.model, stopReason: 'end' };
    } };
  };
  return { calls, reqs, providersFor };
}

async function setup(mode: 'mock' | 'live') {
  let logs = '';
  const stream = new Writable({ write(chunk, _e, cb) { logs += chunk; cb(); } });
  const f = fakeDb(), p = fakeProviders();
  const app = await buildApp({ db: f.db, config: CONFIG[mode], providersFor: p.providersFor }, { logger: { level: 'trace', stream } });
  const put = (body: object, role = 'student') => app.inject({ method: 'PUT', url: `/api/admin/ai/${role}`, payload: body, cookies: { remath_admin: 'adm' } });
  return { put, provider: p.calls, writes: () => f.calls.filter(c => !c.startsWith('select')), written: () => f.payloads.join('\n'), logs: () => logs };
}

describe.each(['mock', 'live'] as const)('PUT /api/admin/ai/:role with MOCK_LLM=%s: no key in the model field (#162)', mode => {
  const refusals: [string, string, object, string][] = [
    ['the submitted anthropic key pasted as the model', 'student', { key_source: 'own', api_key: ANT, model: ANT, effort: null }, ANT],
    ['the submitted openai key inside the model text', 'student', { key_source: 'own', api_key: OA, model: `gpt-6-luna ${OA}`, effort: null }, OA],
    ['an openai key as the model with no new key', 'student', { key_source: 'own', model: OA, effort: null }, OA],
    ['a gemini key as the model of a role sharing the student key', 'mentor', { key_source: 'student', model: GG, effort: null }, GG],
  ];
  it.each(refusals)('%s → 400 validation_failed; no provider call, no write, no audit row; the value is in no response or log line', async (_, role, body, value) => {
    const s = await setup(mode), r = await s.put(body, role);
    expect(s.written(), 'ai_settings / audit_log payloads').not.toContain(value);
    expect(s.provider, 'provider calls').toEqual([]);
    expect(s.writes(), 'DB writes').toEqual([]);
    expect(s.logs()).not.toBe('');
    expect(leaksKey(s.logs(), value), 'a log line holds the value').toBe(false);
    expect(leaksKey(r.body, value), 'the response holds the value').toBe(false);
    expect([r.statusCode, r.json().error?.code]).toEqual([400, 'validation_failed']);
  });

  it('control: a listed model and a custom model id with a key save (upsert + audit row)', async () => {
    for (const model of ['claude-haiku-5-5', 'claude-custom-preview']) {
      const s = await setup(mode), r = await s.put({ key_source: 'own', api_key: ANT, model, effort: null });
      expect(r.statusCode, r.body).toBe(200);
      expect(s.writes()).toEqual(['upsert ai_settings', 'insert audit_log']);
      expect(s.provider).toEqual(mode === 'live' ? ['providersFor anthropic', 'listModels', 'complete'] : []);
      expect(leaksKey(r.body + s.logs(), ANT)).toBe(false);
    }
    // the same harness lets the student key be shared (so the sharing refusal above is the model rule, not a missing source key)
    const s = await setup(mode), r = await s.put({ key_source: 'student', model: 'claude-sonnet-5-5', effort: null }, 'mentor');
    expect(r.statusCode, r.body).toBe(200);
    expect(s.writes()).toEqual(['upsert ai_settings', 'insert audit_log']);
  });
});
