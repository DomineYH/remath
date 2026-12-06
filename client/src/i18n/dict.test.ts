// #115: the custom-model placeholder shows an example ID. A listed ID there tells the admin to type what the list already offers,
// so the example must be an ID that no provider list holds (ko and en).
import providers from '@remath/shared/providers.json';
import { describe, expect, it } from 'vitest';
import { dict } from './dict.ts';

describe('customPh example (#115)', () => {
  it('names the same model ID in ko and en, and no provider list holds it', () => {
    const listed = Object.values(providers).flatMap(p => p.models.map(m => m.id));
    const ko = /\(예: (.+)\)$/.exec(dict.customPh.ko)?.[1], en = /\(e\.g\., (.+)\)$/.exec(dict.customPh.en)?.[1];
    expect(ko).toBeTruthy();
    expect(en).toBe(ko);
    expect(listed).not.toContain(ko);
  });
});

// #162: the Stage 1 MOCK notices are gone. The panel hint key is deleted; the AI settings notice says only what is true on a
// mock and on a live server: the screen shows a masked key (prefix and last 4), and the raw key never reaches responses,
// audit records or logs.
describe('MOCK notices (#162)', () => {
  it('the dictionary has no mockReplies key', () => {
    expect(Object.keys(dict)).not.toContain('mockReplies');
  });

  it('aiNotice (ko and en) names no stage, no MOCK engine, no "no real AI calls", no "only a masked value is kept"', () => {
    for (const text of [dict.aiNotice.ko, dict.aiNotice.en]) {
      for (const banned of ['1단계', 'Stage 1', 'MOCK', '실제 AI 호출은 없고', 'No real AI calls', '마스킹한 값만 보관']) expect(text).not.toContain(banned);
      expect(text).not.toMatch(/mock/i);
    }
  });

  it('aiNotice ko states the masked key on screen and the raw key kept out of responses, audit records and logs', () => {
    const ko = dict.aiNotice.ko;
    for (const word of ['마스킹', '끝 4자리', '원문', '응답', '감사 기록', '로그']) expect(ko).toContain(word);
  });

  it('aiNotice en states the masked key on screen and the raw key kept out of responses, audit records and logs', () => {
    const en = dict.aiNotice.en;
    for (const word of ['masked', 'last 4', 'responses', 'audit', 'logs']) expect(en).toContain(word);
  });
});
