// @vitest-environment jsdom
// #178: a report with no summary (null, or blank text stored before the fix) shows one line in the summary's place; a summary is shown as before.
import { cleanup, render, screen } from '@testing-library/react';
import type * as S from '@remath/shared';
import type { z } from 'zod';
import { afterEach, describe, expect, it } from 'vitest';
import { LangProvider } from '../i18n/index.tsx';
import { SessionReport } from './SessionReport.tsx';

const NO_SUMMARY = { ko: '요약 문장을 만들지 못했습니다. 위 분류 결과는 그대로입니다.', en: 'The summary could not be generated. The classification above is complete.' };
const report = (summary: string | null): z.infer<typeof S.SessionReport> =>
  ({ total: 2, reached: false, verdict: 'mixed', rows: [{ name: 'Eliciting', desc: 'asks for thinking', count: 2, turns: [{ seq: 2, text: '어떻게 풀었어?' }, { seq: 4, text: '왜?' }] }], summary });
const show = (lang: 'ko' | 'en', summary: string | null) => {
  localStorage.setItem('remath.ui.lang', lang);
  return render(<LangProvider><SessionReport report={report(summary)} /></LangProvider>);
};
afterEach(() => { cleanup(); localStorage.clear(); });

describe('SessionReport without a summary (#178)', () => {
  it.each([['en', null], ['en', ''], ['en', '  \n '], ['ko', null], ['ko', '']] as const)('%s, summary %j: the one notice line in the summary place; the rows are still drawn', (lang, summary) => {
    const { container } = show(lang, summary);
    expect(screen.getByText(NO_SUMMARY[lang])).toBeTruthy();
    expect(container.querySelectorAll('.rsum')).toHaveLength(1);
    expect(container.querySelector('.rsum')!.textContent).toBe(NO_SUMMARY[lang]);
    expect(screen.getByText('어떻게 풀었어?')).toBeTruthy();
    expect(screen.getByText('Eliciting')).toBeTruthy();
  });
  it.each(['en', 'ko'] as const)('%s, with a summary: the summary paragraph as before, no notice line', lang => {
    const { container } = show(lang, '발문은 주로 사고를 이끌어 냈습니다.\n둘째 줄');
    expect(container.querySelector('.rsum')!.textContent).toBe('발문은 주로 사고를 이끌어 냈습니다.\n둘째 줄');
    expect(screen.queryByText(NO_SUMMARY[lang])).toBeNull();
    expect(screen.queryByText(NO_SUMMARY[lang === 'en' ? 'ko' : 'en'])).toBeNull();
  });
});
