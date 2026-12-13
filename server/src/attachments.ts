// 올린 그림 파일의 저장소(#215): 백업과 같은 비공개 Blob 저장소의 `<환경 접두어>attachments/<id>`.
// 백업 정리는 `<환경 접두어>remath-` 만 보므로 여기 파일에 닿지 않는다. 여기는 목록을 읽지 않고, 형식을 통과한 id 로 만든 정확한 경로만 다룬다.
import { ATTACHMENT_ID } from '@remath/shared';
import { del, get, put } from '@vercel/blob';
import type { FastifyBaseLogger } from 'fastify';
import type { Deps } from './app.ts';
import { audit } from './audit.ts';
import { envPrefix } from './cron.ts';
import { must } from './db.ts';

/** 첨부 파일의 좁은 면. 실물은 vercelAttachments(), 테스트는 가짜. */
export interface AttachmentStore {
  put(id: string, body: Buffer, contentType: string): Promise<void>;
  /** 없는 파일은 null. */
  get(id: string): Promise<{ stream: ReadableStream<Uint8Array> } | null>;
  del(ids: string[]): Promise<void>;
}

export function attachmentPath(VERCEL_ENV: string | undefined, id: string) {
  if (!ATTACHMENT_ID.test(id)) throw new Error('not an attachment id');
  return `${envPrefix(VERCEL_ENV)}attachments/${id}`;
}

/** SDK 는 실패를 10번까지 다시 시도한다: 요청이 함수 시간 끝까지 붙잡히지 않게 끊는다. */
const LIMIT_MS = 20_000;
const limit = () => AbortSignal.timeout(LIMIT_MS);

/** 로그에 남길 실패 이유. 저장소 주소는 빼고 적는다. */
export const storeError = (err: unknown) => String((err as { message?: unknown } | null)?.message ?? err).replace(/\S*\.blob\.vercel-storage\.com\S*/g, '<store>');

/** @vercel/blob 을 감싼다. 자격 증명은 vercelBlob() 처럼 SDK 가 환경에서 직접 읽는다. */
export function vercelAttachments(VERCEL_ENV: string | undefined): AttachmentStore {
  const path = (id: string) => attachmentPath(VERCEL_ENV, id);
  return {
    async put(id, body, contentType) {
      await put(path(id), body, { access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType, abortSignal: limit() });
    },
    async get(id) {
      // 답이 시작되면 시간을 재지 않는다: 같은 신호가 본문까지 끊으므로 느리게 받는 쪽이 잘린다.
      const waiting = new AbortController(), timer = setTimeout(() => waiting.abort(new Error('the store did not answer in time')), LIMIT_MS);
      try {
        const r = await get(path(id), { access: 'private', abortSignal: waiting.signal });
        return r?.stream ? { stream: r.stream } : null;
      } finally { clearTimeout(timer); }
    },
    async del(ids) { await del(ids.map(path), { abortSignal: limit() }); },
  };
}

/**
 * 저장이나 삭제가 성공한 뒤의 정리(ADR-0009): 후보 가운데 어느 시나리오의 어느 언어판도 가리키지 않는 파일을 지우고 하나씩 감사에 남긴다. 거부하지 않는다.
 * 지우기 직전에 파일마다 DB 에 묻는다. 목록 전체를 쪽으로 나눠 읽으면 그사이 지워진 시나리오 때문에 쓰이는 파일을 놓칠 수 있다.
 * "없다"가 분명하지 않으면 그 파일은 남긴다.
 */
export async function dropUnused({ db, attachments }: Pick<Deps, 'db' | 'attachments'>, log: Pick<FastifyBaseLogger, 'error'>,
  { actor_id, ...meta }: { actor_id: string; scenario_id: string; cause: 'scenario.update' | 'scenario.delete' }, candidates: string[]): Promise<void> {
  if (!attachments) return;
  const failed = (err: unknown) => log.error(`attachment cleanup failed: ${storeError(err)}`), unused: string[] = [];
  for (const file of candidates) {
    try {
      const users = must(await db.from('scenario_translations').select('scenario_id').contains('brief_materials', JSON.stringify([{ file }])).limit(1));
      if (!Array.isArray(users)) throw new Error('no list of users');
      if (!users.length) unused.push(file);
    } catch (err) { failed(err); }
  }
  if (!unused.length) return;
  try {
    await attachments.del(unused);
    for (const target of unused) await audit(db, log, { actor_id, action: 'attachment.delete', target, meta });
  } catch (err) { failed(err); }
}
