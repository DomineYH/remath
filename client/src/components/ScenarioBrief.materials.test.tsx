// @vitest-environment jsdom
// #213 (ADR-0008): the brief materials in the panel. Each item sits in its section below the text, in list order; a picture item replaces that
// section's stored drawing; a video plays only in a frame built from its id; whatever the admin typed stays text.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BriefMaterial } from '@remath/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LangProvider } from '../i18n/index.tsx';
import { ScenarioBrief } from './ScenarioBrief.tsx';

const drawing = (text: string) => ({ v: 1 as const, w: 200, h: 100, shapes: [{ kind: 'text' as const, x: 10, y: 20, text }] });
type Props = Parameters<typeof ScenarioBrief>[0];
const panel = (o: Partial<Props> = {}) =>
  <LangProvider><ScenarioBrief situation="Situation text" problem="Problem text" student_solution="Solution text" problem_drawing={drawing('P')} solution_drawing={drawing('S')} {...o} /></LangProvider>;
const image = (section: BriefMaterial['section'], name: string): Extract<BriefMaterial, { kind: 'image' }> => ({ kind: 'image', section, url: `https://pictures.example/${name}.png`, text: `alt ${name}` });
const video = (section: BriefMaterial['section'], url: string, text = ''): BriefMaterial => ({ kind: 'video', section, url, text });

const region = (name: string) => screen.queryByRole('region', { name });
const situation = () => region('Teaching situation')!, solution = () => region('Student’s solution');
const imgs = (el: ParentNode = document) => [...el.querySelectorAll('img')];
const frames = () => [...document.querySelectorAll('iframe')];
const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('a panel without materials (box 5)', () => {
  it.each([{}, { student_solution: ' ' }, { problem_drawing: null, solution_drawing: null }])('no prop and an empty list give the same DOM: %o', o => {
    const html = (p: Partial<Props>) => { const { container, unmount } = render(panel(p)), s = container.innerHTML.replace(/ (id|aria-labelledby)="[^"]*"/g, ''); unmount(); return s; };
    expect(html({ ...o, brief_materials: [] })).toBe(html(o));
    expect(html(o)).not.toContain('brief-material');
  });
});

describe('pictures (boxes 2, 6)', () => {
  it('each picture is in its own section after the text, named by its description, and sends no referrer', () => {
    render(panel({ brief_materials: [image('solution', 'c'), image('situation', 'a'), image('problem', 'b')] }));
    const a = screen.getByRole('img', { name: 'alt a' }), b = screen.getByRole('img', { name: 'alt b' }), c = screen.getByRole('img', { name: 'alt c' });
    expect([a, b, c].map(i => [i.getAttribute('src'), i.getAttribute('referrerpolicy')])).toEqual(['a', 'b', 'c'].map(n => [`https://pictures.example/${n}.png`, 'no-referrer']));
    expect(situation().contains(a) && before(screen.getByText('Situation text'), a) && before(a, document.querySelector('.problem')!)).toBe(true);
    expect(a.closest('.problem')).toBeNull();
    expect(b.closest('.problem') !== null && before(screen.getByText('Problem text'), b)).toBe(true);
    expect(solution()!.contains(c) && before(screen.getByText('Solution text'), c)).toBe(true);
  });

  it('two pictures of one section keep their list order', () => {
    render(panel({ brief_materials: [image('problem', 'z'), image('situation', 's'), image('problem', 'a')] }));
    expect(imgs(document.querySelector('.problem')!).map(i => i.alt)).toEqual(['alt z', 'alt a']);
  });

  it.each([['problem', 'Picture of the math problem', 'Problem text'], ['solution', 'Picture of the student’s solution', 'Solution text']] as const)(
    'a picture on the %s hides the stored drawing of that section only, keeps the text, and removing it brings the drawing back', (section, name, text) => {
      const other = section === 'problem' ? 'Picture of the student’s solution' : 'Picture of the math problem';
      const { rerender } = render(panel({ brief_materials: [image(section, 'x')] }));
      expect(screen.queryByRole('img', { name })).toBeNull();
      expect(screen.getByRole('img', { name: other })).toBeTruthy();
      expect(screen.getByText(text)).toBeTruthy();
      rerender(panel({ brief_materials: [] }));
      expect(screen.getByRole('img', { name })).toBeTruthy();
    });

  it('a video, and a picture of the teaching situation, leave both stored drawings in place', () => {
    render(panel({ brief_materials: [video('problem', 'https://youtu.be/dQw4w9WgXcQ'), video('solution', 'https://example.org/v'), image('situation', 'a')] }));
    expect(screen.getByRole('img', { name: 'Picture of the math problem' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Picture of the student’s solution' })).toBeTruthy();
  });

  it('a picture that cannot be loaded gives way to its description and a link to the original; another address is tried again (box 7)', () => {
    const { rerender } = render(panel({ brief_materials: [image('problem', 'gone')] }));
    fireEvent.error(screen.getByRole('img', { name: 'alt gone' }));
    expect(imgs()).toEqual([]);
    expect(screen.getByText('alt gone')).toBeTruthy();
    expect(screen.getByText('The picture could not be loaded.')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Open the original picture (new tab)' });
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['https://pictures.example/gone.png', '_blank', 'noopener noreferrer']);
    expect(screen.queryByRole('img', { name: 'Picture of the math problem' })).toBeNull();
    rerender(panel({ brief_materials: [image('problem', 'back')] }));
    expect(screen.getByRole('img', { name: 'alt back' })).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('the solution section without a solution text', () => {
  it('is shown with its heading and the material only, without the stored drawing', () => {
    render(panel({ student_solution: ' \n', brief_materials: [video('solution', 'https://youtu.be/dQw4w9WgXcQ', 'Lesson')] }));
    expect(solution()!.querySelector('h3')!.textContent).toBe('Student’s solution');
    expect(solution()!.querySelector('.brief-text, svg')).toBeNull();
    expect(solution()!.querySelectorAll('iframe')).toHaveLength(1);
  });
  it('is not shown for a material of another section', () => {
    render(panel({ student_solution: '', brief_materials: [image('problem', 'b')] }));
    expect(solution()).toBeNull();
  });
});

describe('videos (box 3)', () => {
  it('YouTube and Vimeo addresses play in a locked-down frame whose address is the template and the id', () => {
    render(panel({ brief_materials: [video('situation', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=x&autoplay=1', 'Lesson'), video('problem', 'https://vimeo.com/76979871/abcdef1234')] }));
    expect(frames().map(f => f.getAttribute('src'))).toEqual(['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'https://player.vimeo.com/video/76979871?h=abcdef1234&dnt=1']);
    expect(frames().map(f => f.title)).toEqual(['Lesson', 'Brief video']);
    for (const f of frames()) expect(Object.fromEntries(['sandbox', 'allow', 'referrerpolicy', 'loading'].map(a => [a, f.getAttribute(a)]))).toEqual({
      sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox',
      allow: 'fullscreen; picture-in-picture; encrypted-media', referrerpolicy: 'strict-origin-when-cross-origin', loading: 'lazy' });
    expect(frames().every(f => f.hasAttribute('allowfullscreen'))).toBe(true);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('any other address is a link that opens a new tab which cannot reach this page, and never a frame', () => {
    render(panel({ brief_materials: [video('problem', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'Lesson'), video('solution', 'https://school.example/lesson.mp4')] }));
    expect(frames()).toEqual([]);
    expect(screen.getAllByRole('link').map(a => [a.textContent, a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])).toEqual([
      ['Lesson (opens in a new tab)', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', '_blank', 'noopener noreferrer'],
      ['Brief video (opens in a new tab)', 'https://school.example/lesson.mp4', '_blank', 'noopener noreferrer']]);
  });

  it('the default wording follows the screen language (ko)', () => {
    localStorage.setItem('remath.ui.lang', 'ko');
    render(panel({ brief_materials: [video('problem', 'https://youtu.be/dQw4w9WgXcQ'), video('problem', 'https://school.example/v')] }));
    expect(frames()[0].title).toBe('안내 영상');
    expect(screen.getByRole('link').textContent).toBe('안내 영상 (새 탭에서 열기)');
  });
});

describe('what the admin typed stays text (box 8)', () => {
  const HTML = '<img src=x onerror=alert(1)><b>x</b>';
  it('HTML in a description is shown as characters in every place a description is used', () => {
    render(panel({ brief_materials: [{ ...image('problem', 'a'), text: HTML }, video('situation', 'https://youtu.be/dQw4w9WgXcQ', HTML), video('solution', 'https://school.example/v', HTML)] }));
    expect(imgs().map(i => i.alt)).toEqual([HTML]);
    expect(frames()[0].title).toBe(HTML);
    expect(screen.getByRole('link').textContent).toBe(`${HTML} (opens in a new tab)`);
    fireEvent.error(imgs()[0]);
    expect(screen.getByText(HTML)).toBeTruthy();
    expect(document.querySelector('.brief b, .brief img')).toBeNull();
  });
  it('an address the rules refuse (it cannot be stored) is never used: only the description is shown', () => {
    render(panel({ brief_materials: [{ ...image('problem', 'a'), url: 'http://pictures.example/a.png' }, video('problem', 'javascript:alert(1)', 'Lesson')] }));
    expect(document.querySelector('.brief img, .brief iframe, .brief a')).toBeNull();
    expect([screen.getByText('alt a'), screen.getByText('Lesson')]).toHaveLength(2);
  });
});

describe('an uploaded picture (#215)', () => {
  const FILE = '0b8f6a52-3c1d-4e7f-9a2b-5d6c7e8f9012.png', STORED = 'Picture of the math problem';
  const file = (section: BriefMaterial['section'] = 'problem'): BriefMaterial => ({ kind: 'image_file', section, file: FILE, text: 'Two bars' });
  const mount = async (o: Partial<Props>) => { const r = render(panel(o)); await act(async () => {}); return r; };
  beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:test/1'); URL.revokeObjectURL = vi.fn(); });

  it('is loaded and shown in its section after the text, in place of that section\'s stored drawing', async () => {
    const loadFile = vi.fn(async () => new Blob(['x'])), { unmount } = await mount({ brief_materials: [file()], loadFile });
    expect(loadFile.mock.calls).toEqual([[FILE]]);
    const img = screen.getByRole('img', { name: 'Two bars' });
    expect([img.tagName, img.getAttribute('src')]).toEqual(['IMG', 'blob:test/1']);
    expect(img.closest('.problem .brief-material') !== null && before(screen.getByText('Problem text'), img)).toBe(true);
    expect(screen.queryByRole('img', { name: STORED })).toBeNull();
    expect(screen.getByRole('img', { name: 'Picture of the student’s solution' })).toBeTruthy();
    unmount();
    expect(vi.mocked(URL.revokeObjectURL).mock.calls).toEqual([['blob:test/1']]);
  });

  it('that cannot be loaded shows its text and the line, without a link; the rest of the panel stays', async () => {
    await mount({ brief_materials: [file()], loadFile: () => Promise.reject(new Error('404')) });
    for (const text of ['Two bars', 'The picture could not be loaded.', 'Situation text', 'Problem text', 'Solution text']) expect(screen.getByText(text), text).toBeTruthy();
    expect(document.querySelector('.brief img, .brief a')).toBeNull();
    expect(screen.queryByRole('img', { name: STORED })).toBeNull();
  });

  it('without one nothing is asked for', async () => {
    const loadFile = vi.fn();
    await mount({ brief_materials: [image('problem', 'a'), video('solution', 'https://youtu.be/dQw4w9WgXcQ')], loadFile });
    expect(loadFile).not.toHaveBeenCalled();
  });
});
