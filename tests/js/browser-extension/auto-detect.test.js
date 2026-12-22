/**
 * auto-detect.js のテスト
 *
 * auto-detect.js は Chrome 拡張のモジュールに依存しているため、
 * テスト対象の純関数だけをインポートできるよう依存モジュールをモックする。
 */
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

// chrome API のグローバルモック
globalThis.chrome = {
  storage: { local: { get: vi.fn().mockResolvedValue({}) } },
  runtime: { getManifest: vi.fn().mockReturnValue({}) },
};

// auto-detect.js の依存モジュールをモック
vi.mock('../../../browser-extension/src/content/state.js', () => ({
  default: {},
}));
vi.mock('../../../browser-extension/src/content/edition.js', () => ({
  IS_GENERAL_EDITION: false,
}));
vi.mock('../../../browser-extension/src/content/chat-search.js', () => ({
  initChatDB: vi.fn(),
  loadChatDataForVideo: vi.fn(),
  getChatContinuation: vi.fn(),
  fetchAllChatReplays: vi.fn(),
  saveChatsToDB: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/timestamp-editor.js', () => ({
  pushMarkerHistory: vi.fn(),
  updateTimestampList: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/volume-graph.js', () => ({
  drawVolumeGraph: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/timestamp-io.js', () => ({
  saveMarkersToStorage: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/api.js', () => ({
  sendChatReplayDataToServer: vi.fn(),
}));

const {
  isClapMessage,
  isEmojiOnlyMessage,
  detectClapBursts,
  buildChatBuckets,
  handleChatsSaved,
  chatsPerMinute,
  minClapsForDensity,
  chatOnlyDetectSongStarts,
  fuseSegmentsWithChat,
} = await import('../../../browser-extension/src/content/auto-detect.js');
const { default: state } = await import('../../../browser-extension/src/content/state.js');
const { loadChatDataForVideo } = await import('../../../browser-extension/src/content/chat-search.js');
const { drawVolumeGraph } = await import('../../../browser-extension/src/content/volume-graph.js');

describe('isClapMessage', () => {
  it('基本パターン（CLAP_PATTERN）にマッチする', () => {
    expect(isClapMessage('888')).toBe(true);
    expect(isClapMessage('８８８')).toBe(true);
    expect(isClapMessage('8888888')).toBe(true);
    expect(isClapMessage('拍手')).toBe(true);
    expect(isClapMessage('ぱちぱち')).toBe(true);
    expect(isClapMessage('パチパチ')).toBe(true);
    expect(isClapMessage('clap')).toBe(true);
    expect(isClapMessage('CLAP')).toBe(true);
  });

  it('基本パターンにマッチしない通常メッセージ', () => {
    expect(isClapMessage('こんにちは')).toBe(false);
    expect(isClapMessage('88')).toBe(false);
    expect(isClapMessage('かわいい')).toBe(false);
  });

  it('追加パターンにマッチする', () => {
    // :_おめでとう: と :_よかった: は基本パターンにマッチしない独自パターン
    const extra = [':_おめでとう:', ':_よかった:'];
    expect(isClapMessage(':_おめでとう:', extra)).toBe(true);
    expect(isClapMessage(':_よかった:', extra)).toBe(true);
    expect(isClapMessage('素敵な歌声:_おめでとう:', extra)).toBe(true);
  });

  it('追加パターンにマッチしない', () => {
    const extra = [':_おめでとう:'];
    expect(isClapMessage('こんにちは', extra)).toBe(false);
    expect(isClapMessage(':_かわいい:', extra)).toBe(false);
  });

  it('追加パターンが空配列の場合は基本パターンのみで判定する', () => {
    expect(isClapMessage('888', [])).toBe(true);
    expect(isClapMessage('こんにちは', [])).toBe(false);
  });
});

describe('isEmojiOnlyMessage', () => {
  it('非ASCIIショートコードのみのメッセージを絵文字のみと判定する', () => {
    // EMOJI_SHORTCODE_RE はひらがな・カタカナを含むショートコードに対応
    expect(isEmojiOnlyMessage(':_ぱちぱち:')).toBe(true);
    expect(isEmojiOnlyMessage(':_カワイイ:')).toBe(true);
  });

  it('漢字を含むショートコードは誤判定防止のためマッチしない', () => {
    expect(isEmojiOnlyMessage(':_拍手:')).toBe(false);
    expect(isEmojiOnlyMessage(':今日は:')).toBe(false);
  });

  it('ASCIIショートコードのみのメッセージを絵文字のみと判定する', () => {
    expect(isEmojiOnlyMessage(':clap:')).toBe(true);
    expect(isEmojiOnlyMessage(':heart:')).toBe(true);
  });

  it('テキスト混在のメッセージは絵文字のみではない', () => {
    expect(isEmojiOnlyMessage('素敵:_ぱちぱち:')).toBe(false);
    expect(isEmojiOnlyMessage('hello :clap:')).toBe(false);
  });

  it('空文字列やnullはfalse', () => {
    expect(isEmojiOnlyMessage('')).toBe(false);
    expect(isEmojiOnlyMessage(null)).toBe(false);
    expect(isEmojiOnlyMessage(undefined)).toBe(false);
  });
});

describe('detectClapBursts', () => {
  // チャットデータのヘルパー: timestampはミリ秒
  function makeChat(timeSec, message) {
    return { timestamp: (timeSec + 5) * 1000, message }; // CHAT_DELAY_SEC=5 を加算
  }

  it('基本パターンで拍手バーストを検出する', () => {
    const chats = [
      makeChat(100, '888'),
      makeChat(101, '888'),
      makeChat(102, '888'),
      makeChat(103, '888'),
    ];
    const bursts = detectClapBursts(chats, 600);
    expect(bursts.length).toBe(1);
    expect(bursts[0]).toBeCloseTo(100, 0);
  });

  it('追加パターンで拍手バーストを検出する', () => {
    // :_おめでとう: は基本パターンにマッチしない独自絵文字
    const chats = [
      makeChat(200, ':_おめでとう:'),
      makeChat(201, ':_おめでとう:'),
      makeChat(202, ':_おめでとう:'),
    ];
    // 追加パターンなしでは検出されない
    const burstsWithout = detectClapBursts(chats, 600);
    expect(burstsWithout.length).toBe(0);

    // 追加パターンありで検出される
    const burstsWith = detectClapBursts(chats, 600, [':_おめでとう:']);
    expect(burstsWith.length).toBe(1);
    expect(burstsWith[0]).toBeCloseTo(200, 0);
  });

  it('基本パターンと追加パターンを混在で検出する', () => {
    const chats = [
      makeChat(300, '888'),
      makeChat(301, ':_おめでとう:'), // 追加パターンでのみマッチ
      makeChat(302, '拍手'),
    ];
    const bursts = detectClapBursts(chats, 600, [':_おめでとう:']);
    expect(bursts.length).toBe(1);
  });

  it('空のチャット配列は空の結果を返す', () => {
    const bursts = detectClapBursts([], 600);
    expect(bursts).toEqual([]);
  });
});

describe('buildChatBuckets', () => {
  function makeChat(timeSec, message) {
    return { timestamp: (timeSec + 5) * 1000, message };
  }

  it('追加パターンで拍手カウントが増える', () => {
    // :_よかった: は基本パターンにマッチしない独自絵文字
    const chats = [
      makeChat(5, ':_よかった:'),
      makeChat(6, ':_よかった:'),
      makeChat(7, '888'),
    ];

    // 追加パターンなし: :_よかった: は拍手としてカウントされない
    const bucketsWithout = buildChatBuckets(chats, 60, 10);
    const bucket0Without = bucketsWithout[0];
    expect(bucket0Without.clap).toBe(1); // 888 のみ

    // 追加パターンあり: :_よかった: も拍手としてカウントされる
    const bucketsWith = buildChatBuckets(chats, 60, 10, [':_よかった:']);
    const bucket0With = bucketsWith[0];
    expect(bucket0With.clap).toBe(3); // 888 + :_よかった: x 2
  });

  it('拍手にマッチしたメッセージは emojiOnly にカウントされない', () => {
    const chats = [
      makeChat(5, ':_よかった:'), // 追加パターンで拍手
    ];

    const buckets = buildChatBuckets(chats, 60, 10, [':_よかった:']);
    expect(buckets[0].clap).toBe(1);
    expect(buckets[0].emojiOnly).toBe(0);
  });
});

describe('handleChatsSaved', () => {
  const videoId = 'abcdefghijk';

  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', `/watch?v=${videoId}`);
    // チャット未取得のままヒートマップが「読み込み済み」になった状態
    state.videoDuration = 600;
    state.chatHeatmapLoaded = true;
    state.chatHeatmapBuckets = [];
    loadChatDataForVideo.mockReset();
    drawVolumeGraph.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('表示中の動画のチャットが保存されたらヒートマップを再計算する', async () => {
    loadChatDataForVideo.mockResolvedValue([
      { timestamp: 15000, message: '🎵🎵' },
      { timestamp: 16000, message: '🎶' },
    ]);

    handleChatsSaved(new CustomEvent('x', { detail: { videoId } }));
    // チャンネルハンドル取得のリトライ待ちを進める
    await vi.runAllTimersAsync();

    expect(state.chatHeatmapLoaded).toBe(true);
    expect(state.chatHeatmapBuckets.some(b => b.emojiOnly > 0)).toBe(true);
    expect(drawVolumeGraph).toHaveBeenCalled();
  });

  it('別の動画のチャットが保存された場合は何もしない', async () => {
    handleChatsSaved(new CustomEvent('x', { detail: { videoId: 'zzzzzzzzzzz' } }));
    await vi.runAllTimersAsync();

    expect(loadChatDataForVideo).not.toHaveBeenCalled();
    expect(state.chatHeatmapBuckets).toEqual([]);
  });
});

describe('チャットが少ない配信の自動検出', () => {
  function makeChat(timeSec, message) {
    return { timestamp: (timeSec + 5) * 1000, message };
  }

  // 60分の配信。1分あたり約4件で、絵文字が多く、曲の終わりに拍手が1〜2件だけ出る
  function makeSparseStream(clapTimes) {
    const chats = [];
    for (let t = 30; t < 3600; t += 15) {
      chats.push(makeChat(t, t % 30 === 0 ? ':_menta::_suki::_menta:' : 'いい歌'));
    }
    for (const t of clapTimes) chats.push(makeChat(t, ':clapping_hands::clapping_hands:'));
    return chats;
  }

  it('chatsPerMinute は動画内のチャット件数を分あたりに換算する', () => {
    const chats = Array.from({ length: 120 }, (_, i) => makeChat(i * 30, 'a'));
    expect(chatsPerMinute(chats, 3600)).toBeCloseTo(2, 5);
    expect(chatsPerMinute([], 3600)).toBe(0);
    expect(chatsPerMinute(chats, 0)).toBe(0);
    // 動画の範囲外（遅延補正で負になる・動画の長さを超える）は数えない
    expect(chatsPerMinute([{ timestamp: 1000, message: 'a' }, makeChat(4000, 'a')], 3600)).toBe(0);
  });

  it('minClapsForDensity はチャットが少ないほど拍手の必要件数を下げる', () => {
    expect(minClapsForDensity(3.8)).toBe(1);
    expect(minClapsForDensity(4.99)).toBe(1);
    expect(minClapsForDensity(5)).toBe(2);
    expect(minClapsForDensity(14.99)).toBe(2);
    expect(minClapsForDensity(15)).toBe(3);
    expect(minClapsForDensity(50)).toBe(3);
  });

  it('detectClapBursts は minClaps を指定すると1件の拍手もかたまりとして扱う', () => {
    const chats = [makeChat(100, '888'), makeChat(400, '888')];
    expect(detectClapBursts(chats, 600)).toEqual([]);
    expect(detectClapBursts(chats, 600, [], 1).map(Math.round)).toEqual([100, 400]);
  });

  it('チャットが少ない配信でも拍手ごとに曲の開始を推定する', () => {
    const claps = [600, 900, 1200, 1500, 1800, 2100];
    const result = chatOnlyDetectSongStarts(makeSparseStream(claps), 3600);
    // 冒頭曲の開始（絵文字区間の開始）と、各拍手の SPLIT_START_OFFSET_SEC(5秒) 後だけになる
    expect(result.starts).toHaveLength(claps.length + 1);
    expect(result.starts[0]).toBeLessThan(claps[0]);
    expect(result.starts.slice(1)).toEqual(claps.map(c => c + 5));
  });

  it('チャットが多い配信では1件だけの拍手を曲の切れ目にしない', () => {
    const chats = [];
    for (let t = 0; t < 600; t += 1) chats.push(makeChat(t, 'いい歌'));
    chats.push(makeChat(300, '888'));
    expect(minClapsForDensity(chatsPerMinute(chats, 600))).toBe(3);
    expect(detectClapBursts(chats, 600, [], minClapsForDensity(chatsPerMinute(chats, 600)))).toEqual([]);
    expect(chatOnlyDetectSongStarts(chats, 600).starts).not.toContain(305);
  });

  it('fuseSegmentsWithChat は allowMerge=false のとき拍手の無い曲間を結合しない', () => {
    const segments = [{ start: 0, end: 200 }, { start: 230, end: 500 }, { start: 530, end: 800 }];
    const bursts = [100, 350, 650]; // どれも曲間（200〜230, 500〜530）には無い
    expect(fuseSegmentsWithChat(segments, bursts, [], 10).mergedCount).toBeGreaterThan(0);
    const fused = fuseSegmentsWithChat(segments, bursts, [], 10, { allowMerge: false });
    expect(fused.mergedCount).toBe(0);
    expect(fused.starts).toEqual(expect.arrayContaining([0, 230, 530]));
  });
});

describe('配信末尾の拍手の後に曲の開始を置かない', () => {
  const clap = sec => ({ timestamp: (sec + 5) * 1000, message: '888' });
  const talk = sec => ({ timestamp: (sec + 5) * 1000, message: 'こんばんは' });
  const stream = claps => [...claps.map(clap), ...Array.from({ length: 20 }, (_, i) => talk(i * 170 + 40))];

  it('チャットのみ: 残り時間に曲が入らない最後の拍手の後は候補にしない', () => {
    const { starts } = chatOnlyDetectSongStarts(stream([600, 1200, 1800, 3450]), 3600);
    expect(starts).toContain(1805);
    expect(starts.filter(t => t > 3400)).toEqual([]);
  });

  it('チャットのみ: 最後の拍手の後でも曲が入る残り時間があれば候補に残す', () => {
    const { starts } = chatOnlyDetectSongStarts(stream([600, 1200, 1800, 3300]), 3600);
    expect(starts).toContain(3305);
  });

  it('音量+チャット: 拍手による分割も、拍手後に始まる区間も末尾では候補にしない', () => {
    const bursts = [600, 1200, 3450];
    const opts = { videoDurationSec: 3600 };
    const oneSegment = [{ start: 10, end: 3600 }];
    expect(fuseSegmentsWithChat(oneSegment, bursts, [], 10, opts).starts).toEqual([10, 605, 1205]);
    const talkSegment = [{ start: 1300, end: 3440 }, { start: 3470, end: 3590 }];
    expect(fuseSegmentsWithChat(talkSegment, bursts, [], 10, opts).starts).toEqual([1300]);
  });

  it('音量+チャット: 前に拍手が無い開始は、短い動画でも消さない', () => {
    const { starts } = fuseSegmentsWithChat([{ start: 10, end: 200 }], [195], [], 10, { videoDurationSec: 210 });
    expect(starts).toEqual([10]);
  });
});
