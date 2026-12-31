/**
 * 動画を移ったときの字幕の扱いのテスト（subtitle-panel.js / page-bridge-loader.js）
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  state: { currentSubtitles: [], currentCaptionTracks: [], pageBridgeReady: null },
  videoId: 'aaaaaaaaaaa',
  send: vi.fn(),
}));

globalThis.chrome = { runtime: { getURL: path => path } };

vi.mock('../../../browser-extension/src/content/state.js', () => ({ default: mocks.state }));
vi.mock('../../../browser-extension/src/content/utils.js', () => ({
  getVideoId: () => mocks.videoId,
  escapeHtml: text => text,
  formatSubtitleTime: String,
}));
vi.mock('../../../browser-extension/src/content/api.js', () => ({
  loadYcsApiSettings: vi.fn(),
  sendSubtitlesToServer: mocks.send,
  isExtensionContextValid: vi.fn(() => true),
  missingTokenMessage: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/ui.js', () => ({ updateTriggerButtonState: vi.fn() }));
vi.mock('../../../browser-extension/src/content/chat-search.js', () => ({
  hideChatSearchPanel: vi.fn(), isChatSearchPanelVisible: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/highlight.js', () => ({
  hideHighlightPanel: vi.fn(), isHighlightPanelVisible: vi.fn(),
}));

const { fetchTimedText, ensurePageBridge } = await import('../../../browser-extension/src/content/page-bridge-loader.js');
const { showSubtitlePanel, resetSubtitlePanelForVideoChange, isSubtitlePanelVisible } =
  await import('../../../browser-extension/src/content/subtitle-panel.js');

// jsdom の postMessage は event.source を設定しないため、拡張と同じ source: window で直接送る
const respond = data => window.dispatchEvent(new MessageEvent('message', { data, source: window }));
const respondText = (videoId, text, lang = 'ja') => respond({
  type: 'YCS_TIMEDTEXT_RESPONSE', videoId, lang, segments: [{ start: 1, duration: 1, text }],
});
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

async function openPanelUntilTextRequested() {
  const shown = showSubtitlePanel();
  await flush();
  respond({ type: 'YCS_CAPTION_TRACKS_RESPONSE', playabilityStatus: 'OK', tracks: [{ languageCode: 'ja', name: '日本語' }] });
  await flush();
  return { shown };
}

beforeEach(() => {
  mocks.videoId = 'aaaaaaaaaaa';
  mocks.state.currentSubtitles = [];
  mocks.state.pageBridgeReady = Promise.resolve();
  mocks.send.mockClear();
  resetSubtitlePanelForVideoChange();
});

describe('fetchTimedText', () => {
  it('別の動画・別の言語の応答は受け取らず、要求した字幕の応答を待つ', async () => {
    const promise = fetchTimedText('bbbbbbbbbbb', 'ja');
    respondText('aaaaaaaaaaa', '別の動画');
    respondText('bbbbbbbbbbb', '別の言語', 'en');
    respondText('bbbbbbbbbbb', '正しい字幕');

    expect((await promise)[0].text).toBe('正しい字幕');
  });

  it('言語の指定が空なら日本語として扱う', async () => {
    const promise = fetchTimedText('bbbbbbbbbbb', '');
    respondText('bbbbbbbbbbb', '日本語の字幕');
    expect((await promise)[0].text).toBe('日本語の字幕');
  });
});

describe('ensurePageBridge', () => {
  it('何度呼んでも page-bridge.js を1回しか読み込まない', () => {
    mocks.state.pageBridgeReady = null;
    const append = vi.spyOn(document.documentElement, 'appendChild').mockImplementation(node => node);
    ensurePageBridge();
    ensurePageBridge();
    expect(append).toHaveBeenCalledTimes(1);
    append.mockRestore();
  });
});

describe('字幕パネル', () => {
  it('動画が変わったら、パネルを閉じて前の動画の字幕の表示を消す', async () => {
    const { shown } = await openPanelUntilTextRequested();
    respondText('aaaaaaaaaaa', '前の動画の歌詞');
    await shown;
    const results = document.querySelector('#stp-results');
    expect(results.textContent).toContain('前の動画の歌詞');
    expect(mocks.send).toHaveBeenCalledTimes(1);

    mocks.videoId = 'bbbbbbbbbbb';
    resetSubtitlePanelForVideoChange();

    expect(isSubtitlePanelVisible()).toBe(false);
    expect(results.textContent).not.toContain('前の動画の歌詞');
  });

  it('取得の途中で動画が変わったら、前の動画の字幕を取り込まない', async () => {
    const { shown } = await openPanelUntilTextRequested();
    mocks.videoId = 'bbbbbbbbbbb';
    resetSubtitlePanelForVideoChange();
    respondText('aaaaaaaaaaa', '前の動画の歌詞');
    await shown;

    expect(mocks.state.currentSubtitles).toEqual([]);
    expect(document.querySelector('#stp-results').textContent).not.toContain('前の動画の歌詞');
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
