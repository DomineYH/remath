// 안내 자료 그림 파일(#215): 관리자의 올리기와 두 실의 읽기. 서버와 같은 판정 함수, 같은 오류 코드.
// 바이트는 목 DB 한 덩어리와 따로 파일마다 Storage 키 하나(base64)에 둔다: 새로고침 뒤에도 남는다. 브라우저 용량에 안 들어가면 저장소 오류로 거절한다.
import * as S from '@remath/shared';
import type { Api } from '../types.ts';
import { audit } from './audit.ts';
import { fail, type Ctx } from './context.ts';
import type { Storage } from './store.ts';

const fileKey = (id: string) => `remath.mock.file.${id}`;

/** 서버의 dropUnused: 어느 시나리오도 가리키지 않게 된 파일을 지우고 하나씩 감사에 남긴다. 저장이 끝난 뒤에 부르고, 던지지 않는다: 감사 행을 저장하지 못하면 메모리에서도 뺀다. */
export function dropUnused(c: Ctx, storage: Storage, { actor_id, ...meta }: { actor_id: string; scenario_id: string; cause: 'scenario.update' | 'scenario.delete' }, candidates: string[]) {
  const recorded = c.db.audit_log.length;
  try {
    const unused = candidates.filter(id => !c.db.scenarios.some(s => S.materialFiles(s).has(id)));
    for (const target of unused) { storage.removeItem(fileKey(target)); audit(c.db, c.now(), { actor_id, action: 'attachment.delete', target, meta }); }
    if (unused.length) c.save();
  } catch { c.db.audit_log.length = recorded; }
}

export function attachments(c: Ctx, storage: Storage): Pick<Api, 'uploadAttachment' | 'getAttachment'> {
  const { db } = c;
  /** 서버의 teacher_scenarios 규칙: 게시됨, 자기 그룹에 할당됨, 활성 언어판의 목록. */
  const shownTo = (userId: string, id: string) => db.scenarios.some(s => s.status === 'published'
    && db.groups.some(g => g.member_ids.includes(userId) && g.scenario_ids.includes(s.id))
    && S.filesIn(s.translations[s.lang].brief_materials).includes(id));
  return {
    getAttachment: async id => {
      const u = c.who(c.o.realm), stored = u.role === 'admin' || shownTo(u.id, id) ? storage.getItem(fileKey(id)) : null;
      if (stored === null) return fail('not_found', 'attachment not found');
      return new Blob([Uint8Array.from(atob(stored), ch => ch.charCodeAt(0))], { type: S.attachmentType(id) });
    },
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
