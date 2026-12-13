// @vitest-environment jsdom
// #227: the classification follows the bot language in the wizard. Rows that are still a default row are replaced by the one in the new language,
// edited and added rows stay, the language notice says so, and opening a scenario changes nothing.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { compileScenario, TEMPLATES } from '@remath/prompts';
import * as S from '@remath/shared';
import { sessionReport } from '@remath/shared/engine';
import defaults from '@remath/seed/classification.json';
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import noah from '@remath/seed/scenarios/noah.json';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { LangProvider } from '../i18n/index.tsx';
import { ScenarioWizard } from './ScenarioWizard.tsx';

const api = vi.hoisted(() => ({ getScenario: vi.fn(), createScenario: vi.fn(), updateScenario: vi.fn(), publishScenario: vi.fn(), generateBriefDrawing: vi.fn(), uploadAttachment: vi.fn(), getAttachment: vi.fn() }));
vi.mock('../apis.ts', () => ({ teacherApi: api, adminApi: api }));
vi.mock('../session.tsx', () => ({ useMe: () => ({ nickname: 'admin' }), useHomePath: () => '/admin/scenarios' }));

type Input = z.infer<typeof S.ScenarioInput>;
const AT = '2026-12-13T00:00:00.000Z', ID = '00000000-0000-4000-8000-000000000001';
const GABRIEL = S.ScenarioInput.parse(gabriel), NOAH = S.ScenarioInput.parse(noah), HAJUN = S.ScenarioInput.parse(hajun);
/** Production before the repair (#227): the English edition with the Korean default set. */
const MIXED: Input = { ...GABRIEL, lang: 'en' };
const stored = (b: Input) => ({ ...b, id: ID, slug: 'gabriel', status: 'draft', created_at: AT, updated_at: AT, groups: [], session_count: 0, teacher_session_count: 0, brief_drawings: [] });
const HANGUL = /\p{Script=Hangul}/u;

async function mount(scenario?: Input, lang: 'ko' | 'en' = 'en') {
  localStorage.setItem('remath.ui.lang', lang);
  if (scenario) api.getScenario.mockResolvedValue(stored(scenario));
  render(<LangProvider><MemoryRouter initialEntries={[scenario ? `/admin/scenarios/${ID}` : '/admin/scenarios/new']}><Routes><Route path="/admin/scenarios" element={null} /><Route path="/admin/scenarios/new" element={<ScenarioWizard />} /><Route path="/admin/scenarios/:id" element={<ScenarioWizard />} /></Routes></MemoryRouter></LangProvider>);
  await screen.findByRole('navigation', { name: lang === 'en' ? 'Wizard steps' : '위자드 단계' });
}
const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const notice = () => document.querySelector('.notice.info')!.textContent;
async function save(): Promise<Input> {
  await click('Save draft');
  return api.updateScenario.mock.calls[0]?.[1] ?? api.createScenario.mock.calls[0][0];
}

beforeEach(() => {
  globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  localStorage.clear();
  api.updateScenario.mockImplementation(async (_id: string, b: Input) => stored(b));
  api.createScenario.mockImplementation(async (b: Input) => stored(b));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('switching the bot language replaces the untouched default rows', () => {
  it('Gabriel (ko) → English: the en default set is sent, and the analysis prompt and the report are in English (boxes 1, 8)', async () => {
    await mount(GABRIEL);
    await click('English');
    const sent = await save();
    expect([sent.lang, sent.classification]).toEqual(['en', defaults.en]);
    const { analysis } = compileScenario(sent, sent.translations.en, 'en', TEMPLATES);
    for (const r of [...defaults.en.leverage, ...defaults.en.object]) expect(analysis).toContain(r.desc);
    expect(analysis!.split('\n').filter(line => HANGUL.test(line))).toEqual([]);
    const report = sessionReport(sent.classification.leverage, [{ seq: 1, speaker: 'teacher', text: 'How did you start?', leverage: 'Eliciting' }], false, null);
    expect(report!.rows.map(r => r.desc)).toEqual(defaults.en.leverage.map(r => r.desc));
  });
  it('Gabriel → English → 한국어: the ko default set again (box 1)', async () => {
    await mount(GABRIEL);
    await click('English');
    await click('Classification');
    expect((screen.getByLabelText('Leverage 1 · When it applies') as HTMLTextAreaElement).value).toBe(defaults.en.leverage[0].desc);
    await click('한국어');
    const sent = await save();
    expect([sent.lang, sent.classification]).toEqual(['ko', defaults.ko]);
  });
  it('an edited row and an added row stay as typed and in place (box 2)', async () => {
    await mount(GABRIEL);
    await click('Classification');
    type('Leverage 2 · When it applies', '학생의 생각을 한 걸음 더 나아가게 함. ');
    await click('＋ Add leverage category');
    type('Leverage 5 · Category', 'Probing'); type('Leverage 5 · When it applies', '더 캐묻는 발화.'); type('Leverage 5 · Example questions (one per line)', '왜 그렇게 생각했어?');
    await click('English');
    const [eliciting, , takingOver, other] = defaults.en.leverage;
    expect((await save()).classification).toEqual({
      leverage: [eliciting, { ...defaults.ko.leverage[1], desc: '학생의 생각을 한 걸음 더 나아가게 함. ' }, takingOver, other, { name: 'Probing', desc: '더 캐묻는 발화.', ex: '왜 그렇게 생각했어?' }],
      object: defaults.en.object,
    });
  });
  it('Noah (en) → 한국어: the ko default set (box 3)', async () => {
    await mount(NOAH);
    await click('한국어');
    const sent = await save();
    expect([sent.lang, sent.classification]).toEqual(['ko', defaults.ko]);
  });
});

describe('Fill example brings the default set of the current bot language (box 4)', () => {
  it('English', async () => {
    await mount();
    await click('English');
    await click('Fill example (Seoyeon)');
    const sent = await save();
    expect([sent.lang, sent.classification]).toEqual(['en', defaults.en]);
  });
  it('Korean', async () => {
    await mount();
    await click('Fill example (Seoyeon)');
    const sent = await save();
    expect([sent.lang, sent.classification]).toEqual(['ko', defaults.ko]);
  });
});

describe('the language notice says when default rows were replaced (box 5)', () => {
  const EN = (n: string) => `In step 5, the default categories you had not changed were switched to the ${n} default set. Categories you edited or added stay as they are.`;
  const KO = (n: string) => `5단계 분류 기준에서 손대지 않은 기본 분류는 ${n} 기본 분류 세트로 바꿨습니다. 고치거나 더한 분류는 그대로입니다.`;
  const ANY = 'In step 5, the default categories';

  it('not before a switch; after each switch with the new language', async () => {
    await mount(GABRIEL);
    expect(notice()).not.toContain(ANY);
    await click('English');
    expect(notice()).toContain(EN('English'));
    await click('한국어');
    expect(notice()).toContain(EN('한국어'));
  });
  it('in Korean too', async () => {
    await mount(GABRIEL, 'ko');
    await click('English');
    expect(notice()).toContain(KO('English'));
  });
  it('not after a switch that replaces no row', async () => {
    await mount(MIXED);
    await click('한국어');
    expect(notice()).toContain('You are editing the 한국어 dialogue set.');
    expect(notice()).not.toContain(ANY);
  });
  it('a later switch that replaces no row takes it away', async () => {
    await mount(GABRIEL);
    await click('English');
    await click('Classification');
    await click('Clear all');
    await click('한국어');
    expect(notice()).not.toContain(ANY);
  });
  it('not for a scenario without a classification', async () => {
    await mount(HAJUN);
    await click('English');
    expect(notice()).toContain('You are editing the English dialogue set.');
    expect(notice()).not.toContain(ANY);
  });
  it('not after Fill example', async () => {
    await mount(GABRIEL);
    await click('English');
    await click('Fill example (Seoyeon)');
    expect(notice()).not.toContain(ANY);
  });
});

it('opening and saving a scenario whose classification is in the other language keeps it (box 9)', async () => {
  await mount(MIXED);
  const sent = await save();
  expect([sent.lang, sent.classification]).toEqual(['en', defaults.ko]);
});
