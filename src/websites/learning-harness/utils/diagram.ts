import { Resvg } from '@resvg/resvg-js';

const WIDTH = 1200;

/** Turns an SVG into a PNG in base64, so it looks the same everywhere. Throws when it can't be drawn. */
export function renderDiagram(svg: string): string {
  if (/<(image|foreignObject|script|style)\b/i.test(svg)) {
    throw new Error('Use only shapes, paths, markers and text');
  }
  const complete = /\bxmlns=/.test(svg)
    ? svg
    : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  const picture = new Resvg(complete, {
    fitTo: { mode: 'width', value: WIDTH },
    background: 'white',
    font: { defaultFontFamily: 'DejaVu Sans', sansSerifFamily: 'DejaVu Sans' },
  }).render();
  if (picture.height > WIDTH * 1.25) throw new Error('Too tall for the page');
  return picture.asPng().toString('base64');
}
