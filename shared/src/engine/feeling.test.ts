// #131: the feeling beside a student utterance, first match wins: goal 🤩, Taking Over 😕, greeting-only none, praise 😄,
// help or Eliciting/Extending 🤔, anything else 😐.
import { describe, expect, it } from 'vitest';
import { LEVERAGE, TRIGGER } from '../leverage.ts';
import { feelingFor, type FeelingInput } from './feeling.ts';

const ko = (text: string, o: Partial<FeelingInput> = {}): FeelingInput => ({ text, leverage: null, trigger: null, lang: 'ko', name: '지우', ...o });
const en = (text: string, o: Partial<FeelingInput> = {}): FeelingInput => ({ text, leverage: null, trigger: null, lang: 'en', name: 'Jiwoo', ...o });

describe('feelingFor (#131)', () => {
  const cases: [string, FeelingInput, ReturnType<typeof feelingFor>][] = [
    ['goal reached → 🤩', ko('그럼 다시 세어 볼래?', { leverage: LEVERAGE.eliciting, trigger: TRIGGER.goal }), '🤩'],
    ['goal reached wins over praise → 🤩', en('Great, count them again?', { leverage: LEVERAGE.eliciting, trigger: TRIGGER.goal }), '🤩'],
    ['Taking Over → 😕', ko('답은 5/8이야.', { leverage: LEVERAGE.takingOver, trigger: TRIGGER.takingOver }), '😕'],
    ['praise with Taking Over → 😕', en('Great job, the answer is 5/8.', { leverage: LEVERAGE.takingOver, trigger: TRIGGER.takingOver }), '😕'],
    ['ko praise → 😄', ko('잘했어! 어떻게 생각했어?', { leverage: LEVERAGE.eliciting }), '😄'],
    ['ko praise 좋아 → 😄', ko('좋아, 계속 말해 봐.', { leverage: 'Other' }), '😄'],
    ['ko praise 훌륭해 → 😄', ko('훌륭해요.'), '😄'],
    ['en praise → 😄', en('Good job! Why do you think so?', { leverage: LEVERAGE.eliciting }), '😄'],
    ['en praise nice → 😄', en('Nice. Tell me more.', { leverage: LEVERAGE.extending }), '😄'],
    ['en praise is word-bounded: "greater" is not praise → 🤔', en('Is 3/4 greater than 2/3?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['help request → 🤔', ko('힌트 좀 줘', { trigger: TRIGGER.help }), '🤔'],
    ['Eliciting → 🤔', ko('어떻게 풀었는지 말해 줄래?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['Extending → 🤔', en('What if there were 3 friends?', { leverage: LEVERAGE.extending }), '🤔'],
    ['other leverage → 😐', ko('이 문제는 분수 문제야.', { leverage: 'Other' }), '😐'],
    ['no leverage, not a greeting → 😐', en('Let us look at the cake.'), '😐'],
    ['ko greeting only → none', ko('안녕, 지우야!'), null],
    ['en greeting only → none', en('Hi Jiwoo, how are you?'), null],
  ];
  for (const [name, input, want] of cases) it(name, () => expect(feelingFor(input)).toBe(want));
});
