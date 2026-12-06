// @vitest-environment jsdom
// #162: the "connected models" box of the internal panel lists one `provider · model · effort` row per role and says nothing
// about a MOCK engine, in every mode (the client cannot tell a live server from a mock one), ko and en.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LangProvider } from '../i18n/index.tsx';
import { ConnectedModels } from './InternalPanel.tsx';

const role = (r: string, provider: string, model: string, effort: string) =>
  ({ role: r, key_source: 'own', provider, key_masked: 'sk-…abcd', key_added_at: '2026-12-01T00:00:00.000Z', model, effort });
// The production line-up named in the issue (student gemini low, analysis claude high, mentor gpt medium); drawing differs from
// every other role so a wrong role lookup shows (R1 F4).
const live = {
  student: role('student', 'gemini', 'gemini-3.8-flash', 'low'),
  mentor: role('mentor', 'openai', 'gpt-6-luna', 'medium'),
  analysis: role('analysis', 'anthropic', 'claude-sonnet-5-5', 'high'),
  drawing: role('drawing', 'anthropic', 'claude-opus-5-5', 'max'),
};
const LABELS = { ko: ['학생 챗봇', '멘토 챗봇', '분석 챗봇', '그림 챗봇'], en: ['Student bot', 'Mentor bot', 'Analysis bot', 'Drawing bot'] };
const api = vi.hoisted(() => ({ getAiSettings: vi.fn() }));
vi.mock('../apis.ts', () => ({ teacherApi: api, adminApi: api }));

beforeEach(() => { localStorage.clear(); api.getAiSettings.mockReset().mockResolvedValue(live); });
afterEach(cleanup);

describe('ConnectedModels (#162)', () => {
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang}: four role rows, each label with its provider · model · effort, and no MOCK anywhere in the box`, async () => {
      localStorage.setItem('remath.ui.lang', lang);
      render(<LangProvider><ConnectedModels /></LangProvider>);
      await screen.findByText('gemini · gemini-3.8-flash · low');
      const box = document.querySelector('section.rbox')!;
      const values = ['gemini · gemini-3.8-flash · low', 'openai · gpt-6-luna · medium', 'anthropic · claude-sonnet-5-5 · high', 'anthropic · claude-opus-5-5 · max'];
      expect([...box.querySelectorAll('.ai-mini-row')].map(r => [r.querySelector('span')!.textContent, r.querySelector('b')!.textContent]))
        .toEqual(LABELS[lang].map((label, i) => [label, values[i]]));
      expect(box.textContent).not.toMatch(/MOCK/i);
      expect(api.getAiSettings).toHaveBeenCalledTimes(1);
    });
  }
});
