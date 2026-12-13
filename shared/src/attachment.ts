// 안내 자료의 그림 파일(#215): 형식 판정·크기 상한·파일 id. 서버·목·위저드가 같은 답을 내도록 여기 한 곳.
import { z } from 'zod';

export const ATTACHMENT_MAX_BYTES = 4 * 1024 * 1024;
/** 받는 형식 → id 의 확장자. */
export const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as const;
export type ImageType = keyof typeof IMAGE_TYPES;

/** 첫 14바이트의 서명으로만 판정한다(WHATWG MIME Sniffing). 이름이나 요청이 말하는 형식은 보지 않는다. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const head = String.fromCharCode(...bytes.subarray(0, 14));
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(head)) return 'image/gif';
  if (/^RIFF[^]{4}WEBPVP/.test(head)) return 'image/webp';
  return null;
}

/** 파일 id = 서버가 만든 `<uuid v4>.<판정한 형식의 확장자>`. 백업 파일 이름이나 경로는 맞지 않는다. */
export const ATTACHMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp|gif)$/;
export const AttachmentId = z.string().regex(ATTACHMENT_ID);
export const AttachmentUploaded = z.object({ id: AttachmentId });

/** 내보낼 때의 형식은 id 의 확장자에서만 정한다. id 는 ATTACHMENT_ID 를 통과한 것이어야 한다. */
export const attachmentType = (id: string) =>
  (Object.keys(IMAGE_TYPES) as ImageType[]).find(type => id.endsWith(`.${IMAGE_TYPES[type]}`))!;
