// @vitest-environment jsdom
// #211: the fill command's review page draws with a string renderer. A reviewer must see there exactly what the panel will show.
import { renderToStaticMarkup } from 'react-dom/server';
import type { DrawingSpec } from '@remath/shared';
import { MOCK_BRIEF_DRAWINGS, MOCK_DRAWING, SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
// eslint-disable-next-line no-restricted-imports -- the comparison is the point of this test
import { drawingSvg } from '@remath/shared/drawing-svg';
import { expect, it } from 'vitest';
import { StudentDrawing } from './StudentDrawing.tsx';

/** Every kind with and without its optional keys, a wedge over 180°, uneven coordinates and a label that is not plain. */
const EVERY: DrawingSpec = { v: 1, w: 400, h: 300, shapes: [
  { kind: 'rect', x: 1.5, y: 2, w: 30, h: 40 }, { kind: 'rect', x: 1, y: 2, w: 30, h: 40, stroke: 'blue', fill: 'orange', sw: 5 },
  { kind: 'circle', cx: 50, cy: 50, r: 20 }, { kind: 'circle', cx: 50, cy: 50, r: 20, stroke: 'green', fill: 'gray', sw: 1 },
  { kind: 'line', x1: 0, y1: 0, x2: 10, y2: 10 }, { kind: 'line', x1: 0, y1: 0, x2: 10, y2: 10, stroke: 'red', sw: 3 },
  { kind: 'text', x: 10, y: 10, text: `a < b & "c" 'd'` }, { kind: 'text', x: 10, y: 10, text: '7', size: 30, fill: 'blue', anchor: 'end' },
  { kind: 'mark', mark: 'x', x: 20, y: 20 }, { kind: 'mark', mark: 'x', x: 20, y: 20, size: 9, stroke: 'red' },
  { kind: 'mark', mark: 'dot', x: 20, y: 20 }, { kind: 'mark', mark: 'dot', x: 20, y: 20, size: 9, stroke: 'red' },
  { kind: 'wedge', cx: 99, cy: 99, r: 33, from: 0, to: 90, fill: 'blue' }, { kind: 'wedge', cx: 99, cy: 99, r: 33, from: 10, to: 359, fill: 'blue', stroke: 'gray', sw: 4 },
] };
const dom = (markup: string) => { const t = document.createElement('template'); t.innerHTML = markup; return t.content; };

it.each(Object.entries({ ...SEED_DRAWINGS, mock: MOCK_DRAWING, problem: MOCK_BRIEF_DRAWINGS.problem.first, problem2: MOCK_BRIEF_DRAWINGS.problem.revised,
  solution: MOCK_BRIEF_DRAWINGS.solution.first, solution2: MOCK_BRIEF_DRAWINGS.solution.revised, every: EVERY }))('%s: same elements, attributes and text as StudentDrawing', (_, spec) => {
  const label = 'it\'s "one" <two> & 셋', a = dom(renderToStaticMarkup(<StudentDrawing spec={spec} label={label} />)), b = dom(drawingSvg(spec, label));
  expect(a.querySelectorAll('svg *').length).toBeGreaterThanOrEqual(spec.shapes.length);
  expect(b.firstElementChild!.outerHTML.length).toBe(a.firstElementChild!.outerHTML.length);
  expect(b.isEqualNode(a)).toBe(true);
});
