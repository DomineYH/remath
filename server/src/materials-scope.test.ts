// #213 (box 9): the code that builds a prompt or a bot message never reads the brief materials (ADR-0008 rule 10).
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const ROOT = new URL('../../', import.meta.url);
const engine = readdirSync(new URL('shared/src/engine/', ROOT), { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts')).map(f => `shared/src/engine/${f}`);

it('the engine files are found', () => expect(engine).toEqual(expect.arrayContaining(['shared/src/engine/pipeline.ts', 'shared/src/engine/brief-drawing.ts', 'shared/src/engine/mock/provider.ts'])));

it.each(['prompts/src/index.ts', 'shared/src/brief.ts', ...engine, 'server/src/turn.ts', 'server/src/brief-drawings.ts', 'server/src/routes/admin-drawing.ts', 'server/src/cli/brief-drawings.ts'])(
  '%s does not read brief materials', f => expect(readFileSync(new URL(f, ROOT), 'utf8')).not.toMatch(/brief_materials|BriefMaterial|\/materials\.ts/));
