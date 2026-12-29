/**
 * 【管理者版のみ】字幕のない動画の曲名候補を、曲頭の録音の文字起こしから出す（#1082）
 *
 * 1回の録音を設定を変えて数回文字起こしし、聞き取れた結果をすべてサーバーに保存する。
 * 使う結果は人が選んだもの、なければ候補の類似度が最も高いもの。
 */
import state from './state.js';
import { getVideoId, escapeHtml, formatTimeDisplay } from './utils.js';
import { loadYcsApiSettings, missingTokenMessage } from './api.js';
import { WINDOW_DURATION_SEC } from './caption-fetch.js';
import { pushMarkerHistory, updateTimestampList } from './timestamp-editor.js';
import { saveMarkersToStorage } from './timestamp-io.js';
import { drawVolumeGraph } from './volume-graph.js';
import { toCandidateItem } from './candidate-item.js';
import {
  session, busyReason, withSilentCapture, recordWithAdRetry, transcribe, hearingProblem, assertContinuable,
} from './transcribe-record.js';
import { removePhantoms, lyricsSearchUrl } from './transcribe-text.js';

const PANEL_ID = 'ycs-transcribe';
const PLAYBACK_RATES = [1, 1.5, 2];
const MODEL = 'large-v3-turbo'; // scripts/whisper-server.sh の既定のモデル
// 試す順。キーは background.js の TRANSCRIBE_SETTINGS
const SETTINGS = { default: '標準', no_context: '前の文を引き継がない', temperature: '候補を広げる' };
const GOOD_SIMILARITY = 0.15; // SubtitleMatchingService::DEFAULT_THRESHOLD
// 空耳がこの回数以上あれば、その間の歌詞が抜けているとみなす
const PHANTOM_RETRY_COUNT = 2;
const SAME_POSITION_SEC = 10; // AudioTranscription::SAME_POSITION_SEC

const rowsByVideo = new Map(); // videoId → Map(秒 → 行)
let rate = 1;
let playing = null; // { audio, row, url }

// ---- サーバー

async function api(path, body = null) {
  if (!state.ycsApiToken) await loadYcsApiSettings();
  if (!state.ycsApiToken) throw new Error(missingTokenMessage());
  const response = await fetch(`${state.ycsServerUrl}/api/extension/transcriptions${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${state.ycsApiToken}`,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (response.status === 401) throw new Error('APIトークンが無効です');
  if (response.status === 403) throw new Error('このチャンネルへのアクセス権限がありません');
  if (response.status === 404) throw new Error('サーバーが文字起こしの保存に対応していません（デプロイ前の可能性があります）');
  if (!response.ok) throw new Error(`文字起こしの保存・取得に失敗しました (${response.status})`);
  return response.json();
}

const fetchAttempts = async (videoId, sec) => (await api(`?video_id=${encodeURIComponent(videoId)}&sec=${sec}`)).attempts;

// ---- 試行

const topSimilarity = (attempt) => attempt.candidates[0]?.similarity ?? 0;

/** 使う試行: 人が選んだもの、なければ候補の類似度が最も高いもの */
export function chooseAttempt(attempts) {
  return attempts.find(a => a.selected)
    || attempts.reduce((best, a) => (!best || topSimilarity(a) > topSimilarity(best) ? a : best), null);
}

/** 保存済みの文字起こしのうち、使う試行の歌詞。なければ空文字 */
export const fetchSavedLyrics = async (videoId, sec) => chooseAttempt(await fetchAttempts(videoId, sec))?.text ?? '';

/**
 * 1つの録音を、十分な類似度の候補が出るまで設定を変えて文字起こしする（空耳が多い結果では終えない）
 * 聞き取れなかった結果は照合に使えないため保存しない。すべて聞き取れなければ理由を返す
 */
export async function runAttempts(blob, { videoId, sec, playbackRate }, onAttempt, onStatus) {
  const names = Object.keys(SETTINGS);
  let problem = '';
  let heard = false;
  for (const [i, settings] of names.entries()) {
    assertContinuable(videoId);
    onStatus(`文字起こし中…（${i + 1} / 最大${names.length}回目）`);
    const { text, count: phantoms } = removePhantoms(await transcribe(blob, settings));
    const reason = hearingProblem(text);
    if (reason) {
      problem = reason;
      continue;
    }
    heard = true;
    const { attempt } = await api('', {
      video_id: videoId,
      start_sec: sec,
      duration_sec: WINDOW_DURATION_SEC,
      text: text.slice(0, 5000),
      model: MODEL,
      settings,
      playback_rate: playbackRate,
    });
    onAttempt(attempt);
    if (topSimilarity(attempt) >= GOOD_SIMILARITY && phantoms < PHANTOM_RETRY_COUNT) break;
  }
  return heard ? '' : problem;
}

// ---- 「候補」ボタンから

/** 字幕から候補を出せないとき、保存済みの文字起こしの候補か、録音の案内を表示する */
export async function showTranscribedCandidates(marker, open, isStale) {
  open([{ type: 'message', label: '文字起こしの結果を確認しています…' }]);
  const attempts = await fetchAttempts(getVideoId(), Math.floor(marker.time));
  if (isStale()) return;

  const best = chooseAttempt(attempts);
  if (!best) {
    open([{
      type: 'action',
      label: `字幕がないため、録音して文字起こしする（約${Math.ceil(WINDOW_DURATION_SEC / rate / 60)}分・無音で再生）`,
      action: () => openPanel({ markerId: marker.id, run: true }),
    }]);
    return;
  }
  open([
    ...best.candidates.map(toCandidateItem),
    {
      type: 'action',
      label: best.candidates.length ? '文字起こしの結果を見比べる・録り直す' : '候補が見つかりませんでした（文字起こしを見る・録り直す）',
      action: () => openPanel({ markerId: marker.id }),
    },
  ]);
}

// ---- パネル

/** 今のタイムスタンプ一覧から行を作る。同じ秒の行があれば引き継ぐ */
function syncRows(videoId) {
  const old = rowsByVideo.get(videoId) || new Map();
  const rows = new Map();
  for (const marker of [...state.tsMarkers].sort((a, b) => a.time - b.time)) {
    const sec = Math.floor(marker.time);
    const row = old.get(sec)
      || { sec, checked: null, status: '', note: '', attempts: null, saved: false, blob: null, playbackRate: 1, finished: false, expanded: false };
    row.markerId = marker.id;
    rows.set(sec, row);
  }
  rowsByVideo.set(videoId, rows);
  return [...rows.values()];
}

const markerOf = (row) => state.tsMarkers.find(m => m.id === row.markerId);

function setStatus(text) {
  const el = document.querySelector(`#${PANEL_ID} [data-role="status"]`);
  if (el) el.textContent = text;
}

const candidateHtml = (c, attemptId, index) => {
  const item = toCandidateItem(c);
  return `<div style="display:flex;gap:6px;align-items:center;">
    <span style="flex:1;">${escapeHtml(item.insertValue)}
      <span style="color:${c.similarity >= GOOD_SIMILARITY ? '#8d8' : '#fc6'};">${Math.round(c.similarity * 100)}%</span></span>
    <button type="button" data-act="insert" data-attempt="${attemptId}" data-candidate="${index}">入れる</button></div>`;
};

const searchHtml = (attempt) => `<a href="${escapeHtml(lyricsSearchUrl(attempt.text))}" target="_blank" rel="noopener noreferrer"
  title="歌詞の一部をGoogleに送って検索します" style="color:#8bf;">Googleで調べる</a>`;

function attemptHtml(attempt, best) {
  return `<div style="margin-top:6px;padding:6px;background:#111;border-radius:4px;">
    <div style="display:flex;gap:6px;">
      <span style="flex:1;color:#aaa;">${escapeHtml(SETTINGS[attempt.settings] || attempt.settings)}・${attempt.playback_rate}倍</span>
      ${searchHtml(attempt)}
      ${attempt === best
        ? `<span style="color:#8d8;">${attempt.selected ? '選択中' : '自動で選択中'}</span>`
        : `<button type="button" data-act="select" data-attempt="${attempt.id}">これを使う</button>`}
    </div>
    ${attempt.candidates.map((c, i) => candidateHtml(c, attempt.id, i)).join('') || '<div>候補なし</div>'}
    <div style="margin-top:4px;max-height:80px;overflow:auto;user-select:text;color:#aaa;">${escapeHtml(removePhantoms(attempt.text).text)}</div>
  </div>`;
}

function rowHtml(row, index) {
  const best = chooseAttempt(row.attempts || []);
  const disabled = session.running ? 'disabled' : '';
  const result = row.status === 'working' ? '処理中…'
    : row.status === 'error' ? `<span style="color:#f99;">${escapeHtml(row.note)}</span>`
    : row.saved && !row.attempts ? '読み込み中…'
    : best && !best.candidates.length ? `候補が見つかりませんでした ${row.expanded ? '' : searchHtml(best)}` : '';
  return `<div data-row="${index}" style="padding:6px 0;border-top:1px solid #333;">
    <div style="display:flex;gap:6px;align-items:center;">
      <input type="checkbox" data-act="check" ${row.checked ? 'checked' : ''} ${disabled}>
      <span>${formatTimeDisplay(row.sec)}</span>
      <span style="flex:1;">${escapeHtml(markerOf(row)?.text || '（曲名なし）')}</span>
      ${row.attempts?.length || row.blob ? `<button type="button" data-act="expand">${row.expanded ? '閉じる' : `見比べる（${row.attempts?.length || 0}）`}</button>` : ''}
    </div>
    ${result ? `<div>${result}</div>` : ''}
    ${!row.expanded && best?.candidates.length ? candidateHtml(best.candidates[0], best.id, 0) : ''}
    ${row.expanded ? `
      ${(row.attempts || []).map(a => attemptHtml(a, best)).join('')}
      <div style="margin-top:6px;display:flex;gap:6px;">
        <button type="button" data-act="rerecord" ${disabled}>録り直す</button>
        ${row.blob ? `<button type="button" data-act="play" ${disabled}>録音を再生／停止</button>` : ''}
      </div>` : ''}
  </div>`;
}

function render(videoId, rows, message = null) {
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
  const status = message ?? panel.querySelector('[data-role="status"]')?.textContent ?? '';
  const targets = rows.filter(r => r.checked);
  const scrollTop = panel.scrollTop;
  panel.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;">
      <strong style="flex:1;">文字起こしから曲名候補を出す</strong>
      <label>録音 <select data-act="rate">${PLAYBACK_RATES.map(r =>
        `<option value="${r}" ${r === rate ? 'selected' : ''}>${r}倍</option>`).join('')}</select></label>
      <button type="button" data-act="close">${session.running ? '中止' : '閉じる'}</button>
    </div>
    <div data-role="status" style="min-height:1.6em;">${escapeHtml(status)}</div>
    <div style="display:flex;gap:8px;align-items:center;margin:4px 0;">
      <label><input type="checkbox" data-act="check-all" ${rows.length && targets.length === rows.length ? 'checked' : ''} ${session.running ? 'disabled' : ''}> すべて</label>
      <button type="button" data-act="start" ${targets.length && !session.running ? '' : 'disabled'}>選んだ${targets.length}曲を録音して文字起こし</button>
      ${targets.length ? `<span>約${Math.ceil(targets.length * WINDOW_DURATION_SEC / rate / 60)}分</span>` : ''}
    </div>
    ${rows.map(rowHtml).join('')}`;
  panel.scrollTop = scrollTop;

  const handle = (e) => {
    const el = e.target.closest('[data-act]');
    // クリックで値が変わる入力欄は change で扱う
    if (!el || (e.type === 'click') !== (el.tagName === 'BUTTON')) return;
    const row = rows[el.closest('[data-row]')?.dataset.row];
    onAction(videoId, rows, row, el);
  };
  panel.onclick = handle;
  panel.onchange = handle;
}

async function onAction(videoId, rows, row, el) {
  const attempt = row?.attempts?.find(a => a.id === el.dataset.attempt);
  switch (el.dataset.act) {
    case 'rate': rate = Number(el.value); break;
    case 'check': row.checked = el.checked; break;
    case 'check-all': rows.forEach(r => { r.checked = el.checked; }); break;
    case 'expand': row.expanded = !row.expanded; break;
    case 'play': return togglePlayback(row);
    case 'start': return processRows(videoId, rows, rows.filter(r => r.checked));
    case 'rerecord':
      row.blob = null;
      return processRows(videoId, rows, [row]);
    case 'close':
      if (session.running) {
        session.cancelled = true;
        session.recording?.abort();
        return setStatus('中止しています…');
      }
      stopPlayback();
      return document.getElementById(PANEL_ID).remove();
    case 'insert':
      if (!insertTitle(videoId, row, toCandidateItem(attempt.candidates[el.dataset.candidate]).insertValue)) return;
      // 人が曲名に使った試行を、以後も使う
      await selectAttempt(row, attempt);
      break;
    case 'select': await selectAttempt(row, attempt); break;
  }
  if (document.getElementById(PANEL_ID)) render(videoId, rows);
}

function insertTitle(videoId, row, title) {
  const marker = markerOf(row);
  if (getVideoId() !== videoId || !marker) {
    setStatus('タイムスタンプが見つかりません。パネルを開き直してください');
    return false;
  }
  pushMarkerHistory();
  marker.text = title;
  saveMarkersToStorage();
  updateTimestampList();
  drawVolumeGraph();
  setStatus(`${formatTimeDisplay(row.sec)} に「${title}」を入れました`);
  return true;
}

async function selectAttempt(row, attempt) {
  if (attempt.selected) return;
  try {
    await api(`/${attempt.id}/select`, {});
    row.attempts.forEach(a => { a.selected = a === attempt; });
  } catch (error) {
    setStatus('選択を保存できませんでした: ' + error.message);
  }
}

function stopPlayback() {
  if (!playing) return;
  playing.audio.pause();
  URL.revokeObjectURL(playing.url);
  playing = null;
}

function togglePlayback(row) {
  const wasPlaying = playing?.row === row && !playing.audio.ended;
  stopPlayback();
  if (wasPlaying) return;
  state.videoElement?.pause();
  const url = URL.createObjectURL(row.blob);
  playing = { audio: new Audio(url), row, url };
  playing.audio.play().catch(error => setStatus('録音を再生できませんでした: ' + error.message));
}

async function processRows(videoId, rows, targets) {
  if (session.running) return;
  const video = state.videoElement;
  const reason = getVideoId() !== videoId || !video ? '動画が切り替わっています。パネルを開き直してください' : busyReason();
  if (reason) return setStatus(reason);

  stopPlayback();
  session.running = true;
  session.cancelled = false;
  let message = `${targets.length}曲の処理が終わりました`;
  render(videoId, rows, '準備をしています…');
  try {
    // 録音の後で保存できないと分かっても無駄になるため、先にサーバーとの通信を確かめる
    await api(`?video_id=${encodeURIComponent(videoId)}`);
    await withSilentCapture(video, videoId, async () => {
      for (const [i, row] of targets.entries()) {
        assertContinuable(videoId);
        const onStatus = text => setStatus(`${targets.length > 1 ? `${i + 1} / ${targets.length}曲目 ` : ''}${text}`);
        row.status = 'working';
        render(videoId, rows);
        try {
          // 文字起こしや保存の途中で止まった行だけ録音を使い回す。終わった行を選び直したら録り直す
          if (!row.blob || row.finished) {
            row.blob = await recordWithAdRetry(video, videoId, row.sec, rate, onStatus);
            row.playbackRate = rate;
            row.finished = false;
          }
          const before = row.attempts || await fetchAttempts(videoId, row.sec);
          row.attempts = [...before];
          row.note = await runAttempts(row.blob, { videoId, sec: row.sec, playbackRate: row.playbackRate },
            attempt => { row.attempts.unshift(attempt); row.saved = true; }, onStatus);
          // 聞き取れない曲があっても残りは続ける。もう一度試せるよう、選んだままにしておく
          row.status = row.note ? 'error' : '';
          row.checked = !!row.note;
          row.finished = true;
        } catch (error) {
          row.status = session.cancelled ? '' : 'error';
          row.note = error.message;
          throw error;
        }
      }
    });
  } catch (error) {
    // 原因（サーバー停止・一時停止など）は次の曲でも続くため、飛ばさずに止める
    if (!session.cancelled) console.warn('[YCS] 文字起こしエラー:', error);
    message = `${error.message}（終わった曲の結果は残っています）`;
  } finally {
    session.running = false;
  }
  render(videoId, rows, message);
  loadSaved(videoId, rows).catch(error => setStatus(error.message));
}

/** 保存済みの試行をまだ読み込んでいない行を、順に読み込む。録音を始めたら止め、終わった後に続ける */
async function loadSaved(videoId, rows, first = null) {
  const pending = rows.filter(r => r.saved && !r.attempts).sort((a, b) => (b === first) - (a === first));
  for (const row of pending) {
    const attempts = await fetchAttempts(videoId, row.sec);
    if (!canLoad(videoId)) return;
    row.attempts = attempts;
    render(videoId, rows);
  }
}

const canLoad = (videoId) => !!document.getElementById(PANEL_ID) && getVideoId() === videoId && !session.running;

async function openPanel({ markerId = null, run = false } = {}) {
  const videoId = getVideoId();
  if (session.running || !videoId) return;
  const rows = syncRows(videoId);
  render(videoId, rows, '保存済みの結果を確認しています…');

  try {
    const { positions } = await api(`?video_id=${encodeURIComponent(videoId)}`);
    if (!canLoad(videoId)) return;
    const focused = rows.find(r => r.markerId === markerId);
    for (const row of rows) {
      row.saved = positions.some(p => Math.abs(p - row.sec) <= SAME_POSITION_SEC);
      row.checked = focused ? row === focused : (row.checked ?? (!row.saved && !markerOf(row)?.text?.trim()));
    }
    if (focused) focused.expanded = true;
    if (focused && run) return await processRows(videoId, rows, [focused]);

    render(videoId, rows, '');
    await loadSaved(videoId, rows, focused);
  } catch (error) {
    setStatus(error.message);
  }
}

/** タイムスタンプ一覧の先頭にボタンを足す（一般版の成果物に残さないため、一覧のHTMLとは別に追加する） */
export function addTranscribeButton(listEl) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'vdg-ts-suggest-btn';
  btn.style.cssText = 'display:block;margin:4px;';
  btn.title = '字幕のない動画で、曲頭を録音・文字起こしして曲名候補を出す';
  btn.tabIndex = -1;
  btn.textContent = 'まとめて文字起こし';
  btn.addEventListener('click', () => openPanel());
  listEl.prepend(btn);
}
