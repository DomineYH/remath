// #213: which item of which edition a refused save is about, read from the details of the server (string paths) and of the mock API (zod issues).
import { ScenarioInput } from '@remath/shared';
import { REFUSED_LISTS } from '@remath/shared/material-cases';
import { describe, expect, it } from 'vitest';
import { materialErrors } from './briefMaterialErrors.ts';

const REASON: Record<string, string> = {
  'http address': 'address', 'javascript address': 'address', 'data address': 'address', 'plain words': 'address', 'empty address': 'address',
  'address with a space': 'address', 'address with sign-in details': 'address', 'address over 2048 characters': 'address_long',
  'picture with no description': 'text_required', 'picture with a white-space description': 'text_required', 'description over 300 characters': 'text_long',
  'six items': 'too_many', 'unknown kind': 'other', 'unknown key': 'other',
  'file: a backup name': 'other', 'file: a path': 'other', 'file: an uppercase id': 'other', 'file picture without the description key': 'text_required',
  'file picture with a white-space description': 'text_required', 'file picture that also has an address': 'other', 'a file picture after five addresses': 'too_many',
};
const at = (...path: PropertyKey[]) => ['translations', 'en', 'brief_materials', ...path];

describe('materialErrors', () => {
  it.each(REFUSED_LISTS)('$name: the same answer for both shapes', ({ name, list, at: path, code }) => {
    const expected = [{ lang: 'en', index: path.length ? 1 : null, reason: REASON[name] }];
    expect(materialErrors([{ code, path: at(...path), message: 'm' }])).toEqual(expected);
    const { error } = ScenarioInput.safeParse({ lang: 'ko', student_prefix: '', mentor_prefix: '', grade: '', internal: {}, classification: { leverage: [], object: [] }, translations: { ko: {}, en: { brief_materials: list } } });
    expect(materialErrors(error!.issues)).toEqual(expected);
  });

  it('keeps the first issue of each field, in order, over both editions', () => {
    expect(materialErrors([
      { code: 'custom', path: ['translations', 'ko', 'brief_materials', '2', 'url'] },
      { code: 'too_big', path: at(0, 'url') }, { code: 'custom', path: at(0, 'url') }, { code: 'invalid_format', path: at(0, 'text') },
    ])).toEqual([{ lang: 'ko', index: 2, reason: 'address' }, { lang: 'en', index: 0, reason: 'address_long' }, { lang: 'en', index: 0, reason: 'text_required' }]);
  });

  it('a value that is not a list is an error of the whole list', () =>
    expect(materialErrors([{ code: 'invalid_type', path: at() }])).toEqual([{ lang: 'en', index: null, reason: 'other' }]));

  it('finds nothing in details about something else, or in none', () => {
    for (const details of [undefined, null, 'x', {}, [], [null], [{ code: 'custom', path: [] }], [{ code: 'custom' }], [{ code: 'invalid_type', path: ['translations', 'en', 'name'] }], [{ code: 'invalid_type', path: ['brief_materials'] }]])
      expect(materialErrors(details), JSON.stringify(details)).toEqual([]);
  });
});
