// #211: the SVG string of the fill command's review page. The page has no script, and no text may become markup.
// That it draws what StudentDrawing draws is checked in client/src/components/StudentDrawing.svg.test.tsx.
import { describe, expect, it } from 'vitest';
import { drawingSvg } from './svg.ts';

describe('drawingSvg', () => {
  it('draws the shapes in order inside the spec\'s canvas, named by the label', () => {
    expect(drawingSvg({ v: 1, w: 300, h: 120, shapes: [{ kind: 'rect', x: 10, y: 20, w: 30, h: 40, fill: 'red' }, { kind: 'text', x: 5, y: 6, text: '1/4' }] }, 'A'))
      .toBe('<svg class="drawing" viewBox="0 0 300 120" role="img" aria-label="A" stroke-linecap="round">'
        + '<rect x="10" y="20" width="30" height="40" stroke="#16182D" stroke-width="2" fill="#C2412D" fill-opacity="0.35"></rect>'
        + '<text x="5" y="6" font-size="16" text-anchor="start" fill="#16182D">1/4</text></svg>');
  });
  it('text and label are escaped', () => {
    const svg = drawingSvg({ v: 1, w: 100, h: 100, shapes: [{ kind: 'text', x: 1, y: 1, text: `</text><script>"x"&'y'` }] }, '"><img src=x>&');
    expect(svg).not.toMatch(/<script|<img/);
    expect(svg).toContain('&lt;/text&gt;&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;');
    expect(svg).toContain('aria-label="&quot;&gt;&lt;img src=x&gt;&amp;"');
  });
});
