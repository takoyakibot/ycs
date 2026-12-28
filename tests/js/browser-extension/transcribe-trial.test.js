/**
 * 文字起こし（試験）の比較処理のテスト
 * サーバー側（SubtitleFingerprintService / SubtitleMatchingService）と同じ計算であることを固定する
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) } };

vi.mock('../../../browser-extension/src/content/audio.js', () => ({
  initAudioAnalysis: vi.fn(),
  setAudioGain: vi.fn(),
}));

const { normalizeForFingerprint, trigramSimilarity, fetchCandidates, hearingProblem, transcribeWithRetry } =
  await import('../../../browser-extension/src/content/transcribe-trial.js');

describe('normalizeForFingerprint', () => {
  it('効果音の注記・記号・空白を除き小文字にする', () => {
    expect(normalizeForFingerprint('[音楽] Hello, 世界！ ［拍手］♪')).toBe('hello世界');
  });

  it('20文字を超える括弧内は歌詞とみなして残す', () => {
    const long = 'あ'.repeat(21);
    expect(normalizeForFingerprint(`[${long}]`)).toBe(long);
  });
});

describe('trigramSimilarity', () => {
  it('記号や空白だけの違いは同一とみなす', () => {
    expect(trigramSimilarity('春の風が、吹く町', '春の風が 吹く町')).toBe(1);
  });

  it('共通トライグラム数を和集合で割る', () => {
    // {あいう, いうえ} と {いうえ, うえお} → 1 / 3
    expect(trigramSimilarity('あいうえ', 'いうえお')).toBeCloseTo(1 / 3);
  });

  it('短すぎる・空の文字列は0になる', () => {
    expect(trigramSimilarity('あい', 'あい')).toBe(0);
    expect(trigramSimilarity('', 'あいうえ')).toBe(0);
  });
});

describe('fetchCandidates', () => {
  const respond = (status, body) => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });
  };

  beforeEach(() => {
    globalThis.chrome.storage = { local: { get: vi.fn().mockResolvedValue({ ycsServerUrl: 'https://example.test/' }) } };
  });

  it('120秒ぶんの字幕として公開照合APIに送り、上位5件を返す', async () => {
    respond(200, { candidates: Array.from({ length: 7 }, (_, i) => ({ song_title: `曲${i}`, similarity: 0.5 })) });
    const { candidates, note } = await fetchCandidates('歌詞');
    expect(candidates).toHaveLength(5);
    expect(note).toBe('');
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('https://example.test/api/public/subtitle-matches');
    expect(JSON.parse(options.body)).toEqual({ subtitle_text: '歌詞', duration_sec: 120, threshold: 0.01 });
  });

  it('0.05未満の候補は表示用に含めず、all にだけ残す', async () => {
    respond(200, { candidates: [{ song_title: 'A', similarity: 0.06 }, { song_title: 'B', similarity: 0.02 }] });
    const { candidates, all } = await fetchCandidates('歌詞');
    expect(candidates.map(c => c.song_title)).toEqual(['A']);
    expect(all).toHaveLength(2);
  });

  it('サーバーが120秒に未対応なら、その旨を返す', async () => {
    respond(422, { errors: { duration_sec: ['invalid'] } });
    expect((await fetchCandidates('歌詞')).note).toContain('120秒の照合に対応していません');
  });

  it('通信に失敗しても例外にしない', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'));
    expect(await fetchCandidates('歌詞')).toEqual({ candidates: [], all: [], failed: true, note: '候補を取得できませんでした: offline' });
  });
});

const LYRICS = '窓の外には小さな花が咲いてあなたの声が聞こえてくるような気がしました';

describe('hearingProblem', () => {
  it('実際に出た繰り返しを失敗とみなす', () => {
    expect(hearingProblem('次回予告 次回予告 次回予告 次回予告 me')).toContain('繰り返し');
    expect(hearingProblem('作詞・作曲・編曲 初音ミク '.repeat(20))).toContain('繰り返し');
  });

  it('サビが2回ある程度の繰り返しは失敗とみなさない', () => {
    expect(hearingProblem(LYRICS + LYRICS)).toBe('');
  });

  it('文字がほとんど無いときも失敗とみなす', () => {
    expect(hearingProblem('')).toContain('文字が少ない');
    expect(hearingProblem('ららら、はい')).toContain('文字が少ない');
  });
});

describe('transcribeWithRetry', () => {
  const reply = (...texts) => {
    globalThis.chrome.runtime.sendMessage = vi.fn();
    texts.forEach(text => chrome.runtime.sendMessage.mockResolvedValueOnce({ text }));
  };
  const loop = '次回予告 '.repeat(10);

  it('聞き取れていればやり直さない', async () => {
    reply(LYRICS);
    expect(await transcribeWithRetry(new Blob(['a']))).toEqual({ text: LYRICS, problem: '', retried: false });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('繰り返しなら前の文を引き継がない設定でやり直す', async () => {
    reply(loop, LYRICS);
    expect(await transcribeWithRetry(new Blob(['a']))).toEqual({ text: LYRICS, problem: '', retried: true });
    expect(chrome.runtime.sendMessage.mock.calls[1][0].noContext).toBe(true);
  });

  it('やり直しても駄目なら失敗のまま返す', async () => {
    reply(loop, '');
    expect(await transcribeWithRetry(new Blob(['a']))).toMatchObject({ text: loop, retried: true, problem: expect.stringContaining('繰り返し') });
  });
});
