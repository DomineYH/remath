// D-23: review auto checks c1–c8 on the active chatbot-language edition (c7 = template structure, passed in by the caller).
import hajun from '@remath/seed/scenarios/hajun.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { autoChecks } from './review.ts';
import { ScenarioInput } from './api/schemas.ts';

const S = ScenarioInput.parse(seoyeon);
type Input = typeof S;
const status = (s: Input, c7 = true) => Object.fromEntries(autoChecks(s, c7).auto.map(c => [c.id, c.status]));
const ko = (patch: Partial<Input['translations']['ko']>): Input => ({ ...S, translations: { ...S.translations, ko: { ...S.translations.ko, ...patch } } });

describe('autoChecks', () => {
  it('Seoyeon passes all eight and is publishable', () => {
    expect(autoChecks(S, true)).toEqual({ auto: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'].map(id => ({ id, status: 'pass' })), publishable: true });
  });
  it('no classification → c6 info, still publishable', () => {
    const r = autoChecks(ScenarioInput.parse(hajun), true);
    expect(r.auto.find(c => c.id === 'c6')?.status).toBe('info');
    expect(r.publishable).toBe(true);
  });
  const fails: [string, Input, boolean?][] = [
    ['c1', { ...S, internal: { ...S.internal, goal: '' } }],
    ['c1', ko({ problem: '' })],
    ['c2', ko({ misconceptions: S.translations.ko.misconceptions.map((m, i) => i ? m : { ...m, h: '' }) })],
    ['c2', { ...S, internal: { ...S.internal, misconceptions: [] }, translations: { ko: { ...S.translations.ko, misconceptions: [] }, en: { ...S.translations.en, misconceptions: [] } } }],
    ['c3', ko({ t2: '' })],
    ['c4', ko({ confused: [] })],
    ['c4', { ...S, internal: { ...S.internal, never: '' } }],
    ['c5', ko({ aha: '통분하면 같아요!' })],
    ['c6', { ...S, classification: { ...S.classification, object: [{ name: 'X', desc: 'd', ex: '' }] } }],
    ['c7', S, false],
  ];
  for (const [id, input, c7] of fails) {
    it(`${id} fails`, () => {
      const st = status(input, c7 ?? true);
      expect(st[id]).toBe('fail');
      expect(Object.entries(st).filter(([, v]) => v === 'fail').map(([k]) => k)).toEqual([id]);
      expect(autoChecks(input, c7 ?? true).publishable).toBe(false);
    });
  }
  // #159: an unusable correction keyword (blank after trim, or matches '' or ' ' under kwTest) fails c2 only.
  const withKw = (kw: string) => ko({ misconceptions: S.translations.ko.misconceptions.map((m, i) => i ? m : { ...m, kw }) });
  for (const kw of ['   ', '조각|', '조각||', '조각|조각|| ', '|조각', '(조각|)', '.*', '조각| ']) {
    it(`c2 fails for the unusable keyword ${JSON.stringify(kw)} (#159)`, () => {
      const st = status(withKw(kw));
      expect(Object.entries(st).filter(([, v]) => v === 'fail').map(([k]) => k)).toEqual(['c2']);
      expect(autoChecks(withKw(kw), true).publishable).toBe(false);
    });
  }
  for (const kw of ['조각|조각', '조각?', 'cut .*fourth', '0\\.70', '조각 | 크기', '(']) {
    it(`c2 passes for the usable keyword ${JSON.stringify(kw)} (#159)`, () => {
      expect(status(withKw(kw)).c2).toBe('pass');
      expect(autoChecks(withKw(kw), true).publishable).toBe(true);
    });
  }
  it('judges the active language edition only', () => {
    const enOnlyBroken: Input = { ...S, translations: { ...S.translations, en: { ...S.translations.en, t1: '' } } };
    expect(status(enOnlyBroken).c3).toBe('pass');
    expect(status({ ...enOnlyBroken, lang: 'en' }).c3).toBe('fail');
  });
});

// #202: without the student's solution the analysis prompt has nothing to compare a restatement with. c8 warns and never blocks (#110).
describe('c8: a Taking Over category needs the student\'s solution (#202)', () => {
  const blank = ko({ student_solution: '' });
  const leverage = (rows: Input['classification']['leverage'], object = S.classification.object): Input => ({ ...blank, classification: { leverage: rows, object } });
  const others = S.classification.leverage.filter(r => r.name !== 'Taking Over'), takingOver = S.classification.leverage.find(r => r.name === 'Taking Over')!;

  for (const student_solution of ['', '   ', ' \n\t\n ']) {
    it(`solution ${JSON.stringify(student_solution)} → only c8 is not pass: info, still publishable`, () => {
      const r = autoChecks(ko({ student_solution }), true);
      expect(r.auto.filter(c => c.status !== 'pass')).toEqual([{ id: 'c8', status: 'info' }]);
      expect(r.publishable).toBe(true);
    });
  }
  it('no classification and a blank solution → pass', () => {
    const h = ScenarioInput.parse(hajun);
    expect(status({ ...h, translations: { ko: { ...h.translations.ko, student_solution: '' }, en: { ...h.translations.en, student_solution: '' } } }).c8).toBe('pass');
  });
  const without: [string, Input][] = [
    ['the Taking Over row removed', leverage(others)],
    ['the row named "taking over"', leverage([...others, { ...takingOver, name: 'taking over' }])],
    ['the row named "Taking Over "', leverage([...others, { ...takingOver, name: 'Taking Over ' }])],
    ['Taking Over only in the object list', leverage(others, [takingOver])],
  ];
  for (const [name, input] of without) {
    it(`${name} and a blank solution → pass`, () => { expect(status(input).c8).toBe('pass'); });
  }
  it('only the other edition is blank → pass, and info once lang is that edition', () => {
    const enBlank: Input = { ...S, translations: { ...S.translations, en: { ...S.translations.en, student_solution: '' } } };
    expect(status(enBlank).c8).toBe('pass');
    expect(status({ ...enBlank, lang: 'en' }).c8).toBe('info');
  });
});
