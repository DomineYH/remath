// #227: which classification rows follow the bot language. Only a row that is exactly a default row of the old language does.
import defaults from '@remath/seed/classification.json';
import { describe, expect, it } from 'vitest';
import { swapDefaultRows } from './classificationDefaults.ts';

const { ko, en } = defaults;
/** The leverage rows with the second one replaced. */
const second = (s: typeof ko, row: (typeof ko.leverage)[number]) => ({ ...s, leverage: s.leverage.map((r, i) => i === 1 ? row : r) });
const names = (s: typeof ko) => [s.leverage.map(r => r.name), s.object.map(r => r.name)];

describe('the default sets', () => {
  it('have the same names in the same order, and no name twice in a group', () => {
    expect(names(ko)).toEqual(names(en));
    for (const group of names(ko)) expect(new Set(group).size).toBe(group.length);
  });
});

describe('swapDefaultRows', () => {
  it('turns the whole ko set into the en set and back, 13 rows each way', () => {
    const there = swapDefaultRows(ko, 'ko', 'en');
    expect(there).toEqual({ classification: en, changed: 13 });
    expect(swapDefaultRows(there.classification, 'en', 'ko')).toEqual({ classification: ko, changed: 13 });
  });
  for (const field of ['desc', 'ex'] as const) {
    it(`keeps a row with an edited ${field} character for character`, () => {
      const edited = { ...ko.leverage[1], [field]: `${ko.leverage[1][field]} ` };
      const r = swapDefaultRows(second(ko, edited), 'ko', 'en');
      expect(r).toEqual({ classification: second(en, edited), changed: 12 });
    });
  }
  it('keeps added and moved rows in their places', () => {
    const added = { name: 'Probing', desc: '더 캐묻는 발화.', ex: '왜 그렇게 생각했어?' };
    const [a, b, c, d] = ko.leverage, [A, B, C, D] = en.leverage;
    expect(swapDefaultRows({ leverage: [d, a, b, c, added], object: [] }, 'ko', 'en')).toEqual({ classification: { leverage: [D, A, B, C, added], object: [] }, changed: 4 });
  });
  it('matches within the group: the object row "Other" placed in leverage stays', () => {
    const other = ko.object.find(r => r.name === 'Other')!, c = { leverage: [other], object: [other] };
    expect(swapDefaultRows(c, 'ko', 'en')).toEqual({ classification: { leverage: [other], object: [en.object.find(r => r.name === 'Other')] }, changed: 1 });
  });
  it('keeps a row whose name has a trailing space', () => {
    const c = { leverage: [{ ...ko.leverage[0], name: 'Eliciting ' }], object: [] };
    expect(swapDefaultRows(c, 'ko', 'en')).toEqual({ classification: c, changed: 0 });
  });
  it('returns the object it was given when no row changes', () => {
    const own = { leverage: [{ name: 'Mine', desc: 'd', ex: 'e' }], object: [] };
    for (const [c, from, to] of [[ko, 'ko', 'ko'], [own, 'ko', 'en'], [ko, 'en', 'ko']] as const) {
      const r = swapDefaultRows(c, from, to);
      expect(r.classification).toBe(c);
      expect(r.changed).toBe(0);
    }
  });
  it('does not touch the default sets, also when the result is edited', () => {
    const before = structuredClone(defaults);
    swapDefaultRows(ko, 'ko', 'en').classification.leverage[0].desc = 'edited';
    expect(defaults).toEqual(before);
  });
});
