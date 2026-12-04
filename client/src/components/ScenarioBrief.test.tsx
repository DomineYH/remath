// @vitest-environment jsdom
// #110: the scenario brief panel shows the saved public texts (teaching situation, then the problem; the student's solution
// only when written), keeps their line breaks, opens on the first visit and remembers being closed under remath.ui.brief.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LangProvider } from '../i18n/index.tsx';
import { ScenarioBrief } from './ScenarioBrief.tsx';

const PROBLEM = '8 friends want to share 5 Pop-Tarts equally. How much should each friend get?';
const SITUATION = 'Gabriel, a 4th grader, has just solved the problem below on his own. Talk with him one-on-one and find out how he was thinking.';
const SOLUTION = 'Cut each of 4 Pop-Tarts into 4 pieces and gave each friend 2/4.\nCut the last one into 8 pieces and gave each friend 1/8.\nAnswer: "2/4 and 1/8"';

const mount = (situation: string, student_solution: string) =>
  render(<LangProvider><ScenarioBrief situation={situation} problem={PROBLEM} student_solution={student_solution} /></LangProvider>);
const details = () => document.querySelector('details.brief') as HTMLDetailsElement;
const section = (name: string) => screen.queryByRole('region', { name });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('ScenarioBrief content (#110)', () => {
  it('shows the situation and the problem under Teaching situation, the solution under Student’s solution, the problem once', () => {
    mount(SITUATION, SOLUTION);
    expect(section('Teaching situation')!.textContent).toContain(SITUATION);
    expect(section('Teaching situation')!.textContent).toContain(PROBLEM);
    expect(screen.getAllByText(PROBLEM)).toHaveLength(1);
    const solution = section('Student’s solution')!.querySelector('.brief-text')!;
    expect(solution.textContent).toBe(SOLUTION);
  });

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

  it('a stored closed state mounts closed', () => {
    localStorage.setItem('remath.ui.brief', 'closed');
    mount(SITUATION, SOLUTION);
    expect(details().open).toBe(false);
    expect(details().querySelector('summary')!.textContent).toBe('Show scenario brief');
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
