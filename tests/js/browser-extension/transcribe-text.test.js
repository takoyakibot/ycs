/**
 * 文字起こし（管理者版）の空耳の除去と検索URLのテスト
 */
import { describe, it, expect } from 'vitest';
import { removePhantoms, lyricsSearchUrl } from '../../../browser-extension/src/content/transcribe-text.js';

describe('removePhantoms', () => {
  it('実際に出た空耳を取り除き、歌詞を残す', () => {
    expect(removePhantoms('作詞・作曲・編曲 初音ミク 抑えきれない衝動 放送')).toEqual({ text: '抑えきれない衝動 放送', count: 1 });
    expect(removePhantoms('作詞・作曲・編曲 初音ミク 作詞・作曲・編曲 初音ミク 作曲・編曲 初音ミク タイミング 恨んだ'))
      .toEqual({ text: 'タイミング 恨んだ', count: 3 });
    expect(removePhantoms('作詞・編曲 初音ミク 作詞・編曲 初音ミク スペイン')).toEqual({ text: 'スペイン', count: 2 });
    expect(removePhantoms('歌詞 ご視聴ありがとうございました')).toEqual({ text: '歌詞', count: 1 });
  });

  it('初音ミク以外の名前でも、役割が並んでいれば名前まで取り除く', () => {
    expect(removePhantoms('作詞・作曲 山田太郎 窓の外')).toEqual({ text: '窓の外', count: 1 });
  });

  it('歌詞にありえる言葉は残す', () => {
    for (const text of ['初音ミク の歌を 歌おう', '作曲 した夜に', 'ありがとうございました']) {
      expect(removePhantoms(text)).toEqual({ text, count: 0 });
    }
  });
});

describe('lyricsSearchUrl', () => {
  const query = (text) => new URL(lyricsSearchUrl(text)).searchParams.get('q');

  it('冒頭の雑談を避け、中ほどの歌詞を区切りから使う', () => {
    const q = query(`${'雑談です '.repeat(2)}${Array.from({ length: 60 }, (_, i) => `歌詞${i}`).join(' ')}`);
    expect(q).not.toContain('雑談');
    expect(q).toMatch(/^歌詞\d+ .* 曲名$/);
    expect(q.length).toBeLessThanOrEqual(63);
  });

  it('短い歌詞はすべて使い、空耳と連続した文字は除く', () => {
    expect(query('作詞・作曲・編曲 初音ミク 窓の外 ま ま ま ま 歩み')).toBe('窓の外 ま 歩み 曲名');
  });
});
