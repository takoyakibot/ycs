/**
 * 【管理者版のみ・試験機能】曲頭（字幕照合と同じ120秒）を録音し、ローカルの whisper.cpp サーバーで文字起こしする
 *
 * 字幕のない動画でも字幕照合を使えるかを見極めるためのもの。文字起こしの文字を公開照合API（読み取り専用）に
 * 送って曲名候補を表示する。結果はどこにも保存せず、音声はこのPCの外に出さない。
 * サーバーの起動は scripts/whisper-server.sh、通信は background.js（TRANSCRIBE_LOCAL）が行う。
 */
import state from './state.js';
import { getVideoId, isAdShowing, escapeHtml } from './utils.js';
import { loadYcsApiSettings } from './api.js';
import { initAudioAnalysis, setAudioGain } from './audio.js';
import {
  pickPreferredCaptionTrack, getCaptionTracks, fetchSubtitleSegments,
  extractSubtitleWindow, WINDOW_LEAD_SEC, WINDOW_DURATION_SEC,
} from './caption-fetch.js';

const PANEL_ID = 'ycs-transcribe-trial';
const PLAYBACK_RATES = [1, 1.5, 2];
// 正解との差を見るため、通常のしきい値（0.15）に届かない候補も表示する
const CANDIDATE_THRESHOLD = 0.05;
const CANDIDATE_LIMIT = 5;

// 1曲ずつの試験と、まとめて比較（transcribe-batch.js）で共有する状態。同時には動かさない
export const session = {
  running: false,
  recording: null, // 録音中だけ { abort } を持つ
  rate: 1,
};

/** SubtitleFingerprintService::normalizeForFingerprint と同じ正規化 */
export function normalizeForFingerprint(text) {
  return text
    .replace(/[[［][^[\]［］]{0,20}[\]］]/gu, '')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\p{Z}\s]+/gu, '');
}

/** サーバーの照合と同じ、文字トライグラムの Jaccard 類似度 */
export function trigramSimilarity(textA, textB) {
  const trigrams = (text) => {
    const chars = [...normalizeForFingerprint(text)];
    const set = new Set();
    for (let i = 0; i <= chars.length - 3; i++) set.add(chars.slice(i, i + 3).join(''));
    return set;
  };
  const a = trigrams(textA);
  const b = trigrams(textB);
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const t of a) if (b.has(t)) common++;
  return common / (a.size + b.size - common);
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
export function recordRange(video, start, end, rate, onProgress) {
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

export async function transcribe(blob) {
  const response = await chrome.runtime.sendMessage({
    type: 'TRANSCRIBE_LOCAL',
    audio: await blobToBase64(blob),
  });
  if (!response) throw new Error('拡張のbackgroundから応答がありません。拡張を更新し、ページを再読み込みしてください');
  if (response.error) throw new Error(response.error);
  return response.text;
}

export async function loadCaptionSegments(videoId) {
  try {
    const { tracks, direct } = await getCaptionTracks(videoId);
    if (!tracks.length) return { segments: [], note: 'この動画に字幕はありません' };
    const track = pickPreferredCaptionTrack(tracks);
    return { segments: await fetchSubtitleSegments(track, videoId, direct) || [], note: '' };
  } catch (error) {
    return { segments: [], note: '字幕を取得できませんでした: ' + error.message };
  }
}

export function captionTextAt({ segments, note }, sec) {
  const text = extractSubtitleWindow(segments, sec).replace(/\s+/g, ' ').trim();
  return { text, note: text ? '' : (note || 'この区間に字幕はありません') };
}

/** 文字起こしの文字で曲名候補を引く。失敗しても文字起こしの結果は見せたいので、例外にせず failed と note で返す */
export async function fetchCandidates(text) {
  try {
    if (!state.ycsServerUrl) await loadYcsApiSettings();
    const response = await fetch(`${state.ycsServerUrl}/api/public/subtitle-matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ subtitle_text: text, duration_sec: WINDOW_DURATION_SEC, threshold: CANDIDATE_THRESHOLD }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 422 && data.errors?.duration_sec) {
      return { candidates: [], failed: true, note: `サーバーが${WINDOW_DURATION_SEC}秒の照合に対応していません（デプロイ前の可能性があります）` };
    }
    if (!response.ok) return { candidates: [], failed: true, note: `候補を取得できませんでした (${response.status})` };
    const candidates = (data.candidates || []).slice(0, CANDIDATE_LIMIT);
    return { candidates, failed: false, note: candidates.length ? '' : (data.message || '候補はありませんでした') };
  } catch (error) {
    return { candidates: [], failed: true, note: '候補を取得できませんでした: ' + error.message };
  }
}

function candidatesText(candidates) {
  return candidates.map((c, i) => {
    const title = c.song_title || c.text || '';
    return `${i + 1}. ${c.similarity.toFixed(3)}  ${title}${c.song_artist ? ` / ${c.song_artist}` : ''}（${c.match_count}件一致）`;
  }).join('\n');
}

/** onClose を渡すと、閉じる（中止）ボタンの動作を差し替える */
export function showPanel(bodyHtml, { onClose } = {}) {
  let panel = document.getElementById(PANEL_ID);
  if (!panel) {
    panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:10000;width:420px;max-height:70vh;overflow:auto;'
      + 'background:#1a1a1a;color:#ddd;border:1px solid #456;border-radius:6px;padding:12px;font-size:12px;line-height:1.6;';
    // YouTubeのショートカット（スペースで再生停止など）にキー操作を渡さない
    panel.addEventListener('keydown', e => e.stopPropagation());
    document.body.appendChild(panel);
  }
  panel.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
      <strong style="flex:1;">文字起こし（試験）</strong>
      <label>次回の録音速度 <select data-role="rate">${PLAYBACK_RATES.map(r =>
        `<option value="${r}" ${r === session.rate ? 'selected' : ''}>${r}倍</option>`).join('')}</select></label>
      <button type="button" data-role="close">${session.running ? '中止' : '閉じる'}</button>
    </div>
    <div data-role="body">${bodyHtml}</div>`;
  panel.querySelector('[data-role="rate"]').addEventListener('change', (e) => { session.rate = Number(e.target.value); });
  panel.querySelector('[data-role="close"]').addEventListener('click', () => {
    if (session.running && onClose) onClose();
    else if (session.recording) session.recording.abort();
    else if (!session.running) panel.remove();
  });
  return panel;
}

function textBlock(title, text, note = '') {
  return `<div style="margin-top:8px;"><strong>${escapeHtml(title)}</strong>
    <div style="white-space:pre-wrap;user-select:text;background:#111;padding:6px;border-radius:4px;">${escapeHtml(text || note || '（文字なし）')}</div></div>`;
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
export function recordMarker(video, sec, rate, onProgress) {
  // 動画側の音量・ミュートは録音にも効くため、スピーカーは gain で無音にして動画側は最大にする
  video.muted = false;
  video.volume = 1;
  const start = Math.max(0, sec - WINDOW_LEAD_SEC);
  // 末尾まで再生し切ると次の動画の自動再生が始まるため、少し手前で止める
  const end = Math.min(sec + WINDOW_DURATION_SEC, (video.duration || Infinity) - 0.5);
  const total = Math.round(end - start);
  return recordRange(video, start, end, rate, elapsed => onProgress(elapsed, total));
}

export async function runTranscribeTrial(marker) {
  if (session.running) return;
  const video = state.videoElement;
  const videoId = getVideoId();
  if (!video || !videoId) return;
  const reason = busyReason();
  if (reason) {
    showPanel(reason);
    return;
  }

  session.running = true;
  const sec = Math.floor(marker.time);
  const rate = session.rate;
  let html;

  try {
    showPanel('録音の準備をしています…');
    const blob = await withSilentCapture(video, videoId, () => recordMarker(video, sec, rate, (elapsed, total) => {
      const body = document.querySelector(`#${PANEL_ID} [data-role="body"]`);
      if (body) body.textContent = `録音中… ${elapsed} / ${total}秒（${rate}倍・スピーカーは無音）`;
    }));

    showPanel('文字起こし中…');
    const startedAt = performance.now();
    const text = await transcribe(blob);
    const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);

    showPanel('曲名候補を検索しています…');
    const matched = await fetchCandidates(text);

    showPanel('YouTubeの字幕を取得しています…');
    const caption = getVideoId() === videoId
      ? captionTextAt(await loadCaptionSegments(videoId), sec)
      : { text: '', note: '動画が切り替わったため取得していません' };

    const similarity = caption.text ? trigramSimilarity(text, caption.text).toFixed(3) : '—';
    html = `<div>${escapeHtml(marker.text || '（曲名なし）')} / ${sec}秒 / ${rate}倍で録音 / ${Math.round(blob.size / 1024)}KB / 文字起こし${elapsedSec}秒</div>
      <div>字幕との類似度: <strong>${similarity}</strong></div>
      ${textBlock('曲名候補（文字起こしから。通常は 0.15 以上を採用）', candidatesText(matched.candidates), matched.note)}
      ${textBlock('文字起こし', text)}
      ${textBlock('YouTubeの字幕', caption.text, caption.note)}`;
  } catch (error) {
    console.warn('[YCS] 文字起こし（試験）エラー:', error);
    html = `<span style="color:#f99;">${escapeHtml(error.message)}</span>`;
  } finally {
    session.running = false;
  }
  showPanel(html);
}

/** タイムスタンプ一覧の各行に「文字」ボタンを足す（一般版の成果物に残さないため、行のHTMLとは別に追加する） */
export function addTranscribeButtons(listEl) {
  listEl.querySelectorAll('.vdg-ts-row').forEach(row => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vdg-ts-suggest-btn';
    btn.title = `ここから${WINDOW_DURATION_SEC}秒を録音し、このPCで文字起こしする（試験）`;
    btn.tabIndex = -1;
    btn.textContent = '文字';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const marker = state.tsMarkers.find(m => m.id === parseInt(row.dataset.markerId));
      if (marker) runTranscribeTrial(marker);
    });
    row.appendChild(btn);
  });
}
