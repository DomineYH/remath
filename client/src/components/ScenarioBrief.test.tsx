// @vitest-environment jsdom
// #110: the scenario brief panel shows the saved public texts (teaching situation, then the problem; the student's solution
// only when written), keeps their line breaks, opens on the first visit and remembers being closed under remath.ui.brief.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LangProvider } from '../i18n/index.tsx';
import { ScenarioBrief } from './ScenarioBrief.tsx';

const { problem: PROBLEM, situation: SITUATION, student_solution: SOLUTION } = gabriel.translations.en;

const mount = (situation: string, student_solution: string, problem = PROBLEM) =>
  render(<LangProvider><ScenarioBrief situation={situation} problem={problem} student_solution={student_solution} /></LangProvider>);
const details = () => document.querySelector('details.brief') as HTMLDetailsElement;
const section = (name: string) => screen.queryByRole('region', { name });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('ScenarioBrief content (#110)', () => {
  for (const lang of ['ko', 'en'] as const) {
    it(`gabriel ${lang}: the saved situation and the problem under Teaching situation, the solution with its line breaks under Student’s solution, the problem once`, () => {
      const tr = gabriel.translations[lang];
      mount(tr.situation, tr.student_solution, tr.problem);
      const situation = section('Teaching situation')!;
      expect(situation.querySelector('.brief-text')!.textContent).toBe(tr.situation);
      expect(situation.textContent).toContain(tr.problem);
      expect(screen.getAllByText(tr.problem)).toHaveLength(1);
      expect(tr.student_solution).toContain('\n');
      expect(section('Student’s solution')!.querySelector('.brief-text')!.textContent).toBe(tr.student_solution);
    });
  }

  it('both texts blank: only the problem, and no Student’s solution section in the DOM', () => {
    mount('', '');
    expect(section('Teaching situation')!.textContent).toContain(PROBLEM);
    expect(section('Teaching situation')!.querySelector('.brief-text')).toBeNull();
    expect(section('Student’s solution')).toBeNull();
    expect(details().querySelectorAll('section')).toHaveLength(1);
  });

  it('whitespace-only texts count as blank', () => {
    mount('  \n ', ' \n\t');
    expect(section('Teaching situation')!.querySelector('.brief-text')).toBeNull();
    expect(details().querySelectorAll('section')).toHaveLength(1);
  });

  it('renders the texts as plain text, not HTML', () => {
    mount('<b>bold</b>', '<img src=x onerror="alert(1)">');
    expect(details().querySelector('b, img')).toBeNull();
    expect(screen.getByText('<b>bold</b>')).toBeTruthy();
  });
});

describe('ScenarioBrief collapse state (#110)', () => {
  it('first visit: open, with the hide control', () => {
    mount(SITUATION, SOLUTION);
    expect(details().open).toBe(true);
    expect(details().querySelector('summary')!.textContent).toBe('Hide scenario brief');
  });

  it('closing stores remath.ui.brief = closed; opening again removes it', () => {
    mount(SITUATION, SOLUTION);
    details().open = false;
    fireEvent(details(), new Event('toggle'));
    expect(localStorage.getItem('remath.ui.brief')).toBe('closed');
    expect(details().querySelector('summary')!.textContent).toBe('Show scenario brief');
    details().open = true;
    fireEvent(details(), new Event('toggle'));
    expect(localStorage.getItem('remath.ui.brief')).toBeNull();
  });

  it('a click on the summary closes and stores at once, without waiting for the toggle event; a second click opens and clears', () => {
    mount(SITUATION, SOLUTION);
    const summary = details().querySelector('summary')!;
    fireEvent.click(summary);
    expect(details().open).toBe(false);
    expect(localStorage.getItem('remath.ui.brief')).toBe('closed');
    expect(summary.textContent).toBe('Show scenario brief');
    fireEvent.click(summary);
    expect(details().open).toBe(true);
    expect(localStorage.getItem('remath.ui.brief')).toBeNull();
    expect(summary.textContent).toBe('Hide scenario brief');
  });

  it('a toggle event that matches the state writes nothing (no double write after a click or on mount)', () => {
    localStorage.setItem('remath.ui.brief', 'sentinel');
    mount(SITUATION, SOLUTION);
    fireEvent(details(), new Event('toggle'));
    expect(localStorage.getItem('remath.ui.brief')).toBe('sentinel');
  });

  it('a stored closed state mounts closed', () => {
    localStorage.setItem('remath.ui.brief', 'closed');
    mount(SITUATION, SOLUTION);
    expect(details().open).toBe(false);
    expect(details().querySelector('summary')!.textContent).toBe('Show scenario brief');
  });
});

describe('ScenarioBrief arrow (#203)', () => {
  it('the control has one arrow, hidden from screen readers, in both states', () => {
    mount(SITUATION, SOLUTION);
    const summary = details().querySelector('summary')!;
    for (const open of [true, false]) {
      expect(details().open).toBe(open);
      expect([...summary.querySelectorAll('svg')].map(s => s.getAttribute('aria-hidden'))).toEqual(['true']);
      fireEvent.click(summary);
    }
  });
});

describe('ScenarioBrief screen language (#110)', () => {
  it('titles and the control follow the screen language (ko); the content stays as given', () => {
    localStorage.setItem('remath.ui.lang', 'ko');
    mount(SITUATION, SOLUTION);
    expect(section('수업 상황')!.textContent).toContain(SITUATION);
    expect(section('학생의 풀이')!.textContent).toContain('2/4 and 1/8');
    expect(details().querySelector('summary')!.textContent).toBe('시나리오 안내 접기');
    details().open = false;
    fireEvent(details(), new Event('toggle'));
    expect(details().querySelector('summary')!.textContent).toBe('시나리오 안내 펼치기');
  });
});

// #211: the stored pictures sit above their text and are named in the screen language.
describe('ScenarioBrief pictures (#211)', () => {
  const picture = (text: string) => ({ v: 1 as const, w: 200, h: 100, shapes: [{ kind: 'text' as const, x: 10, y: 20, text }] });
  const show = (o: Partial<Parameters<typeof ScenarioBrief>[0]>) =>
    render(<LangProvider><ScenarioBrief situation={SITUATION} problem={PROBLEM} student_solution={SOLUTION} problem_drawing={picture('P')} solution_drawing={picture('S')} {...o} /></LangProvider>);
  const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it.each([['ko', '수학 문제 그림', '학생의 풀이 그림', '수업 상황', '학생의 풀이'], ['en', 'Picture of the math problem', 'Picture of the student’s solution', 'Teaching situation', 'Student’s solution']])(
    '%s: each picture is in its own section, above the text, and the text stays', (lang, problem, solution, sit, sol) => {
      localStorage.setItem('remath.ui.lang', lang);
      show({});
      const p = within(section(sit)!).getByRole('img', { name: problem }), s = within(section(sol)!).getByRole('img', { name: solution });
      expect([p.textContent, s.textContent]).toEqual(['P', 'S']);
      expect(p.closest('.problem')).not.toBeNull();
      expect(before(p, screen.getByText(PROBLEM))).toBe(true);
      expect(section(sol)!.querySelector('.brief-text')!.textContent).toBe(SOLUTION);
      expect(before(s, section(sol)!.querySelector('.brief-text')!)).toBe(true);
      expect(before(section(sol)!.querySelector('h3')!, s)).toBe(true);
    });

  it.each([null, undefined])('a slot that is %s shows the text only', none => {
    show({ problem_drawing: none, solution_drawing: none });
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText(PROBLEM)).toBeTruthy();
    expect(section('Student’s solution')!.textContent).toContain('2/4 and 1/8');
  });

  it('a solution picture without a solution text shows neither the section nor the picture', () => {
    show({ student_solution: ' \n' });
    expect(screen.getAllByRole('img').map(i => i.textContent)).toEqual(['P']);
    expect(section('Student’s solution')).toBeNull();
  });
});
