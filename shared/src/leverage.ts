// 표준 레버리지 이름과 멘토 트리거 번호 — 엔진 판정·MOCK·리포트 화면이 같은 상수를 본다.
/** 엔진이 의미를 두는 세 레버리지(그 밖의 분류명은 시나리오 데이터). */
export const LEVERAGE = { takingOver: 'Taking Over', eliciting: 'Eliciting', extending: 'Extending' } as const;
/** 레버리지에 Taking Over 분류가 있는가(이름이 정확히 일치, 공백·대소문자를 맞춰 주지 않는다). 프롬프트 컴파일러와 검수 점검 c8 이 함께 쓴다. */
export const hasTakingOver = (rows: readonly { name: string }[]): boolean => rows.some(r => r.name === LEVERAGE.takingOver);
/** 나머지 분류의 이름: 기본 분류 기준의 마지막 분류이고, 분류를 읽지 못했을 때 서버가 붙이는 이름이다(#229). LEVERAGE 에 넣지 않는다: reportInput 이 LEVERAGE 의 값으로 표준 분류 기준인지 본다. */
export const OTHER = 'Other';
/** 종료 요약이 다루는 레버리지 분류명인가(#229): 이름이 정확히 Other 인 분류만 뺀다(공백·대소문자를 맞춰 주지 않는다). 요약 입력(reportInput)과 요약 규칙(프롬프트 컴파일러의 END_RULE)이 함께 쓴다. */
export const inSummary = (name: string): boolean => name !== OTHER;
/** 1 = 주도권 빼앗기(Taking Over), 2 = 도움 요청, 3 = 도달점 도달. */
export const TRIGGER = { takingOver: 1, help: 2, goal: 3 } as const;
export type Trigger = typeof TRIGGER[keyof typeof TRIGGER];
