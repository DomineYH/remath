// #184 guard: the mentor call's user message does not change (brief: first line `[TRIGGER] 트리거 N — 이름`, then the recent lines).
// Expected strings are written out by hand from the brief and the shape on main 69a9a97, not built from pipeline.ts.
import { describe, expect, it } from 'vitest';
import { mentorMessage, type Turn } from './index.ts';

const history: Turn[] = [
  { speaker: 'student', text: 'S1' },
  { speaker: 'teacher', text: 'T1' },
  { speaker: 'student', text: 'S2' },
  { speaker: 'mentor', text: 'M1' },
  { speaker: 'teacher', text: 'T2' },
  { speaker: 'student', text: 'S3' },
  { speaker: 'teacher', text: 'T3' },
  { speaker: 'student', text: 'S4' },
];

describe('mentorMessage shape (#184 guard)', () => {
  it('ko: one user message, the trigger line, then the last 6 non-mentor lines ending with this teacher line', () => {
    expect(mentorMessage('ko', 1, history, 'T4')).toEqual([{ role: 'user', content: '[TRIGGER] 트리거 1 — 주도권 빼앗기\n학생: S2\n예비교사: T2\n학생: S3\n예비교사: T3\n학생: S4\n예비교사: T4' }]);
    expect(mentorMessage('ko', 2, history, 'T4')[0].content.split('\n')[0]).toBe('[TRIGGER] 트리거 2 — 도움 요청');
    expect(mentorMessage('ko', 3, history, 'T4')[0].content.split('\n')[0]).toBe('[TRIGGER] 트리거 3 — 도달점 도달');
  });
  it('en: the same shape with the English trigger names and speaker labels', () => {
    expect(mentorMessage('en', 2, history, 'T4')).toEqual([{ role: 'user', content: '[TRIGGER] Trigger 2 — Help request\nStudent: S2\nTeacher: T2\nStudent: S3\nTeacher: T3\nStudent: S4\nTeacher: T4' }]);
    expect(mentorMessage('en', 1, history, 'T4')[0].content.split('\n')[0]).toBe('[TRIGGER] Trigger 1 — Taking Over');
    expect(mentorMessage('en', 3, history, 'T4')[0].content.split('\n')[0]).toBe('[TRIGGER] Trigger 3 — Goal reached');
  });
  it('a short history: every line kept, mentor lines left out', () => {
    expect(mentorMessage('ko', 2, [{ speaker: 'student', text: '안녕하세요' }, { speaker: 'mentor', text: '멘토' }], '힌트 주세요')).toEqual([{ role: 'user', content: '[TRIGGER] 트리거 2 — 도움 요청\n학생: 안녕하세요\n예비교사: 힌트 주세요' }]);
  });
});
