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
