// @vitest-environment jsdom
// #202: step 6 (review) takes each automatic check's text from the dictionary by check id and status.
import { cleanup, render, screen, within } from '@testing-library/react';
import type * as S from '@remath/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { LangProvider } from '../i18n/index.tsx';
import { StepReview } from './WizardPanels.tsx';

type Review = z.infer<typeof S.ReviewResult>;
type Lang = 'ko' | 'en';

/** The rows of the automatic check list as [chip, text]. */
function rows(review: Review, lang: Lang) {
  localStorage.setItem('remath.ui.lang', lang);
  render(<LangProvider><StepReview review={review} confirmed={[]} onConfirm={() => {}} /></LangProvider>);
  const list = screen.getByRole('list', { name: { ko: '자동 점검', en: 'Automatic checks' }[lang] });
  return within(list).getAllByRole('listitem').map(r => [r.querySelector('.st')!.textContent, r.querySelector('.st + span')!.textContent]);
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('StepReview c6 text by status', () => {
  const WRITTEN = {
    ko: '분류 기준: 모든 분류에 "해당하는 경우" 설명과 예시 발문이 1개 이상 있음',
    en: 'Classification: every category has a "when it applies" description and at least one example',
  };
  const NONE = {
    ko: '분류 기준 미설정. 대화 중 분류와 세션 종료 분석을 하지 않음 (게시 가능)',
    en: 'No classification criteria. No classification during the chat and no end-of-session analysis (can still publish)',
  };
  for (const lang of ['ko', 'en'] as const) {
    for (const [status, chip, text] of [['pass', 'PASS', WRITTEN], ['fail', 'FAIL', WRITTEN], ['info', 'INFO', NONE]] as const) {
      it(`${lang} ${status}`, () => {
        expect(rows({ auto: [{ id: 'c6', status }], publishable: status !== 'fail' }, lang)).toEqual([[chip, text[lang]]]);
      });
    }
  }
});
