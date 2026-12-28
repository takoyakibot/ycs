/**
 * 【管理者版のみ・試験機能】複数のタイムスタンプを順に録音・文字起こしし、入力済みの曲名が候補の何位に出たかを集計する
 *
 * 1曲ぶんの処理は transcribe-trial.js と共通。結果はページを開いている間だけ、動画ごとにメモリに持つ。
 */
import state from './state.js';
import { getVideoId, isAdShowing, escapeHtml, formatTimeDisplay } from './utils.js';
import { WINDOW_DURATION_SEC } from './caption-fetch.js';
import {
  session, busyReason, showPanel, withSilentCapture, recordMarker, transcribeWithRetry,
  fetchCandidates, loadCaptionSegments, captionTextAt, trigramSimilarity, normalizeForFingerprint,
} from './transcribe-trial.js';

const ADOPT_THRESHOLD = 0.15; // SubtitleMatchingService::DEFAULT_THRESHOLD
const AD_WAIT_LIMIT_SEC = 300;
const MAX_AD_RETRIES = 3;
// 行の rank に入れる、順位以外の値
const NOT_COUNTED = 'skip';
const NO_DATA = 'nodata'; // 照合データに正解の曲が無い
const UNHEARD = 'unheard'; // 文字起こしに失敗
const VERDICT_LABELS = {
  0: '候補に無い', [NO_DATA]: '照合データなしの可能性', [UNHEARD]: '聞き取り失敗', [NOT_COUNTED]: '数えない',
};

const rowsByVideo = new Map(); // videoId → Map(秒 → 行)
let cancelled = false;

const nameKey = (text) => {
  const nfkc = text.normalize('NFKC');
  // 「(feat. …)」「【…ver】」などの注記は比べない。全部が括弧の中なら残す
  return normalizeForFingerprint(nfkc.replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】/g, ' ')) || normalizeForFingerprint(nfkc);
};

/** 「01. 曲名 / 歌手」を曲名・歌手などの部分に分ける */
const nameParts = (text) => text.normalize('NFKC')
  .replace(/^\s*#?\d+\s*[.):、]\s*/, '')
  .split(/\/|\||\s[-–—]\s/)
  .map(nameKey)
  .filter(Boolean);

/**
 * 入力済みの曲名が候補の何位にあるか
 * rank は 1〜、候補に無ければ 0、曲名が未入力なら null。sure は部分一致でしか見つからなかったとき false
 */
export function findCorrectRank(markerText, candidates) {
  const parts = nameParts(markerText || '');
  if (!parts.length) return { rank: null, sure: false };
  const whole = parts.join('');
  // 曲名マスタに無い候補は、ほかの動画の「曲名 / 歌手」の先頭を曲名とみなす
  const titles = candidates.map(c => (c.song_title ? nameKey(c.song_title) : nameParts(c.text || '')[0]) || '');

  const exact = titles.findIndex(t => t && parts.includes(t));
  if (exact >= 0) return { rank: exact + 1, sure: true };
  const partial = titles.findIndex(t => t.length >= 2 && whole.includes(t));
  if (partial >= 0) return { rank: partial + 1, sure: false };
  return { rank: 0, sure: false };
}

/**
 * 照合データに正解の曲がありそうか。all は無関係の曲も並ぶところまでしきい値を下げた候補
 * 曲名の表記の揺れで「無い」と誤らないよう、曲名の部分に含まれるだけでも「ある」とみなす
 */
export function isInData(markerText, all) {
  if (findCorrectRank(markerText, all).sure) return true;
  const title = nameParts(markerText || '')[0] || '';
  return all.some(c => {
    const t = c.song_title ? nameKey(c.song_title) : nameParts(c.text || '')[0] || '';
    return (t.length >= 3 && title.includes(t)) || (title.length >= 3 && t.includes(title));
  });
}

export function summarize(rows) {
  const counted = rows.filter(r => r.status === 'done' && r.rank !== NOT_COUNTED);
  const adopted = counted.filter(r => r.candidates[0]?.similarity >= ADOPT_THRESHOLD);
  return {
    total: counted.length,
    first: counted.filter(r => r.rank === 1).length,
    top5: counted.filter(r => r.rank >= 1).length,
    noData: counted.filter(r => r.rank === NO_DATA).length,
    unheard: counted.filter(r => r.rank === UNHEARD).length,
    adoptedCorrect: adopted.filter(r => r.rank === 1).length,
    adoptedWrong: adopted.filter(r => r.rank !== 1).length,
  };
}

/** 今のタイムスタンプ一覧から行を作る。同じ秒の結果があれば引き継ぐ */
function syncRows(videoId) {
  const old = rowsByVideo.get(videoId) || new Map();
  const rows = new Map();
  for (const marker of state.tsMarkers) {
    const sec = Math.floor(marker.time);
    const row = old.get(sec) || { sec, selected: true, status: 'waiting', candidates: [], note: '', text: '', rank: null };
    if (row.title !== marker.text) {
      row.title = marker.text;
      if (row.status === 'done') judge(row);
    }
    rows.set(sec, row);
  }
  rowsByVideo.set(videoId, rows);
  return [...rows.values()].sort((a, b) => a.sec - b.sec);
}

function judge(row) {
  const { rank, sure } = findCorrectRank(row.title, row.candidates);
  row.rank = rank ?? NOT_COUNTED;
  if (rank === 0) {
    if (row.problem) row.rank = UNHEARD;
    else if (!isInData(row.title, row.all)) row.rank = NO_DATA;
  }
  row.needsCheck = rank > 0 && !sure;
}

const pendingRows = (rows) => rows.filter(r => r.selected && r.status !== 'done');

function summaryLines(rows) {
  const s = summarize(rows);
  if (!s.total) return [];
  return [
    `正解が1位: ${s.first} / ${s.total}曲（上位5件に入った: ${s.top5}曲）`,
    ...(s.noData || s.unheard ? [`聞き取り失敗 ${s.unheard}曲、照合データなしの可能性 ${s.noData}曲を除くと: ${s.first} / ${s.total - s.noData - s.unheard}曲`] : []),
    `${ADOPT_THRESHOLD}以上で1位が正解: ${s.adoptedCorrect}曲、${ADOPT_THRESHOLD}以上で1位が別の曲: ${s.adoptedWrong}曲`,
  ];
}

const candidateLabel = (c) => {
  const name = c.song_title ? c.song_title + (c.song_artist ? ` / ${c.song_artist}` : '') : (c.text || '');
  return `${c.similarity.toFixed(3)} ${name}`;
};

/** 貼り付けて共有するための文字。1位で当たった曲は文字起こしの本文を省く */
export function resultText(videoId, rows) {
  const lines = [`動画: https://www.youtube.com/watch?v=${videoId}`, ...summaryLines(rows)];
  for (const r of rows.filter(row => row.status !== 'waiting')) {
    const verdict = r.status !== 'done' ? `失敗: ${r.note}`
      : VERDICT_LABELS[r.rank] ?? `${r.rank}位${r.needsCheck ? '（要確認）' : ''}`;
    lines.push('', `[${formatTimeDisplay(r.sec)}] ${r.title || '（曲名なし）'} → ${verdict}`
      + `（${r.rate}倍${r.captionSimilarity == null ? '' : `・字幕との類似度 ${r.captionSimilarity.toFixed(3)}`}）`);
    r.candidates.forEach((c, i) => lines.push(`  ${i + 1}. ${candidateLabel(c)}`));
    if (r.status === 'done' && !r.candidates.length) lines.push(`  ${r.note}`);
    if (r.retried) lines.push('  （設定を変えて文字起こしをやり直し済み）');
    if (r.rank !== 1 && r.text) lines.push(`  文字起こし: ${r.text.replace(/\s+/g, ' ').trim()}`);
  }
  return lines.join('\n');
}

function verdictCell(row, index) {
  if (row.status !== 'done') {
    return { waiting: '', working: '処理中…', error: `<span style="color:#f99;">${escapeHtml(row.note)}</span>` }[row.status];
  }
  const options = [
    ...row.candidates.map((_, i) => [i + 1, `${i + 1}位`]),
    [0, VERDICT_LABELS[0]], ...[NO_DATA, UNHEARD, NOT_COUNTED].map(v => [v, VERDICT_LABELS[v]]),
  ].map(([value, label]) => `<option value="${value}" ${value === row.rank ? 'selected' : ''}>${label}</option>`);
  // 声が録れているかを耳で確かめるためのもの
  const play = row.rank !== 1 && row.blob && !session.running ? `<button type="button" data-play="${index}">録音を再生／停止</button>` : '';
  return `<select data-verdict="${index}">${options.join('')}</select>${play}${row.needsCheck ? '<div style="color:#fc6;">要確認</div>' : ''}`;
}

function render(videoId, rows, message = '') {
  const running = session.running;
  const pending = pendingRows(rows);
  const started = rows.some(r => r.status !== 'waiting');
  const hasCaption = rows.some(r => r.captionSimilarity != null);
  const cell = 'style="padding:4px;border-top:1px solid #333;vertical-align:top;"';

  const panel = showPanel(`
    <div data-role="status" style="min-height:1.6em;">${escapeHtml(message)}</div>
    <div style="font-weight:bold;">${summaryLines(rows).map(escapeHtml).join('<br>')}</div>
    ${hasCaption ? '<div style="color:#fc6;">字幕がある動画なので、この動画自身の照合データに一致している可能性があります（正解数は高めに出ます）</div>' : ''}
    <div style="margin:8px 0;display:flex;gap:8px;align-items:center;">
      ${running ? '' : `<button type="button" data-role="start" ${pending.length ? '' : 'disabled'}>${started ? '続きを実行' : '開始'}（${pending.length}曲）</button>
        <span data-role="estimate"></span>`}
      ${started ? '<button type="button" data-role="copy">結果をコピー</button>' : ''}
    </div>
    <table style="width:100%;border-collapse:collapse;">
      <tr style="text-align:left;"><th><input type="checkbox" data-role="all" title="すべて選ぶ／外す"
        ${rows.every(r => r.selected) ? 'checked' : ''} ${running ? 'disabled' : ''}></th><th>曲</th><th>1位の候補</th><th>正解の順位</th></tr>
      ${rows.map((r, i) => `<tr>
        <td ${cell}><input type="checkbox" data-select="${i}" ${r.selected ? 'checked' : ''} ${running ? 'disabled' : ''}></td>
        <td ${cell}>${formatTimeDisplay(r.sec)}<br>${escapeHtml(r.title || '（曲名なし）')}</td>
        <td ${cell} title="${escapeHtml(r.candidates.map((c, n) => `${n + 1}. ${candidateLabel(c)}`).join('\n'))}">${
          escapeHtml(r.candidates[0] ? candidateLabel(r.candidates[0]) : (r.status === 'done' ? r.note : ''))}</td>
        <td ${cell}>${verdictCell(r, i)}</td></tr>`).join('')}
    </table>`, {
    onClose: () => { cancelled = true; session.recording?.abort(); setStatus('中止しています…'); },
    onRemove: stopPlayback,
  });

  const showEstimate = () => {
    const el = panel.querySelector('[data-role="estimate"]');
    if (el) el.textContent = pending.length ? `録音だけで約${Math.ceil(pending.length * WINDOW_DURATION_SEC / session.rate / 60)}分` : '';
  };
  showEstimate();
  panel.querySelector('[data-role="rate"]').addEventListener('change', showEstimate);
  panel.querySelector('[data-role="start"]')?.addEventListener('click', () => runBatch(videoId, rows));
  panel.querySelector('[data-role="copy"]')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(resultText(videoId, rows));
      setStatus('結果をコピーしました');
    } catch (error) {
      setStatus('コピーできませんでした: ' + error.message);
    }
  });
  panel.querySelector('[data-role="all"]').addEventListener('change', (e) => {
    rows.forEach(r => { r.selected = e.target.checked; });
    render(videoId, rows, message);
  });
  panel.querySelectorAll('[data-select]').forEach(el => el.addEventListener('change', () => {
    rows[el.dataset.select].selected = el.checked;
    render(videoId, rows, message);
  }));
  panel.querySelectorAll('[data-play]').forEach(el => el.addEventListener('click', () => togglePlayback(rows[el.dataset.play])));
  panel.querySelectorAll('[data-verdict]').forEach(el => el.addEventListener('change', () => {
    const row = rows[el.dataset.verdict];
    row.rank = /^\d+$/.test(el.value) ? Number(el.value) : el.value;
    row.needsCheck = false;
    render(videoId, rows, panel.querySelector('[data-role="status"]').textContent);
  }));
}

let playing = null; // { audio, row, url }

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

function setStatus(text) {
  const el = document.querySelector('#ycs-transcribe-trial [data-role="status"]');
  if (el) el.textContent = text;
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function assertContinuable(videoId) {
  if (cancelled) throw new Error('中止しました');
  if (getVideoId() !== videoId) throw new Error('動画が切り替わったため中止しました');
}

async function waitForAdEnd(video, videoId) {
  for (let waited = 0; isAdShowing(); waited++) {
    assertContinuable(videoId);
    if (waited >= AD_WAIT_LIMIT_SEC) throw new Error('広告が終わらないため中止しました');
    setStatus('広告が終わるのを待っています…（スキップできる場合は押してください）');
    // 録音の中断で広告ごと一時停止しているため、再生を進める
    if (video.paused) video.play().catch(() => {});
    await sleep(1000);
  }
}

/** 広告で中断したときだけ、広告の後に録り直す */
async function recordWithAdRetry(video, videoId, row, label) {
  for (let retry = 0; ; retry++) {
    await waitForAdEnd(video, videoId);
    assertContinuable(videoId);
    try {
      return await recordMarker(video, row.sec, row.rate, (elapsed, total) =>
        setStatus(`${label} 録音中… ${elapsed} / ${total}秒（${row.rate}倍・スピーカーは無音）`));
    } catch (error) {
      assertContinuable(videoId);
      // 広告の表示より先に、一時停止や再生位置の変化として届くことがある
      if (!isAdShowing()) await sleep(1000);
      if (!isAdShowing() || retry >= MAX_AD_RETRIES) throw error;
    }
  }
}

async function processRow(video, videoId, row, caption, label) {
  // 途中で失敗した行は、録音し直さずに失敗したところからやり直す
  if (!row.blob) {
    row.rate = session.rate;
    row.blob = await recordWithAdRetry(video, videoId, row, label);
  }
  if (!row.text) {
    setStatus(`${label} 文字起こし中…`);
    Object.assign(row, await transcribeWithRetry(row.blob));
  }
  setStatus(`${label} 曲名候補を検索しています…`);
  const { candidates, all, failed, note } = await fetchCandidates(row.text);
  if (failed) throw new Error(note);
  row.candidates = candidates;
  row.all = all;
  row.note = row.problem || note;
  const captionText = captionTextAt(caption, row.sec).text;
  row.captionSimilarity = captionText ? trigramSimilarity(row.text, captionText) : null;
  row.status = 'done';
  judge(row);
}

async function runBatch(videoId, rows) {
  if (session.running) return;
  const video = state.videoElement;
  const reason = getVideoId() !== videoId || !video ? '動画が切り替わっています。もう一度「まとめて文字起こし」を押してください' : busyReason();
  if (reason) {
    setStatus(reason);
    return;
  }

  stopPlayback();
  session.running = true;
  cancelled = false;
  const targets = pendingRows(rows);
  let message = `${targets.length}曲の処理が終わりました`;
  render(videoId, rows, '準備をしています…');
  try {
    const caption = await loadCaptionSegments(videoId);
    await withSilentCapture(video, videoId, async () => {
      for (const [i, row] of targets.entries()) {
        assertContinuable(videoId);
        const label = `${i + 1} / ${targets.length}曲目`;
        row.status = 'working';
        render(videoId, rows, label);
        try {
          await processRow(video, videoId, row, caption, label);
        } catch (error) {
          row.status = cancelled ? 'waiting' : 'error';
          row.note = error.message;
          throw error;
        }
      }
    });
  } catch (error) {
    // 原因（サーバー停止・一時停止など）は次の曲でも続くため、飛ばさずに止めて再開できるようにする
    if (!cancelled) console.warn('[YCS] まとめて文字起こし（試験）エラー:', error);
    message = `${error.message}（終わった曲の結果は残っています）`;
  } finally {
    session.running = false;
  }
  render(videoId, rows, message);
}

function openBatchPanel() {
  const videoId = getVideoId();
  if (session.running || !videoId) return;
  render(videoId, syncRows(videoId), '曲を選んで開始してください');
}

/** タイムスタンプ一覧の先頭にボタンを足す */
export function addTranscribeBatchButton(listEl) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'vdg-ts-suggest-btn';
  btn.style.cssText = 'display:block;margin:4px;';
  btn.title = '選んだ曲を順に録音・文字起こしし、曲名候補が当たっているかを集計する（試験）';
  btn.tabIndex = -1;
  btn.textContent = 'まとめて文字起こし';
  btn.addEventListener('click', openBatchPanel);
  listEl.prepend(btn);
}
