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

/** head, then spaces so the text after them starts `distance` characters after head[tokenStart]. */
const spaced = (head: string, tokenStart: number, distance: number, tail: string) => head + ' '.repeat(tokenStart + distance - head.length) + tail;
const IDEAS = 'great ideas come up, write them down.';

// #135: a praise keyword in a question clause or right after a negation is not praise; 좋아하다 · nice to see are not praise.
describe('feelingFor praise keywords (#135)', () => {
  const cases: [string, FeelingInput, ReturnType<typeof feelingFor>][] = [
    // not praise (issue table): 🤔 with Eliciting/Extending, else 😐
    ['ko 좋아 in a question → 🤔', ko('어느 쪽이 좋아?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 좋아 보여 in a question → 🤔', ko('어떤 방법이 더 좋아 보여?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko negated 안 좋아 → 😐', ko('안 좋아', { leverage: 'Other' }), '😐'],
    ['en great in a question → 🤔', en('How great is the difference between 3/4 and 3/6?', { leverage: LEVERAGE.extending }), '🤔'],
    ['en nice to see, then a question → 🤔', en('Nice to see you! How did you solve it?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['en not great → 😐', en("That's not great"), '😐'],
    // not praise (more)
    ['ko 좋아해 in a question → 🤔', ko('수학 좋아해?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 좋아해 statement → 😐', ko('나도 요리 좋아해.', { leverage: 'Other' }), '😐'],
    ['ko 잘했어 in a question → 🤔', ko('숙제는 잘했어?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 멋져 보여 in a question → 🤔', ko('어느 그림이 더 멋져 보여?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 좋은 생각 in a question → 🤔', ko('더 좋은 생각이 있을까?', { leverage: LEVERAGE.extending }), '🤔'],
    ['en nice to see you → 😐', en('Nice to see you'), '😐'],
    ['en nice in a question → 🤔', en('Is that a nice way to split it?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['en great in a question with decimals → 🤔', en('How great is 0.5 compared to 0.25?', { leverage: LEVERAGE.extending }), '🤔'],
    ['en not so great → 😐', en('Not so great.', { leverage: 'Other' }), '😐'],
    ["en isn't a good idea → 😐", en("That isn't a good idea."), '😐'],
    ['en good idea in a question → 🤔', en('Do you think that is a good idea?', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['en not bad → 😐', en('Not bad'), '😐'],
    ['ko 안 as its own word negates → 😐', ko('그건 안 좋아', { leverage: 'Other' }), '😐'],
    ['ko 안 ending another word (그동안) is not a negation → 😄', ko('그동안 잘했어!', { leverage: 'Other' }), '😄'],
    ['ko 안 ending another word (제안) is not a negation → 😄', ko('제안 좋아요!', { leverage: 'Other' }), '😄'],
    ['ko 안 ending another word (지안) is not a negation → 😄', ko('지안 잘 풀었어!', { leverage: 'Other' }), '😄'],
    ['ko 안 after a digit (2안) is not a negation → 😄', ko('2안 좋아요!', { leverage: 'Other' }), '😄'],
    ['ko 안 after a Latin letter (A안) is not a negation → 😄', ko('A안 좋아요!', { leverage: 'Other' }), '😄'],
    ['ko 안 joined to the praise (안좋아) still negates → 😐', ko('그건 안좋아', { leverage: 'Other' }), '😐'],
    ['en nice to + a word starting with talk is praise → 😄', en('You were nice to talkative classmates when they got stuck.', { leverage: 'Other' }), '😄'],
    ['en nice to + a name starting with See is praise → 😄', en('You were nice to Seema when she got stuck.', { leverage: 'Other' }), '😄'],
    ['en nice to talk with you → 😐', en('Nice to talk with you!'), '😐'],
    ['en not with several fillers before great → 😐', en('That is not so very great.', { leverage: 'Other' }), '😐'],
    // the negation check looks back 64 characters from the praise word: distance = praise start − negation-word start
    ['en never inside Whenever, 64 before great, is not a negation → 😄', en(spaced('Whenever', 3, 64, IDEAS), { leverage: 'Other' }), '😄'],
    ['en not inside knot, 64 before great, is not a negation → 😄', en(spaced('a knot', 3, 64, IDEAS), { leverage: 'Other' }), '😄'],
    ['en never starting exactly 64 before great negates → 😐', en(spaced('never', 0, 64, IDEAS), { leverage: 'Other' }), '😐'],
    ['en never starting 65 before great is out of reach → 😄', en(spaced('never', 0, 65, IDEAS), { leverage: 'Other' }), '😄'],
    // praise (issue table)
    ['ko 잘 그렸어 → 😄', ko('잘 그렸어'), '😄'],
    ['ko 잘 풀었어 → 😄', ko('잘 풀었어', { leverage: 'Other' }), '😄'],
    ['ko 좋은 생각 → 😄', ko('좋은 생각이야', { leverage: LEVERAGE.extending }), '😄'],
    ['ko 멋진 → 😄', ko('멋진 풀이네'), '😄'],
    ['en good thinking → 😄', en('Good thinking!', { leverage: LEVERAGE.eliciting }), '😄'],
    ['en good work → 😄', en('Good work!'), '😄'],
    ['en good idea → 😄', en('Good idea!', { leverage: 'Other' }), '😄'],
    // praise (more)
    ['ko 좋아요 → 😄', ko('좋아요!'), '😄'],
    ['ko 좋아, then a question → 😄', ko('좋아, 그럼 왜 그렇게 생각했어?', { leverage: LEVERAGE.eliciting }), '😄'],
    ['ko 좋은 생각, then a question → 😄', ko('좋은 생각이야! 그럼 다음은?', { leverage: LEVERAGE.extending }), '😄'],
    ['ko 잘 그렸네 → 😄', ko('잘 그렸네.', { leverage: 'Other' }), '😄'],
    ['ko 잘 풀었어요 → 😄', ko('잘 풀었어요!'), '😄'],
    ['en Great! → 😄', en('Great!'), '😄'],
    ["en That's great! → 😄", en("That's great!", { leverage: 'Other' }), '😄'],
    ['en a great idea mid-sentence → 😄', en("That's a great idea.", { leverage: LEVERAGE.extending }), '😄'],
    ['en nice, then a question → 😄', en('Nice drawing! What does it show?', { leverage: LEVERAGE.eliciting }), '😄'],
  ];
  for (const [name, input, want] of cases) it(name, () => expect(feelingFor(input)).toBe(want));
});

// #138: a clause whose trailing run of ! and ? holds a ? is a question clause; praise in another clause still counts.
describe('feelingFor question clauses ending in ?! (#138)', () => {
  const cases: [string, FeelingInput, ReturnType<typeof feelingFor>][] = [
    // not praise: 🤔 with Eliciting/Extending, else 😐
    ['ko 좋아?! → 🤔', ko('좋아?!', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 잘했어?! → 😐', ko('잘했어?!', { leverage: 'Other' }), '😐'],
    ['ko 좋아?!! → 😐', ko('좋아?!!'), '😐'],
    ['ko 좋아?!?! → 🤔', ko('좋아?!?!', { leverage: LEVERAGE.extending }), '🤔'],
    ['ko 좋아!?! → 😐', ko('좋아!?!', { leverage: 'Other' }), '😐'],
    ['en Great?! → 😐', en('Great?!'), '😐'],
    ['en Good job?! → 🤔', en('Good job?!', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['en Is that great?! → 🤔', en('Is that great?!', { leverage: LEVERAGE.extending }), '🤔'],
    ['ko ?! clause mid-utterance → 🤔', ko('좋아?! 다음 문제 보자', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['en ?! clause mid-utterance → 😐', en('Great?! Tell me more.', { leverage: 'Other' }), '😐'],
    ['ko 좋아!? → 😐', ko('좋아!?', { leverage: 'Other' }), '😐'],
    ['ko 좋아?? → 🤔', ko('좋아??', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['en Great!? → 😐', en('Great!?'), '😐'],
    // praise in another clause, or ! only
    ['ko ?! clause, then 잘했어. → 😄', ko('좋아?! 잘했어.', { leverage: LEVERAGE.eliciting }), '😄'],
    ['ko 정말?! then 잘했어! → 😄', ko('정말?! 잘했어!', { leverage: 'Other' }), '😄'],
    ['en Really?! then Great job! → 😄', en('Really?! Great job!', { leverage: LEVERAGE.extending }), '😄'],
    ['ko 좋아!! → 😄', ko('좋아!!'), '😄'],
    ['en a long ?! run ending in another character is not a question → 😄', en('great ' + '?!'.repeat(1000) + 'x', { leverage: LEVERAGE.eliciting }), '😄'],
  ];
  for (const [name, input, want] of cases) it(name, () => expect(feelingFor(input)).toBe(want));
});

// #145: en negation also reaches past look/looking, seem/seeming, sound/sounding, like, be and to (mixed with the filler words) to the praise word.
describe('feelingFor en negation past a state verb (#145)', () => {
  const cases: [string, FeelingInput, ReturnType<typeof feelingFor>][] = [
    // not praise: 🤔 with Eliciting/Extending, else 😐
    ["en doesn't look great → 😐", en("That doesn't look great."), '😐'],
    ['en does not look great → 🤔', en('It does not look great.', { leverage: LEVERAGE.eliciting }), '🤔'],
    ["en doesn't seem great → 😐", en("That doesn't seem great.", { leverage: 'Other' }), '😐'],
    ["en doesn't sound like a good idea → 🤔", en("It doesn't sound like a good idea.", { leverage: LEVERAGE.extending }), '🤔'],
    ["en not looking great → 😐", en("It's not looking great."), '😐'],
    ["en didn't look so great → 🤔", en("That didn't look so great.", { leverage: LEVERAGE.eliciting }), '🤔'],
    ["en doesn't really look that great → 😐", en("It doesn't really look that great.", { leverage: 'Other' }), '😐'],
    ["en doesn't seem like a great idea → 🤔", en("That doesn't seem like a great idea.", { leverage: LEVERAGE.extending }), '🤔'],
    ['en doesn’t (curly) look great → 😐', en('That doesn’t look great.'), '😐'],
    ["en wouldn't be a good idea → 🤔", en("That wouldn't be a good idea.", { leverage: LEVERAGE.eliciting }), '🤔'],
    ["en won't be great → 😐", en("That won't be great.", { leverage: 'Other' }), '😐'],
    ["en doesn't seem to be a good idea → 🤔", en("It doesn't seem to be a good idea.", { leverage: LEVERAGE.extending }), '🤔'],
    // praise
    ["en doesn't look great, then praise in another clause → 😄", en("That doesn't look great, it looks excellent!", { leverage: 'Other' }), '😄'],
    ["en doesn't look right, then Nice try → 😄", en("That doesn't look right. Nice try, though.", { leverage: LEVERAGE.eliciting }), '😄'],
    ["en Don't look at the answer, then Great start → 😄", en("Don't look at the answer yet. Great start!"), '😄'],
    ['en never looked so great → 😄', en('Your drawing never looked so great!', { leverage: 'Other' }), '😄'],
    ['en Never seen such great work → 😄', en('Never seen such great work!', { leverage: LEVERAGE.extending }), '😄'],
    ['en That looks great → 😄', en('That looks great.'), '😄'],
  ];
  for (const [name, input, want] of cases) it(name, () => expect(feelingFor(input)).toBe(want));
});

// #139: a "~해 보여" statement is praise; 보이지 않 right after the praise word negates it.
describe('feelingFor ko 보여 after a praise word (#139)', () => {
  const cases: [string, FeelingInput, ReturnType<typeof feelingFor>][] = [
    // praise
    ['ko 좋아 보여. → 😄', ko('좋아 보여.', { leverage: LEVERAGE.eliciting }), '😄'],
    ['ko 좋아 보여! → 😄', ko('좋아 보여!'), '😄'],
    ['ko 네 풀이 좋아 보여. → 😄', ko('네 풀이 좋아 보여.', { leverage: 'Other' }), '😄'],
    ['ko 좋아 보이네. → 😄', ko('좋아 보이네.', { leverage: LEVERAGE.extending }), '😄'],
    ['ko 좋아 보여요. → 😄', ko('좋아 보여요.'), '😄'],
    ['ko 좋아 보여, then a question → 😄', ko('좋아 보여. 왜 그렇게 나눴어?', { leverage: LEVERAGE.eliciting }), '😄'],
    ['ko 좋아 보자, then a question → 😄', ko('좋아 보자, 어떻게 풀었어?', { leverage: LEVERAGE.eliciting }), '😄'],
    ['ko 그림이 멋져 보여. → 😄', ko('그림이 멋져 보여.', { leverage: 'Other' }), '😄'],
    ['ko 훌륭해 보여. → 😄', ko('훌륭해 보여.'), '😄'],
    ['ko 대단해 보여! → 😄', ko('대단해 보여!', { leverage: LEVERAGE.extending }), '😄'],
    ['ko 멋져 보이네 → 😄', ko('멋져 보이네'), '😄'],
    ['ko 멋져 보여!, then a question → 😄', ko('그림이 멋져 보여! 어떻게 그렸어?', { leverage: LEVERAGE.eliciting }), '😄'],
    // not praise: 🤔 with Eliciting/Extending, else 😐
    ['ko 멋져 보이지는 않아 → 😐', ko('그렇게 멋져 보이지는 않아.', { leverage: 'Other' }), '😐'],
    ['ko 좋아 보이지 않아 → 🤔', ko('그건 별로 좋아 보이지 않아.', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 좋아 보이진 않아 → 😐', ko('좋아 보이진 않아.'), '😐'],
    ['ko 안 좋아 보여 → 🤔', ko('안 좋아 보여.', { leverage: LEVERAGE.extending }), '🤔'],
    ['ko 안 멋져 보여 → 😐', ko('안 멋져 보여.', { leverage: 'Other' }), '😐'],
    ['ko 좋아 보여 in a question → 😐', ko('어떤 방법이 더 좋아 보여?', { leverage: 'Other' }), '😐'],
    ['ko 멋져 보여 in a question → 😐', ko('어느 그림이 더 멋져 보여?'), '😐'],
    // with #138: a clause ending in ?! is a question clause
    ['ko 좋아 보여?! → 🤔', ko('좋아 보여?!', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 멋져 보여?! → 😐', ko('멋져 보여?!', { leverage: 'Other' }), '😐'],
  ];
  for (const [name, input, want] of cases) it(name, () => expect(feelingFor(input)).toBe(want));
});

// #151: 보이지/보이진/보이질 (보이지 may take 는·도·가·를·만은) then 않·못·안, spaces optional, right after the praise word negates it.
describe('feelingFor ko 보이지 … 않/못/안 after a praise word (#151)', () => {
  const cases: [string, FeelingInput, ReturnType<typeof feelingFor>][] = [
    // not praise: 🤔 with Eliciting/Extending, else 😐
    ['ko 좋아 보이지않아 → 😐', ko('좋아 보이지않아.'), '😐'],
    ['ko 좋아 보이진않아 → 🤔', ko('좋아 보이진않아.', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 좋아 보이지는않아 → 😐', ko('좋아 보이지는않아.', { leverage: 'Other' }), '😐'],
    ['ko 좋아 보이지도 않아 → 🤔', ko('그렇게 좋아 보이지도 않아.', { leverage: LEVERAGE.extending }), '🤔'],
    ['ko 좋아 보이질 않아 → 😐', ko('그렇게 좋아 보이질 않아.'), '😐'],
    ['ko 좋아 보이지가 않아 → 🤔', ko('좋아 보이지가 않아.', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 좋아 보이지를 않네 → 😐', ko('좋아 보이지를 않네.', { leverage: 'Other' }), '😐'],
    ['ko 좋아 보이지만은 않아 → 🤔', ko('좋아 보이지만은 않아.', { leverage: LEVERAGE.extending }), '🤔'],
    ['ko 멋져 보이지않아 → 😐', ko('멋져 보이지않아.'), '😐'],
    ['ko 훌륭해 보이지도 않아 → 🤔', ko('훌륭해 보이지도 않아.', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 대단해 보이질 않네 → 😐', ko('대단해 보이질 않네.', { leverage: 'Other' }), '😐'],
    ['ko 좋아보이지않아 → 🤔', ko('좋아보이지않아', { leverage: LEVERAGE.extending }), '🤔'],
    ['ko 좋아 보이지는 못해 → 😐', ko('좋아 보이지는 못해.'), '😐'],
    ['ko 좋아 보이지 못해 → 🤔', ko('좋아 보이지 못해.', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 좋아 보이진 못하네 → 😐', ko('좋아 보이진 못하네.', { leverage: 'Other' }), '😐'],
    ['ko 좋아 보이지 안아 → 🤔', ko('좋아 보이지 안아.', { leverage: LEVERAGE.extending }), '🤔'],
    ['ko 좋아 보이지는 안네 → 😐', ko('좋아 보이지는 안네.'), '😐'],
    ['ko 좋아 보이지 않네 → 🤔', ko('좋아 보이지 않네', { leverage: LEVERAGE.eliciting }), '🤔'],
    ['ko 별로 좋아 보이진 않는데 → 😐', ko('별로 좋아 보이진 않는데', { leverage: 'Other' }), '😐'],
    ['ko 좋아 보이지 않아?, then 다시 봐 → 🤔', ko('좋아 보이지 않아? 다시 봐.', { leverage: LEVERAGE.extending }), '🤔'],
    // praise
    ['ko 좋아 보이지만 다시 해 보자 → 😄', ko('좋아 보이지만 다시 해 보자', { leverage: LEVERAGE.eliciting }), '😄'],
    ['ko 좋아 보이는구나 → 😄', ko('좋아 보이는구나.'), '😄'],
    ['ko 좋아 보이는걸! → 😄', ko('좋아 보이는걸!', { leverage: 'Other' }), '😄'],
    ['ko 좋아 보여 틀린 데가 없어 → 😄', ko('좋아 보여 틀린 데가 없어', { leverage: LEVERAGE.extending }), '😄'],
    ['ko 좋아 보이네 나쁘지 않아 → 😄', ko('좋아 보이네 나쁘지 않아'), '😄'],
  ];
  for (const [name, input, want] of cases) it(name, () => expect(feelingFor(input)).toBe(want));
});

// #152: a clause that opens with auxiliary+n't then that and ends in ! is an exclamation; that opening n't does not negate the praise word.
describe("feelingFor en exclamation opening with n't that (#152)", () => {
  const cases: [string, FeelingInput, ReturnType<typeof feelingFor>][] = [
    // praise
    ["en Doesn't that look great! → 😄", en("Doesn't that look great!", { leverage: LEVERAGE.eliciting }), '😄'],
    ["en Wouldn't that be great! → 😄", en("Wouldn't that be great!"), '😄'],
    ["en Won't that be great! → 😄", en("Won't that be great!", { leverage: 'Other' }), '😄'],
    ["en Wouldn't that look great! → 😄", en("Wouldn't that look great!", { leverage: LEVERAGE.extending }), '😄'],
    ["en Didn't that sound great! → 😄", en("Didn't that sound great!"), '😄'],
    ["en Isn't that great! → 😄", en("Isn't that great!", { leverage: LEVERAGE.eliciting }), '😄'],
    ["en Wasn't that a great idea! → 😄", en("Wasn't that a great idea!", { leverage: 'Other' }), '😄'],
    ["en Isn't that nice! → 😄", en("Isn't that nice!"), '😄'],
    ['en Isn’t (curly) that great! → 😄', en('Isn’t that great!', { leverage: LEVERAGE.extending }), '😄'],
    ["en Doesn't that look really great!! → 😄", en("Doesn't that look really great!!"), '😄'],
    ["en Doesn't that sound like a good idea! → 😄", en("Doesn't that sound like a good idea!", { leverage: LEVERAGE.eliciting }), '😄'],
    ["en Wow, doesn't that look great! → 😄", en("Wow, doesn't that look great!", { leverage: 'Other' }), '😄'],
    ["en leading spaces before Didn't that sound great! → 😄", en("  Didn't that sound great!"), '😄'],
    ["en Doesn't it look great! → 😄", en("Doesn't it look great!"), '😄'],
    ["en Don't they look nice! → 😄", en("Don't they look nice!", { leverage: LEVERAGE.extending }), '😄'],
    ["en Aren't you great! → 😄", en("Aren't you great!", { leverage: 'Other' }), '😄'],
    // not praise: 🤔 with Eliciting/Extending, else 😐
    ["en That isn't that great! → 😐", en("That isn't that great!"), '😐'],
    ["en It isn't that great! → 🤔", en("It isn't that great!", { leverage: LEVERAGE.eliciting }), '🤔'],
    ["en Honestly wasn't that great! → 😐", en("Honestly wasn't that great!", { leverage: 'Other' }), '😐'],
    ["en Doesn't look great! → 🤔", en("Doesn't look great!", { leverage: LEVERAGE.extending }), '🤔'],
    ["en That doesn't look great! → 😐", en("That doesn't look great!"), '😐'],
    ["en Wasn't that great tbh. → 🤔", en("Wasn't that great tbh.", { leverage: LEVERAGE.eliciting }), '🤔'],
    ["en Wasn't that great, try again. → 😐", en("Wasn't that great, try again.", { leverage: 'Other' }), '😐'],
    ["en Doesn't that look great?! → 🤔", en("Doesn't that look great?!", { leverage: LEVERAGE.extending }), '🤔'],
    ["en Isn't that great? → 😐", en("Isn't that great?"), '😐'],
    // only the opening n't is set aside: another negation in the clause still counts
    ["en Isn't that not great! → 🤔", en("Isn't that not great!", { leverage: LEVERAGE.eliciting }), '🤔'],
  ];
  for (const [name, input, want] of cases) it(name, () => expect(feelingFor(input)).toBe(want));
});
