// #166: the analysis turn call's user message carries the recent conversation (the mentor's and the drawing's window: last 6 non-mentor
// utterances ending with this teacher line) and marks the utterance to classify with a [TARGET] line just above it.
// Expected strings are written out by hand from the brief, not built from pipeline.ts.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import { describe, expect, it } from 'vitest';
import { analysisTurnMessage, mentorMessage, mockProvider, runTurn, TURN_TARGET, type CompleteRequest, type Provider, type Turn } from './index.ts';

const long: Turn[] = [
  { speaker: 'student', text: 'S1' },
  { speaker: 'teacher', text: 'T1' },
  { speaker: 'student', text: 'S2' },
  { speaker: 'mentor', text: 'M1' },
  { speaker: 'teacher', text: 'T2' },
  { speaker: 'student', text: 'S3' },
  { speaker: 'teacher', text: 'T3' },
  { speaker: 'student', text: 'S4' },
];
const short: Turn[] = [{ speaker: 'student', text: '안녕하세요' }, { speaker: 'mentor', text: '멘토' }];
const linesOf = (m: { content: string }[]) => m[0].content.split('\n');

describe('analysisTurnMessage shape (#166)', () => {
  it('ko: one user message, [TURN], the earlier lines of the window, [TARGET], then this teacher line', () => {
    expect(analysisTurnMessage('ko', long, 'T4')).toEqual([{ role: 'user', content: '[TURN]\n학생: S2\n예비교사: T2\n학생: S3\n예비교사: T3\n학생: S4\n[TARGET]\n예비교사: T4' }]);
  });
  it('en: the same shape with the English speaker labels', () => {
    expect(analysisTurnMessage('en', long, 'T4')).toEqual([{ role: 'user', content: '[TURN]\nStudent: S2\nTeacher: T2\nStudent: S3\nTeacher: T3\nStudent: S4\n[TARGET]\nTeacher: T4' }]);
  });
  it('an empty history: no earlier lines, the same end', () => {
    expect(analysisTurnMessage('ko', [], '안녕?')).toEqual([{ role: 'user', content: '[TURN]\n[TARGET]\n예비교사: 안녕?' }]);
    expect(analysisTurnMessage('en', [], 'Hi?')).toEqual([{ role: 'user', content: '[TURN]\n[TARGET]\nTeacher: Hi?' }]);
  });
  it('a short history: every line kept, mentor lines left out', () => {
    expect(analysisTurnMessage('ko', short, '어떻게 풀었어?')).toEqual([{ role: 'user', content: '[TURN]\n학생: 안녕하세요\n[TARGET]\n예비교사: 어떻게 풀었어?' }]);
  });
  it.each([['long', long], ['short', short], ['empty', []]] as [string, Turn[]][])('%s history: the same conversation lines as the mentor message', (_, history) => {
    for (const lang of ['ko', 'en'] as const) {
      const talk = linesOf(analysisTurnMessage(lang, history, 'T4')).filter(l => l !== '[TURN]' && l !== TURN_TARGET);
      expect(talk).toEqual(linesOf(mentorMessage(lang, 1, history, 'T4')).slice(1));
    }
  });
  it('the last line is this teacher line, directly below the target marker', () => {
    expect(TURN_TARGET).toBe('[TARGET]');
    expect(linesOf(analysisTurnMessage('ko', long, 'T4')).slice(-2)).toEqual(['[TARGET]', '예비교사: T4']);
    expect(linesOf(analysisTurnMessage('en', long, 'T4')).slice(-2)).toEqual(['[TARGET]', 'Teacher: T4']);
  });
  it('runTurn sends the recent conversation to the analysis bot, with the request context unchanged', async () => {
    const seen: CompleteRequest[] = [], text = '어떻게 풀었는지 말해 줄래?', mock = { provider: mockProvider, model: 'mock', effort: null };
    const recording: Provider = { ...mockProvider, async *complete(req) { seen.push(req); yield* mockProvider.complete(req); } };
    const run = runTurn({ bots: { student: mock, analysis: { ...mock, provider: recording }, mentor: mock }, compiled: { student: 's', analysis: 'a', mentor: 'm' }, criteria: gabriel.classification,
      tr: gabriel.translations.ko, lang: 'ko', state: { mis: [0, 0, 0], counts: {}, goalReached: false, takeOverCount: 0 }, history: long, text });
    for await (const _ of run);
    expect(seen).toHaveLength(1);
    expect(seen[0].messages).toEqual([{ role: 'user', content: `[TURN]\n학생: S2\n예비교사: T2\n학생: S3\n예비교사: T3\n학생: S4\n[TARGET]\n예비교사: ${text}` }]);
    expect(seen[0].context).toEqual({ role: 'analysis', lang: 'ko', purpose: 'turn', teacherText: text, criteria: gabriel.classification, name: gabriel.translations.ko.name });
  });
});
