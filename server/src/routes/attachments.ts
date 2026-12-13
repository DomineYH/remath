// 안내 자료 그림 파일의 올리기와 읽기(#215, ADR-0009). 올리는 본문은 바이트 그대로(app.ts 가 이 경로에만 파서와 4 MB 상한을 건다), 형식은 첫 바이트로 판정한다.
// 파일은 여기의 읽기 경로로만 나간다. 감사 기록과 로그에 파일 내용, 원래 이름, 저장소 주소를 넣지 않는다.
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { ATTACHMENT_ID, attachmentType, IMAGE_TYPES, sniffImage, type BriefMaterial } from '@remath/shared';
import type { Deps, Handlers } from '../app.ts';
import { storeError } from '../attachments.ts';
import { audit } from '../audit.ts';
import { readAll } from '../db.ts';
import { ApiFail } from '../errors.ts';

export function attachmentHandlers(deps: Deps): Handlers {
  /** 예비교사에게 보이는 시나리오(게시됨, 자기 그룹에 할당됨)의 활성 언어판이 그 파일을 가리키는가. */
  const shownTo = async (userId: string, id: string) =>
    (await readAll<{ brief_materials: BriefMaterial[] }>(() => deps.db.rpc('teacher_scenarios', { p_user_id: userId }).select('brief_materials').order('id')))
      .some(s => s.brief_materials.some(m => m.kind === 'image_file' && m.file === id));
  return {
    /** 볼 수 없는 파일, 파일 id 가 아닌 것, 저장소에 없는 것은 모두 같은 404 다. */
    'GET /api/attachments/:id': async (req, reply) => {
      const { id } = req.params as { id: string }, { user } = req.auth!, missing = () => new ApiFail('not_found', 'attachment not found');
      if (!ATTACHMENT_ID.test(id) || (user.role === 'teacher' && !(await shownTo(user.id, id)))) throw missing();
      const etag = `"${id}"`;
      // 형식은 올릴 때 판정해 id 에 넣은 것이다. no-cache: 같은 컴퓨터의 다음 사용자도 매번 권한을 확인받는다.
      const headers = { 'content-type': attachmentType(id), 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-cache', etag, 'content-disposition': `attachment; filename="${id}"` };
      if (req.headers['if-none-match'] === etag) return reply.code(304).headers(headers).send();   // id 의 내용은 바뀌지 않는다
      const file = await deps.attachments?.get(id).catch(err => {
        req.log.error(`attachment read failed: ${storeError(err)}`);
        throw new ApiFail('storage_unavailable', 'the file could not be read');
      });
      if (!file) throw missing();
      return reply.headers(headers).send(Readable.fromWeb(file.stream as ReadableStream<Uint8Array>));
    },

    'POST /api/admin/attachments': async (req, reply) => {
      const body = req.body;
      if (!Buffer.isBuffer(body) || !body.length) throw new ApiFail('validation_failed', 'the file is empty');
      const type = sniffImage(body);
      if (!type) throw new ApiFail('attachment_type', 'not a PNG, JPEG, WebP or GIF image');
      if (!deps.attachments) throw new ApiFail('storage_unavailable', 'attachment storage is not configured');
      const id = `${randomUUID()}.${IMAGE_TYPES[type]}`;
      try { await deps.attachments.put(id, body, type); }
      catch (err) {
        req.log.error(`attachment upload failed: ${err instanceof Error ? err.message : err}`);
        throw new ApiFail('storage_unavailable', 'the file could not be stored');
      }
      await audit(deps.db, req.log, { actor_id: req.auth!.user.id, action: 'attachment.upload', target: id, meta: { content_type: type, size: body.length } });
      reply.code(201);
      return { id };
    },
  };
}
