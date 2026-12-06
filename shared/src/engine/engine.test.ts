// #68: 아하 턴(마지막 오개념 2회차로 모두 교정) 지시는 aha 한 줄. aha 가 비면 마지막 c 로 대신한다. 남은 오개념이 있으면 교정 지시 그대로.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { isEndSession, isGreetingOnly, isHelpRequest, judgeTurn, mockProvider, mockText, runtimeBlock, runTurn, type Bots, type Lang, type SessionState, type Translation } from './index.ts';

const st = (mis: number[]): SessionState => ({ mis, counts: {}, goalReached: false, takeOverCount: 0 });
/** 마지막 오개념(m[2])만 1회차인 상태에서 그 키워드가 맞는 발화. */
const lastQ = { ko: '모두 몇 조각인지 세어 볼래?', en: 'Can you count the pieces?' } as const;

describe('judgeTurn aha directive (#68)', () => {
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang}: the goal turn directive is the aha line alone, trigger 3, goalReached`, () => {
      const tr = gabriel.translations[lang];
      const j = judgeTurn(lastQ[lang], lang, null, tr, st([2, 2, 1]));
      expect(j).toEqual({ kind: 'turn', directive: { kind: 'aha', text: tr.aha }, trigger: 3, state: { ...st([2, 2, 2]), goalReached: true } });
    });
  }
  it('empty or whitespace aha falls back to the last corrected misconception c', () => {
    const tr = gabriel.translations.ko;
    for (const aha of ['', '  \n ']) {
      const j = judgeTurn(lastQ.ko, 'ko', null, { ...tr, aha }, st([2, 2, 1]));
      expect(j.kind === 'turn' && j.directive).toEqual({ kind: 'aha', text: tr.misconceptions[2].c });
      expect(j.kind === 'turn' && j.trigger).toBe(3);
    }
  });
  it('a second correction with misconceptions left is still the plain correction, no trigger', () => {
    const tr = gabriel.translations.ko;
    const j = judgeTurn('한 사람이 받는 게 전부 얼마야?', 'ko', null, tr, st([1, 0, 0]));
    expect(j).toEqual({ kind: 'turn', directive: { kind: 'correction', text: tr.misconceptions[0].c }, trigger: null, state: st([2, 0, 0]) });
  });
  it('runtimeBlock on the goal turn quotes the aha line on one line, with no newline inside the quotes', () => {
    for (const lang of ['ko', 'en'] as const) {
      const tr = gabriel.translations[lang];
      const j = judgeTurn(lastQ[lang], lang, null, tr, st([2, 2, 1]));
      if (j.kind !== 'turn') throw new Error('expected a turn');
      const block = runtimeBlock(j.state, j.directive, lang);
      expect(block).not.toMatch(/"[^"]*\n[^"]*"/);
      expect(block.split('\n').some(l => l.endsWith(`"${tr.aha}"`))).toBe(true);
    }
  });
});

// #100: 인사만 있는 턴(교정 키워드 없음)은 greet 지시. 런타임 블록이 "인사·자기소개만, 답·풀이·결론 금지" 고정 문구를 렌더링한다.
describe('judgeTurn greet directive (#100)', () => {
  const greet = { kind: 'greet', text: '' } as const;
  const hi = { ko: '안녕!', en: 'Hi!' } as const;
  const fresh = (): SessionState => ({ mis: [0, 0, 0], counts: { Other: 2 }, goalReached: false, takeOverCount: 1 });
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang}: a greeting-only turn gets the greet directive, no trigger, state unchanged`, () => {
      const j = judgeTurn(hi[lang], lang, null, gabriel.translations[lang], fresh());
      expect(j).toEqual({ kind: 'turn', directive: greet, trigger: null, state: fresh() });
    });
  }
  it('counts still go up by the classification on a greet turn', () => {
    const j = judgeTurn('안녕!', 'ko', { leverage: 'Other', object: 'Other' }, gabriel.translations.ko, fresh());
    expect(j).toEqual({ kind: 'turn', directive: greet, trigger: null, state: { ...fresh(), counts: { Other: 3 } } });
  });
  it('greeting + a misconception keyword: the keyword directive wins (hesitation)', () => {
    const tr = hajun.translations.ko;
    const j = judgeTurn('안녕! 피자를 몇 조각으로 나눴어?', 'ko', null, tr, fresh());
    expect(j.kind === 'turn' && j.directive).toEqual({ kind: 'hesitation', text: tr.misconceptions[0].h });
  });
  it('greeting + problem vocabulary without a keyword: no directive (as before)', () => {
    expect(isGreetingOnly('안녕, 피자 문제 어떻게 풀었어?', 'ko', '가브리엘')).toBe(false);
    const j = judgeTurn('안녕, 피자 문제 어떻게 풀었어?', 'ko', null, gabriel.translations.ko, fresh());
    expect(j.kind === 'turn' && j.directive).toBeNull();
    expect(isGreetingOnly('Hi! How did you solve the pizza problem?', 'en', 'Gabriel')).toBe(false);
  });
  it('greeting + another question with no keyword or problem word: no directive', () => {
    for (const [text, lang] of [['안녕! 누가 더 많이 먹었어?', 'ko'], ['Hi! Who ate more?', 'en']] as const) {
      const tr = hajun.translations[lang], st0: SessionState = { mis: tr.misconceptions.map(() => 0), counts: {}, goalReached: false, takeOverCount: 0 };
      expect(isGreetingOnly(text, lang, tr.name)).toBe(false);
      expect(judgeTurn(text, lang, null, tr, st0)).toEqual({ kind: 'turn', directive: null, trigger: null, state: st0 });
    }
  });
  it('every clause is greeting or small talk: greeting-only', () => {
    expect(isGreetingOnly('안녕, 이름이 뭐야?', 'ko', '하준')).toBe(true);
    expect(isGreetingOnly("Hi, what's your name?", 'en', 'Hajun')).toBe(true);
    expect(isGreetingOnly(' ! , ', 'ko', '하준')).toBe(false);
  });
  it('a teacher self-introduction stays greeting-only; broad words do not', () => {
    expect(isGreetingOnly('안녕하세요, 선생님이에요.', 'ko', '하준')).toBe(true);
    expect(judgeTurn('안녕하세요, 선생님이에요.', 'ko', null, hajun.translations.ko, fresh())).toEqual({ kind: 'turn', directive: greet, trigger: null, state: fresh() });
    expect(isGreetingOnly('Hello Noah, I am your teacher.', 'en', 'Noah')).toBe(true);
    expect(isGreetingOnly('안녕! 나는 선생님이야, 누가 더 많이 먹었어?', 'ko', '하준')).toBe(false);
    expect(isGreetingOnly("Hi, I'm curious who ate more", 'en', 'Hajun')).toBe(false);
  });
  it('after the goal is reached a greeting gets no directive', () => {
    const done = { ...fresh(), mis: [2, 2, 2], goalReached: true };
    const j = judgeTurn('안녕!', 'ko', null, gabriel.translations.ko, done);
    expect(j).toEqual({ kind: 'turn', directive: null, trigger: null, state: done });
  });
  it('runtimeBlock renders the fixed greet line, not the none line or an empty quote', () => {
    const ko = runtimeBlock(fresh(), greet, 'ko'), en = runtimeBlock(fresh(), greet, 'en');
    expect(ko).toContain('이번 턴 지시: 인사·자기소개만 하십시오. 수학 문제의 답·풀이·결론(누가 더 많이 먹었는지 같은 비교 결과 포함)은 한 마디도 꺼내지 마십시오. 풀이는 사용자가 물을 때 처음 말합니다.');
    expect(en).toContain("This turn: greet back and introduce yourself briefly, nothing else. Do not mention the problem's answer, solution, or conclusion (including any comparison result). You first talk about your solution only when the user asks.");
    expect(ko).not.toContain('이번 턴 지시: 없음');
    expect(en).not.toContain('This turn: none');
    for (const b of [ko, en]) expect(b).not.toContain('""');
  });
  const seeds = { gabriel, hajun, jiwoo, noah, seoyeon };
  for (const [name, s] of Object.entries(seeds)) for (const lang of ['ko', 'en'] as const) {
    it(`${name} · ${lang}: the first greeting gets the greet directive`, () => {
      const tr = s.translations[lang], st0: SessionState = { mis: tr.misconceptions.map(() => 0), counts: {}, goalReached: false, takeOverCount: 0 };
      const j = judgeTurn(hi[lang], lang, null, tr, st0);
      expect(j).toEqual({ kind: 'turn', directive: greet, trigger: null, state: st0 });
    });
  }
});

// #100 rev 3: 사교 구절(인사·호칭·안부·교사 소개·정해진 잡담 질문)과 구분자만으로 끝까지 소비될 때만 인사 턴.
// 판정 경로(judgeTurn → greet/null)와 MOCK 경로(runTurn + mockProvider → 인사 대사인지)를 같은 표로 확인한다.
describe('greeting-only scanner (#100)', () => {
  const seeds = { gabriel, hajun, jiwoo, noah, seoyeon };
  type Seed = keyof typeof seeds;
  const mock = { provider: mockProvider, model: 'mock', effort: null };
  const bots: Bots = { student: mock, analysis: mock, mentor: mock };
  // analysis 가 비어 있으면 runTurn 이 분석을 건너뛴다(pipeline.ts). 기준이 있는 시드에서 MOCK 분류가 실제로 돌게 채운다.
  const compiled = { student: '', analysis: '<analysis system>', mentor: '' };
  const tr = (seed: Seed, lang: Lang) => seeds[seed].translations[lang] as Translation;
  const st0 = (t: Translation): SessionState => ({ mis: t.misconceptions.map(() => 0), counts: {}, goalReached: false, takeOverCount: 0 });
  /** MOCK 학생의 인사 대사: greet 지시를 받았을 때 고르는 대사. */
  const greetReply = (seed: Seed, lang: Lang, text: string) => { const t = tr(seed, lang);
    return mockText({ system: '', messages: [], model: 'mock', context: { role: 'student', lang, teacherText: text, leverage: null, directive: { kind: 'greet', text: '' }, goalReached: false, lines: { greet: t.greet, chars: t.chars, elicit: t.elicit, name: t.name } } }); };
  async function mockTurn(seed: Seed, lang: Lang, text: string) {
    const t = tr(seed, lang), c = seeds[seed].classification, criteria = c.leverage.length ? c : null;
    let reply: string | undefined, leverage: string | null | undefined;
    for await (const ev of runTurn({ bots, compiled, criteria, tr: t, lang, state: st0(t), history: [{ speaker: 'student', text: t.greet }], text })) {
      if (ev.type === 'student' && ev.final) reply = ev.text;
      if (ev.type === 'classification') leverage = ev.cls?.leverage ?? null;
    }
    return { reply, leverage };
  }
  async function check(seed: Seed, lang: Lang, text: string, expected: boolean) {
    const t = tr(seed, lang);
    expect(isGreetingOnly(text, lang, t.name), `${seed} ${lang} ${text}`).toBe(expected);
    const j = judgeTurn(text, lang, null, t, st0(t));
    const directive = j.kind === 'turn' ? j.directive : undefined;
    if (expected) expect(directive, text).toEqual({ kind: 'greet', text: '' }); else expect(directive?.kind, text).not.toBe('greet');
    const m = await mockTurn(seed, lang, text);
    if (expected) expect(m.reply, text).toBe(greetReply(seed, lang, text)); else expect(m.reply, text).not.toBe(greetReply(seed, lang, text));
    if (seeds[seed].classification.leverage.length) expect(m.leverage, `${text}: analysis ran`).toEqual(expect.any(String)); else expect(m.leverage, text).toBeNull();
    if (expected && m.leverage !== null) expect(m.leverage, text).toBe('Other');
    return directive;
  }

  // 리뷰어 표(RB.report.md): 시드마다 내용 질문 앞에 "안녕 "/"안녕! ", "Hi "/"Hi! " 를 붙여도 greet 가 아니다.
  const content: Record<Seed, [string, string]> = {
    gabriel: ['얼마씩 받아?', 'How much per person?'], hajun: ['누가 더 많이 먹었어?', 'Who ate more?'],
    jiwoo: ['어느 쪽이 더 많아?', 'Was it more or less?'], noah: ['어느 식탁이 더 많이 받아?', 'Which table gets more?'],
    seoyeon: ['어느 쪽이 더 길어?', 'Which is longer?'],
  };
  for (const seed of Object.keys(content) as Seed[]) for (const [lang, prefixes, q] of [['ko', ['안녕 ', '안녕! '], content[seed][0]], ['en', ['Hi ', 'Hi! '], content[seed][1]]] as const)
    for (const p of prefixes) it(`${seed} · ${lang}: ${JSON.stringify(p + q)} is not greeting-only`, () => check(seed, lang, p + q, false));

  // 조언자 표(A100.report.md): 표시한 학생이 아니면 하준.
  const rows: [boolean, string, string, Seed?][] = [
    [true, '안녕!', 'Hi!'],
    [true, '안녕, 하준아!', 'Hi, Hajun!'],
    [true, '안녕! 오늘 기분은 어때?', 'Hi! How are you?'],
    [true, '안녕하세요, 노아야! 선생님이에요.', 'Hello Noah, I am your teacher.', 'noah'],
    [true, '노아야, 잘 지냈어?', 'Noah, how are you?', 'noah'],
    [true, '안녕, 이름이 뭐야?', "Hi, what's your name?"],
    [true, '몇 학년이야?', 'What grade are you in?'],
    [true, '취미가 뭐야?', "What's your hobby?"],
    [false, '안녕, 하준아! 누가 두 번째야?', 'Hi, Hajun! Who came second?'],
    [false, '안녕! 오늘 기분은 어때? 왜 그렇게 나눴어?', 'Hi! How are you? Why split it that way?'],
    [false, '안녕, 선생님이에요 몇 개 남았어?', 'Hi, my name is Kim how many are left?'],
    [false, '안녕 3+2?', 'Hi 3+2?'],
    [false, '안녕, 노아야!', 'Hi, Noah!'],
    [false, '…?!', '…?!'],
  ];
  for (const [expected, ko, en, seed = 'hajun'] of rows) for (const [lang, text] of [['ko', ko], ['en', en]] as const)
    it(`${seed} · ${lang}: ${JSON.stringify(text)} → ${expected}`, async () => {
      const d = await check(seed, lang, text, expected);
      if (!expected) expect(d).toBeNull();
    });

  it('an empty name skips the vocative pattern', () => {
    expect(isGreetingOnly('안녕!', 'ko', '')).toBe(true);
    expect(isGreetingOnly('안녕, 아!', 'ko', '')).toBe(false);
    expect(isGreetingOnly('Hi, !', 'en', '')).toBe(true);
  });
  // 리뷰(4fca881): 구절 안의 공백이 둘 이상이거나 탭·줄바꿈이면 구절이 깨졌다. 공백 묶음은 한 칸으로 본다.
  // 노아는 분류 기준이 있어 MOCK 분류(Other)까지 확인한다.
  const spaced: [boolean, string, string][] = [
    [true, '안녕! 오늘 기분은  어때?', 'Hi! How are  you?'],
    [true, '안녕!\t오늘 기분은\n어때?', 'Hi!\tHow are\nyou?'],
    [false, '안녕!  누가 더  많이 먹었어?', 'Hi!  Who ate  more?'],
  ];
  for (const seed of ['hajun', 'noah'] as const) for (const [expected, ko, en] of spaced) for (const [lang, text] of [['ko', ko], ['en', en]] as const)
    it(`${seed} · ${lang}: ${JSON.stringify(text)} → ${expected} (whitespace runs)`, async () => {
      const d = await check(seed, lang, text, expected);
      if (!expected) expect(d).toBeNull();
    });
  it('the name is normalized like the input (case, curly apostrophe, whitespace)', () => {
    expect(isGreetingOnly('Hi, D’Angelo!', 'en', 'D’Angelo')).toBe(true);
    expect(isGreetingOnly("hi, d'angelo!", 'en', 'D’Angelo')).toBe(true);
    expect(isGreetingOnly('Hi, Mary  Jane!', 'en', 'Mary Jane')).toBe(true);
    expect(isGreetingOnly('안녕, 하  준아!', 'ko', '하 준')).toBe(true);
    const t = { ...hajun.translations.en, name: 'D’Angelo' };
    expect(judgeTurn('Hi, D’Angelo!', 'en', null, t, { mis: t.misconceptions.map(() => 0), counts: {}, goalReached: false, takeOverCount: 0 })).toMatchObject({ directive: { kind: 'greet', text: '' } });
  });
  it('"my name is" has no wildcard after it', () => {
    expect(isGreetingOnly('Hi, my name is Kim.', 'en', 'Hajun')).toBe(false);
  });
});

// #118: a request to see the drawing adds one line after the turn directive; without it the block is unchanged.
describe('runtimeBlock drawing line (#118)', () => {
  const s0 = st([1, 0, 0]), dir = { kind: 'correction', text: 'c' } as const;
  for (const [lang, head] of [['ko', '그림: '], ['en', 'Drawing: ']] as const) {
    it(`${lang}: true appends one drawing line; false or omitted is the block as before`, () => {
      const plain = runtimeBlock(s0, dir, lang), withLine = runtimeBlock(s0, dir, lang, true);
      expect(runtimeBlock(s0, dir, lang, false)).toBe(plain);
      expect(withLine.startsWith(plain)).toBe(true);
      expect(withLine.slice(plain.length)).toMatch(new RegExp(`^${head}[^\\n]+\\n$`));
    });
  }
});

describe('isEndSession (#158): the one end-of-session rule', () => {
  it('END SESSION exactly, any case, surrounding whitespace ignored', () => {
    for (const t of ['END SESSION', 'end session', 'End Session', '  END SESSION  ', '\tend session\n']) expect(isEndSession(t), JSON.stringify(t)).toBe(true);
  });
  it('anything else is not the end command', () => {
    for (const t of ['END SESSION please', 'ENDSESSION', 'END  SESSION', 'end', '', 'please END SESSION']) expect(isEndSession(t), JSON.stringify(t)).toBe(false);
  });
  it('judgeTurn ends exactly when isEndSession is true', () => {
    for (const t of ['END SESSION', '  end session ', 'END SESSION please']) expect(judgeTurn(t, 'ko', null, gabriel.translations.ko, st([0, 0, 0])).kind === 'end').toBe(isEndSession(t));
  });
});

// #159: a misconception whose correction keyword is unusable (matches '' or ' ', or is blank) is treated like one with no keyword.
describe('judgeTurn with an unusable correction keyword (#159)', () => {
  const base = seoyeon.translations.ko as Translation;
  const tr: Translation = { ...base, misconceptions: base.misconceptions.map((m, i) => i ? m : { ...m, kw: '조각|' }) };
  const fresh = (): SessionState => ({ mis: [0, 0, 0], counts: {}, goalReached: false, takeOverCount: 0 });
  it('a greeting-only turn gets the greet directive and no misconception counter rises', () => {
    expect(judgeTurn('안녕', 'ko', null, tr, fresh())).toEqual({ kind: 'turn', directive: { kind: 'greet', text: '' }, trigger: null, state: fresh() });
  });
  it('an ordinary sentence raises no counter and gets no directive', () => {
    expect(judgeTurn('오늘 날씨 좋다', 'ko', null, tr, fresh())).toEqual({ kind: 'turn', directive: null, trigger: null, state: fresh() });
  });
  it('another misconception with a usable keyword still progresses on a matching question', () => {
    const q = '0.7이랑 0.70은 같을까?';
    const j1 = judgeTurn(q, 'ko', null, tr, fresh());
    expect(j1).toEqual({ kind: 'turn', directive: { kind: 'hesitation', text: tr.misconceptions[1].h }, trigger: null, state: { ...fresh(), mis: [0, 1, 0] } });
    if (j1.kind !== 'turn') throw new Error('expected a turn');
    expect(judgeTurn(q, 'ko', null, tr, j1.state)).toEqual({ kind: 'turn', directive: { kind: 'correction', text: tr.misconceptions[1].c }, trigger: null, state: { ...fresh(), mis: [0, 2, 0] } });
  });
});

// #155: help = the teacher asks the mentor for a prompt, help or a hint (a closed list of request forms), not "a help word anywhere".
// The sentences are the brief's acceptance lists, verbatim.
const HELP_YES = {
  ko: ['도와줘', '힌트 좀 줘', '힌트 좀 줄래?', '힌트 좀 줄래? 그림으로 보여 줘', '힌트 좀 주세요.', '하준이에게 어떻게 물어보면 좋을까요?', '도와주세요. 가브리엘에게 어떤 방향으로 질문하면 좋을까요?', '힌트 좀 주실 수 있나요?', '가브리엘에게 어떻게 물어봐야 할까요?', '이 상황에서 어떤 질문을 하면 좋을까요?', '지금 뭐라고 물어봐야 할지 모르겠어요.', '질문 추천 부탁드려요.'],
  en: ['Help', 'help', 'Help!', 'Could you help me with my next step?', 'Can I get a hint on how to guide Noah?', 'What should I ask Noah right now?', 'Which question would work best here?', 'Could you suggest a question I can try?'],
} as const;
const HELP_NO = {
  ko: ['선생님이 도와줄게, 그림을 같이 보자.', '친구를 도와주려면 팝타르트를 어떻게 나눠야 할까?', '친구가 서로 도와서 나누면 몇 조각이 될까?', '조금만 더 생각할 수 있게 선생님이 작은 힌트를 줄게, 조각 크기를 봐 봐.', '친구들이 다 같이 도와서 먹으면 어떻게 나눌까?', '아까 네가 말한 힌트를 다시 떠올려 볼래?', '이 문제는 선생님이 도와주지 않아도 네가 풀 수 있어.', '이 문제에서 어떤 질문이 제일 중요할지 네가 한번 생각해 볼래?', '선생님이 아까 뭐라고 물어봤지?', '친구한테 어떻게 물어볼 거야?', '선생님이 도와줄까?', '도와줘서 고마워.', '친구를 도와줘야 해.', '힌트 줄까?'],
  en: ['Can I help you draw it?', 'Let me help you look at Table A first.', 'How can your drawing help us compare the two tables?', 'Will cutting the bars help each kid get the same amount?', "I'll give you a small hint: look at the size of one piece.", 'Did that hint make you think about Table B differently?', 'Which question on your worksheet are you working on right now?', 'Think about how sharing equally can help both tables.', 'Can you help me understand how you cut the bars?', 'Help me see what you did here.', 'Do you need help?', 'Does the picture help?', 'Would a hint be useful?', 'What should I ask you about first, the picture or the numbers?'],
} as const;

describe('help request = a request form addressed to the mentor (#155)', () => {
  for (const lang of ['ko', 'en'] as const) {
    it.each(HELP_YES[lang])(`${lang} must detect: %s`, text => {
      expect(isHelpRequest(text, lang)).toBe(true);
      expect(judgeTurn(text, lang, null, gabriel.translations[lang], st([0, 0, 0])).kind).toBe('help');
    });
    it.each(HELP_NO[lang])(`${lang} must not detect: %s`, text => {
      expect(isHelpRequest(text, lang)).toBe(false);
      expect(judgeTurn(text, lang, null, gabriel.translations[lang], st([0, 0, 0])).kind).toBe('turn');
    });
  }
  it('input is normalised like the greeting scanner: whitespace runs, en case and curly apostrophe', () => {
    expect(isHelpRequest('  HELP!  ', 'en')).toBe(true);
    expect(isHelpRequest('What  should I\tASK Noah?', 'en')).toBe(true);
    expect(isHelpRequest('Could you\nhelp me with my next step?', 'en')).toBe(true);
    expect(isHelpRequest('I’ll give you a small hint.', 'en')).toBe(false);
    expect(isHelpRequest('힌트   좀\n줘', 'ko')).toBe(true);
    expect(isHelpRequest('가브리엘에게 어떻게  물어봐야 할까요?', 'ko')).toBe(true);
  });
  it('a help request still wins over Taking Over and keeps counting the classification', () => {
    expect(judgeTurn('Help', 'en', { leverage: 'Taking Over', object: null }, gabriel.translations.en, st([0, 0, 0])))
      .toEqual({ kind: 'help', state: { ...st([0, 0, 0]), counts: { 'Taking Over': 1 } } });
  });
  it('a sentence addressed to the student with Taking Over gets trigger 1, not help', () => {
    const j = judgeTurn('Can I help you draw it?', 'en', { leverage: 'Taking Over', object: null }, gabriel.translations.en, st([0, 0, 0]));
    expect(j).toMatchObject({ kind: 'turn', trigger: 1, directive: { kind: 'confused', text: gabriel.translations.en.confused[0] } });
  });
});

// #155 review R1: a bare Help is a sentence of its own anywhere in the turn; every form ends in a complete request, not an open stem or a cut word.
describe('help request forms are complete and bounded (#155 review R1)', () => {
  const yes = (text: string, lang: Lang) => {
    expect(isHelpRequest(text, lang), text).toBe(true);
    expect(judgeTurn(text, lang, null, gabriel.translations[lang], st([0, 0, 0])).kind, text).toBe('help');
  };
  const no = (text: string, lang: Lang) => {
    expect(isHelpRequest(text, lang), text).toBe(false);
    expect(judgeTurn(text, lang, null, gabriel.translations[lang], st([0, 0, 0])).kind, text).toBe('turn');
  };
  it('R1-01 a bare Help sentence at the start or end of a longer turn is help', () => {
    for (const t of ["Help! I'm stuck.", 'I tried that. Help!', 'I tried that. Help please.', 'Help please! What now?', 'Help. I have no idea what to ask.']) yes(t, 'en');
  });
  it('R1-01 help as a word inside a sentence is still not a bare Help', () => {
    for (const t of ['Do you need help?', 'Does the picture help?', 'Help me see what you did here.', 'Can I help you draw it?', 'I tried that. Help me see your drawing.', 'Okay. Helpful drawing!']) no(t, 'en');
  });
  it('R1-02 suggest a question ends at a word boundary', () => {
    no('Did your group suggest a questionnaire or an interview?', 'en');
    no('Did your group suggest  a questionnaire or an interview?', 'en');
    yes('Could you suggest a question I can try?', 'en');
  });
  it('R1-02 ko honorific forms end in a complete request, not an open stem', () => {
    no('다른 선생님도 너를 도와주실 거야.', 'ko');
    no('친구가 힌트를 주시면 고맙다고 말해 봐.', 'ko');
    for (const t of ['힌트 좀 주실 수 있나요?', '도와주실 수 있나요?', '도와주시겠어요?', '힌트 좀 주시겠어요?', '도와주세요.']) yes(t, 'ko');
  });
  it('R1-02 the other alternatives also end in a complete request', () => {
    for (const t of ['친구한테 어떻게 물어보면 대답해 줄까?', '친구가 어떤 질문을 하면 대답할 거야?', '네가 질문 추천해 볼래?', '친구한테 힌트 부탁하면 돼.']) no(t, 'ko');
    for (const t of ['어떻게 물어봐야 해요?', '어떤 질문을 던져야 할까요?', '질문 추천해 주세요.', '힌트 부탁드려요.']) yes(t, 'ko');
    for (const t of ['Can you help me check your answer?']) no(t, 'en');
    for (const t of ['Can you help me?', 'Help me out.', 'Could you help me with my next step?']) yes(t, 'en');
  });
  it('R1-03 the "you" exclusion after what should I ask is a whole word', () => {
    yes('What should I ask your student Noah right now?', 'en');
    no('What should I ask you about first, the picture or the numbers?', 'en');
  });
  it('R1-04 a curly apostrophe is folded: I’d like a hint is help', () => {
    yes('I’d like a hint.', 'en');
  });
});

// #155 verifier F1/F2: the bare request sentence also takes "help, please" and "please help" and may end in emoji; ko hint takes a particle + 좀 and emoji after a complete ending.
describe('bare request sentences with please, commas and emoji (#155 verifier F2)', () => {
  const kind = (text: string, lang: Lang) => judgeTurn(text, lang, null, gabriel.translations[lang], st([0, 0, 0])).kind;
  it('en help, please / please help / emoji after Help are help', () => {
    for (const t of ['Help, please!', 'Please help!', 'Please help', 'Help 🙏', 'Help!🙏', "Help! I don't know what to say next.", 'I tried that. Please help.']) {
      expect(isHelpRequest(t, 'en'), t).toBe(true);
      expect(kind(t, 'en'), t).toBe('help');
    }
  });
  it('en help inside a sentence stays an ordinary turn', () => {
    for (const t of ['Do you need help?', 'Does the picture help?', 'Help me see what you did here.', 'Can I help you draw it?', 'Please help your friend.', 'Please help me see your drawing.']) {
      expect(isHelpRequest(t, 'en'), t).toBe(false);
      expect(kind(t, 'en'), t).toBe('turn');
    }
  });
  it('ko hint with a particle and 좀, and emoji right after a complete ending, are help', () => {
    for (const t of ['힌트를 좀 주세요.', '힌트을 좀 주세요.', '도와줘🙏', '힌트 좀 줘🙏', '도와주세요🙏']) {
      expect(isHelpRequest(t, 'ko'), t).toBe(true);
      expect(kind(t, 'ko'), t).toBe('help');
    }
  });
  it('ko lines to the student with the same words stay ordinary', () => {
    for (const t of ['힌트를 좀 줄까?', '도와줘서 고마워🙏', '친구가 힌트를 좀 주시면 고맙다고 말해 봐.']) {
      expect(isHelpRequest(t, 'ko'), t).toBe(false);
      expect(kind(t, 'ko'), t).toBe('turn');
    }
  });
});

// #155 review R2: an emoji ends a bare Help only when the emoji run is followed by the turn end or .!?…; every ko form ends in a complete request + boundary.
describe('emoji runs and ko subordinate fragments (#155 review R2)', () => {
  const kind = (text: string, lang: Lang) => judgeTurn(text, lang, null, gabriel.translations[lang], st([0, 0, 0])).kind;
  const yes = (t: string, lang: Lang) => { expect(isHelpRequest(t, lang), t).toBe(true); expect(kind(t, lang), t).toBe('help'); };
  const no = (t: string, lang: Lang) => { expect(isHelpRequest(t, lang), t).toBe(false); expect(kind(t, lang), t).toBe('turn'); };
  it('R2-01 an emoji run after a bare Help ends the request only at the turn end or a sentence boundary', () => {
    for (const t of ['Please help 🙏', 'Help!🙏', 'Help 🙏', 'Help, please!', 'Please help 👍🏽', 'Help 👩‍🏫', 'Help 🙏 🙏', 'Help 🙏. I am stuck.', 'Help 🙏! What now?']) yes(t, 'en');
    for (const t of ['Please help 🙏 your friend draw the bars.', 'Please help🙏your friend draw the bars.', 'Help 🙏 me see your drawing.']) no(t, 'en');
  });
  it('R2-02 ko question forms that are subordinate or conditional fragments are not help', () => {
    for (const t of ['네가 친구한테 뭐라고 물어볼지 모르겠으면, 먼저 그림을 보여 줘.', '어떤 질문을 하면 좋을지 네가 한번 생각해 봐.', '어떻게 물어봐야 할지 친구랑 이야기해 봐.', '도와주세요라고 말하면 돼.', '힌트 부탁드려요라고 써 볼래?']) no(t, 'ko');
    for (const t of ['지금 뭐라고 물어봐야 할지 모르겠어요.', '뭐라고 물어볼지 모르겠어.', '어떤 질문을 하면 좋을지 모르겠어요.', '어떻게 물어보면 좋을까요? 지금 막혔어요.', '힌트 좀 주세요, 어떻게 이어가야 할지 모르겠어요.', '도와주시겠어요? 애가 안 넘어가요.']) yes(t, 'ko');
  });
});

// #156: judgeTurn takes the analysis help_request flag as a trailing argument. Help = closed list OR flag; the flag never turns a list
// sentence into an ordinary turn. Everything after a help judgement is as before (counts still rise, no Taking Over count).
describe('judgeTurn with the analysis help flag (#156)', () => {
  const tr = { ko: gabriel.translations.ko, en: gabriel.translations.en };
  const OUTSIDE = { ko: '어떻게 질문하면 좋을까요?', en: "I'm stuck, what do I say?" } as const;   // the issue table: not in the closed list
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang} a sentence outside the closed list is help when the flag is true, and an ordinary turn without it`, () => {
      expect(isHelpRequest(OUTSIDE[lang], lang)).toBe(false);
      expect(judgeTurn(OUTSIDE[lang], lang, { leverage: 'Other', object: 'Other' }, tr[lang], st([0, 0, 0]), true))
        .toEqual({ kind: 'help', state: { ...st([0, 0, 0]), counts: { Other: 1 } } });
      expect(judgeTurn(OUTSIDE[lang], lang, { leverage: 'Other', object: 'Other' }, tr[lang], st([0, 0, 0]), false).kind).toBe('turn');
      expect(judgeTurn(OUTSIDE[lang], lang, { leverage: 'Other', object: 'Other' }, tr[lang], st([0, 0, 0])).kind).toBe('turn');
    });
    it.each(HELP_YES[lang])(`${lang} the flag false never overrides the closed list: %s`, text => {
      expect(judgeTurn(text, lang, { leverage: 'Eliciting', object: 'Other' }, tr[lang], st([0, 0, 0]), false).kind).toBe('help');
    });
    it(`${lang} the flag decides alone for the student-directed sentences (#155 must-not list): false → turn, true → help`, () => {
      for (const text of HELP_NO[lang]) {
        expect(judgeTurn(text, lang, { leverage: 'Eliciting', object: 'Other' }, tr[lang], st([0, 0, 0]), false).kind, text).toBe('turn');
        expect(judgeTurn(text, lang, { leverage: 'Eliciting', object: 'Other' }, tr[lang], st([0, 0, 0]), true).kind, text).toBe('help');
      }
    });
  }
  it('flag + Taking Over: help, the leverage is counted, the Taking Over count does not rise', () => {
    expect(judgeTurn(OUTSIDE.en, 'en', { leverage: 'Taking Over', object: null }, tr.en, st([0, 0, 0]), true))
      .toEqual({ kind: 'help', state: { ...st([0, 0, 0]), counts: { 'Taking Over': 1 } } });
  });
  it('flag + a correction keyword: help, the misconception counter does not rise', () => {
    expect(judgeTurn('한 친구가 받는 걸 모두 합치면 얼마야?', 'ko', null, tr.ko, st([0, 0, 0]), true)).toEqual({ kind: 'help', state: st([0, 0, 0]) });
  });
  it('flag after the goal: help, as a closed-list sentence is', () => {
    const done: SessionState = { mis: [2, 2, 2], counts: {}, goalReached: true, takeOverCount: 0 };
    expect(judgeTurn(OUTSIDE.ko, 'ko', null, tr.ko, done, true)).toEqual({ kind: 'help', state: done });
  });
  it('END SESSION still ends the session with the flag true', () => {
    expect(judgeTurn('END SESSION', 'en', null, tr.en, st([0, 0, 0]), true)).toEqual({ kind: 'end' });
  });
  it('does not change the input state', () => {
    const prev = st([1, 0, 0]);
    judgeTurn(OUTSIDE.ko, 'ko', { leverage: 'Taking Over', object: 'Other' }, tr.ko, prev, true);
    expect(prev).toEqual(st([1, 0, 0]));
  });
});
