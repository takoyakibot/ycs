/**
 * 文字起こしの空耳の定型文の除去（管理者版）と、歌詞（文字起こし・字幕）でのGoogle検索のURL（#1082）
 */

// Whisper が前奏や無音で出力する、実際には歌われていない定型文。
// 「初音ミク」だけの歌詞を消さないよう、役割の表記とセットのときだけ対象にする
const ROLES = '(?:作詞|作曲|編曲)(?:[・、,/\\s]*(?:作詞|作曲|編曲))';
const PHANTOM = new RegExp([
  `${ROLES}*[・、:：\\s]*初音ミク`,
  `${ROLES}+[:：\\s]+\\S{1,20}(?=\\s|$)`, // 初音ミク以外の名前。役割が2つ以上並ぶときだけ
  '(?:最後まで)?ご視聴(?:いただき)?[、\\s]*ありがとうございま(?:した|す)[。!！]?',
].join('|'), 'gu');

const EXCERPT_LENGTH = 60;
// 曲頭の雑談を避け、歌に入っている見込みの高い位置から抜き出す
const EXCERPT_START = 0.4;

/** 空耳の定型文を取り除く。count は取り除いた数 */
export function removePhantoms(text) {
  let count = 0;
  const cleaned = text.replace(PHANTOM, () => {
    count++;
    return ' ';
  });
  return { text: count ? cleaned.replace(/\s+/gu, ' ').trim() : text, count };
}

/** 中ほどの歌詞から曲名を調べるGoogle検索のURL */
export function lyricsSearchUrl(text) {
  const lyrics = removePhantoms(text).text
    .replace(/[[［][^[\]［］]{0,20}[\]］]/gu, ' ') // 字幕の「[音楽]」など
    .replace(/(\S{1,10}?)(?:\s*\1){2,}/gu, '$1') // 「ま ま ま …」のような連続
    .replace(/\s+/gu, ' ')
    .trim();
  const chars = [...lyrics];
  let start = Math.max(0, Math.min(Math.floor(chars.length * EXCERPT_START), chars.length - EXCERPT_LENGTH));
  // 言葉の途中から始めない（近くに区切りがなければそのまま）
  const space = start ? chars.indexOf(' ', start - 1) : -1;
  if (space >= 0 && space - start < 20) start = space + 1;
  const excerpt = chars.slice(start, start + EXCERPT_LENGTH).join('').trim();
  return `https://www.google.com/search?q=${encodeURIComponent(`${excerpt} 曲名`)}`;
}
