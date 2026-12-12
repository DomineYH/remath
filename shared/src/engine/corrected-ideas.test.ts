// #204: correctedIdeas gives the drawing call what the student has already changed their mind about: the `c` of every misconception
// whose counter is 2, in list order, then `aha` once the goal is reached. Blank lines are dropped; `h` never appears.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import { describe, expect, it } from 'vitest';
import { correctedIdeas, judgeTurn, type SessionState, type StudentLines } from './index.ts';

const st = (mis: number[], goalReached = false): SessionState => ({ mis, counts: {}, goalReached, takeOverCount: 0 });
const { ko, en } = gabriel.translations;
const C = {
  ko: ['아… 한 사람이 받는 게 전부 얼마인지 하나로 말해야 하는구나. 근데 어떻게 하나로 하지…',
    '어! 4분의 1 두 개를 반씩 자르면 8분의 1이 네 개네요. 그러니까 2/4는 4/8이랑 똑같아요!',
    '8분의 1 조각이 다 해서 다섯 개예요! 그러니까… 5/8?'],
  en: ['Oh… I need to say how much one friend gets in all, as one amount. But how do I make it one…',
    'Oh! If you cut each fourth in half you get four eighths. So 2/4 is the same as 4/8!',
    "There's five eighth pieces in all! So… 5/8?"],
};
const AHA = {
  ko: '어? 그러니까 4분의 1 두 개를 반씩 자르면 8분의 1이 네 개고… 거기에 마지막 거 8분의 1 하나 더하면… 8분의 1이 다섯 개! 한 명이 5/8 받아요!',
  en: "Wait… if I cut the two fourths in half, that's four eighths… plus the last eighth… that's five eighths! Each friend gets 5/8!",
};

describe('correctedIdeas (#204)', () => {
  it.each<[string, StudentLines, SessionState, string[]]>([
    ['the first corrected', ko, st([2, 0, 0]), [C.ko[0]]],
    ['two corrected, in list order', ko, st([2, 2, 0]), [C.ko[0], C.ko[1]]],
    ['only the second corrected', ko, st([0, 2, 0]), [C.ko[1]]],
    ['hesitating only', ko, st([1, 1, 0]), []],
    ['nothing yet', ko, st([0, 0, 0]), []],
    ['goal reached', ko, st([2, 2, 2], true), [C.ko[0], C.ko[1], C.ko[2], AHA.ko]],
    ['goal reached with an empty aha', { ...ko, aha: '' }, st([2, 2, 2], true), C.ko],
    ['goal reached with a blank aha', { ...ko, aha: '  ' }, st([2, 2, 2], true), C.ko],
    ['a blank c is dropped, the others keep their order', { ...ko, misconceptions: ko.misconceptions.map((m, i) => i === 1 ? { ...m, c: ' \n ' } : m) }, st([2, 2, 2]), [C.ko[0], C.ko[2]]],
    ['no misconceptions', { ...ko, misconceptions: [] }, st([]), []],
    ['missing counters count as not corrected', ko, st([2]), [C.ko[0]]],
    ['en edition', en, st([2, 2, 2], true), [...C.en, AHA.en]],
  ])('%s', (_, lines, state, want) => {
    const got = correctedIdeas(lines, state);
    expect(got).toEqual(want);
    for (const { h } of lines.misconceptions) expect(got).not.toContain(h);
  });

  it('reads the state judgeTurn returns: the turn that corrects (1→2) has the c, the hesitation turn (0→1) does not', () => {
    const after = (mis: number[]) => {
      const j = judgeTurn('4분의 1을 반으로 자르면 어떻게 될까?', 'ko', null, ko, st(mis));
      if (j.kind !== 'turn') throw new Error(j.kind);
      return { mis: j.state.mis, ideas: correctedIdeas(ko, j.state) };
    };
    expect(after([0, 0, 0])).toEqual({ mis: [0, 1, 0], ideas: [] });
    expect(after([0, 1, 0])).toEqual({ mis: [0, 2, 0], ideas: [C.ko[1]] });
  });
});
