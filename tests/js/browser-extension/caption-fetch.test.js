/**
 * 字幕の取得・切り出しのテスト
 */
import { vi, describe, it, expect } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) } };

const { extractSubtitleWindow } = await import('../../../browser-extension/src/content/caption-fetch.js');

describe('extractSubtitleWindow', () => {
  // サーバーの SubtitleFingerprintService::extractSubtitleWindow と同じ範囲であることを固定する
  it('開始1秒前から60秒後までに重なる字幕を取り出す', () => {
    const segments = [
      { start: 80, duration: 5, text: '曲前のトーク' },
      { start: 90, duration: 9, text: '99秒ちょうどに終わる' },
      { start: 95, duration: 5, text: '開始をまたぐ' },
      { start: 130, duration: 5, text: '30秒後' },
      { start: 159, duration: 5, text: '末尾' },
      { start: 160, duration: 5, text: '60秒ちょうどに始まる' },
    ];
    expect(extractSubtitleWindow(segments, 100)).toBe('開始をまたぐ 30秒後 末尾');
  });

  it('動画の先頭でも動く', () => {
    expect(extractSubtitleWindow([{ start: 0, duration: 2, text: '先頭' }], 0)).toBe('先頭');
  });
});
