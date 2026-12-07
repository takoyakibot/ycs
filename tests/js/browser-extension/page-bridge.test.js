/**
 * page-bridge.js のチャットcontinuation取得のテスト
 *
 * window.ytInitialData は最初のページ読み込み時にしか設定されず、SPA遷移後も前の動画のまま残る。
 * 要求された動画と一致しないときは、ytInitialData を使わず next API で取り直すことを確認する。
 */
import { vi, describe, it, expect, beforeAll, afterEach } from 'vitest';

// フィールド1に文字列を持つだけの protobuf（オフセット項目なし）を base64url にしたもの
function makeToken(text) {
  const bytes = [0x0a, text.length, ...[...text].map(c => c.charCodeAt(0))];
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function watchData(videoId, token) {
  return {
    currentVideoEndpoint: { watchEndpoint: { videoId } },
    contents: {
      twoColumnWatchNextResults: {
        conversationBar: {
          liveChatRenderer: {
            continuations: [{ reloadContinuationData: { continuation: token } }],
          },
        },
      },
    },
  };
}

function requestContinuation(videoId) {
  return new Promise((resolve) => {
    function handler(event) {
      if (event.data?.type === 'YCS_CHAT_CONTINUATION_RESPONSE' && event.data.videoId === videoId) {
        window.removeEventListener('message', handler);
        resolve(event.data.continuation);
      }
    }
    window.addEventListener('message', handler);
    // jsdom の postMessage は event.source を設定しないため、拡張と同じ source: window の要求を直接送る
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'YCS_GET_CHAT_CONTINUATION', videoId },
      source: window,
    }));
  });
}

const TOKEN_A = makeToken('videoA-chat');
const TOKEN_B = makeToken('videoB-chat');

beforeAll(async () => {
  await import('../../../browser-extension/page-bridge.js');
});

afterEach(() => {
  delete window.ytInitialData;
});

describe('YCS_GET_CHAT_CONTINUATION', () => {
  it('ytInitialData が要求された動画のものならそれを使い、API を呼ばない', async () => {
    window.ytInitialData = watchData('aaaaaaaaaaa', TOKEN_A);
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const continuation = await requestContinuation('aaaaaaaaaaa');

    expect(continuation).toBe(TOKEN_A);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SPA遷移で ytInitialData が前の動画のままなら、next API で対象動画のcontinuationを取得する', async () => {
    window.ytInitialData = watchData('aaaaaaaaaaa', TOKEN_A);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => watchData('bbbbbbbbbbb', TOKEN_B),
    });

    const continuation = await requestContinuation('bbbbbbbbbbb');

    expect(continuation).toBe(TOKEN_B);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/youtubei/v1/next');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).videoId).toBe('bbbbbbbbbbb');
  });

  it('next API が別の動画のデータを返したら continuation を返さない', async () => {
    window.ytInitialData = watchData('aaaaaaaaaaa', TOKEN_A);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => watchData('aaaaaaaaaaa', TOKEN_A),
    });

    const continuation = await requestContinuation('bbbbbbbbbbb');

    expect(continuation).toBeNull();
  });

  it('チャットの無い動画では null を返す', async () => {
    window.ytInitialData = { currentVideoEndpoint: { watchEndpoint: { videoId: 'aaaaaaaaaaa' } }, contents: {} };

    const continuation = await requestContinuation('aaaaaaaaaaa');

    expect(continuation).toBeNull();
  });
});
