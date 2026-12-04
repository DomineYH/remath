// @vitest-environment jsdom
// #116: StudentDrawing draws a validated DrawingSpec as SVG elements; spec strings reach the DOM only as text nodes.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DrawingSpec, type DrawingShape } from '@remath/shared';
import { SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { StudentDrawing } from './StudentDrawing.tsx';

const LABEL = 'student drawing';
const SLUGS = ['gabriel', 'hajun', 'jiwoo', 'noah', 'seoyeon'] as const;

afterEach(cleanup);

const draw = (spec: DrawingSpec) => render(<StudentDrawing spec={spec} label={LABEL} />).container.querySelector('svg')!;
const one = (shape: DrawingShape) => draw({ v: 1, w: 200, h: 200, shapes: [shape] }).firstElementChild!;
/** 파싱한 부채꼴의 호 목록: 큰 호 플래그와 각 호의 시작점·끝점. */
const arcs = (from: number, to: number, r: number) => {
  const d = draw(DrawingSpec.parse({ v: 1, w: 200, h: 200, shapes: [{ kind: 'wedge', cx: 100, cy: 100, r, from, to, fill: 'blue' }] }))
    .firstElementChild!.getAttribute('d')!;
  const pts = [...d.matchAll(/(?:L|A [\d.]+ [\d.]+ 0 (\d) 1) ([\d.-]+ [\d.-]+)/g)];
  return pts.slice(1).map((m, i) => ({ large: m[1], start: pts[i][2], end: m[2] }));
};

describe('StudentDrawing (#116)', () => {
  it('R1 the root svg declares the canvas as its viewBox and is an image with the given label', () => {
    const svg = draw(SEED_DRAWINGS.hajun);
    expect(svg.getAttribute('viewBox')).toBe('0 0 480 260');
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe(LABEL);
  });

  it.each(SLUGS)('R2 the %s fixture renders one element per shape', slug => {
    expect(draw(SEED_DRAWINGS[slug]).children).toHaveLength(SEED_DRAWINGS[slug].shapes.length);
  });

  it('R3 a parsed label enters only as a text node', () => {
    const markup = '<script>alert(1)</script><a href=#>y</a>';   // 40 characters: the label limit
    const svg = draw(DrawingSpec.parse({ v: 1, w: 200, h: 200, shapes: [{ kind: 'text', x: 10, y: 10, text: markup }] }));
    expect(svg.querySelector('script, a')).toBeNull();
    const t = svg.querySelector('text')!;
    expect(t.textContent).toBe(markup);
    expect(t.children).toHaveLength(0);
  });

  it('R4 only drawing elements and no dangerous attributes appear across all fixtures', () => {
    const allowed = new Set(['svg', 'g', 'rect', 'circle', 'line', 'text', 'path']);
    for (const slug of SLUGS) {
      const svg = draw(SEED_DRAWINGS[slug]);
      for (const el of [svg, ...svg.querySelectorAll('*')]) {
        expect(allowed).toContain(el.tagName);
        for (const a of el.getAttributeNames()) expect(a).not.toMatch(/^on|href|style/i);
      }
      cleanup();
    }
  });

  it('R5 colours come from the palette; a shape without fill is not filled', () => {
    const r = one({ kind: 'rect', x: 10, y: 10, w: 50, h: 50, stroke: 'red' });
    expect(r.getAttribute('stroke')).toBe('#C2412D');
    expect(r.getAttribute('fill')).toBe('none');
    const c = one({ kind: 'circle', cx: 50, cy: 50, r: 20, fill: 'blue' });
    expect(c.getAttribute('fill')).toBe('#3B3FD8');
    expect(c.getAttribute('stroke')).toBe('#16182D');
  });

  it('R6 omitted fields fall back to stroke width 2, font size 16 and start anchor', () => {
    expect(one({ kind: 'line', x1: 0, y1: 0, x2: 10, y2: 10 }).getAttribute('stroke-width')).toBe('2');
    const t = one({ kind: 'text', x: 10, y: 10, text: '7' });
    expect(t.getAttribute('font-size')).toBe('16');
    expect(t.getAttribute('text-anchor')).toBe('start');
  });

  it('R7 a wedge is a path from the centre, clockwise from 12 o\'clock, built from numbers only', () => {
    const quarter = one({ kind: 'wedge', cx: 100, cy: 100, r: 40, from: 0, to: 90, fill: 'orange' });
    expect(quarter.tagName).toBe('path');
    expect(quarter.getAttribute('d')).toBe('M 100 100 L 100 60 A 40 40 0 0 1 140 100 Z');
    expect(one({ kind: 'wedge', cx: 100, cy: 100, r: 40, from: 0, to: 270, fill: 'orange' }).getAttribute('d'))
      .toBe('M 100 100 L 100 60 A 40 40 0 0 1 128.28 128.28 A 40 40 0 0 1 60 100 Z');
    for (const w of [{ from: 45, to: 90 }, { from: 0.1, to: 359.9 }]) {
      const d = one({ kind: 'wedge', cx: 0, cy: 0, r: 40, ...w, fill: 'red' }).getAttribute('d');
      expect(d).toMatch(/^[MLAZ0-9. -]+$/);
    }
  });

  it('R8 mark x is two crossing lines in a group; mark dot is a filled circle', () => {
    const x = one({ kind: 'mark', mark: 'x', x: 50, y: 50, size: 20 });
    expect(x.tagName).toBe('g');
    expect([...x.children].map(l => ['x1', 'y1', 'x2', 'y2'].map(k => l.getAttribute(k)).join())).toEqual(['40,40,60,60', '40,60,60,40']);
    const dot = one({ kind: 'mark', mark: 'dot', x: 50, y: 50, stroke: 'green' });
    expect(dot.tagName).toBe('circle');
    expect(dot.getAttribute('r')).toBe('6');
    expect(dot.getAttribute('fill')).toBe('#0F8C7E');
  });

  it('R9 a wedge over 180° is two arcs split at the mid angle, so a near-full wedge keeps distinct arc ends', () => {
    const full = arcs(0, 359.9999, 40);
    expect(full).toHaveLength(2);
    for (const a of full) {
      expect(a.large).toBe('0');
      expect(a.start).not.toBe(a.end);
    }
    const thin = arcs(0, 1, 1);   // the smallest sweep at the smallest radius still has two distinct ends
    expect(thin).toHaveLength(1);
    expect(thin[0].start).not.toBe(thin[0].end);
  });
});
