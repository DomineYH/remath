// #116: the DrawingSpec contract — what a student drawing may contain before the client draws it.
import { describe, expect, it } from 'vitest';
import { DrawingSpec, type DrawingShape } from '@remath/shared';
import { SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';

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

type Slug = keyof typeof SEED_DRAWINGS;
const SLUGS: Slug[] = ['gabriel', 'hajun', 'jiwoo', 'noah', 'seoyeon'];
const of = <K extends DrawingShape['kind']>(slug: Slug, kind: K) =>
  SEED_DRAWINGS[slug].shapes.filter((s): s is Extract<DrawingShape, { kind: K }> => s.kind === kind);
const labels = (slug: Slug) => of(slug, 'text').map(s => s.text).sort();
const black = (s: { stroke?: string }) => (s.stroke ?? 'black') === 'black';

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
    expect(shape({ ...w, from: 0, to: 0.5 })).toBe(false);   // sweep under 1°
    expect(shape({ ...w, from: 0, to: 1 })).toBe(true);
    expect(shape({ ...w, from: 0.4, to: 1.4 })).toBe(true);   // 1.4 - 0.4 is 0.9999999999999999 in floating point
    expect(shape({ ...w, from: 0, to: 0.9999 })).toBe(false);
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

  it('S10b a label PostgreSQL jsonb cannot store is rejected: NUL and lone surrogates (#118 R1-F1); Korean and emoji pass', () => {
    for (const text of ['a\u0000b', '\u0000', 'a\uD800', '\uDC00b', '\uDE00\uD83D']) expect(shape({ ...base('text'), text }), JSON.stringify(text)).toBe(false);
    for (const text of ['1/4', '절반이야', '🍕 2/4', '\uD83D\uDE00']) expect(shape({ ...base('text'), text }), text).toBe(true);
  });

  it('S11 rejects non-finite and non-numeric numbers', () => {
    for (const n of [NaN, Infinity, -Infinity, '10', null]) {
      expect(shape({ ...base('rect'), x: n })).toBe(false);
      expect(shape({ ...base('circle'), r: n })).toBe(false);
      expect(ok(spec(REQUIRED, { w: n }))).toBe(false);
    }
  });

  it.each(SLUGS)('S12 the %s fixture parses', slug => {
    expect(DrawingSpec.safeParse(SEED_DRAWINGS[slug]).error).toBeUndefined();
  });

  it('S13 gabriel: attempt 1 has 8 circles, 6 dotted, crossed out; attempt 2 has 8 circles labelled 2/4 and 1/8, bars in 4 and a last bar redrawn from 10 to 8', () => {
    expect(of('gabriel', 'circle')).toHaveLength(16);
    expect(of('gabriel', 'mark').filter(m => m.mark === 'dot')).toHaveLength(6);
    expect(labels('gabriel')).toEqual([...Array(8).fill('1/8'), ...Array(8).fill('2/4')]);
    const bars = of('gabriel', 'rect').sort((a, b) => a.y - b.y);
    expect(bars).toHaveLength(5);
    const inBar = (r: typeof bars[number]) => of('gabriel', 'line')
      .filter(l => l.x1 === l.x2 && l.x1 > r.x && l.x1 < r.x + r.w && Math.min(l.y1, l.y2) >= r.y && Math.max(l.y1, l.y2) <= r.y + r.h);
    expect(bars.slice(0, 4).map(r => inBar(r).length)).toEqual([3, 3, 3, 3]);
    const last = inBar(bars[4]);
    expect(last.filter(black)).toHaveLength(7);
    expect(last.filter(l => l.stroke === 'gray')).toHaveLength(9);
    expect(of('gabriel', 'mark').filter(m => m.mark === 'x')).toHaveLength(8 + 5);
  });

  it('S13 hajun: two circles in 4 and in 8, one slice shaded in each, labels 1/4, 1/8 and 8>4', () => {
    expect(of('hajun', 'circle')).toHaveLength(2);
    expect(of('hajun', 'line')).toHaveLength(2 + 4);
    expect(of('hajun', 'wedge').map(w => w.to - w.from).sort((a, b) => a - b)).toEqual([45, 90]);
    expect(labels('hajun')).toEqual(['1/4', '1/8', '8>4']);
  });

  it('S13 jiwoo: a red rectangle in 4 with 3 shaded, a blue one in 6 with 3 shaded, and the 6/10 sum', () => {
    for (const [color, parts] of [['red', 4], ['blue', 6]] as const) {
      const rects = of('jiwoo', 'rect').filter(r => r.stroke === color);
      expect(rects.filter(r => !r.fill)).toHaveLength(1);
      expect(rects.filter(r => r.fill === color)).toHaveLength(3);
      expect(of('jiwoo', 'line').filter(l => l.stroke === color)).toHaveLength(parts - 1);
    }
    expect(labels('jiwoo')).toEqual(['3+3=6', '3/4', '3/6', '4+6=10', '6/10']);
    const wholes = of('jiwoo', 'rect').filter(r => !r.fill);
    expect(new Set(wholes.map(r => `${r.w}x${r.h}`)).size).toBe(1);
  });

  it('S13 noah: table A has 3 faces and 2 bars in 3, table B has 6 circles and 4 bars in 6, one part of every bar shaded', () => {
    const side = (x: number, a: boolean) => (x < 320) === a;
    expect(labels('noah')).toEqual(['A', 'B']);
    for (const [a, people, bars, dividers, n] of [[true, 3, 2, 4, 3], [false, 6, 4, 20, 6]] as const) {
      expect(of('noah', 'circle').filter(c => side(c.cx, a))).toHaveLength(people);
      const rects = of('noah', 'rect').filter(r => side(r.x, a));
      const wholes = rects.filter(r => !r.fill);
      expect(wholes).toHaveLength(bars);
      for (const r of wholes) {
        const shaded = rects.filter(s => s.fill && s.x >= r.x && s.x + s.w <= r.x + r.w && s.y >= r.y && s.y + s.h <= r.y + r.h);
        // 한 칸만, 막대의 높이 그대로: 왼쪽 변이 칸 경계(r.x + k·r.w/n) 위에 있다. 어느 칸이든 된다.
        expect(shaded.map(s => ({ y: s.y, h: s.h, w: s.w }))).toEqual([{ y: r.y, h: r.h, w: r.w / n }]);
        expect(Array.from({ length: n }, (_, k) => r.x + k * r.w / n)).toContain(shaded[0]?.x);
        expect(of('noah', 'line').filter(l => l.x1 === l.x2 && l.x1 > r.x && l.x1 < r.x + r.w
          && Math.min(l.y1, l.y2) >= r.y && Math.max(l.y1, l.y2) <= r.y + r.h)).toHaveLength(n - 1);
      }
      expect(of('noah', 'line').filter(l => l.x1 === l.x2 && side(l.x1, a))).toHaveLength(dividers);
    }
    expect(of('noah', 'mark').filter(m => m.mark === 'dot' && side(m.x, true))).toHaveLength(3 * 2);
    const wholes = of('noah', 'rect').filter(r => !r.fill);
    expect(new Set(wholes.map(r => `${r.w}x${r.h}`)).size).toBe(1);
  });

  it('S13 seoyeon: one ruler with nothing marked between 0 and 1, only 7 and 65 written on it, and 65 > 7 beside it', () => {
    expect(of('seoyeon', 'rect')).toHaveLength(1);
    expect(of('seoyeon', 'line')).toHaveLength(0);
    expect(labels('seoyeon')).toEqual(['65', '65 > 7', '7']);
    const x = (t: string) => of('seoyeon', 'text').find(s => s.text === t)!.x;
    expect(x('7')).toBeLessThan(x('65'));
  });

  it('S14 fixture labels are language-neutral', () => {
    for (const slug of SLUGS) for (const t of of(slug, 'text')) expect(t.text).toMatch(/^[0-9A-Za-z+=<>/. -]+$/);
  });
});
