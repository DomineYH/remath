// 검증된 도형 스펙 → SVG 문자열(#211). 스크립트 없이 여는 채우기 CLI 의 검토 페이지용이다. 화면은 client 의 StudentDrawing 이 그리고,
// 둘이 같은 그림인지는 client/src/components/StudentDrawing.svg.test.tsx 가 지킨다.
import type { DrawingColor, DrawingShape, DrawingSpec } from './spec.ts';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** HTML 본문과 따옴표로 감싼 속성값에 넣을 글. */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ESC[c]);

const COLOR: Record<DrawingColor, string> = { black: '#16182D', gray: '#8A8DA3', red: '#C2412D', blue: '#3B3FD8', green: '#0F8C7E', orange: '#E8743B' };
const el = (name: string, attrs: Record<string, string | number>, body = '') =>
  `<${name}${Object.entries(attrs).map(([k, v]) => ` ${k}="${escapeHtml(String(v))}"`).join('')}>${body}</${name}>`;
const line = (s: { stroke?: DrawingColor; sw?: number }) => ({ stroke: COLOR[s.stroke ?? 'black'], 'stroke-width': s.sw ?? 2 });
const paint = (fill?: DrawingColor): Record<string, string | number> => fill ? { fill: COLOR[fill], 'fill-opacity': 0.35 } : { fill: 'none' };
const round = (n: number) => Math.round(n * 100) / 100;
const at = (cx: number, cy: number, r: number, deg: number) => `${round(cx + r * Math.sin((deg * Math.PI) / 180))} ${round(cy - r * Math.cos((deg * Math.PI) / 180))}`;

function shape(s: DrawingShape): string {
  switch (s.kind) {
    case 'rect': return el('rect', { x: s.x, y: s.y, width: s.w, height: s.h, ...line(s), ...paint(s.fill) });
    case 'circle': return el('circle', { cx: s.cx, cy: s.cy, r: s.r, ...line(s), ...paint(s.fill) });
    case 'line': return el('line', { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, ...line(s) });
    case 'text': return el('text', { x: s.x, y: s.y, 'font-size': s.size ?? 16, 'text-anchor': s.anchor ?? 'start', fill: COLOR[s.fill ?? 'black'] }, escapeHtml(s.text));
    case 'wedge': {
      const ends = s.to - s.from > 180 ? [(s.from + s.to) / 2, s.to] : [s.to];
      return el('path', { d: `M ${s.cx} ${s.cy} L ${at(s.cx, s.cy, s.r, s.from)} ${ends.map(deg => `A ${s.r} ${s.r} 0 0 1 ${at(s.cx, s.cy, s.r, deg)}`).join(' ')} Z`, ...line(s), ...paint(s.fill) });
    }
    case 'mark': {
      const size = s.size ?? 12, h = size / 2;
      if (s.mark === 'dot') return el('circle', { cx: s.x, cy: s.y, r: h, fill: COLOR[s.stroke ?? 'black'] });
      return el('g', line({ stroke: s.stroke }), el('line', { x1: s.x - h, y1: s.y - h, x2: s.x + h, y2: s.y + h }) + el('line', { x1: s.x - h, y1: s.y + h, x2: s.x + h, y2: s.y - h }));
    }
  }
}

export const drawingSvg = (spec: DrawingSpec, label: string): string =>
  el('svg', { class: 'drawing', viewBox: `0 0 ${spec.w} ${spec.h}`, role: 'img', 'aria-label': label, 'stroke-linecap': 'round' }, spec.shapes.map(shape).join(''));
