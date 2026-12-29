import { beforeEach, expect, test, vi } from 'vitest';

vi.mock('../../../browser-extension/src/content/chat-search.js', () => ({
    initChatDB: vi.fn(async () => {}),
    loadChatDataForVideo: vi.fn(async () => [{ message: '🍋🦈🎶', timestamp: 319000 }]),
    getChatContinuation: vi.fn(),
    fetchAllChatReplays: vi.fn(),
    saveChatsToDB: vi.fn(),
    hideChatSearchPanel: vi.fn(),
    isChatSearchPanelVisible: vi.fn(() => false),
    toggleChatSearchPanel: vi.fn(),
}));

let state, updateVideoDuration, drawVolumeGraph;

beforeEach(async () => {
    vi.resetModules();
    globalThis.chrome = {
        runtime: { id: 'x', sendMessage: vi.fn(), getURL: (p) => p },
        storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(), remove: vi.fn() } },
    };
    window.history.pushState({}, '', '/watch?v=PQieWfAlMSY');
    document.body.innerHTML = '<div id="owner"><a href="/@test">t</a></div>';
    const dir = '../../../browser-extension/src/content';
    state = (await import(`${dir}/state.js`)).default;
    ({ updateVideoDuration } = await import(`${dir}/utils.js`));
    ({ drawVolumeGraph } = await import(`${dir}/volume-graph.js`));
    const gradient = { addColorStop: () => {} };
    state.volumeCtx = new Proxy({}, {
        get: () => () => gradient,
        set: () => true,
    });
    state.volumeCanvas = { width: 1000, height: 60 };
});

const barTime = () =>
    (state.chatHeatmapBuckets.findIndex((b) => b.emojiOnly > 0) / state.chatHeatmapBuckets.length) * state.videoDuration;

test('前の動画の長さで作った棒を、正しい長さが分かったら作り直す', async () => {
    state.videoElement = { duration: 10800 };
    updateVideoDuration();
    await vi.waitFor(() => expect(state.chatHeatmapBuckets.length).toBe(1080));

    state.videoElement = { duration: 1800 };
    updateVideoDuration();
    await vi.waitFor(() => expect(state.chatHeatmapBuckets.length).toBe(180));
    expect(barTime()).toBeCloseTo(310, 0);
});

test('長さが変わらなければ作り直さない', async () => {
    state.videoElement = { duration: 1800 };
    updateVideoDuration();
    await vi.waitFor(() => expect(state.chatHeatmapLoaded).toBe(true));
    const buckets = state.chatHeatmapBuckets;

    state.videoElement = { duration: 1800.4 };
    updateVideoDuration();
    drawVolumeGraph();
    expect(state.chatHeatmapBuckets).toBe(buckets);
});
