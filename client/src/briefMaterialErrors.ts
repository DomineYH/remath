// 저장이 거절된 안내 자료(#213): 검증 오류의 details 에서 어느 언어판의 몇 번째 항목이 왜 거절됐는지 읽는다.
// 서버는 경로 요소가 모두 문자열이고, 목 API 와 위저드의 저장 전 점검은 zod 이슈라 번호가 숫자다.
import { BRIEF_MATERIALS_MAX, BRIEF_TEXT_MAX, BRIEF_URL_MAX } from '@remath/shared';
import type { T } from './i18n/index.tsx';

/** file_required = 파일로 넣기로 했는데 아직 파일이 없는 줄(#215). 보낸 항목만 보고는 빈 주소와 구별되지 않아 위저드가 정한다. */
type Reason = 'address' | 'address_long' | 'file_required' | 'text_required' | 'text_long' | 'too_many' | 'other';
/** index = 보낸 목록에서의 자리(0부터), null = 목록 전체의 문제. */
export interface MaterialError { lang: 'ko' | 'en'; index: number | null; reason: Reason }

const reasonOf = (code: unknown, field: string | undefined, list: boolean): Reason => {
  const long = code === 'too_big';
  if (field === 'url') return long ? 'address_long' : 'address';
  if (field === 'text') return long ? 'text_long' : 'text_required';
  return list && long ? 'too_many' : 'other';
};

/** 항목과 칸마다 첫 이슈만. 안내 자료에 관한 것이 없으면 빈 목록이다. */
export function materialErrors(details: unknown): MaterialError[] {
  const seen = new Set<string>(), out: MaterialError[] = [];
  for (const issue of Array.isArray(details) ? details as ({ code?: unknown; path?: unknown } | null)[] : []) {
    const [root, lang, key, index, field] = Array.isArray(issue?.path) ? issue.path.map(String) : [];
    if (root !== 'translations' || key !== 'brief_materials' || (lang !== 'ko' && lang !== 'en')) continue;
    const at = `${lang} ${index} ${field}`;
    if (seen.has(at)) continue;
    seen.add(at);
    out.push({ lang, index: index === undefined ? null : Number(index), reason: reasonOf(issue?.code, field, index === undefined) });
  }
  return out;
}

export function materialReason(t: T, reason: Reason): string {
  switch (reason) {
    case 'address': return t('materialErrAddress');
    case 'address_long': return t('materialErrAddressLong', String(BRIEF_URL_MAX));
    case 'file_required': return t('materialFileChoose');
    case 'text_required': return t('materialErrTextRequired');
    case 'text_long': return t('materialErrTextLong', String(BRIEF_TEXT_MAX));
    case 'too_many': return t('materialErrTooMany', String(BRIEF_MATERIALS_MAX));
    case 'other': return t('materialErrOther');
  }
}
