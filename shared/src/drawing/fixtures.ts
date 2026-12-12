// 시드 시나리오 5개의 `internal.drawing` 묘사(db/seed/scenarios/<slug>.json)를 손으로 옮긴 도형 스펙 (#116).
// #117·#118 의 목(MOCK) 응답으로 다시 쓴다. 라벨은 숫자·기호·A/B 만 써서 ko·en 이 한 벌을 같이 쓴다.
import type { BriefKind } from '../brief.ts';
import type { DrawingColor, DrawingShape, DrawingSpec } from './spec.ts';

const line = (x1: number, y1: number, x2: number, y2: number, stroke?: DrawingColor): DrawingShape =>
  ({ kind: 'line', x1, y1, x2, y2, ...(stroke && { stroke }) });
const text = (x: number, y: number, t: string, size = 16): DrawingShape => ({ kind: 'text', x, y, text: t, size, anchor: 'middle' });
const mark = (m: 'x' | 'dot', x: number, y: number, size: number): DrawingShape => ({ kind: 'mark', mark: m, x, y, size });
/** 직사각형 (x, y, w, h) 를 n 등분하는 세로선 n-1 개. */
const splits = (x: number, y: number, w: number, h: number, n: number, stroke?: DrawingColor) =>
  Array.from({ length: n - 1 }, (_, k) => line(x + (w * (k + 1)) / n, y, x + (w * (k + 1)) / n, y + h, stroke));
/** 중심을 지나는 지름. deg 는 wedge 와 같은 각도(0 = 12시, 시계 방향). */
const diameter = (cx: number, cy: number, r: number, deg: number) => {
  const dx = Math.round(r * Math.sin((deg * Math.PI) / 180) * 100) / 100;
  const dy = Math.round(r * Math.cos((deg * Math.PI) / 180) * 100) / 100;
  return line(cx - dx, cy + dy, cx + dx, cy - dy);
};

// 시도 1: 원 8개, 6개에 점, 모두 x표. 시도 2: 2/4·1/8 이 적힌 원 8개, 4등분 막대 4개, 10등분(회색)을 8등분으로 고친 막대, 막대마다 x표.
const GABRIEL_A1 = [90, 200].flatMap(cy => [45, 115, 185, 255].map(cx => [cx, cy] as const));
const GABRIEL_A2 = [40, 130].flatMap(cy => [365, 440, 515, 590].map(cx => [cx, cy] as const));
const GABRIEL_BARS = [210, 245, 280, 315, 350];
const gabriel: DrawingSpec = {
  v: 1, w: 640, h: 400,
  shapes: [
    ...GABRIEL_A1.map(([cx, cy]): DrawingShape => ({ kind: 'circle', cx, cy, r: 28 })),
    ...GABRIEL_A1.slice(0, 6).map(([cx, cy]) => mark('dot', cx, cy - 14, 8)),
    ...GABRIEL_A1.map(([cx, cy]) => mark('x', cx, cy, 48)),
    line(320, 20, 320, 380, 'gray'),
    ...GABRIEL_A2.map(([cx, cy]): DrawingShape => ({ kind: 'circle', cx, cy, r: 18 })),
    ...GABRIEL_A2.flatMap(([cx, cy]) => [text(cx, cy + 36, '2/4', 13), text(cx, cy + 52, '1/8', 13)]),
    ...GABRIEL_BARS.map((y): DrawingShape => ({ kind: 'rect', x: 345, y, w: 260, h: 24 })),
    ...GABRIEL_BARS.slice(0, 4).flatMap(y => splits(345, y, 260, 24, 4)),
    ...splits(345, 350, 260, 24, 10, 'gray'),
    ...splits(345, 350, 260, 24, 8),
    ...GABRIEL_BARS.map(y => mark('x', 622, y + 12, 16)),
  ],
};

// 십자로 4등분한 원과 8등분한 원, 각각 한 조각 색칠, "1/4"·"1/8", 옆에 "8>4".
const hajun: DrawingSpec = {
  v: 1, w: 480, h: 260,
  shapes: [
    { kind: 'wedge', cx: 120, cy: 120, r: 90, from: 0, to: 90, fill: 'orange' },
    { kind: 'wedge', cx: 330, cy: 120, r: 90, from: 0, to: 45, fill: 'orange' },
    { kind: 'circle', cx: 120, cy: 120, r: 90 },
    { kind: 'circle', cx: 330, cy: 120, r: 90 },
    ...[0, 90].map(deg => diameter(120, 120, 90, deg)),
    ...[0, 45, 90, 135].map(deg => diameter(330, 120, 90, deg)),
    text(120, 240, '1/4', 18),
    text(330, 240, '1/8', 18),
    text(450, 126, '8>4', 18),
  ],
};

// 4등분해 3칸 색칠한 빨간 직사각형(3/4), 6등분해 3칸 색칠한 파란 직사각형(3/6), 4+6=10·3+3=6 으로 만든 6/10.
const pieces = (x: number, part: number, n: number, color: DrawingColor) =>
  Array.from({ length: n }, (_, k): DrawingShape => ({ kind: 'rect', x: x + part * k, y: 40, w: part, h: 80, stroke: color, fill: color }));
const jiwoo: DrawingSpec = {
  v: 1, w: 480, h: 300,
  shapes: [
    ...pieces(30, 48, 3, 'red'),
    { kind: 'rect', x: 30, y: 40, w: 192, h: 80, stroke: 'red' },
    ...splits(30, 40, 192, 80, 4, 'red'),
    text(126, 150, '3/4'),
    ...pieces(258, 32, 3, 'blue'),
    { kind: 'rect', x: 258, y: 40, w: 192, h: 80, stroke: 'blue' },
    ...splits(258, 40, 192, 80, 6, 'blue'),
    text(354, 150, '3/6'),
    text(240, 200, '4+6=10', 18),
    text(240, 235, '3+3=6', 18),
    text(240, 275, '6/10', 22),
  ],
};

// A 식탁: 얼굴 3개, 3등분한 막대 2개, 한 칸씩 음영. B 식탁: 동그라미 6개, 6등분한 막대 4개, 한 칸씩 음영.
const face = (cx: number, cy: number): DrawingShape[] => [
  { kind: 'circle', cx, cy, r: 24 }, mark('dot', cx - 8, cy - 6, 5), mark('dot', cx + 8, cy - 6, 5), line(cx - 9, cy + 9, cx + 9, cy + 9),
];
const bar = (x: number, y: number, w: number, h: number, n: number): DrawingShape[] => [
  { kind: 'rect', x, y, w: w / n, h, fill: 'orange' }, { kind: 'rect', x, y, w, h }, ...splits(x, y, w, h, n),
];
const noah: DrawingSpec = {
  v: 1, w: 640, h: 360,
  shapes: [
    text(30, 40, 'A', 24),
    ...[70, 150, 230].flatMap(cx => face(cx, 90)),
    ...[150, 220].flatMap(y => bar(40, y, 240, 36, 3)),
    text(350, 40, 'B', 24),
    ...[370, 420, 470, 520, 570, 620].map((cx): DrawingShape => ({ kind: 'circle', cx, cy: 90, r: 18 })),
    ...[140, 190, 240, 290].flatMap(y => bar(350, y, 240, 36, 6)),
  ],
};

// 0 과 1 을 적지 않고 그 사이도 나누지 않은 자 하나에 "7"·"65" 만, 옆에 "65 > 7".
const seoyeon: DrawingSpec = {
  v: 1, w: 480, h: 200,
  shapes: [
    { kind: 'rect', x: 40, y: 60, w: 400, h: 40 },
    text(120, 125, '7'),
    text(360, 125, '65'),
    text(240, 175, '65 > 7', 20),
  ],
};

export const SEED_DRAWINGS: Record<'gabriel' | 'hajun' | 'jiwoo' | 'noah' | 'seoyeon', DrawingSpec> = { gabriel, hajun, jiwoo, noah, seoyeon };

/** 시드 시나리오가 아닐 때(새 시나리오·slug 없음)의 목 응답. 입력한 묘사를 그린 것으로 오해하지 않게 "MOCK" 이라고만 쓴다. */
export const MOCK_DRAWING: DrawingSpec = {
  v: 1, w: 320, h: 200,
  shapes: [{ kind: 'rect', x: 20, y: 20, w: 280, h: 160, stroke: 'gray' }, { kind: 'text', x: 160, y: 108, text: 'MOCK', size: 24, anchor: 'middle' }],
};

/** 안내 그림(#211)의 목 응답: 종류와 "고칠 점" 유무마다 라벨과 캔버스 크기가 달라, 대화 중 그림과도 서로도 섞이지 않는다. */
const mockBrief = (label: string, w: number, h: number): DrawingSpec => ({
  v: 1, w, h,
  shapes: [{ kind: 'rect', x: 20, y: 20, w: w - 40, h: h - 40, stroke: 'blue' }, { kind: 'text', x: w / 2, y: h / 2, text: label, size: 24, anchor: 'middle' }],
});
export const MOCK_BRIEF_DRAWINGS: Record<BriefKind, { first: DrawingSpec; revised: DrawingSpec }> = {
  problem: { first: mockBrief('MOCK problem', 360, 160), revised: mockBrief('MOCK problem 2', 360, 180) },
  solution: { first: mockBrief('MOCK solution', 400, 220), revised: mockBrief('MOCK solution 2', 400, 240) },
};
