// 학생 그림 도형 스펙 v1 (#116, ADR-0005). 수학 부품이 아니라 기본 도형이며, 클라이언트는 검증된 스펙만 SVG 요소로 그린다.
// 좌표는 선언된 캔버스(w×h)의 절대값이다. 기본값을 채우지 않는다: parse 결과가 입력과 같고, 생략된 값은 렌더러가 정한다.
import { z } from 'zod';

export const DRAWING_COLORS = ['black', 'gray', 'red', 'blue', 'green', 'orange'] as const;
export const DRAWING_LIMITS = { canvasMin: 100, canvasMax: 800, shapes: 200, text: 40, sw: [1, 8], size: [8, 48], mark: [4, 64] } as const;
const L = DRAWING_LIMITS;

const Canvas = z.int().min(L.canvasMin).max(L.canvasMax);
const Coord = z.number().min(0).max(L.canvasMax);
const Length = z.number().min(1).max(L.canvasMax);
const Radius = z.number().min(1).max(L.canvasMax / 2);
const Angle = z.number().min(0).max(360);
const Color = z.enum(DRAWING_COLORS);
const Sw = z.number().min(L.sw[0]).max(L.sw[1]);

const Rect = z.strictObject({ kind: z.literal('rect'), x: Coord, y: Coord, w: Length, h: Length, stroke: Color.optional(), fill: Color.optional(), sw: Sw.optional() });
const Circle = z.strictObject({ kind: z.literal('circle'), cx: Coord, cy: Coord, r: Radius, stroke: Color.optional(), fill: Color.optional(), sw: Sw.optional() });
const Line = z.strictObject({ kind: z.literal('line'), x1: Coord, y1: Coord, x2: Coord, y2: Coord, stroke: Color.optional(), sw: Sw.optional() });
// 라벨은 유일한 자유 문자열이다. PostgreSQL jsonb 가 저장하지 못하는 NUL 과 짝 없는 서러게이트는 받지 않는다(#118 R1-F1).
const Label = z.string().min(1).max(L.text).refine(s => !s.includes('\0') && !/\p{Cs}/u.test(s), 'no NUL or unpaired surrogate');
const Text = z.strictObject({
  kind: z.literal('text'), x: Coord, y: Coord, text: Label,
  size: z.number().min(L.size[0]).max(L.size[1]).optional(), fill: Color.optional(), anchor: z.enum(['start', 'middle', 'end']).optional(),
});
const Mark = z.strictObject({ kind: z.literal('mark'), mark: z.enum(['x', 'dot']), x: Coord, y: Coord, size: z.number().min(L.mark[0]).max(L.mark[1]).optional(), stroke: Color.optional() });
// 최소 1° 는 부동소수 뺄셈 오차(1.4 - 0.4 = 0.9999999999999999)만큼 봐준다. 0.9999° 같은 실제로 작은 부채꼴은 그대로 거절한다.
const SWEEP_ROUNDOFF = 1e-9;
/** 부채꼴. 각도는 도(°), 0 = 12시 방향, 시계 방향. 1° 이상 한 바퀴 미만이고, 한 바퀴 전체는 circle 이다. */
const Wedge = z.strictObject({ kind: z.literal('wedge'), cx: Coord, cy: Coord, r: Radius, from: Angle, to: Angle, fill: Color, stroke: Color.optional(), sw: Sw.optional() })
  .refine(s => s.to - s.from >= 1 - SWEEP_ROUNDOFF && s.to - s.from < 360, { path: ['to'], message: 'a sweep of at least 1° and less than a full turn' });

const Shape = z.discriminatedUnion('kind', [Rect, Circle, Line, Text, Mark, Wedge]);

/** 도형의 기준점: 이 점들이 캔버스 안에 있어야 한다. 반지름·표시 크기는 viewBox 가 자른다. */
function anchors(s: z.infer<typeof Shape>): [number, number][] {
  switch (s.kind) {
    case 'rect': return [[s.x, s.y], [s.x + s.w, s.y + s.h]];
    case 'line': return [[s.x1, s.y1], [s.x2, s.y2]];
    case 'circle': case 'wedge': return [[s.cx, s.cy]];
    case 'text': case 'mark': return [[s.x, s.y]];
  }
}

export const DrawingSpec = z.strictObject({ v: z.literal(1), w: Canvas, h: Canvas, shapes: z.array(Shape).min(1).max(L.shapes) })
  .superRefine((spec, ctx) => spec.shapes.forEach((s, i) => {
    if (anchors(s).some(([x, y]) => x > spec.w || y > spec.h)) ctx.addIssue({ code: 'custom', path: ['shapes', i], message: 'outside the canvas' });
  }));
export type DrawingSpec = z.infer<typeof DrawingSpec>;
export type DrawingShape = DrawingSpec['shapes'][number];
export type DrawingColor = (typeof DRAWING_COLORS)[number];
