import { describe, expect, it } from 'vitest';
import { renderDiagram } from './diagram.js';

const svg = (height: number, content = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 ${height}">${content}</svg>`;

describe('renderDiagram', () => {
  it('draws a PNG 1200 wide', () => {
    const png = Buffer.from(renderDiagram(svg(300, '<text x="20" y="40">Hi</text>')), 'base64');
    expect(png.toString('latin1', 1, 4)).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 600]);
  });

  it.each([
    ['too tall', svg(900)],
    ['not finished', '<svg'],
    ['with a file in it', svg(300, '<image href="/etc/hostname" />')],
  ])('rejects one that is %s', (_, drawing) => {
    expect(() => renderDiagram(drawing)).toThrow();
  });
});
