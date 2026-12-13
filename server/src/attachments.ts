// 올린 그림 파일의 저장소(#215): 백업과 같은 비공개 Blob 저장소의 `<환경 접두어>attachments/<id>`.
// 백업 정리는 `<환경 접두어>remath-` 만 보므로 여기 파일에 닿지 않는다. 여기는 목록을 읽지 않고, 형식을 통과한 id 로 만든 정확한 경로만 다룬다.
import { ATTACHMENT_ID } from '@remath/shared';
import { del, get, put } from '@vercel/blob';
import { envPrefix } from './cron.ts';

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
const limit = () => AbortSignal.timeout(20_000);

/** @vercel/blob 을 감싼다. 자격 증명은 vercelBlob() 처럼 SDK 가 환경에서 직접 읽는다. */
export function vercelAttachments(VERCEL_ENV: string | undefined): AttachmentStore {
  const path = (id: string) => attachmentPath(VERCEL_ENV, id);
  return {
    async put(id, body, contentType) {
      await put(path(id), body, { access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType, abortSignal: limit() });
    },
    async get(id) {
      const r = await get(path(id), { access: 'private', abortSignal: limit() });
      return r?.stream ? { stream: r.stream } : null;
    },
    async del(ids) { await del(ids.map(path), { abortSignal: limit() }); },
  };
}
