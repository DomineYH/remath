// C-1: the two language editions of every template share {{KEY}} sets and A)–H) section letters (review c7). F-29~F-31: compileScenario.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { DRAWING_COLORS, DRAWING_LIMITS } from '@remath/shared';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, drawingPrompt, TEMPLATES } from './index.ts';
import { declaresHelpRequest, isHelpRequest, mockProvider, runTurn, type CompleteRequest, type Provider, type TurnEvent } from '@remath/shared/engine';
import legacy from './fixtures/analysis-1441889.json';

describe('C-1 checkTemplates', () => {
  it('passes for the shipped templates with 13 / 4 / 3 / 8 / 8 / 8 placeholders', () => {
    const r = checkTemplates();
    expect(r.map(c => [c.name, c.ok, c.placeholders.length])).toEqual([['master', true, 13], ['analysis', true, 4], ['mentor', true, 3], ['drawing', true, 8],
      ['brief_problem', true, 8], ['brief_solution', true, 8]]);
  });
  it('fails when only one edition changes a placeholder or a section', () => {
    const extraKey = { ...TEMPLATES, mentor: { ...TEMPLATES.mentor, en: TEMPLATES.mentor.en + '\n{{EXTRA}}' } };
    expect(checkTemplates(extraKey).map(c => c.ok)).toEqual([true, true, false, true, true, true]);
    const extraSection = { ...TEMPLATES, master: { ...TEMPLATES.master, ko: TEMPLATES.master.ko + '\nZ) 추가' + '\nA) 다시' } };
    expect(checkTemplates(extraSection).map(c => c.ok)).toEqual([false, true, true, true, true, true]);
  });
});

describe('compileScenario', () => {
  for (const lang of ['ko', 'en'] as const) {
    it(`fills every placeholder (${lang})`, () => {
      const out = compileScenario(gabriel, gabriel.translations[lang], lang, TEMPLATES);
      for (const v of [out.student, out.analysis, out.mentor]) { expect(v).toBeTypeOf('string'); expect(v).not.toMatch(/\{\{/); }
      expect(out.student).toContain(`"${gabriel.translations[lang].problem}"`);
      expect(out.mentor).toContain(gabriel.translations[lang].t1);
    });
  }
  it('no classification → analysis null; empty field → language marker', () => {
    const out = compileScenario(hajun, { ...hajun.translations.en, chars: '' }, 'en', TEMPLATES);
    expect(out.analysis).toBeNull();
    expect(out.student).toContain('(CHARACTERISTICS not provided)');
  });
  it('uses the injected templates', () => {
    const t = { master: { ko: '{{STUDENT_NAME}}', en: '' }, analysis: { ko: 'A', en: '' }, mentor: { ko: 'M {{MENTOR_PREFIX}}', en: '' }, drawing: { ko: '', en: '' }, brief_problem: { ko: '', en: '' }, brief_solution: { ko: '', en: '' } };
    expect(compileScenario(gabriel, gabriel.translations.ko, 'ko', t)).toEqual({ student: '가브리엘', analysis: 'A', mentor: 'M (MENTOR_PREFIX 미입력)' });
  });
});

// #110: situation is for teachers only; no prompt reads it. student_solution goes only into the analysis prompt (#166, taking-over-boundary.test.ts).
describe('compileScenario and the public texts (#110, #166)', () => {
  for (const [slug, s] of Object.entries({ gabriel, hajun, jiwoo, noah, seoyeon })) {
    for (const lang of ['ko', 'en'] as const) {
      it(`${slug} ${lang}: situation changes no prompt; student_solution changes neither the student nor the mentor prompt`, () => {
        const tr = s.translations[lang], seeded = compileScenario(s, tr, lang, TEMPLATES);
        for (const edited of [{ ...tr, situation: '' }, { ...tr, situation: 'SITUATION-MARKER' }]) expect(compileScenario(s, edited, lang, TEMPLATES)).toEqual(seeded);
        for (const student_solution of ['', 'SOLUTION-MARKER']) {
          const out = compileScenario(s, { ...tr, student_solution }, lang, TEMPLATES);
          expect([out.student, out.mentor]).toEqual([seeded.student, seeded.mentor]);
          if (slug === 'hajun') expect(out.analysis).toBeNull();
        }
      });
    }
  }
});

describe('drawingPrompt (#117)', () => {
  const L = DRAWING_LIMITS;
  for (const lang of ['ko', 'en'] as const) {
    it(`fills every placeholder with the spec's colours and limits (${lang})`, () => {
      const out = drawingPrompt(lang, TEMPLATES);
      expect(out).not.toMatch(/\{\{|미입력|not provided/);
      for (const c of DRAWING_COLORS) expect(out).toContain(c);
      for (const n of [L.canvasMin, L.canvasMax, L.shapes, L.text, ...L.sw, ...L.size, ...L.mark]) expect(out).toContain(String(n));
    });
  }
  it('uses the injected templates', () => {
    expect(drawingPrompt('en', { ...TEMPLATES, drawing: { ko: '', en: '{{MAX_SHAPES}} / {{COLORS}}' } })).toBe(`200 / ${DRAWING_COLORS.join(', ')}`);
  });
});

// #118: the analysis bot also answers show_drawing (a request to see the drawing, not a question about it); the student's drawing is no longer
// "described, not shown"; the drawing bot may get the recent talk as [CONVERSATION] but still draws the description.
describe('drawing on request (#118)', () => {
  const cases = {
    ko: { request: '"그림으로 보여 줄래?"', question: '"그림은 어떻게 그렸어?"', old: '보여주지 않고' },
    en: { request: '"Can you show me your drawing?"', question: '"How did you draw your picture?"', old: 'described, not shown' },
  } as const;
  for (const lang of ['ko', 'en'] as const) {
    it(`T1 ${lang}: the compiled analysis prompt asks for show_drawing with a request example and a question-about-the-drawing example`, () => {
      const a = compileScenario(gabriel, gabriel.translations[lang], lang, TEMPLATES).analysis!;
      expect(a).toContain('[CLASSIFICATION]\n{\n  "leverage": "<');
      expect(a).toMatch(/"object": "<[^>]+>",\n {2}"show_drawing": <true \| false>,\n {2}"help_request": <true \| false>\n\}/);
      const rule = a.slice(a.indexOf('"show_drawing" '));
      expect(rule.split('\n').find(l => l.includes(cases[lang].request))).toMatch(/^- true/);
      expect(rule.split('\n').find(l => l.includes(cases[lang].question))).toMatch(/^- false/);
      expect(compileScenario(hajun, hajun.translations[lang], lang, TEMPLATES).analysis).toBeNull();
    });
    it(`T2 ${lang}: the student prompt no longer says the drawing is never shown`, () => {
      expect(TEMPLATES.master[lang]).not.toContain(cases[lang].old);
      expect(compileScenario(gabriel, gabriel.translations[lang], lang, TEMPLATES).student).toContain(gabriel.internal.drawing);
    });
    it(`T3 ${lang}: the drawing prompt explains [CONVERSATION]`, () => {
      expect(drawingPrompt(lang, TEMPLATES)).toContain('[CONVERSATION]');
    });
  }
});

// #163: only the analysis bot writes the [CLASSIFICATION] block, so only the analysis prompt keeps the keep-the-keys line; the student and
// mentor prompts keep the other language lines word for word. The language section is the last section of each template.
describe('language rule: the [CLASSIFICATION] line is in the analysis prompt only (#163)', () => {
  const COMMON = {
    ko: ['- 학생과 멘토의 모든 대사는 한국어로 작성합니다.', '- 학생은 해당 학년 아이의 자연스러운 한국어 구어체를 사용합니다.'],
    en: ['- All student and mentor lines are in English only, even if the scenario setup is written in Korean.', '- The student uses the natural spoken English of a child in that grade.', '- If the user writes in Korean, the student and mentor still answer in English.'],
  };
  const KEEP = { ko: '- [CLASSIFICATION] 블록의 키와 분류명은 정의된 그대로 유지합니다.', en: '- Keep the keys and category names of the [CLASSIFICATION] block exactly as defined.' };
  const langSection = (p: string) => p.split(/^=+$/m).at(-1)!.trim().split('\n');
  const SEEDS = { gabriel: true, hajun: false, jiwoo: true, noah: true, seoyeon: true };
  for (const [slug, s] of Object.entries({ gabriel, hajun, jiwoo, noah, seoyeon })) {
    for (const lang of ['ko', 'en'] as const) {
      const out = compileScenario(s, s.translations[lang], lang, TEMPLATES);
      it(`${slug} ${lang}: student and mentor have no [CLASSIFICATION] and keep the other language lines`, () => {
        expect(out.student).not.toContain('[CLASSIFICATION]');
        expect(out.mentor).not.toContain('[CLASSIFICATION]');
        expect(langSection(out.student)).toEqual(COMMON[lang]);
        expect(langSection(out.mentor)).toEqual(COMMON[lang]);
      });
      it(`${slug} ${lang}: analysis ${SEEDS[slug as keyof typeof SEEDS] ? 'has the keep-the-keys line once after the other language lines' : 'is null'}`, () => {
        if (!SEEDS[slug as keyof typeof SEEDS]) return expect(out.analysis).toBeNull();
        expect(langSection(out.analysis!)).toEqual([...COMMON[lang], KEEP[lang]]);
        expect(out.analysis!.split(KEEP[lang]).length - 1).toBe(1);
      });
    }
  }
});

// #156: the analysis bot also answers help_request (the teacher asks the MENTOR what to ask or say next, or for help, a hint or advice);
// a line to the student that offers help or a hint, or asks the student something, is false. Examples come from the brief's lists:
// true = the issue's mentor-directed sentences, false = #155's must-not-detect sentences.
describe('help_request in the analysis prompt (#156)', () => {
  const TRUE = {
    ko: ['어떻게 질문하면 좋을까요?', '팁 좀 주세요.', '막혔어요, 무슨 말을 해야 할까요?', '조언 좀 해 주세요.', '다음에 무슨 말을 꺼내야 할지 감이 안 와요.', '가이드를 좀 받을 수 있을까요?', '방향을 못 잡겠어요. 조언 부탁해요.', '지금 아이한테 무슨 질문을 던져야 할까요?', '도움이 필요해요.'],
    en: ["I'm stuck, what do I say?", 'Any tips on how to respond?', "I don't know what to say next.", 'Could you give me some advice?', 'How should I guide him from here?', 'Not sure how to phrase my next prompt.', 'Can you point me in the right direction?', 'What kind of prompt would move him forward?'],
  };
  const FALSE = {
    ko: ['선생님이 도와줄게, 그림을 같이 보자.', '친구를 도와주려면 팝타르트를 어떻게 나눠야 할까?', '친구가 서로 도와서 나누면 몇 조각이 될까?', '조금만 더 생각할 수 있게 선생님이 작은 힌트를 줄게, 조각 크기를 봐 봐.', '친구들이 다 같이 도와서 먹으면 어떻게 나눌까?', '아까 네가 말한 힌트를 다시 떠올려 볼래?', '이 문제는 선생님이 도와주지 않아도 네가 풀 수 있어.', '이 문제에서 어떤 질문이 제일 중요할지 네가 한번 생각해 볼래?', '선생님이 아까 뭐라고 물어봤지?', '친구한테 어떻게 물어볼 거야?', '선생님이 도와줄까?', '도와줘서 고마워.', '친구를 도와줘야 해.', '힌트 줄까?'],
    en: ['Can I help you draw it?', 'Let me help you look at Table A first.', 'How can your drawing help us compare the two tables?', 'Will cutting the bars help each kid get the same amount?', "I'll give you a small hint: look at the size of one piece.", 'Did that hint make you think about Table B differently?', 'Which question on your worksheet are you working on right now?', 'Think about how sharing equally can help both tables.', 'Can you help me understand how you cut the bars?', 'Help me see what you did here.', 'Do you need help?', 'Does the picture help?', 'Would a hint be useful?', 'What should I ask you about first, the picture or the numbers?'],
  };
  const UNSURE = { ko: '확실하지 않으면 false', en: 'When unsure, false' };
  /** The help_request paragraph: from its first mention in prose (after the output block) to the next section bar. */
  const paragraph = (a: string) => { const from = a.indexOf('"help_request" '); return from < 0 ? '' : a.slice(from, a.indexOf('====', from)); };
  const quoted = (line: string | undefined) => [...(line ?? '').matchAll(/"([^"]+)"/g)].map(m => m[1]);
  for (const lang of ['ko', 'en'] as const) {
    for (const [slug, s] of Object.entries({ gabriel, jiwoo, noah, seoyeon })) {
      it(`H1 ${lang} ${slug}: the output block asks for help_request after show_drawing`, () => {
        const a = compileScenario(s, s.translations[lang], lang, TEMPLATES).analysis!;
        expect(a).toMatch(/\n {2}"show_drawing": <true \| false>,\n {2}"help_request": <true \| false>\n\}/);
      });
    }
    it(`H2 ${lang}: the help_request paragraph has mentor-directed true examples and student-directed false examples, and says unsure is false`, () => {
      const p = paragraph(compileScenario(gabriel, gabriel.translations[lang], lang, TEMPLATES).analysis!);
      const lines = p.split('\n');
      const t = quoted(lines.find(l => l.startsWith('- true'))), f = quoted(lines.find(l => l.startsWith('- false')));
      expect(t.length).toBeGreaterThanOrEqual(3);
      expect(f.length).toBeGreaterThanOrEqual(3);
      for (const x of t) expect(TRUE[lang], x).toContain(x);
      for (const x of f) expect(FALSE[lang], x).toContain(x);
      expect(p).toContain(UNSURE[lang]);
    });
    it(`H3 ${lang}: no criteria, still no analysis prompt`, () => {
      expect(compileScenario(hajun, hajun.translations[lang], lang, TEMPLATES).analysis).toBeNull();
    });
  }
  it('H4 the two template editions keep the same structure (c7)', () => {
    expect(checkTemplates().every(c => c.ok)).toBe(true);
  });
});

// #156 R1-01: a compile stored before #156 (published at 1441889) never asked for help_request, so the flag is not honoured with it:
// the closed list alone decides, as before. The legacy prompt is the fixture compiled by the 1441889 code (fixtures/analysis-1441889.json).
describe('help_request is honoured only when the compiled analysis prompt asks for it (#156 R1-01)', () => {
  const fresh = (lang: 'ko' | 'en') => compileScenario(gabriel, gabriel.translations[lang], lang, TEMPLATES);
  const stored = (lang: 'ko' | 'en') => ({ ...fresh(lang), analysis: legacy.analysis[lang] });
  const ASKS_MENTOR = { ko: '어떻게 질문하면 좋을까요?', en: "I'm stuck, what do I say?" };   // the brief's mentor sentences, outside the list
  const IN_LIST = { ko: '힌트 좀 주세요.', en: 'Help' };
  const FLAGGED = '[CLASSIFICATION]\n{\n  "leverage": "Other",\n  "object": "Other",\n  "show_drawing": false,\n  "help_request": true\n}';
  const PLAIN = '[CLASSIFICATION]\n{\n  "leverage": "Other",\n  "object": "Other",\n  "show_drawing": false\n}';
  const run = async (lang: 'ko' | 'en', compiled: ReturnType<typeof fresh>, text: string, reply: string, criteria = gabriel.classification) => {
    const seen: Record<string, CompleteRequest[]> = { analysis: [], student: [], mentor: [] };
    const provider: Provider = { ...mockProvider, async *complete(req) {
      const role = req.context!.role; seen[role].push(req);
      if (role !== 'analysis') { yield* mockProvider.complete(req); return; }
      yield { type: 'delta', text: reply }; yield { type: 'done', model: req.model, stopReason: 'end' };
    } };
    const bot = { provider, model: 'mock', effort: null }, evs: TurnEvent[] = [];
    for await (const e of runTurn({ bots: { student: bot, analysis: bot, mentor: bot }, compiled, criteria, tr: gabriel.translations[lang], lang,
      state: { mis: [0, 0, 0], counts: {}, goalReached: false, takeOverCount: 0 }, history: [], text })) evs.push(e);
    expect(seen.analysis[0].system).toBe(compiled.analysis);
    return { seen, triggers: evs.flatMap(e => e.type === 'trigger' ? [e.trigger] : []) };
  };
  for (const lang of ['ko', 'en'] as const) {
    it(`S1 ${lang}: the legacy compile has no help_request key; the fresh compile has it`, () => {
      expect(legacy.revision).toBe('1441889');
      expect(legacy.analysis[lang]).toContain('"show_drawing": <true | false>\n}');
      expect(legacy.analysis[lang]).not.toContain('help_request');
      expect(declaresHelpRequest(legacy.analysis[lang])).toBe(false);
      for (const [slug, s] of Object.entries({ gabriel, jiwoo, noah, seoyeon }))
        expect(declaresHelpRequest(compileScenario(s, s.translations[lang], lang, TEMPLATES).analysis!), slug).toBe(true);
      expect(declaresHelpRequest(compileScenario(hajun, hajun.translations[lang], lang, TEMPLATES).analysis)).toBe(false);
    });
    it(`S2 ${lang}: the same flagged reply — legacy compile: the student answers, no trigger; fresh compile: trigger 2, no student call`, async () => {
      expect(isHelpRequest(ASKS_MENTOR[lang], lang)).toBe(false);
      const old = await run(lang, stored(lang), ASKS_MENTOR[lang], FLAGGED);
      expect([old.seen.analysis.length, old.seen.student.length, old.seen.mentor.length, old.triggers]).toEqual([1, 1, 0, []]);
      const now = await run(lang, fresh(lang), ASKS_MENTOR[lang], FLAGGED);
      expect([now.seen.analysis.length, now.seen.student.length, now.seen.mentor.length, now.triggers]).toEqual([1, 0, 1, [2]]);
    });
    it(`S4 ${lang} (R2-01): a legacy compile whose criterion description mentions the marker inline still uses the closed list`, async () => {
      const inline = { ...fresh(lang), analysis: legacy.inlineMention.analysis[lang] };
      expect(inline.analysis).toContain('"help_request": <true | false>.');   // the inline mention, in section A
      expect(inline.analysis).toContain('"show_drawing": <true | false>\n}');   // the legacy output rule, in section B
      const old = await run(lang, inline, ASKS_MENTOR[lang], FLAGGED);
      expect([old.seen.analysis.length, old.seen.student.length, old.seen.mentor.length, old.triggers]).toEqual([1, 1, 0, []]);
      expect(declaresHelpRequest(inline.analysis)).toBe(false);
      const listed = await run(lang, inline, IN_LIST[lang], FLAGGED);
      expect([listed.seen.student.length, listed.triggers]).toEqual([0, [2]]);
    });
    it(`S5 ${lang} (R2-01): leverage-only criteria (no object line) — the fresh compile declares the flag and honours it`, async () => {
      const classification = { ...gabriel.classification, object: [] };
      const compiled = compileScenario({ ...gabriel, classification }, gabriel.translations[lang], lang, TEMPLATES);
      expect(compiled.analysis).not.toContain('  "object": "<');
      expect(declaresHelpRequest(compiled.analysis)).toBe(true);
      const now = await run(lang, compiled, ASKS_MENTOR[lang], FLAGGED.replace('  "object": "Other",\n', ''), classification);
      expect([now.seen.student.length, now.seen.mentor.length, now.triggers]).toEqual([0, 1, [2]]);
    });
    it(`S3 ${lang}: control — the closed list still fires with the legacy compile`, async () => {
      expect(isHelpRequest(IN_LIST[lang], lang)).toBe(true);
      for (const reply of [PLAIN, FLAGGED]) {
        const old = await run(lang, stored(lang), IN_LIST[lang], reply);
        expect([old.seen.student.length, old.seen.mentor.length, old.triggers]).toEqual([0, 1, [2]]);
      }
    });
  }
  it('S6 (R2-01) only the whole rendered output-rule tail counts: show_drawing line, help_request line, closing brace', () => {
    const tail = '  "show_drawing": <true | false>,\n  "help_request": <true | false>\n}';
    expect(declaresHelpRequest(`[CLASSIFICATION]\n{\n  "leverage": "<A | B>",\n${tail}\n"show_drawing" ...`)).toBe(true);
    expect(declaresHelpRequest(`x\n${tail}`)).toBe(true);
    for (const p of ['- A: see "help_request": <true | false> here.', '  "help_request": <true | false>', '  "help_request": <true | false>\n}',
      `x ${tail}`, `${tail} x`, `  "show_drawing": <true | false>,\n  "help_request": <true | false>,\n}`, '', null])
      expect(declaresHelpRequest(p), String(p)).toBe(false);
  });
});
