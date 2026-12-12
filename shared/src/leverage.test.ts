// #202: does a leverage list have a Taking Over category? The prompt compiler and review check c8 ask the same question.
import { describe, expect, it } from 'vitest';
import { hasTakingOver } from './leverage.ts';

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
