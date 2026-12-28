/**
 * 【管理者版のみ】曲頭（字幕照合と同じ120秒）を録音し、ローカルの whisper.cpp サーバーで文字起こしする
 *
 * 音声はこのPCの外に出さない。サーバーの起動は scripts/whisper-server.sh、通信は background.js（TRANSCRIBE_LOCAL）が行う。
 * 画面と結果の保存は transcribe.js が受け持つ。
 */
import state from './state.js';
import { getVideoId, isAdShowing } from './utils.js';
import { initAudioAnalysis, setAudioGain } from './audio.js';
import { WINDOW_LEAD_SEC, WINDOW_DURATION_SEC } from './caption-fetch.js';

const MIN_TRIGRAM_COUNT = 20; // SubtitleFingerprintService::MIN_TRIGRAM_COUNT
// 3文字の並びのうち重複しないものの割合。これ未満なら同じ文の繰り返しとみなす
const REPEAT_RATIO = 0.4;
const AD_WAIT_LIMIT_SEC = 300;
const MAX_AD_RETRIES = 3;

export const session = {
  running: false,
  cancelled: false,
  recording: null, // 録音中だけ { abort } を持つ
};

/** SubtitleFingerprintService::normalizeForFingerprint と同じ正規化 */
function normalizeForFingerprint(text) {
  return text
    .replace(/[[［][^[\]［］]{0,20}[\]］]/gu, '')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\p{Z}\s]+/gu, '');
}

function trigramList(text) {
  const chars = [...normalizeForFingerprint(text)];
  return Array.from({ length: Math.max(0, chars.length - 2) }, (_, i) => chars.slice(i, i + 3).join(''));
}

/** 聞き取りに失敗しているとみられる理由。問題がなければ空文字 */
export function hearingProblem(text) {
  const all = trigramList(text);
  const distinct = new Set(all).size;
  if (all.length && distinct / all.length < REPEAT_RATIO) return '歌声を聞き取れませんでした（同じ文の繰り返し）';
  return distinct < MIN_TRIGRAM_COUNT ? '歌声を聞き取れませんでした（文字が少ない）' : '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(new Error('録音データを読み込めませんでした'));
    reader.readAsDataURL(blob);
  });
}

/** 動画の [start, end] 秒を再生しながら録音する */
function recordRange(video, start, end, rate, onProgress) {
  return new Promise((resolve, reject) => {
    const videoId = getVideoId();
    const destination = state.audioContext.createMediaStreamDestination();
    // ゲインより手前から分岐するので、スピーカーを無音にしても録音できる
    state.mediaElementSource.connect(destination);
    const source = state.mediaElementSource;
    const recorder = new MediaRecorder(destination.stream, {
      mimeType: 'audio/webm;codecs=opus',
      audioBitsPerSecond: 96000,
    });
    const chunks = [];
    let done = false;

    const finish = (error) => {
      if (done) return;
      done = true;
      session.recording = null;
      clearTimeout(deadline);
      for (const [type, handler] of Object.entries(handlers)) video.removeEventListener(type, handler);
      video.pause();

      const cleanup = () => {
        // 動画の切り替えで先に切断されていると disconnect は例外になる
        try { source.disconnect(destination); } catch { /* 切断済み */ }
        destination.stream.getTracks().forEach(t => t.stop());
        if (error) reject(error);
        else resolve(new Blob(chunks, { type: 'audio/webm' }));
      };
      if (recorder.state === 'inactive') {
        cleanup();
      } else {
        recorder.onstop = cleanup;
        recorder.stop();
      }
    };

    const handlers = {
      playing: () => {
        if (isAdShowing()) return finish(new Error('広告が始まったため中止しました。広告の後にもう一度押してください'));
        if (recorder.state === 'inactive') recorder.start();
        else if (recorder.state === 'paused') recorder.resume();
      },
      // 読み込み待ちの無音を録音に含めない
      waiting: () => { if (recorder.state === 'recording') recorder.pause(); },
      // 動画の末尾まで再生したときも ended の前に pause が届く
      pause: () => finish(video.ended ? undefined : new Error('動画が一時停止されたため中止しました')),
      ended: () => finish(),
      timeupdate: () => {
        const now = video.currentTime;
        if (getVideoId() !== videoId) return finish(new Error('動画が切り替わったため中止しました'));
        if (isAdShowing()) return finish(new Error('広告が始まったため中止しました。広告の後にもう一度押してください'));
        if (video.seeking) return;
        if (now >= end && now < end + 3) return finish();
        if (now < start - 2 || now >= end + 3) return finish(new Error('再生位置が動かされたため中止しました'));
        onProgress(Math.max(0, Math.floor(now - start)));
      },
    };
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    recorder.onerror = () => finish(new Error('録音に失敗しました'));

    const deadline = setTimeout(
      () => finish(new Error('時間内に録音が終わりませんでした（読み込みが遅い可能性があります）')),
      ((end - start) / rate + 60) * 1000
    );
    session.recording = { abort: () => finish(new Error('録音を中止しました')) };

    const begin = () => {
      if (done) return;
      for (const [type, handler] of Object.entries(handlers)) video.addEventListener(type, handler);
      video.playbackRate = rate;
      video.play().catch(e => finish(new Error('再生を開始できませんでした: ' + e.message)));
    };
    // シーク前の音が混ざらないよう、一時停止とシークが済んでから再生・録音を始める
    video.pause();
    video.addEventListener('seeked', begin, { once: true });
    video.currentTime = start;
  });
}

/** 録音を文字起こしする。settings は background.js の TRANSCRIBE_SETTINGS のキー */
export async function transcribe(blob, settings) {
  const response = await chrome.runtime.sendMessage({
    type: 'TRANSCRIBE_LOCAL',
    audio: await blobToBase64(blob),
    settings,
  });
  if (!response) throw new Error('拡張のbackgroundから応答がありません。拡張を更新し、ページを再読み込みしてください');
  if (response.error) throw new Error(response.error);
  return response.text;
}

/** 今は録音を始められない理由。始められるなら空文字 */
export function busyReason() {
  if (state.isScanning || state.backgroundScanVideoId) return '音量スキャン中は使えません。スキャンの完了後に押してください';
  if (isAdShowing()) return '広告の再生中は使えません。広告の後にもう一度押してください';
  return '';
}

/** スピーカーを無音にして録音できる状態で fn を実行し、終わったら再生位置・速度・音量を元に戻す */
export async function withSilentCapture(video, videoId, fn) {
  const before = {
    time: video.currentTime, rate: video.playbackRate, muted: video.muted, volume: video.volume, paused: video.paused,
  };
  if (!initAudioAnalysis() || !state.mediaElementSource) {
    throw new Error('音声を取り込めませんでした。ページを再読み込みしてからもう一度押してください');
  }
  if (state.audioContext.state === 'suspended') await state.audioContext.resume();
  try {
    setAudioGain(true);
    return await fn();
  } finally {
    video.playbackRate = before.rate;
    video.muted = before.muted;
    video.volume = before.volume;
    setAudioGain(false);
    if (getVideoId() === videoId) {
      video.currentTime = before.time;
      if (!before.paused) video.play().catch(() => {});
    }
  }
}

/** マーカー位置の照合範囲を録音する。withSilentCapture の中で呼ぶこと */
function recordMarker(video, sec, rate, onProgress) {
  // 動画側の音量・ミュートは録音にも効くため、スピーカーは gain で無音にして動画側は最大にする
  video.muted = false;
  video.volume = 1;
  const start = Math.max(0, sec - WINDOW_LEAD_SEC);
  // 末尾まで再生し切ると次の動画の自動再生が始まるため、少し手前で止める
  const end = Math.min(sec + WINDOW_DURATION_SEC, (video.duration || Infinity) - 0.5);
  const total = Math.round(end - start);
  return recordRange(video, start, end, rate, elapsed => onProgress(elapsed, total));
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export function assertContinuable(videoId) {
  if (session.cancelled) throw new Error('中止しました');
  if (getVideoId() !== videoId) throw new Error('動画が切り替わったため中止しました');
}

async function waitForAdEnd(video, videoId, onStatus) {
  for (let waited = 0; isAdShowing(); waited++) {
    assertContinuable(videoId);
    if (waited >= AD_WAIT_LIMIT_SEC) throw new Error('広告が終わらないため中止しました');
    onStatus('広告が終わるのを待っています…（スキップできる場合は押してください）');
    // 録音の中断で広告ごと一時停止しているため、再生を進める
    if (video.paused) video.play().catch(() => {});
    await sleep(1000);
  }
}

/** 曲頭を録音する。広告で中断したときだけ、広告の後に録り直す。withSilentCapture の中で呼ぶこと */
export async function recordWithAdRetry(video, videoId, sec, rate, onStatus) {
  for (let retry = 0; ; retry++) {
    await waitForAdEnd(video, videoId, onStatus);
    assertContinuable(videoId);
    try {
      return await recordMarker(video, sec, rate, (elapsed, total) =>
        onStatus(`録音中… ${elapsed} / ${total}秒（${rate}倍・スピーカーは無音）`));
    } catch (error) {
      assertContinuable(videoId);
      // 広告の表示より先に、一時停止や再生位置の変化として届くことがある
      if (!isAdShowing()) await sleep(1000);
      if (!isAdShowing() || retry >= MAX_AD_RETRIES) throw error;
    }
  }
}
