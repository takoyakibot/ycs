/**
 * 「候補」の隣の「検索」ボタン: その位置の歌詞でGoogle検索を開く
 *
 * 歌詞は字幕から取る。管理者版では、字幕がなければ保存済みの文字起こしを使う。
 * Googleに送られるのは押したときだけ。
 */
import state from './state.js';
import { IS_GENERAL_EDITION } from './edition.js';
import { getVideoId } from './utils.js';
import { getSubtitleTextForPosition } from './song-candidates-general.js';
import { openSongCandidatePopup, closeSongCandidatePopup, getSongCandidateRequestSeq } from './song-candidates-shared.js';
import { fetchSavedLyrics } from './transcribe.js';
import { lyricsSearchUrl } from './transcribe-text.js';

const MIN_LYRICS_LENGTH = 10;
const isEnough = (text) => (text || '').trim().length >= MIN_LYRICS_LENGTH;

const openSearch = (text) => window.open(lyricsSearchUrl(text), '_blank', 'noopener,noreferrer');

export async function searchLyrics(marker) {
  const input = state.volumeGraphContainer?.querySelector(`.vdg-ts-text-input[data-marker-id="${marker.id}"]`);
  const videoId = getVideoId();
  if (!input || !videoId) return;

  openSongCandidatePopup(input, [{ type: 'message', label: '歌詞を取得しています…' }]);
  const seq = getSongCandidateRequestSeq();
  const sec = Math.floor(marker.time);
  let text = '';
  let message = IS_GENERAL_EDITION
    ? 'この位置の字幕から歌詞を取れませんでした（歌声の字幕が少ない可能性があります）'
    : 'この位置の歌詞がありません。字幕がない動画では、先に「候補」から文字起こしをしてください';
  try {
    if (IS_GENERAL_EDITION) {
      text = await getSubtitleTextForPosition(videoId, sec);
    } else {
      // 字幕がない・取得できないときは、文字起こしで補う
      text = await getSubtitleTextForPosition(videoId, sec).catch(() => '');
      if (!isEnough(text)) text = await fetchSavedLyrics(videoId, sec);
    }
  } catch (error) {
    message = 'エラー: ' + error.message;
  }
  // 待っている間に閉じられた・別の操作に移ったら開かない
  if (seq !== getSongCandidateRequestSeq()) return;

  if (!isEnough(text)) {
    openSongCandidatePopup(input, [{ type: 'message', label: message }]);
  } else if (navigator.userActivation?.isActive === false) {
    // 取得に時間がかかると、ブラウザが自動で開くのを止める。もう一度押してもらう
    openSongCandidatePopup(input, [{ type: 'action', label: '歌詞をGoogleで調べる（クリックで開く）', action: () => openSearch(text) }]);
  } else {
    closeSongCandidatePopup();
    openSearch(text);
  }
}

/** 各行の「候補」の隣にボタンを足す */
export function addSearchButtons(listEl) {
  listEl.querySelectorAll('.vdg-ts-row').forEach(row => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vdg-ts-suggest-btn';
    btn.title = IS_GENERAL_EDITION
      ? 'この位置の字幕の歌詞で曲名をGoogle検索'
      : 'この位置の歌詞（字幕・文字起こし）で曲名をGoogle検索';
    btn.tabIndex = -1;
    btn.textContent = '検索';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const marker = state.tsMarkers.find(m => m.id === parseInt(row.dataset.markerId));
      if (!marker) return;
      state.selectedMarkerId = marker.id;
      searchLyrics(marker);
    });
    row.appendChild(btn);
  });
}
