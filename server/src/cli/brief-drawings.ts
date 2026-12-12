// 안내 그림 채우기 CLI (#211, ADR-0007): 이미 있는 시나리오의 빈 자리를 사람이 보고 나서 채운다.
//   npm run db:brief-drawings -w server -- --plan <dir> [--slug a,b]   빈 자리의 그림을 만들어 <dir>/brief-drawings.json 과 검토 페이지 index.html 을 쓴다. DB 에는 쓰지 않는다.
//   npm run db:brief-drawings -w server -- --apply <file>              검토한 파일에서 "apply": true 인 그림만 넣는다.
// 넣는 길은 0011 fill_brief_drawing 하나다: 있는 그림·뺀 자리·그새 글이 바뀐 자리는 건너뛰고, 상태·컴파일본·scenarios.updated_at 은 그대로다. 다시 돌려도 더 넣지 않는다.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { BRIEF_KINDS, briefInput, briefSlot, DrawingSpec, Lang, Uuid, type Translation } from '@remath/shared';
import { drawingSvg, escapeHtml } from '@remath/shared/drawing-svg';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import { drawBrief, drawingBot, storeBrief, type DrawingDeps } from '../brief-drawings.ts';
import { loadConfig } from '../config.ts';
import { createDb, readAll, type Db } from '../db.ts';
import { providersFor } from '../providers/index.ts';
import { main, readEnv } from './main.ts';

const at = { apply: z.boolean(), scenario_id: Uuid, slug: z.string(), status: z.enum(['draft', 'published']), lang: Lang, spec: DrawingSpec };
const Plan = z.strictObject({
  version: z.literal(1),
  items: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ ...at, kind: z.literal('problem'), source: z.strictObject({ problem: z.string() }) }),
    z.strictObject({ ...at, kind: z.literal('solution'), source: z.strictObject({ problem: z.string(), student_solution: z.string() }) }),
  ])),
  skipped: z.array(z.strictObject({ slug: z.string(), lang: Lang, kind: z.enum(BRIEF_KINDS), reason: z.enum(['has_picture', 'removed', 'empty', 'too_long', 'failed']) })),
});
type Plan = z.infer<typeof Plan>;
type Row = { id: string; slug: string; status: 'draft' | 'published';
  scenario_translations: (Pick<z.infer<typeof Translation>, 'problem' | 'student_solution' | 'problem_drawing' | 'solution_drawing'> & { lang: 'ko' | 'en' })[] };

/** 빈 자리마다 그림을 하나씩 차례로 만든다. 공개 문구만 읽는다(ADR-0003). 실패한 자리는 건너뛴 것으로 남긴다. */
export async function plan(deps: DrawingDeps, log: FastifyBaseLogger, dir: string, slugs?: string[]): Promise<Plan> {
  const rows = await readAll<Row>(() => {
    const q = deps.db.from('scenarios').select('id, slug, status, scenario_translations(lang, problem, student_solution, problem_drawing, solution_drawing)');
    return (slugs ? q.in('slug', slugs) : q).order('slug').order('id');
  });
  const unknown = slugs?.filter(s => !rows.some(r => r.slug === s)) ?? [];
  if (unknown.length) throw new Error(`no such scenario: ${unknown.join(', ')}`);
  const r = await drawingBot(deps, log);
  if (!('bot' in r)) throw new Error(`the drawing role cannot be used: ${r.code}`);
  mkdirSync(dir, { recursive: true });   // 그림을 만들기 전에: 쓰지 못할 자리면 여기서 멈춘다

  const { env, templates } = deps.config, out: Plan = { version: 1, items: [], skipped: [] };
  for (const s of rows) for (const lang of Lang.options) for (const kind of BRIEF_KINDS) {
    const t = s.scenario_translations.find(x => x.lang === lang);
    if (!t) continue;
    const slot = t[`${kind}_drawing`], input = briefInput(kind, t);
    const skip = (reason: Plan['skipped'][number]['reason']) => { out.skipped.push({ slug: s.slug, lang, kind, reason }); };
    if (slot) { skip('spec' in slot ? 'has_picture' : 'removed'); continue; }
    if (!input.ok) { skip(input.reason); continue; }
    const { ok: _, ...texts } = input;
    const spec = await drawBrief({ bot: r.bot, templates, log, signal: AbortSignal.timeout(env.TURN_TIMEOUT_MS) }, lang, { kind, ...texts });
    if (spec) out.items.push({ apply: true, scenario_id: s.id, slug: s.slug, status: s.status, lang, kind, ...briefSlot(spec, texts) } as Plan['items'][number]);
    else skip('failed');
  }
  writeFileSync(join(dir, 'brief-drawings.json'), JSON.stringify(out, null, 2) + '\n');
  writeFileSync(join(dir, 'index.html'), page(out));
  return out;
}

/** 검토 페이지: 스크립트도 네트워크도 없는 파일 하나. 글은 모두 이스케이프한다. */
const page = ({ items, skipped }: Plan) => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>안내 그림 검토</title>
<style>body{font:15px/1.55 system-ui,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;color:#16182D}section{border-top:1px solid #ccc;padding:16px 0}h2{font-size:17px;margin:0 0 8px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;background:#f5f5f8;padding:10px 12px;margin:0 0 10px;border-radius:8px}.drawing{display:block;width:100%;max-width:560px;background:#fff;border:1px solid #ccc;border-radius:12px}</style></head>
<body><h1>안내 그림 검토 · ${items.length}개</h1>
<p>그림마다 확인합니다: 문제 그림이 답이나 풀이 방법을 보이지 않는지, 풀이 그림이 학생이 틀린 곳을 고치지 않았는지. 넣지 않을 그림은 brief-drawings.json 에서 같은 번호의 "apply" 를 false 로 바꿉니다.</p>
${items.map((i, n) => `<section><h2>${n + 1}. ${escapeHtml(i.slug)} · ${i.lang} · ${i.kind} · ${i.status}</h2>
${Object.entries(i.source).map(([k, v]) => `<div>${k}</div><pre>${escapeHtml(v)}</pre>`).join('\n')}
${drawingSvg(i.spec, `${i.slug} ${i.lang} ${i.kind}`)}</section>`).join('\n')}
<section><h2>건너뛴 자리 · ${skipped.length}개</h2><ul>${skipped.map(s => `<li>${escapeHtml(s.slug)} · ${s.lang} · ${s.kind} · ${s.reason}</li>`).join('')}</ul></section>
</body></html>
`;

/** 파일 전체를 먼저 검증하고, apply 가 true 인 것만 하나씩 넣는다. */
export async function apply(db: Db, json: unknown, print: (line: string) => void) {
  const r = Plan.safeParse(json), done = { applied: 0, skipped: 0 };
  if (!r.success) throw new Error('not a reviewed brief-drawings.json:\n' + z.prettifyError(r.error));
  for (const i of r.data.items) {
    const why = !i.apply ? 'apply: false' : await storeBrief(db, i.scenario_id, i, { spec: i.spec, source: i.source }, false) ? '' : 'not empty any more, or the text changed';
    done[why ? 'skipped' : 'applied']++;
    print(`${why ? 'skipped' : 'applied'}  ${i.slug} ${i.lang} ${i.kind}${why && ` (${why})`}`);
  }
  return done;
}

const ROOT = new URL('../../../', import.meta.url);
if (import.meta.main) main('db:brief-drawings', async () => {
  const { values: v } = parseArgs({ options: { plan: { type: 'string' }, slug: { type: 'string' }, apply: { type: 'string' } } });
  if (v.plan && !v.apply) {
    const config = loadConfig(process.env, path => readFileSync(new URL(path, ROOT), 'utf8')), dir = resolve(v.plan);
    const out = await plan({ db: createDb(config.env.SUPABASE_URL, config.env.SUPABASE_SERVICE_KEY), config, providersFor }, Fastify({ logger: { level: 'warn' } }).log, dir, v.slug?.split(','));
    console.log(`db:brief-drawings plan ok: ${out.items.length} pictures, ${out.skipped.length} skipped. Nothing was stored.\nReview ${join(dir, 'index.html')}, set "apply" to false in ${join(dir, 'brief-drawings.json')} where needed, then run --apply.`);
  } else if (v.apply && !v.plan && !v.slug) {
    const env = readEnv(z.object({ SUPABASE_URL: z.url(), SUPABASE_SERVICE_KEY: z.string().min(1) }), process.env);
    const done = await apply(createDb(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY), JSON.parse(readFileSync(v.apply, 'utf8')), l => console.log(l));
    console.log(`db:brief-drawings apply ok: ${done.applied} applied, ${done.skipped} skipped`);
  } else throw new Error('use --plan <dir> [--slug a,b] or --apply <file>');
});
