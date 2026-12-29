/**
 * 文字起こし（管理者版）の試行の選び方と、設定を変えた試行の流れのテスト
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) }, storage: { local: { get: vi.fn(), set: vi.fn() } } };

const record = {
  session: { running: false, cancelled: false }, transcribe: vi.fn(), hearingProblem: vi.fn(t => (t === '失敗' ? '聞き取れない' : '')),
  assertContinuable: vi.fn(), busyReason: vi.fn(), withSilentCapture: vi.fn(), recordWithAdRetry: vi.fn(),
};
vi.mock('../../../browser-extension/src/content/transcribe-record.js', () => record);

const { default: state } = await import('../../../browser-extension/src/content/state.js');
const { chooseAttempt, runAttempts, showTranscribedCandidates } = await import('../../../browser-extension/src/content/transcribe.js');

const attempt = (id, similarity, selected = false) => ({
  id, selected, settings: 'default', candidates: similarity ? [{ song_title: `曲${id}`, song_artist: '歌手', similarity }] : [],
});

beforeEach(() => {
  state.ycsApiToken = 'token';
  state.ycsServerUrl = 'https://example.test';
  record.transcribe.mockReset();
});

describe('chooseAttempt', () => {
  it('候補の類似度が最も高い試行を使う', () => {
    expect(chooseAttempt([attempt('a', 0), attempt('b', 0.1), attempt('c', 0.3)]).id).toBe('c');
  });

  it('人が選んだ試行を、類似度が低くても優先する', () => {
    expect(chooseAttempt([attempt('a', 0.3), attempt('b', 0.1, true)]).id).toBe('b');
  });

  it('候補がなくても、試行があれば返す', () => {
    expect(chooseAttempt([attempt('a', 0)]).id).toBe('a');
    expect(chooseAttempt([])).toBeNull();
  });
});

describe('runAttempts', () => {
  const run = async (texts, similarities) => {
    texts.forEach(t => record.transcribe.mockResolvedValueOnce(t));
    const queue = [...similarities];
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ attempt: attempt('x', queue.shift()) }) }));
    const saved = [];
    const problem = await runAttempts(new Blob(['a']), { videoId: 'v', sec: 65, playbackRate: 1 }, a => saved.push(a), () => {});
    return { problem, saved: saved.length, settings: record.transcribe.mock.calls.map(c => c[1]) };
  };

  it('0.15以上の候補が出たら、そこで終える', async () => {
    expect(await run(['歌詞'], [0.2])).toEqual({ problem: '', saved: 1, settings: ['default'] });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      video_id: 'v', start_sec: 65, duration_sec: 120, text: '歌詞', model: 'large-v3-turbo', settings: 'default', playback_rate: 1,
    });
  });

  it('候補が弱ければ設定を変えて続け、すべて保存する', async () => {
    expect(await run(['歌詞', '歌詞', '歌詞'], [0.1, 0, 0.12]))
      .toEqual({ problem: '', saved: 3, settings: ['default', 'no_context', 'temperature'] });
  });

  it('空耳が続いた結果は、0.15以上でも設定を変えて続ける。保存するのは空耳を除いた歌詞', async () => {
    const phantom = '作詞・作曲・編曲 初音ミク ';
    expect(await run([`${phantom}${phantom}歌詞`, '歌詞'], [0.2, 0.3]))
      .toEqual({ problem: '', saved: 2, settings: ['default', 'no_context'] });
    expect(JSON.parse(fetch.mock.calls[0][1].body).text).toBe('歌詞');
    record.transcribe.mockReset();
    expect((await run([`${phantom}歌詞`], [0.2])).settings).toEqual(['default']);
  });

  it('聞き取れなかった結果は保存せず、次の設定を試す', async () => {
    expect(await run(['失敗', '歌詞'], [0.2])).toEqual({ problem: '', saved: 1, settings: ['default', 'no_context'] });
  });

  it('すべて聞き取れなければ理由を返す', async () => {
    expect(await run(['失敗', '失敗', '失敗'], [])).toMatchObject({ problem: '聞き取れない', saved: 0 });
  });
});

describe('showTranscribedCandidates', () => {
  const show = async (attempts) => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ attempts }) }));
    const open = vi.fn();
    await showTranscribedCandidates({ id: 1, time: 65.4 }, open, () => false);
    return open.mock.calls.at(-1)[0];
  };

  it('保存済みの結果があれば候補を並べ、見比べる入口を付ける', async () => {
    const items = await show([attempt('a', 0.1), attempt('b', 0.3)]);
    expect(items.map(i => i.type)).toEqual(['candidate', 'action']);
    expect(items[0].insertValue).toBe('曲b / 歌手');
  });

  it('なければ録音の案内を出す', async () => {
    const items = await show([]);
    expect(items).toHaveLength(1);
    expect(items[0].label).toContain('録音して文字起こしする');
  });
});
