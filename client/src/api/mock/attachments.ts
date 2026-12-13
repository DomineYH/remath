// 관리자 — 안내 자료 그림 파일(#215). 서버와 같은 판정 함수, 같은 오류 코드.
// 바이트는 목 DB 한 덩어리와 따로 파일마다 Storage 키 하나(base64)에 둔다: 새로고침 뒤에도 남는다. 브라우저 용량에 안 들어가면 저장소 오류로 거절한다.
import * as S from '@remath/shared';
import type { Api } from '../types.ts';
import { audit } from './audit.ts';
import { fail, type Ctx } from './context.ts';
import type { Storage } from './store.ts';

const fileKey = (id: string) => `remath.mock.file.${id}`;

export function attachments(c: Ctx, storage: Storage): Pick<Api, 'uploadAttachment'> {
  return {
    uploadAttachment: async file => {
      const a = c.who('admin');
      if (file.size > S.ATTACHMENT_MAX_BYTES) fail('attachment_too_large', 'the file is larger than 4 MB');
      if (!file.size) fail('validation_failed', 'the file is empty');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = S.sniffImage(bytes) ?? fail('attachment_type', 'not a PNG, JPEG, WebP or GIF image');
      const id = `${c.uuid()}.${S.IMAGE_TYPES[type]}`;
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      try {
        storage.setItem(fileKey(id), btoa(binary));
        audit(c.db, c.now(), { actor_id: a.id, action: 'attachment.upload', target: id, meta: { content_type: type, size: bytes.length } });
        c.save();
      } catch {
        storage.removeItem(fileKey(id));
        c.db.audit_log = c.db.audit_log.filter(e => e.target !== id);
        fail('storage_unavailable', 'the file could not be stored');
      }
      return { id };
    },
  };
}
