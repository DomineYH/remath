// @vitest-environment jsdom
// #202: step 6 (review) takes each automatic check's text from the dictionary by check id and status.
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import * as S from '@remath/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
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

describe('StepReview c8: the student\'s solution next to a Taking Over category', () => {
  const PASS = {
    ko: 'Taking Over 분류가 있으면 "학생의 풀이"가 적혀 있음',
    en: 'If there is a Taking Over category, "Student\'s solution" is written',
  };
  const WARNING = {
    ko: '"학생의 풀이"가 비어 있음. 예비교사가 학생의 풀이를 되말해 확인하는 발화가 Taking Over로 잘못 분류될 수 있음. 2단계에서 채우면 됨 (게시 가능)',
    en: '"Student\'s solution" is empty. An utterance in which the teacher restates the student\'s solution to check it may be misclassified as Taking Over. Fill it in at step 2 (can still publish)',
  };
  const seed = S.ScenarioInput.parse(seoyeon), tr = seed.translations[seed.lang];
  const blank = { ...seed, translations: { ...seed.translations, [seed.lang]: { ...tr, student_solution: ' \n ' } } };
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang}: blank → the eighth row is INFO with the warning; written → PASS`, () => {
      const warned = rows(S.autoChecks(blank, true), lang);
      expect(warned).toHaveLength(9);
      expect(warned[7]).toEqual(['INFO', WARNING[lang]]);
      cleanup();
      expect(rows(S.autoChecks(seed, true), lang)[7]).toEqual(['PASS', PASS[lang]]);
    });
  }
});

// #227: c9 says what is in another language and how to repair it.
describe('StepReview c9 text by status', () => {
  const TEXT = {
    pass: {
      ko: '분류 기준이 있으면 설명과 예시 발문이 챗봇 언어로 적혀 있음',
      en: 'If there are classification criteria, their descriptions and examples are written in the bot language',
    },
    info: {
      ko: '분류 기준의 설명이나 예시 발문이 챗봇 언어와 다른 언어로 적혀 있음. 예비교사가 보는 세션 종료 분석과 분석 챗봇의 분류 지침에 그대로 쓰임. 5단계에서 고치거나 기본 분류 세트를 불러오면 됨 (게시 가능)',
      en: "Some classification descriptions or examples are not in the bot language. They are used as written in the end-of-session analysis teachers see and in the analysis bot's classification rules. Edit them at step 5 or load the default set there (can still publish)",
    },
  };
  for (const lang of ['ko', 'en'] as const) {
    for (const [status, chip] of [['pass', 'PASS'], ['info', 'INFO']] as const) {
      it(`${lang} ${status}`, () => {
        expect(rows({ auto: [{ id: 'c9', status }], publishable: true }, lang)).toEqual([[chip, TEXT[status][lang]]]);
      });
    }
  }
});
