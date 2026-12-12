// #182: hesitation, correction and confusion turns get a scope line right after the directive line, so the student stops at the
// quoted gist instead of running ahead to the next correction or the answer. Aha, greet and no-directive blocks stay as they were.
// Expected strings are written out literally from the issue brief, not computed from engine.ts.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { judgeTurn, runtimeBlock, type Lang, type SessionState, type Translation } from './index.ts';

const BAR = '========================================================';
const st = (mis: number[], goalReached = false): SessionState => ({ mis, counts: {}, goalReached, takeOverCount: 0 });
const DIR = { ko: '이번 턴 지시: 반드시 다음 취지로, 네 말투로 답하십시오 — ', en: 'This turn: you must answer with exactly this gist, in your own voice — ' } as const;
const SCOPE = {
  ko: {
    hesitation: '이번 턴 범위: 인용한 취지에서 멈추십시오. 아직 확신하지 못하는 단계이므로, 사용자가 세어 보거나 계산해 보라고 해도 그다음 계산·결론·답을 이어 말하거나 스스로 고치지 마십시오.',
    correction: '이번 턴 범위: 인용한 취지까지만 말하십시오. 아직 교정되지 않은 다른 오개념의 결론이나 최종 답으로 더 나아가지 마십시오.',
    confused: '이번 턴 범위: 인용한 취지처럼 혼란스러워하기만 하십시오. 이번 턴에는 문제를 더 풀거나 새 결론·답을 말하지 마십시오.',
  },
  en: {
    hesitation: 'Scope of this turn: stop at the quoted gist. You are not sure yet, so even if the user asks you to count or calculate, do not go on to the next step, a conclusion or the answer, and do not correct yourself.',
    correction: 'Scope of this turn: say only as much as the quoted gist. Do not go on to the conclusion of another misconception that is not corrected yet, or to the final answer.',
    confused: 'Scope of this turn: only be confused, as in the quoted gist. Do not work further on the problem or give a new conclusion or answer this turn.',
  },
} as const;
const KINDS = ['hesitation', 'correction', 'confused'] as const;
// The drawing line as worded for #204.
const DRAW = {
  ko: '그림: 사용자가 그림을 보여 달라고 했습니다. 네 그림(Section C) 가운데 요청받은 것이 이 대사 아래에 함께 표시될 수 있습니다. 사용자가 한 부분을 짚었으면 그 부분만, 그림 전체를 분명히 요청했으면 전체를, 그 밖에는 지금 이야기하고 있는 생각 하나만 골라 보여 주십시오. 그림을 보여 주는 것처럼 한두 문장으로 짧게 말하되, 무엇을 보여 주는지는 말로도 짚고("여기", "이거"만으로 끝내지 않습니다), 보여 주지 않는 부분은 꺼내지 마십시오(이번 턴 지시의 취지는 예외입니다). 네 그림에 없는 것을 요청받으면 새로 지어내지 말고 네 그림에서 가장 가까운 것을 보여 주십시오. 그림은 지금 네 생각 그대로이므로, 아직 바꾸지 않은 생각은 그림에서도 바꾸지 마십시오. 그림을 보여 줄 수 없다고 말하지 마십시오.',
  en: 'Drawing: the user asked to see your drawing. The part of your drawing (Section C) that was asked for may be displayed under this line. If the user pointed at one part, show only that part; if the user clearly asked for the whole drawing, show all of it; otherwise pick the one idea you are talking about now and show only that. Speak as if you are showing it, in one or two short sentences, still say in words what you are showing (do not rely on "here" or "this" alone), and do not bring up the parts you are not showing (the gist of this turn\'s directive is the exception). If you are asked for something your drawing does not have, do not make it up: show the closest thing in your drawing. The drawing is your thinking as it is now, so do not change in the drawing an idea you have not changed yet. Do not say that you cannot show it.',
} as const;

describe('runtimeBlock scope line (#182)', () => {
  for (const lang of ['ko', 'en'] as const) {
    for (const kind of KINDS) {
      it(`${lang} ${kind}: the scope line comes right after the directive line, exactly once, and is the block's last line`, () => {
        const lines = runtimeBlock(st([2, 1, 0]), { kind, text: 'q' }, lang).split('\n');
        const d = lines.indexOf(`${DIR[lang]}"q"`);
        expect(d).toBeGreaterThan(0);
        expect(lines[d + 1]).toBe(SCOPE[lang][kind]);
        expect(lines.filter(l => l === SCOPE[lang][kind])).toHaveLength(1);
        expect(lines.slice(d + 2)).toEqual(['']);
      });
      it(`${lang} ${kind}: with showDrawing the drawing line comes after the scope line and is last`, () => {
        const lines = runtimeBlock(st([2, 1, 0]), { kind, text: 'q' }, lang, true).split('\n');
        const d = lines.indexOf(`${DIR[lang]}"q"`);
        expect(lines.slice(d + 1)).toEqual([SCOPE[lang][kind], DRAW[lang], '']);
      });
    }
    it(`${lang}: the three scope lines differ, and no other kind's scope line appears`, () => {
      expect(new Set(KINDS.map(k => SCOPE[lang][k])).size).toBe(3);
      for (const kind of KINDS) {
        const block = runtimeBlock(st([1, 0, 0]), { kind, text: 'q' }, lang);
        for (const other of KINDS) if (other !== kind) expect(block).not.toContain(SCOPE[lang][other]);
      }
    });
  }

  // #204: the drawing line states the same scope as the drawing prompt. Whole clauses, so a reversed wording fails.
  const SCOPE_CLAUSES = {
    ko: ['사용자가 한 부분을 짚었으면 그 부분만, 그림 전체를 분명히 요청했으면 전체를, 그 밖에는 지금 이야기하고 있는 생각 하나만 골라 보여 주십시오.',
      '무엇을 보여 주는지는 말로도 짚고("여기", "이거"만으로 끝내지 않습니다), 보여 주지 않는 부분은 꺼내지 마십시오(이번 턴 지시의 취지는 예외입니다).',
      '네 그림에 없는 것을 요청받으면 새로 지어내지 말고 네 그림에서 가장 가까운 것을 보여 주십시오.', '아직 바꾸지 않은 생각은 그림에서도 바꾸지 마십시오.'],
    en: ['If the user pointed at one part, show only that part; if the user clearly asked for the whole drawing, show all of it; otherwise pick the one idea you are talking about now and show only that.',
      'still say in words what you are showing (do not rely on "here" or "this" alone), and do not bring up the parts you are not showing (the gist of this turn\'s directive is the exception).',
      'If you are asked for something your drawing does not have, do not make it up: show the closest thing in your drawing.', 'do not change in the drawing an idea you have not changed yet.'],
  } as const;
  const LAST = { ko: '그림을 보여 줄 수 없다고 말하지 마십시오.', en: 'Do not say that you cannot show it.' } as const;
  const LIVE_CHECK_REQUESTS = ['3/4만 그려 줄래', '마지막 막대만 그려 줄래', 'Can you draw just Table A for me', '네가 이해하고 있는 것을 그려 줘', 'Can you draw what you understand', '그림 전체를 보여 줘', '2/4를 그림으로 보여 줄래', '네가 한 걸 그림으로 보여 줄래'];
  it.each(['ko', 'en'] as const)('%s drawing line: one line with the scope rules (#204), the old last sentence, and no live-check request', lang => {
    const added = runtimeBlock(st([0, 0, 0]), null, lang, true).slice(runtimeBlock(st([0, 0, 0]), null, lang).length);
    expect(added).toMatch(lang === 'ko' ? /^그림: [^\n]+\n$/ : /^Drawing: [^\n]+\n$/);
    for (const clause of SCOPE_CLAUSES[lang]) expect(added).toContain(clause);
    expect(added.endsWith(`${LAST[lang]}\n`)).toBe(true);
    for (const request of LIVE_CHECK_REQUESTS) expect(added).not.toContain(request);
  });

  describe('aha, greet and no directive are byte-identical to before', () => {
    const ahaKo = `\n${BAR}\nH) 이번 턴 (서버 주입)\n${BAR}\n오개념 진행: 1) 교정됨  2) 교정됨  3) 교정됨\n도달점: 도달\n이번 턴 지시: 반드시 다음 취지로, 네 말투로 답하십시오 — "아하!"\n`;
    const ahaEn = `\n${BAR}\nH) This turn (server-injected)\n${BAR}\nMisconceptions: 1) corrected  2) corrected  3) corrected\nGoal: reached\nThis turn: you must answer with exactly this gist, in your own voice — "Aha!"\n`;
    const greetKo = `\n${BAR}\nH) 이번 턴 (서버 주입)\n${BAR}\n오개념 진행: 1) 미교정(0/2)  2) 미교정(0/2)  3) 미교정(0/2)\n도달점: 미도달\n이번 턴 지시: 인사·자기소개만 하십시오. 수학 문제의 답·풀이·결론(누가 더 많이 먹었는지 같은 비교 결과 포함)은 한 마디도 꺼내지 마십시오. 풀이는 사용자가 물을 때 처음 말합니다.\n`;
    const greetEn = `\n${BAR}\nH) This turn (server-injected)\n${BAR}\nMisconceptions: 1) uncorrected (0/2)  2) uncorrected (0/2)  3) uncorrected (0/2)\nGoal: not reached\nThis turn: greet back and introduce yourself briefly, nothing else. Do not mention the problem's answer, solution, or conclusion (including any comparison result). You first talk about your solution only when the user asks.\n`;
    const noneKo = `\n${BAR}\nH) 이번 턴 (서버 주입)\n${BAR}\n오개념 진행: 1) 교정됨  2) 망설임(1/2)  3) 미교정(0/2)\n도달점: 미도달\n이번 턴 지시: 없음. 현재 오개념 상태를 유지하고 질문받은 것만 답하십시오.\n`;
    const noneEn = `\n${BAR}\nH) This turn (server-injected)\n${BAR}\nMisconceptions: 1) corrected  2) hesitating (1/2)  3) uncorrected (0/2)\nGoal: not reached\nThis turn: none. Keep your current misconceptions and answer only what was asked.\n`;
    it('aha', () => {
      expect(runtimeBlock(st([2, 2, 2], true), { kind: 'aha', text: '아하!' }, 'ko')).toBe(ahaKo);
      expect(runtimeBlock(st([2, 2, 2], true), { kind: 'aha', text: 'Aha!' }, 'en')).toBe(ahaEn);
      expect(runtimeBlock(st([2, 2, 2], true), { kind: 'aha', text: '아하!' }, 'ko', true)).toBe(`${ahaKo}${DRAW.ko}\n`);
      expect(runtimeBlock(st([2, 2, 2], true), { kind: 'aha', text: 'Aha!' }, 'en', true)).toBe(`${ahaEn}${DRAW.en}\n`);
    });
    it('greet', () => {
      expect(runtimeBlock(st([0, 0, 0]), { kind: 'greet', text: '' }, 'ko')).toBe(greetKo);
      expect(runtimeBlock(st([0, 0, 0]), { kind: 'greet', text: '' }, 'en')).toBe(greetEn);
    });
    it('no directive', () => {
      expect(runtimeBlock(st([2, 1, 0]), null, 'ko')).toBe(noneKo);
      expect(runtimeBlock(st([2, 1, 0]), null, 'en')).toBe(noneEn);
      expect(runtimeBlock(st([2, 1, 0]), null, 'ko', true)).toBe(`${noneKo}${DRAW.ko}\n`);
      expect(runtimeBlock(st([2, 1, 0]), null, 'en', true)).toBe(`${noneEn}${DRAW.en}\n`);
    });
  });

  // Renderer coverage over the seed lines: for every h, c and confused line of the five seeds (ko/en), runtimeBlock puts the same per-kind
  // scope line after the directive, and that line holds no scenario text, name or digit. Hesitation and correction directives are built
  // from the seed data; confused directives come from judgeTurn with a Taking Over classification.
  describe('same scope text across the five seeds', () => {
    const seeds = { gabriel, hajun, jiwoo, noah, seoyeon } as Record<string, { translations: Record<Lang, Translation> }>;
    for (const [slug, sc] of Object.entries(seeds)) {
      for (const lang of ['ko', 'en'] as const) {
        it(`${slug} ${lang}`, () => {
          const tr = sc.translations[lang], zero = tr.misconceptions.map(() => 0);
          // Hesitation (counter 1) and correction (counter 2) directives: the seed's h and c lines with a matching state.
          const turns: { kind: (typeof KINDS)[number]; text: string; state: SessionState }[] = tr.misconceptions.flatMap((mi, i) => [
            { kind: 'hesitation' as const, text: mi.h, state: st(zero.map((_, k) => (k === i ? 1 : 0))) },
            { kind: 'correction' as const, text: mi.c, state: st(zero.map((_, k) => (k === i ? 2 : 0))) },
          ]);
          tr.confused.forEach((_, n) => {
            const j = judgeTurn('x', lang, { leverage: 'Taking Over', object: 'Other' }, tr, { ...st(zero), takeOverCount: n });
            if (j.kind === 'turn' && j.directive) turns.push({ kind: 'confused', text: j.directive.text, state: j.state });
          });
          expect(turns.filter(t => t.kind === 'hesitation')).toHaveLength(tr.misconceptions.length);
          expect(turns.filter(t => t.kind === 'confused')).toHaveLength(tr.confused.length);
          for (const t of turns) {
            const lines = runtimeBlock(t.state, { kind: t.kind, text: t.text }, lang).split('\n');
            const d = lines.indexOf(`${DIR[lang]}"${t.text}"`);
            expect(d, t.text).toBeGreaterThan(0);
            expect(lines[d + 1]).toBe(SCOPE[lang][t.kind]);
          }
          for (const kind of KINDS) {
            const s = SCOPE[lang][kind];
            expect(s).not.toMatch(/\d/);
            expect(s).not.toContain(tr.name);
            for (const l of [...tr.misconceptions.flatMap(m => [m.h, m.c]), ...tr.confused, tr.aha]) if (l.trim()) expect(s).not.toContain(l);
          }
        });
      }
    }
  });
});
