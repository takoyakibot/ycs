/**
 * 字幕の取得・切り出しのテスト
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) } };

vi.mock('../../../browser-extension/src/content/page-bridge-loader.js', () => ({
  getCaptionTracksFromPage: vi.fn(),
  fetchTimedText: vi.fn(),
}));

const { getCaptionTracksFromPage } = await import('../../../browser-extension/src/content/page-bridge-loader.js');
const { extractSubtitleWindow, getCaptionTracks } = await import('../../../browser-extension/src/content/caption-fetch.js');

describe('extractSubtitleWindow', () => {
  // サーバーの SubtitleFingerprintService::extractSubtitleWindow と同じ範囲であることを固定する
  it('開始1秒前から120秒後までに重なる字幕を取り出す', () => {
    const segments = [
      { start: 80, duration: 5, text: '曲前のトーク' },
      { start: 90, duration: 9, text: '99秒ちょうどに終わる' },
      { start: 95, duration: 5, text: '開始をまたぐ' },
      { start: 130, duration: 5, text: '30秒後' },
      { start: 219, duration: 5, text: '末尾' },
      { start: 220, duration: 5, text: '120秒ちょうどに始まる' },
    ];
    expect(extractSubtitleWindow(segments, 100)).toBe('開始をまたぐ 30秒後 末尾');
  });

  it('動画の先頭でも動く', () => {
    expect(extractSubtitleWindow([{ start: 0, duration: 2, text: '先頭' }], 0)).toBe('先頭');
  });
});

describe('getCaptionTracks', () => {
  const respond = (body) => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => body });
  };
  const withTracks = {
    playabilityStatus: { status: 'OK' },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'ja', kind: 'asr', baseUrl: 'u' }] } },
  };

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('ページから取れなければ InnerTube の結果を使う', async () => {
    getCaptionTracksFromPage.mockRejectedValue(new Error('タイムアウト'));
    respond(withTracks);
    const { tracks, direct } = await getCaptionTracks('v');
    expect(tracks).toHaveLength(1);
    expect(direct).toBe(true);
  });

  it('InnerTube が再生可能と答え字幕がなければ「字幕なし」を返す', async () => {
    getCaptionTracksFromPage.mockRejectedValue(new Error('タイムアウト'));
    respond({ playabilityStatus: { status: 'OK' } });
    expect((await getCaptionTracks('v')).tracks).toEqual([]);
  });

  it.each([[{ playabilityStatus: { status: 'LOGIN_REQUIRED' } }], [{}]])(
    'InnerTube のエラー応答 %j は「字幕なし」とみなさずエラーにする', async (body) => {
      getCaptionTracksFromPage.mockRejectedValue(new Error('タイムアウト'));
      respond(body);
      await expect(getCaptionTracks('v')).rejects.toThrow('字幕の有無を確認できませんでした');
    });

  it('ページが字幕なしを示していれば、InnerTube が失敗しても「字幕なし」を返す', async () => {
    getCaptionTracksFromPage.mockResolvedValue([]);
    respond({ playabilityStatus: { status: 'LOGIN_REQUIRED' } });
    expect((await getCaptionTracks('v')).tracks).toEqual([]);
  });
});
