// 위저드에서 고른 그림 파일(#215, ADR-0009): 보내기 전 점검과, 파일로 넣는 줄의 화면 상태.
import { ATTACHMENT_MAX_BYTES, IMAGE_TYPES, sniffImage } from '@remath/shared';
import type { T } from './i18n/index.tsx';

export const FILE_ACCEPT = Object.keys(IMAGE_TYPES).join(',');

/** 서버와 같은 규칙. null = 보내도 된다. */
export async function checkFile(file: Blob): Promise<'empty' | 'too_large' | 'type' | null> {
  if (!file.size) return 'empty';
  if (file.size > ATTACHMENT_MAX_BYTES) return 'too_large';
  return sniffImage(new Uint8Array(await file.slice(0, 16).arrayBuffer())) ? null : 'type';
}
export const FILE_PROBLEM = { empty: 'materialFileEmpty', too_large: 'err.attachment_too_large', type: 'err.attachment_type' } as const;

/**
 * 파일로 넣기로 한 안내 자료 줄에서 항목에 담을 수 없는 것. 항목에는 올라간 파일의 id 만 들어가므로, 아직 고르지 않은 줄의 항목은 주소가 빈 그림이다.
 * index = 화면의 줄. upload = 진행 중인 올리기의 이름, preview = 점검을 통과해 그 이름으로 미리 볼 수 있다.
 */
export interface FileRow { lang: 'ko' | 'en'; index: number; upload?: string; preview?: true; error?: (t: T) => string }
