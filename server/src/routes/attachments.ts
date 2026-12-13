// 안내 자료 그림 파일 올리기(#215). 본문은 바이트 그대로(app.ts 가 이 경로에만 파서와 4 MB 상한을 건다), 형식은 첫 바이트로 판정한다.
// 감사 기록과 로그에 파일 내용, 원래 이름, 저장소 주소를 넣지 않는다.
import { randomUUID } from 'node:crypto';
import { IMAGE_TYPES, sniffImage } from '@remath/shared';
import type { Deps, Handlers } from '../app.ts';
import { audit } from '../audit.ts';
import { ApiFail } from '../errors.ts';

export function attachmentHandlers(deps: Deps): Handlers {
  return {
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
