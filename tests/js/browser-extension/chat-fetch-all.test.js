/**
 * chat-search.js の fetchAllChatReplays のテスト
 *
 * YouTube のチャットリプレイAPIを、1ページ20件・時刻指定ありの模擬サーバーで代替する。
 */
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({ state: { videoDuration: 0 }, videoId: 'abcdefghijk' }));

vi.mock('../../../browser-extension/src/content/state.js', () => ({ default: mocks.state }));
vi.mock('../../../browser-extension/src/content/utils.js', () => ({
  getVideoId: () => mocks.videoId,
  escapeHtml: vi.fn(),
  formatTimestampMsec: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/ui.js', () => ({ updateTriggerButtonState: vi.fn() }));
vi.mock('../../../browser-extension/src/content/subtitle-panel.js', () => ({
  hideSubtitlePanel: vi.fn(), isSubtitlePanelVisible: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/highlight.js', () => ({
  hideHighlightPanel: vi.fn(), isHighlightPanelVisible: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/page-bridge-loader.js', () => ({ ensurePageBridge: vi.fn() }));
vi.mock('../../../browser-extension/src/content/api.js', () => ({ sendChatReplayDataToServer: vi.fn() }));

const { fetchAllChatReplays } = await import('../../../browser-extension/src/content/chat-search.js');

const VIDEO_ID = 'abcdefghijk';
const PAGE_SIZE = 20;

// continuation は次に読む位置（件目）を表す。時刻の指定があれば、その時刻以降の最初の位置から返す。
// 実際のAPIと同じく、continuation の位置より前の時刻を指定しても、前には戻らない
function mockChatServer(offsets, { onRequest } = {}) {
  globalThis.fetch = vi.fn(async (_url, { body }) => {
    const { continuation, currentPlayerState } = JSON.parse(body);
    const override = onRequest?.(continuation, currentPlayerState);
    if (override) return override;
    let from = Number(continuation);
    if (currentPlayerState) {
      const found = offsets.findIndex(t => t >= Number(currentPlayerState.playerOffsetMs));
      from = Math.max(from, found < 0 ? offsets.length : found);
    }
    const to = from + PAGE_SIZE;
    return {
      ok: true,
      json: async () => ({
        continuationContents: {
          liveChatContinuation: {
            actions: offsets.slice(from, to).map((t, i) => ({
              replayChatItemAction: {
                videoOffsetTimeMsec: String(t),
                actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: { message: { runs: [{ text: `m${from + i}` }] } } } } }],
              },
            })),
            continuations: to < offsets.length
              ? [{ liveChatReplayContinuationData: { continuation: String(to) } }]
              : [],
          },
        },
      }),
    };
  });
}

const messages = count => Array.from({ length: count }, (_, i) => `m${i}`);

describe('fetchAllChatReplays', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mocks.videoId = VIDEO_ID;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('100ページを超えるチャットを、欠けも重複もなく時刻順に取得する', async () => {
    mocks.state.videoDuration = 3600;
    const offsets = Array.from({ length: 5000 }, (_, i) => i * 720); // 60分に5000件 = 250ページ
    mockChatServer(offsets);

    const chats = await fetchAllChatReplays(VIDEO_ID, '0');

    expect(chats.map(c => c.message)).toEqual(messages(5000));
    expect(chats.map(c => c.timestamp)).toEqual(offsets);
  });

  it('動画の長さが分からなくても最後まで取得する', async () => {
    mocks.state.videoDuration = 0;
    mockChatServer(Array.from({ length: 3000 }, (_, i) => i * 1000));

    const chats = await fetchAllChatReplays(VIDEO_ID, '0');

    expect(chats.map(c => c.message)).toEqual(messages(3000));
  });

  it('区切りちょうどの時刻や動画の長さより後のチャット、チャットの無い区間があっても過不足がない', async () => {
    mocks.state.videoDuration = 1800;
    const offsets = [
      ...Array.from({ length: 30 }, (_, i) => i * 10),
      ...Array(45).fill(300000),
      ...Array.from({ length: 30 }, (_, i) => 1790000 + i * 1000),
    ];
    mockChatServer(offsets);

    const chats = await fetchAllChatReplays(VIDEO_ID, '0');

    expect(chats.map(c => c.message)).toEqual(messages(offsets.length));
  });

  it('チャットが少なく、1ページ目が複数の区間にまたがっても欠けない', async () => {
    mocks.state.videoDuration = 6837;
    const offsets = Array.from({ length: 110 }, (_, i) => i * 60000); // 1分に1件 = 1ページ目が20分ぶん
    mockChatServer(offsets);

    const chats = await fetchAllChatReplays(VIDEO_ID, '0');

    expect(chats.map(c => c.timestamp)).toEqual(offsets);
  });

  it('1ページ目が最後の区間まで届いていても、残りを取得する', async () => {
    mocks.state.videoDuration = 1200;
    const offsets = Array.from({ length: 25 }, (_, i) => i * 50000);
    mockChatServer(offsets);

    const chats = await fetchAllChatReplays(VIDEO_ID, '0');

    expect(chats.map(c => c.timestamp)).toEqual(offsets);
  });

  it('途中の区間が取得できなければ、欠けたまま返さずエラーにする', async () => {
    vi.useFakeTimers();
    mocks.state.videoDuration = 3600;
    mockChatServer(Array.from({ length: 5000 }, (_, i) => i * 720), {
      onRequest: (_c, player) => (player?.playerOffsetMs === '1200000' ? { ok: false, status: 500 } : null),
    });

    const result = expect(fetchAllChatReplays(VIDEO_ID, '0')).rejects.toThrow('最後まで取得できませんでした');
    await vi.runAllTimersAsync();
    await result;
  });

  it('同じページを指し続ける応答では、終わらなくならずにエラーにする', async () => {
    mocks.state.videoDuration = 0;
    mockChatServer(Array.from({ length: 100 }, (_, i) => i * 1000), {
      onRequest: () => ({
        ok: true,
        json: async () => ({
          continuationContents: {
            liveChatContinuation: { actions: [], continuations: [{ liveChatReplayContinuationData: { continuation: 'same' } }] },
          },
        }),
      }),
    });

    await expect(fetchAllChatReplays(VIDEO_ID, '0')).rejects.toThrow('最後まで取得できませんでした');
  });

  it('取得の途中で別の動画に移ったら中断する', async () => {
    mocks.state.videoDuration = 3600;
    let requests = 0;
    mockChatServer(Array.from({ length: 5000 }, (_, i) => i * 720), {
      onRequest: () => { if (++requests === 20) mocks.videoId = 'zzzzzzzzzzz'; },
    });

    await expect(fetchAllChatReplays(VIDEO_ID, '0')).rejects.toThrow('動画が変更された');
    expect(requests).toBeLessThan(40);
  });
});
