// #202: does a leverage list have a Taking Over category? The prompt compiler and review check c8 ask the same question.
// #229: which leverage names does the end summary cover? The summary input and the compiled summary rule ask the same question.
import { describe, expect, it } from 'vitest';
import { hasTakingOver, inSummary, LEVERAGE, OTHER } from './leverage.ts';

describe('hasTakingOver', () => {
  it('is true for a list holding a row named Taking Over', () => {
    expect(hasTakingOver([{ name: 'Eliciting' }, { name: 'Taking Over' }])).toBe(true);
  });
  it('is false for an empty list', () => {
    expect(hasTakingOver([])).toBe(false);
  });
  for (const name of ['taking over', 'Taking over', ' Taking Over', 'Taking Over ', '주도권 빼앗기']) {
    it(`is false for the name ${JSON.stringify(name)}: exact match only`, () => {
      expect(hasTakingOver([{ name: 'Eliciting' }, { name }])).toBe(false);
    });
  }
});

describe('OTHER and inSummary (#229)', () => {
  it("OTHER is 'Other'", () => {
    expect(OTHER).toBe('Other');
  });
  it('OTHER is not one of the LEVERAGE values, which decide whether criteria are the standard ones', () => {
    expect(Object.values(LEVERAGE)).toEqual(['Taking Over', 'Eliciting', 'Extending']);
  });
  it("inSummary is false for 'Other'", () => {
    expect(inSummary('Other')).toBe(false);
  });
  for (const name of ['other', 'OTHER', ' Other', 'Other ', '기타', 'Neutral', 'Eliciting']) {
    it(`inSummary is true for ${JSON.stringify(name)}: exact match only`, () => {
      expect(inSummary(name)).toBe(true);
    });
  }
});
