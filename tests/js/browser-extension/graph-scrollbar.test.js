import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// scrollbar-color / scrollbar-width が auto 以外だと Chrome は ::-webkit-scrollbar を無視する。
// YouTube はダークテーマで html に scrollbar-color を指定していて継承されるため、
// グラフ側で auto に戻さないと macOS ではスクロール中しかバーが出ない。
describe('グラフの横スクロールバー', () => {
  it.each(['content.js', 'content-general.js'])('%s は YouTube から継承した scrollbar-color を打ち消す', (file) => {
    const source = readFileSync(`browser-extension/${file}`, 'utf8');
    const rule = source.match(/\.vdg-canvas-container \{[^}]*\}/)[0];

    expect(rule).toMatch(/scrollbar-color:\s*auto/);
    expect(rule).toMatch(/scrollbar-width:\s*auto/);
    expect(source).toContain('.vdg-canvas-container::-webkit-scrollbar {');
  });
});
