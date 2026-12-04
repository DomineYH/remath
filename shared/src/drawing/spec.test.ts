// #116: the DrawingSpec contract — what a student drawing may contain before the client draws it.
import { describe, expect, it } from 'vitest';
import { DrawingSpec } from '@remath/shared';

const REQUIRED = [
  { kind: 'rect', x: 10, y: 10, w: 50, h: 30 },
  { kind: 'circle', cx: 100, cy: 100, r: 20 },
  { kind: 'line', x1: 0, y1: 0, x2: 200, y2: 150 },
  { kind: 'text', x: 20, y: 180, text: '1/4' },
  { kind: 'mark', mark: 'x', x: 150, y: 50 },
  { kind: 'wedge', cx: 100, cy: 100, r: 40, from: 0, to: 90, fill: 'orange' },
];
const FULL = [
  { kind: 'rect', x: 10, y: 10, w: 50, h: 30, stroke: 'red', fill: 'red', sw: 3 },
  { kind: 'circle', cx: 100, cy: 100, r: 20, stroke: 'blue', fill: 'green', sw: 1 },
  { kind: 'line', x1: 0, y1: 0, x2: 200, y2: 150, stroke: 'gray', sw: 8 },
  { kind: 'text', x: 20, y: 180, text: '8>4', size: 48, fill: 'blue', anchor: 'middle' },
  { kind: 'mark', mark: 'dot', x: 150, y: 50, size: 64, stroke: 'orange' },
  { kind: 'wedge', cx: 100, cy: 100, r: 40, from: 45, to: 315, fill: 'orange', stroke: 'black', sw: 2 },
];

const spec = (shapes: unknown[], over: Record<string, unknown> = {}) => ({ v: 1, w: 200, h: 200, shapes, ...over });
const ok = (input: unknown) => DrawingSpec.safeParse(input).success;
const shape = (s: Record<string, unknown>) => ok(spec([s]));
const base = (kind: string) => REQUIRED.find(s => s.kind === kind)!;

describe('DrawingSpec contract (#116)', () => {
  it('S1 accepts one shape of every kind with required fields only', () => {
    expect(DrawingSpec.safeParse(spec(REQUIRED)).error).toBeUndefined();
  });

  it('S2 accepts one shape of every kind with every optional field', () => {
    expect(DrawingSpec.safeParse(spec(FULL)).error).toBeUndefined();
  });

  it('S3 returns the input unchanged: no defaults, no transforms', () => {
    for (const shapes of [REQUIRED, FULL]) expect(DrawingSpec.parse(spec(shapes))).toEqual(spec(shapes));
  });

  it('S4 rejects an unknown kind', () => {
    expect(shape({ kind: 'path', d: 'M0 0 L10 10' })).toBe(false);
    expect(shape({ kind: 'image', x: 0, y: 0, href: 'a.png' })).toBe(false);
    expect(shape({ x: 0, y: 0, w: 10, h: 10 })).toBe(false);
  });

  it('S5 rejects extra keys at the top level and on a shape', () => {
    expect(ok(spec(REQUIRED, { title: 'x' }))).toBe(false);
    for (const extra of [{ href: '#a' }, { onclick: 'alert(1)' }, { style: 'fill:red' }]) {
      for (const s of REQUIRED) expect(shape({ ...s, ...extra })).toBe(false);
    }
  });

  it('S6 rejects coordinates outside the canvas', () => {
    expect(shape({ ...base('rect'), x: -1 })).toBe(false);
    expect(shape({ ...base('rect'), x: 201 })).toBe(false);
    expect(shape({ ...base('rect'), x: 160, w: 50 })).toBe(false);   // far corner at 210
    expect(shape({ ...base('rect'), y: 180, h: 30 })).toBe(false);
    expect(shape({ ...base('rect'), x: 150, w: 50 })).toBe(true);    // far corner exactly on the edge
    expect(shape({ ...base('line'), x2: 201 })).toBe(false);
    expect(shape({ ...base('line'), y2: 250 })).toBe(false);
    expect(shape({ ...base('circle'), cx: 201 })).toBe(false);
    expect(shape({ ...base('circle'), cx: 200, r: 30 })).toBe(true);  // only the centre must be on the canvas
    expect(shape({ ...base('wedge'), cy: 201 })).toBe(false);
    expect(shape({ ...base('text'), x: 201 })).toBe(false);
    expect(shape({ ...base('mark'), y: 201 })).toBe(false);
    expect(ok(spec([base('rect'), { ...base('text'), y: 300 }]))).toBe(false);
  });

  it('S6 reports the offending shape by index', () => {
    const r = DrawingSpec.safeParse(spec([base('rect'), { ...base('mark'), x: 300 }]));
    expect(r.error?.issues.map(i => i.path)).toEqual([['shapes', 1]]);
  });

  it('S7 rejects colours outside the allowlist', () => {
    for (const c of ['#ff0000', 'url(#a)', 'Red', 'purple', '']) {
      expect(shape({ ...base('rect'), stroke: c })).toBe(false);
      expect(shape({ ...base('circle'), fill: c })).toBe(false);
      expect(shape({ ...base('text'), fill: c })).toBe(false);
      expect(shape({ ...base('wedge'), fill: c })).toBe(false);
    }
  });

  it('S8 rejects a bad envelope', () => {
    expect(ok(spec(REQUIRED, { v: 2 }))).toBe(false);
    expect(ok(spec(REQUIRED, { w: 99 }))).toBe(false);
    expect(ok(spec(REQUIRED, { h: 801 }))).toBe(false);
    expect(ok(spec(REQUIRED, { w: 100.5 }))).toBe(false);
    expect(ok({ v: 1, w: 200, h: 200 })).toBe(false);
    expect(ok(spec([]))).toBe(false);
    expect(ok(spec(Array(200).fill(base('line'))))).toBe(true);
    expect(ok(spec(Array(201).fill(base('line'))))).toBe(false);
    expect(ok(spec(REQUIRED, { w: 100, h: 800 }))).toBe(false);   // shapes now fall off a narrower canvas
    expect(ok({ v: 1, w: 800, h: 100, shapes: [base('rect')] })).toBe(true);
  });

  it('S9 rejects a bad wedge', () => {
    const w = base('wedge');
    expect(shape({ ...w, from: 90, to: 90 })).toBe(false);
    expect(shape({ ...w, from: 180, to: 90 })).toBe(false);
    expect(shape({ ...w, to: 361 })).toBe(false);
    expect(shape({ ...w, from: -1 })).toBe(false);
    expect(shape({ ...w, from: 0, to: 360 })).toBe(false);
    expect(shape({ ...w, from: 1, to: 360 })).toBe(true);
    const { fill: _fill, ...noFill } = w;
    expect(shape(noFill)).toBe(false);
  });

  it('S10 rejects out-of-range sizes and unknown mark variants', () => {
    expect(shape({ ...base('line'), sw: 0 })).toBe(false);
    expect(shape({ ...base('line'), sw: 9 })).toBe(false);
    expect(shape({ ...base('text'), size: 7 })).toBe(false);
    expect(shape({ ...base('text'), size: 49 })).toBe(false);
    expect(shape({ ...base('mark'), size: 3 })).toBe(false);
    expect(shape({ ...base('mark'), size: 65 })).toBe(false);
    expect(shape({ ...base('circle'), r: 0 })).toBe(false);
    expect(shape({ ...base('rect'), w: 0 })).toBe(false);
    expect(shape({ ...base('text'), text: '' })).toBe(false);
    expect(shape({ ...base('text'), text: 'a'.repeat(41) })).toBe(false);
    expect(shape({ ...base('text'), text: 'a'.repeat(40) })).toBe(true);
    expect(shape({ ...base('text'), anchor: 'left' })).toBe(false);
    expect(shape({ ...base('mark'), mark: 'star' })).toBe(false);
  });

  it('S11 rejects non-finite and non-numeric numbers', () => {
    for (const n of [NaN, Infinity, -Infinity, '10', null]) {
      expect(shape({ ...base('rect'), x: n })).toBe(false);
      expect(shape({ ...base('circle'), r: n })).toBe(false);
      expect(ok(spec(REQUIRED, { w: n }))).toBe(false);
    }
  });
});
