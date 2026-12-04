// 실 모드(MOCK_LLM=0) 역할 해석: ai_settings 행 → 공급자·키·모델·effort. 턴 파이프라인과 그림 미리보기(#117)가 같이 쓴다.
import type { BotCfg, Effort, Provider, Role } from '@remath/shared/engine';
import type { FastifyBaseLogger } from 'fastify';
import { must, type Db } from './db.ts';
import type { ProvidersFor, RealProviderId } from './providers/types.ts';
import { open, VaultError } from './vault.ts';

/** 실 모드(MOCK_LLM=0) 의존성. 없으면 모든 역할이 MOCK 이고 ai_settings 를 읽지 않는다(Q4). */
export interface Live { providersFor: ProvidersFor; secret: string }

/** 실 모드에서 역할에 공급자·암호문·모델이 없거나(Q4) 암호문을 풀지 못함(Q18). 재시도해도 소용없다. */
export class Unconfigured extends Error {
  readonly role: Role; readonly code: 'ai_not_configured' | 'vault_decrypt_failed';
  // 매개변수 속성은 쓰지 않는다: 서버는 Node 타입 제거(erasable 문법만)로 돈다.
  constructor(role: Role, code: 'ai_not_configured' | 'vault_decrypt_failed') { super(code); this.role = role; this.code = code; }
}
export type AiRow = { role: Role; key_source: Role | 'own'; provider: RealProviderId | null; key_ciphertext: string | null; model: string | null; effort: Effort | null };

/** Q3: ai_settings 를 한 번 읽어 역할별 행. */
export async function readAiRows(db: Db): Promise<Map<Role, AiRow>> {
  const rows = must(await db.from('ai_settings').select('role, key_source, provider, key_ciphertext, model, effort')) as AiRow[];
  return new Map(rows.map(r => [r.role, r]));
}

/** Q19·Q21: 공유 역할은 출처 행의 provider·암호문(저장 시 복사 없음), model·effort 는 자기 행. */
export function resolveBot(by: Map<Role, AiRow>, role: Role, live: Live, log: FastifyBaseLogger, pass = (p: Provider) => p): BotCfg {
  const r = by.get(role), src = r && (r.key_source === 'own' ? r : by.get(r.key_source));
  if (!r?.model || !src?.provider || !src.key_ciphertext) throw new Unconfigured(role, 'ai_not_configured');
  let key: string;
  try { key = open(src.key_ciphertext, live.secret); } catch (err) { throw err instanceof VaultError ? new Unconfigured(role, err.code) : err; }
  return { provider: pass(live.providersFor(src.provider, key, { log, role })), model: r.model, effort: r.effort };
}
