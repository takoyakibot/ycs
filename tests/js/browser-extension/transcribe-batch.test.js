/**
 * まとめて文字起こし（試験）の判定・集計のテスト
 */
import { vi, describe, it, expect } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) } };

vi.mock('../../../browser-extension/src/content/audio.js', () => ({
  initAudioAnalysis: vi.fn(),
  setAudioGain: vi.fn(),
}));

const { findCorrectRank, isInData, summarize, resultText } =
  await import('../../../browser-extension/src/content/transcribe-batch.js');

const song = (song_title, similarity = 0.3) => ({ song_title, song_artist: '歌手', similarity });

describe('findCorrectRank', () => {
  it('番号・歌手名・括弧の注記・大文字小文字の違いがあっても曲名で一致する', () => {
    expect(findCorrectRank('03. starringchild / Aimer', [song('別の曲'), song('StarRingChild (English ver.)')]))
      .toEqual({ rank: 2, sure: true });
  });

  it('曲名の一部だけの一致は要確認にする', () => {
    expect(findCorrectRank('Love Story', [song('Love')])).toEqual({ rank: 1, sure: false });
  });

  it('完全一致を、上位の部分一致より優先する', () => {
    expect(findCorrectRank('Love Story / A', [song('Love'), song('Love Story')])).toEqual({ rank: 2, sure: true });
  });

  it('曲名マスタに無い候補は元テキストの曲名で比べる', () => {
    expect(findCorrectRank('夜の歌', [{ song_title: null, text: '夜の歌 / だれか', similarity: 0.2 }]))
      .toEqual({ rank: 1, sure: true });
  });

  it('数字で始まる曲名を番号とみなさない', () => {
    expect(findCorrectRank('1000回の歌', [song('1000回の歌')])).toEqual({ rank: 1, sure: true });
  });

  it('候補に無ければ0、曲名が未入力なら null', () => {
    expect(findCorrectRank('夜の歌', [song('朝の歌')]).rank).toBe(0);
    expect(findCorrectRank('', [song('朝の歌')]).rank).toBeNull();
  });
});

const row = (rank, similarity, extra = {}) => ({
  sec: 65, title: '曲', status: 'done', rank, rate: 1, text: '歌詞の本文', note: '',
  candidates: similarity == null ? [] : [song('A', similarity), song('B', 0.06)], ...extra,
});

describe('summarize', () => {
  it('しきい値以上の正解と誤りを分け、未処理・数えない行を除く', () => {
    expect(summarize([
      row(1, 0.3), row(1, 0.1), row(2, 0.2), row(0, null), row('skip', 0.5), row(1, 0.5, { status: 'waiting' }),
    ])).toEqual({ total: 4, first: 2, top5: 3, noData: 0, unheard: 0, adoptedCorrect: 1, adoptedWrong: 1 });
  });
});

describe('isInData', () => {
  it('曲名が全候補に無ければ照合データなしとみなす', () => {
    expect(isInData('クラクラ / Ado', [song('新時代'), song('惑星ループ')])).toBe(false);
    expect(isInData('クラクラ / Ado', [song('新時代'), song('クラクラ')])).toBe(true);
  });

  it('表記の揺れは「ある」とみなし、歌手名に含まれるだけの曲名は数えない', () => {
    expect(isInData('ウィーアー！ / きただにひろし', [song('ウィーアー！ for the new world')])).toBe(true);
    expect(isInData('ばかじゃないのに / ずっと真夜中でいいのに。', [song('真夜中')])).toBe(false);
  });
});

describe('resultText', () => {
  it('外れた曲だけ文字起こしの本文を含める', () => {
    expect(resultText('vid', [row(1, 0.3)])).not.toContain('歌詞の本文');
    const text = resultText('vid', [row(0, 0.1)]);
    expect(text).toContain('歌詞の本文');
    expect(text).toContain('候補に無い');
  });
});

describe('原因別の集計', () => {
  it('聞き取り失敗と照合データなしを除いた正解数も出す', () => {
    const text = resultText('vid', [row(1, 0.3), row('unheard', null), row('nodata', null)]);
    expect(text).toContain('正解が1位: 1 / 3曲');
    expect(text).toContain('聞き取り失敗 1曲、照合データなしの可能性 1曲を除くと: 1 / 1曲');
  });
});
