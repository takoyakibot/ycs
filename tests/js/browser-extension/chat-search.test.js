/**
 * chat-search.js のテスト
 *
 * IndexedDB は fake-indexeddb で代替し、UI 系の依存モジュールはモックする。
 */
import 'fake-indexeddb/auto';
import { vi, describe, it, expect, afterEach } from 'vitest';

globalThis.chrome = {
  storage: { local: { get: vi.fn().mockResolvedValue({}) } },
  runtime: { getManifest: vi.fn().mockReturnValue({}) },
};

vi.mock('../../../browser-extension/src/content/state.js', () => ({
  default: {},
}));
vi.mock('../../../browser-extension/src/content/edition.js', () => ({
  IS_GENERAL_EDITION: false,
}));
vi.mock('../../../browser-extension/src/content/ui.js', () => ({
  updateTriggerButtonState: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/subtitle-panel.js', () => ({
  hideSubtitlePanel: vi.fn(),
  isSubtitlePanelVisible: vi.fn().mockReturnValue(false),
}));
vi.mock('../../../browser-extension/src/content/highlight.js', () => ({
  hideHighlightPanel: vi.fn(),
  isHighlightPanelVisible: vi.fn().mockReturnValue(false),
}));
vi.mock('../../../browser-extension/src/content/page-bridge-loader.js', () => ({
  ensurePageBridge: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/api.js', () => ({
  sendChatReplayDataToServer: vi.fn(),
}));

const { saveChatsToDB, loadChatDataForVideo } = await import('../../../browser-extension/src/content/chat-search.js');
const { CHATS_SAVED_EVENT } = await import('../../../browser-extension/src/content/config.js');

describe('saveChatsToDB', () => {
  let listener;

  afterEach(() => {
    if (listener) window.removeEventListener(CHATS_SAVED_EVENT, listener);
    listener = null;
  });

  it('保存完了後に CHATS_SAVED_EVENT を videoId 付きで発火する', async () => {
    listener = vi.fn();
    window.addEventListener(CHATS_SAVED_EVENT, listener);

    await saveChatsToDB('abcdefghijk', [
      { timestamp: 1000, message: '🎵' },
      { timestamp: 2000, message: '888' },
    ]);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail).toEqual({ videoId: 'abcdefghijk' });
  });

  it('イベント発火時点でチャットは読み出せる状態になっている', async () => {
    let chatsAtEvent = null;
    listener = vi.fn(async () => {
      chatsAtEvent = await loadChatDataForVideo('bcdefghijkl');
    });
    window.addEventListener(CHATS_SAVED_EVENT, listener);

    await saveChatsToDB('bcdefghijkl', [{ timestamp: 1000, message: '🎵' }]);
    await vi.waitFor(() => expect(chatsAtEvent).not.toBeNull());

    expect(chatsAtEvent).toHaveLength(1);
    expect(chatsAtEvent[0].message).toBe('🎵');
  });

  it('空配列のときは保存もイベント発火もしない', async () => {
    listener = vi.fn();
    window.addEventListener(CHATS_SAVED_EVENT, listener);

    await saveChatsToDB('cdefghijklm', []);

    expect(listener).not.toHaveBeenCalled();
  });
});
