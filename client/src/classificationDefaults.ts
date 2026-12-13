// 위저드의 기본 분류 줄 교체(#227): 챗봇 언어를 바꾸거나 "예시로 채우기"를 할 때, 손대지 않은 기본 줄만 새 언어의 기본 줄로 바꾼다.
import defaults from '@remath/seed/classification.json';
import type * as S from '@remath/shared';
import type { z } from 'zod';

type Draft = z.infer<typeof S.ScenarioInput>;
type Classification = Draft['classification'];

/** from 기본 세트의 같은 묶음, 같은 이름 줄과 설명·예시까지 글자 그대로 같은 줄만 to 기본 세트의 그 이름 줄로 바꾼다. 고치거나 더한 줄, 줄의 순서와 개수는 그대로다. changed = 바꾼 줄 수(0 이면 받은 객체를 그대로 돌려준다). */
export function swapDefaultRows(c: Classification, from: Draft['lang'], to: Draft['lang']): { classification: Classification; changed: number } {
  let changed = 0;
  const swap = (group: keyof Classification) => c[group].map(r => {
    const a = defaults[from][group].find(x => x.name === r.name), b = defaults[to][group].find(x => x.name === r.name);
    if (from === to || !a || !b || a.desc !== r.desc || a.ex !== r.ex) return r;
    changed++;
    return { ...b };
  });
  const classification = { leverage: swap('leverage'), object: swap('object') };
  return { classification: changed ? classification : c, changed };
}
