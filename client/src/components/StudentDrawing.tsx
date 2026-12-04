import type { DrawingColor, DrawingShape, DrawingSpec } from '@remath/shared';

// 종이는 다크 모드에서도 흰색이라 라이트 테마의 토큰 값(tokens.css)을 리터럴로 쓴다.
const COLOR: Record<DrawingColor, string> = { black: '#16182D', gray: '#8A8DA3', red: '#C2412D', blue: '#3B3FD8', green: '#0F8C7E', orange: '#E8743B' };

const line = (s: { stroke?: DrawingColor; sw?: number }) => ({ stroke: COLOR[s.stroke ?? 'black'], strokeWidth: s.sw ?? 2 });
// 칠은 반투명이라 순서와 상관없이 등분선이 보인다.
const paint = (fill?: DrawingColor) => (fill ? { fill: COLOR[fill], fillOpacity: 0.35 } : { fill: 'none' });
const round = (n: number) => Math.round(n * 100) / 100;
/** 각도 deg(0 = 12시, 시계 방향)의 원 위 점. */
const at = (cx: number, cy: number, r: number, deg: number) =>
  `${round(cx + r * Math.sin((deg * Math.PI) / 180))} ${round(cy - r * Math.cos((deg * Math.PI) / 180))}`;

function Shape({ s }: { s: DrawingShape }) {
  switch (s.kind) {
    case 'rect': return <rect x={s.x} y={s.y} width={s.w} height={s.h} {...line(s)} {...paint(s.fill)} />;
    case 'circle': return <circle cx={s.cx} cy={s.cy} r={s.r} {...line(s)} {...paint(s.fill)} />;
    case 'line': return <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} {...line(s)} />;
    case 'text': return <text x={s.x} y={s.y} fontSize={s.size ?? 16} textAnchor={s.anchor ?? 'start'} fill={COLOR[s.fill ?? 'black']}>{s.text}</text>;
    case 'wedge': {
      const d = `M ${s.cx} ${s.cy} L ${at(s.cx, s.cy, s.r, s.from)} A ${s.r} ${s.r} 0 ${s.to - s.from > 180 ? 1 : 0} 1 ${at(s.cx, s.cy, s.r, s.to)} Z`;
      return <path d={d} {...line(s)} {...paint(s.fill)} />;
    }
    case 'mark': {
      const size = s.size ?? 12, h = size / 2;
      if (s.mark === 'dot') return <circle cx={s.x} cy={s.y} r={h} fill={COLOR[s.stroke ?? 'black']} />;
      return <g {...line({ stroke: s.stroke })}><line x1={s.x - h} y1={s.y - h} x2={s.x + h} y2={s.y + h} /><line x1={s.x - h} y1={s.y + h} x2={s.x + h} y2={s.y - h} /></g>;
    }
  }
}

/** 학생 그림(#116, ADR-0005). 검증된 스펙만 받아 JSX SVG 요소로 그린다. 라벨은 텍스트 노드로만 들어간다. */
export function StudentDrawing({ spec, label }: { spec: DrawingSpec; label: string }) {
  return (
    <svg className="drawing" viewBox={`0 0 ${spec.w} ${spec.h}`} role="img" aria-label={label} strokeLinecap="round">
      {spec.shapes.map((s, i) => <Shape key={i} s={s} />)}
    </svg>
  );
}
