// 시나리오 안내 패널(#110)의 접힘 상태. 예비교사 대화와 관리자 대화 테스트가 remath.ui.brief 하나를 함께 쓴다.
// 'closed' 만 저장한다. 값이 없으면(첫 방문 포함) 펼친 상태다.
const BRIEF_KEY = 'remath.ui.brief';

export const getBriefOpen = (): boolean => localStorage.getItem(BRIEF_KEY) !== 'closed';

export function setBriefOpen(open: boolean) {
  if (open) localStorage.removeItem(BRIEF_KEY);
  else localStorage.setItem(BRIEF_KEY, 'closed');
}
