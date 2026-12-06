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

  // R1 F3: the whole clause per locale (the raw-key subject with its negation), so a reversed sentence fails.
  it('aiNotice ko states the masked key on screen and that the raw key does not stay in responses, audit records or logs', () => {
    expect(dict.aiNotice.ko).toContain('앞부분과 끝 4자리로 마스킹한 값만 보입니다');
    expect(dict.aiNotice.ko).toContain('키 원문은 응답·감사 기록·로그에 남지 않습니다');
  });

  it('aiNotice en states the masked key on screen and that the raw key never appears in responses, audit records or logs', () => {
    expect(dict.aiNotice.en).toContain('shows only a masked key (prefix and last 4 characters)');
    expect(dict.aiNotice.en).toContain('The raw key never appears in responses, audit records or logs');
  });
});
