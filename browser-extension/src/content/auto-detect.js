import state from './state.js';
import { IS_GENERAL_EDITION } from './edition.js';
import {
  SONG_DETECT_CONFIG,
  CHAT_SIGNAL_CONFIG,
  CHAT_ONLY_CONFIG,
  CLAP_PATTERN,
  EMOJI_ONLY_RE,
  EMOJI_SHORTCODE_RE,
  AUTO_DETECT_SKIP_NEAR_MARKER_SEC,
  SAMPLING_INTERVAL_SEC,
} from './config.js';
import { getVideoId, getChannelHandle, getChannelHandleWithRetry, loadChannelClapPatterns } from './utils.js';
import { initChatDB, loadChatDataForVideo, getChatContinuation, fetchAllChatReplays, saveChatsToDB } from './chat-search.js';
import { pushMarkerHistory, updateTimestampList } from './timestamp-editor.js';
import { drawVolumeGraph } from './volume-graph.js';
import { saveMarkersToStorage } from './timestamp-io.js';
import { sendChatReplayDataToServer } from './api.js';

let isAutoDetectRunning = false;
let tsEditorNoticeTimer = null;
let chatHeatmapLoading = false;
let chatHeatmapEpoch = 0;

export function formatTimestamp(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  const needsHour = state.videoDuration >= 3600;

  if (state.tsZeroPad) {
    if (needsHour) {
      return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  } else {
    if (needsHour) {
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m}:${s.toString().padStart(2, '0')}`;
  }
}

export function movingAverageCentered(values, windowSize) {
  const half = Math.floor(windowSize / 2);
  const result = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(values.length - 1, i + half); j++) {
      sum += values[j];
      count++;
    }
    result[i] = sum / count;
  }
  return result;
}

export function percentileOf(sortedValues, p) {
  if (sortedValues.length === 0) return 0;
  const index = Math.min(sortedValues.length - 1, Math.floor(sortedValues.length * p));
  return sortedValues[index];
}

export function buildLocalReference(values, intervalSec) {
  const cfg = SONG_DETECT_CONFIG;
  const globalRef = percentileOf(values.filter(v => v > 0).sort((a, b) => a - b), cfg.REF_PERCENTILE);
  const half = Math.max(1, Math.round(cfg.LOCAL_REF_WINDOW_SEC / intervalSec / 2));

  const ref = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const from = Math.max(0, i - half);
    const to = Math.min(values.length - 1, i + half);
    const windowNonzero = [];
    for (let j = from; j <= to; j++) {
      if (values[j] > 0) windowNonzero.push(values[j]);
    }
    ref[i] = windowNonzero.length >= 5
      ? percentileOf(windowNonzero.sort((a, b) => a - b), cfg.LOCAL_REF_PERCENTILE)
      : globalRef;
  }
  return { ref, globalRef };
}

export function detectSongSegments(data, intervalSec) {
  if (!Array.isArray(data) || data.length === 0 || !intervalSec || intervalSec <= 0) return [];

  // 末尾の未スキャン領域（0埋め）を解析対象から外す
  let lastFilled = -1;
  for (let i = data.length - 1; i >= 0; i--) {
    if (data[i] > 0) {
      lastFilled = i;
      break;
    }
  }
  if (lastFilled < 0) return [];
  const values = data.slice(0, lastFilled + 1);

  const cfg = SONG_DETECT_CONFIG;
  const minSegmentSamples = Math.max(1, Math.round(cfg.MIN_SEGMENT_SEC / intervalSec));

  if (values.filter(v => v > 0).length < minSegmentSamples) return [];

  const { ref, globalRef } = buildLocalReference(values, intervalSec);
  const absFloor = globalRef * cfg.ABS_ACTIVE_FLOOR_RATIO;
  const active = values.map((v, i) => (v >= Math.max(ref[i] * cfg.ACTIVE_LEVEL_RATIO, absFloor) ? 1 : 0));
  const windowSamples = Math.max(1, Math.round(cfg.ACTIVITY_WINDOW_SEC / intervalSec));
  const activity = movingAverageCentered(active, windowSamples);

  const exitToleranceSamples = Math.max(1, Math.round(cfg.EXIT_TOLERANCE_SEC / intervalSec));
  const adjustMaxSamples = Math.max(1, Math.round(cfg.START_ADJUST_MAX_SEC / intervalSec));

  // 活動率の立ち上がりは実際の開始と数サンプルずれるため、activeの実データで開始位置を合わせる
  const refineStartIndex = (crossIndex) => {
    let best = active[crossIndex] ? crossIndex : -1;
    let activeCount = active[crossIndex] ? 1 : 0;
    let total = 1;
    for (let j = crossIndex - 1; j >= 0 && crossIndex - j <= adjustMaxSamples; j--) {
      total++;
      if (active[j]) {
        activeCount++;
        if (activeCount / total >= 0.5) best = j;
      }
    }
    if (best >= 0) return best;
    let forward = crossIndex;
    while (forward < active.length - 1 && forward - crossIndex < adjustMaxSamples && !active[forward]) forward++;
    return forward;
  };

  const segments = [];
  let inSegment = false;
  let segStart = 0;
  let segLastAbove = 0;
  let belowCount = 0;

  const flushSegment = () => {
    if (segLastAbove - segStart + 1 >= minSegmentSamples) {
      segments.push({
        start: Math.floor(refineStartIndex(segStart) * intervalSec),
        end: Math.ceil((segLastAbove + 1) * intervalSec),
      });
    }
  };

  for (let i = 0; i < activity.length; i++) {
    if (!inSegment) {
      if (activity[i] >= cfg.ENTER_ACTIVITY) {
        inSegment = true;
        segStart = i;
        segLastAbove = i;
        belowCount = 0;
      }
    } else if (activity[i] < cfg.EXIT_ACTIVITY) {
      belowCount++;
      if (belowCount >= exitToleranceSamples) {
        flushSegment();
        inSegment = false;
      }
    } else {
      belowCount = 0;
      segLastAbove = i;
    }
  }
  if (inSegment) flushSegment();

  return segments;
}

/**
 * メッセージが拍手かどうかを判定する。
 * 基本パターン（CLAP_PATTERN）に加えて、チャンネル固有の追加パターンもチェックする。
 * @param {string} message - チャットメッセージ
 * @param {string[]} extraPatterns - チャンネル固有の追加パターン（プレーンテキスト、includes で比較）
 * @returns {boolean}
 */
export function isClapMessage(message, extraPatterns = []) {
  if (CLAP_PATTERN.test(message)) return true;
  return extraPatterns.length > 0 && extraPatterns.some(p => message.includes(p));
}

/**
 * 動画の範囲内にあるチャットの、1分あたりの件数。
 */
export function chatsPerMinute(chats, videoDurationSec) {
  if (!videoDurationSec || videoDurationSec <= 0 || !chats || chats.length === 0) return 0;
  const delaySec = CHAT_SIGNAL_CONFIG.CHAT_DELAY_SEC;
  let count = 0;
  for (const c of chats) {
    const t = (Number(c.timestamp) || 0) / 1000 - delaySec;
    if (t >= 0 && t <= videoDurationSec) count++;
  }
  return count / (videoDurationSec / 60);
}

export function isSparseChat(perMin) {
  return perMin < CHAT_SIGNAL_CONFIG.SPARSE_CHAT_PER_MIN;
}

/**
 * 拍手のかたまりとみなすのに必要な件数を、チャットの量から決める。
 * チャットが多い配信で1件の「888」を切れ目にしないよう、多いときは従来どおり MIN_CLAPS_PER_BURST。
 */
export function minClapsForDensity(perMin) {
  const cfg = CHAT_SIGNAL_CONFIG;
  if (perMin < cfg.VERY_SPARSE_CHAT_PER_MIN) return 1;
  if (perMin < cfg.SPARSE_CHAT_PER_MIN) return Math.min(2, cfg.MIN_CLAPS_PER_BURST);
  return cfg.MIN_CLAPS_PER_BURST;
}

export function detectClapBursts(chats, videoDurationSec, extraPatterns = [], minClaps = CHAT_SIGNAL_CONFIG.MIN_CLAPS_PER_BURST) {
  const cfg = CHAT_SIGNAL_CONFIG;
  const clapTimes = (chats || [])
    .filter(c => typeof c.message === 'string' && isClapMessage(c.message, extraPatterns))
    .map(c => (Number(c.timestamp) || 0) / 1000 - cfg.CHAT_DELAY_SEC)
    .filter(t => t >= 0 && (!videoDurationSec || t <= videoDurationSec))
    .sort((a, b) => a - b);

  const bursts = [];
  let clusterStart = null;
  let clusterCount = 0;
  let lastTime = null;
  for (const t of clapTimes) {
    if (lastTime !== null && t - lastTime <= cfg.CLUSTER_GAP_SEC) {
      clusterCount++;
    } else {
      if (clusterCount >= minClaps) bursts.push(clusterStart);
      clusterStart = t;
      clusterCount = 1;
    }
    lastTime = t;
  }
  if (clusterCount >= minClaps) bursts.push(clusterStart);
  return bursts;
}

export function isEmojiOnlyMessage(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  if (EMOJI_ONLY_RE.test(trimmed)) return true;
  // YouTube絵文字ピッカー・メンバー限定絵文字は :shortcode: 形式で保存される
  const withoutShortcodes = trimmed.replace(EMOJI_SHORTCODE_RE, '').trim();
  return withoutShortcodes.length === 0 || EMOJI_ONLY_RE.test(withoutShortcodes);
}

export function buildChatBuckets(chats, videoDurationSec, bucketSec, extraPatterns = []) {
  const delaySec = CHAT_SIGNAL_CONFIG.CHAT_DELAY_SEC;
  const numBuckets = Math.ceil(videoDurationSec / bucketSec);
  const buckets = Array.from({ length: numBuckets }, () => ({ total: 0, emojiOnly: 0, clap: 0 }));

  for (const c of chats) {
    if (typeof c.message !== 'string') continue;
    const timeSec = (Number(c.timestamp) || 0) / 1000 - delaySec;
    if (timeSec < 0 || timeSec >= videoDurationSec) continue;
    const idx = Math.min(numBuckets - 1, Math.floor(timeSec / bucketSec));
    buckets[idx].total++;
    if (isClapMessage(c.message, extraPatterns)) {
      buckets[idx].clap++;
    } else if (isEmojiOnlyMessage(c.message)) {
      buckets[idx].emojiOnly++;
    }
  }
  return buckets;
}

export function detectEmojiSingingSegments(buckets, bucketSec) {
  const cfg = CHAT_ONLY_CONFIG;
  const half = Math.floor(cfg.SMOOTH_WINDOW_BUCKETS / 2);

  const emojiRatios = buckets.map((b, i) => {
    let totalMsg = 0;
    let emojiMsg = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(buckets.length - 1, i + half); j++) {
      totalMsg += buckets[j].total;
      emojiMsg += buckets[j].emojiOnly;
    }
    if (totalMsg < cfg.MIN_WINDOW_MESSAGES) return 0;
    return emojiMsg / totalMsg;
  });

  const minBuckets = Math.max(1, Math.ceil(cfg.MIN_SEGMENT_SEC / bucketSec));
  const segments = [];
  let inSegment = false;
  let segStart = 0;
  let segLastAbove = 0;
  let belowCount = 0;

  const flush = () => {
    if (segLastAbove - segStart + 1 >= minBuckets) {
      segments.push({
        start: segStart * bucketSec,
        end: (segLastAbove + 1) * bucketSec,
      });
    }
  };

  for (let i = 0; i < emojiRatios.length; i++) {
    if (!inSegment) {
      if (emojiRatios[i] >= cfg.EMOJI_RATIO_ENTER) {
        inSegment = true;
        segStart = i;
        segLastAbove = i;
        belowCount = 0;
      }
    } else if (emojiRatios[i] < cfg.EMOJI_RATIO_EXIT) {
      belowCount++;
      if (belowCount >= cfg.EXIT_TOLERANCE_BUCKETS) {
        flush();
        inSegment = false;
      }
    } else {
      belowCount = 0;
      segLastAbove = i;
    }
  }
  if (inSegment) flush();

  const merged = [];
  for (const seg of segments) {
    const adjusted = {
      start: Math.max(0, seg.start - cfg.REACTION_DELAY_SEC),
      end: seg.end,
    };
    const prev = merged[merged.length - 1];
    if (prev && adjusted.start - prev.end <= cfg.MERGE_GAP_SEC) {
      prev.end = adjusted.end;
    } else {
      merged.push(adjusted);
    }
  }
  return merged;
}

export function findNextEmojiRise(buckets, bucketSec, afterSec) {
  const cfg = CHAT_ONLY_CONFIG;
  const half = Math.floor(cfg.SMOOTH_WINDOW_BUCKETS / 2);
  const startIdx = Math.floor(afterSec / bucketSec) + 1;
  const maxIdx = Math.min(buckets.length, Math.ceil((afterSec + cfg.MAX_RISE_SEARCH_SEC) / bucketSec));

  let foundDip = false;
  for (let i = startIdx; i < maxIdx; i++) {
    let totalMsg = 0;
    let emojiMsg = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(buckets.length - 1, i + half); j++) {
      totalMsg += buckets[j].total;
      emojiMsg += buckets[j].emojiOnly;
    }
    const ratio = totalMsg >= cfg.MIN_WINDOW_MESSAGES ? emojiMsg / totalMsg : 0;

    if (!foundDip && ratio < cfg.EMOJI_RATIO_EXIT) {
      foundDip = true;
    }
    if (foundDip && ratio >= cfg.EMOJI_RATIO_ENTER) {
      return Math.max(0, i * bucketSec - cfg.REACTION_DELAY_SEC);
    }
  }
  return null;
}

/**
 * 配信末尾の拍手の後にある開始候補を除く。
 * 最後の曲の拍手の後は締めの雑談なので、残り時間に曲が入らない候補は曲の始まりではない。
 * 前に拍手が無い候補は残す（短い動画の1曲目を消さないため）。
 */
export function dropTailStarts(starts, bursts, videoDurationSec) {
  if (!videoDurationSec || bursts.length === 0) return starts;
  const tailStart = videoDurationSec - CHAT_SIGNAL_CONFIG.TAIL_GUARD_SEC;
  return starts.filter(t => t <= tailStart || t <= bursts[0]);
}

export function chatOnlyDetectSongStarts(chats, videoDurationSec, extraPatterns = []) {
  const cfg = CHAT_ONLY_CONFIG;
  const clapCfg = CHAT_SIGNAL_CONFIG;

  if (!chats || chats.length < cfg.MIN_CHATS) {
    return { starts: [], method: 'insufficient' };
  }

  const buckets = buildChatBuckets(chats, videoDurationSec, cfg.BUCKET_SEC, extraPatterns);
  const emojiSegments = detectEmojiSingingSegments(buckets, cfg.BUCKET_SEC);
  const perMin = chatsPerMinute(chats, videoDurationSec);
  const sparse = isSparseChat(perMin);
  const bursts = detectClapBursts(chats, videoDurationSec, extraPatterns, minClapsForDensity(perMin));
  const chatActive = bursts.length >= clapCfg.MIN_BURSTS_TO_TRUST;

  if (emojiSegments.length === 0 && bursts.length === 0) {
    return { starts: [], method: 'no_signal' };
  }

  const starts = [];

  const tolerance = cfg.NEAR_SEGMENT_TOLERANCE_SEC;

  if (sparse && chatActive) {
    // チャットが少ないと絵文字比率が安定せず、区間が動画全体につながったり、
    // 拍手後の立ち上がりを見つけられなかったりする。拍手そのものを曲の切れ目として使う。
    // 冒頭曲の開始: 最初の拍手より前に絵文字区間が始まっていればその位置、無ければ従来どおり 0
    if (emojiSegments.length > 0 && emojiSegments[0].start < bursts[0]) starts.push(emojiSegments[0].start);
    else if (bursts[0] > cfg.FIRST_SONG_MIN_OFFSET_SEC) starts.push(0);
    for (const burst of bursts) {
      starts.push(burst + clapCfg.SPLIT_START_OFFSET_SEC);
    }
  } else if (emojiSegments.length > 0) {
    for (const seg of emojiSegments) {
      starts.push(seg.start);
    }

    if (chatActive) {
      for (const burst of bursts) {
        const inSegment = emojiSegments.some(s => burst >= s.start && burst <= s.end + tolerance);
        if (inSegment) {
          const riseTime = findNextEmojiRise(buckets, cfg.BUCKET_SEC, burst);
          const nextStart = riseTime !== null ? riseTime : burst + clapCfg.SPLIT_START_OFFSET_SEC;
          const alreadyCovered = emojiSegments.some(
            s => nextStart >= s.start - tolerance && nextStart <= s.start + tolerance
          );
          if (!alreadyCovered) starts.push(nextStart);
        }
      }
    }
  } else if (chatActive) {
    for (let i = 0; i < bursts.length; i++) {
      if (i === 0 && bursts[0] > cfg.FIRST_SONG_MIN_OFFSET_SEC) {
        starts.push(0);
      }
      const riseTime = findNextEmojiRise(buckets, cfg.BUCKET_SEC, bursts[i]);
      const nextStart = riseTime !== null ? riseTime : bursts[i] + clapCfg.SPLIT_START_OFFSET_SEC;
      starts.push(nextStart);
    }
  }

  starts.sort((a, b) => a - b);
  const deduped = [];
  for (const t of starts) {
    if (deduped.length === 0 || t - deduped[deduped.length - 1] > clapCfg.DEDUPE_SEC) {
      deduped.push(Math.floor(t));
    }
  }

  const method = emojiSegments.length > 0
    ? (chatActive ? 'emoji+clap' : 'emoji')
    : 'clap';

  return { starts: dropTailStarts(deduped, bursts, videoDurationSec), method };
}

/**
 * @param {object} [options]
 * @param {boolean} [options.allowMerge=true] - 拍手の無い曲間で音量区間を結合するか。
 *   チャットが少ない配信は拍手の取りこぼしが多く、「拍手が無い＝同じ曲」とは言えないため false にする。
 * @param {number} [options.videoDurationSec] - 動画の長さ。配信末尾の候補を除くのに使う。
 */
export function fuseSegmentsWithChat(segments, bursts, chatBuckets, bucketSec, { allowMerge = true, videoDurationSec } = {}) {
  const cfg = CHAT_SIGNAL_CONFIG;
  const chatActive = bursts.length >= cfg.MIN_BURSTS_TO_TRUST;

  let merged = segments.map(s => ({ ...s }));
  let mergedCount = 0;
  let splitCount = 0;

  if (chatActive && allowMerge) {
    const out = [];
    for (const seg of merged) {
      const prev = out[out.length - 1];
      if (
        prev &&
        seg.start - prev.end <= cfg.MERGE_MAX_GAP_SEC &&
        !bursts.some(b => b >= prev.end - 15 && b <= seg.start + 5)
      ) {
        prev.end = seg.end;
        mergedCount++;
      } else {
        out.push(seg);
      }
    }
    merged = out;
  }

  const starts = [];
  for (const seg of merged) {
    starts.push(seg.start);
    if (chatActive) {
      for (const b of bursts) {
        if (b >= seg.start + cfg.SPLIT_MIN_HEAD_SEC && b <= seg.end - cfg.SPLIT_MIN_TAIL_SEC) {
          let splitStart;
          if (chatBuckets && chatBuckets.length > 0 && bucketSec) {
            const riseTime = findNextEmojiRise(chatBuckets, bucketSec, b);
            splitStart = riseTime !== null ? Math.floor(riseTime) : Math.floor(b + cfg.SPLIT_START_OFFSET_SEC);
          } else {
            splitStart = Math.floor(b + cfg.SPLIT_START_OFFSET_SEC);
          }
          starts.push(splitStart);
          splitCount++;
        }
      }
    }
  }

  starts.sort((a, b) => a - b);
  const deduped = [];
  for (const t of starts) {
    if (deduped.length === 0 || t - deduped[deduped.length - 1] > cfg.DEDUPE_SEC) deduped.push(t);
  }

  return { starts: dropTailStarts(deduped, bursts, videoDurationSec), mergedCount, splitCount, chatActive };
}

async function fetchChats(videoId) {
  let chats = [];
  let chatUnavailable = false;
  if (videoId) {
    try {
      await initChatDB();
      chats = await loadChatDataForVideo(videoId);
      // サーバーへの送信はトークン必須のため管理者版のみ（ローカルのチャットは一般版でも自動検出に使う）
      if (!IS_GENERAL_EDITION && chats.length > 0) {
        sendChatReplayDataToServer(videoId, chats, state.videoDuration);
      }
    } catch (e) {
      console.warn('[YCS 自動検出] チャットDB読込失敗:', e);
    }
    if (chats.length === 0) {
      try {
        if (getVideoId() !== videoId) return { chats: [], chatUnavailable: true };
        showTsEditorNotice('チャットを取得しています…');
        const continuation = await getChatContinuation(videoId);
        if (continuation) {
          const fetched = await fetchAllChatReplays(continuation, (count) => {
            showTsEditorNotice(`チャットを取得中... (${count}件)`);
          });
          if (getVideoId() !== videoId) return { chats: [], chatUnavailable: true };
          if (fetched.length > 0) {
            await saveChatsToDB(videoId, fetched);
            chats = fetched;
            if (!IS_GENERAL_EDITION) sendChatReplayDataToServer(videoId, fetched, state.videoDuration, { force: true });
          } else {
            chatUnavailable = true;
          }
        } else {
          chatUnavailable = true;
        }
      } catch (e) {
        console.warn('[YCS 自動検出] チャット取得失敗:', e);
        chatUnavailable = true;
      }
    }
  }
  return { chats, chatUnavailable };
}

function addDetectedMarkers(starts, sourceNote) {
  const newTimes = starts.filter(
    t => !state.tsMarkers.some(m => Math.abs(m.time - t) <= AUTO_DETECT_SKIP_NEAR_MARKER_SEC)
  );
  const skippedCount = starts.length - newTimes.length;
  if (newTimes.length === 0) {
    showTsEditorNotice(`候補${starts.length}件はすべて既存マーカー付近のためスキップしました`, true);
    return;
  }

  pushMarkerHistory();
  for (const time of newTimes) {
    state.tsMarkers.push({ id: state.nextMarkerId++, time, text: '' });
  }
  state.tsMarkers.sort((a, b) => a.time - b.time);
  updateTimestampList();
  drawVolumeGraph();
  saveMarkersToStorage();

  const skippedNote = skippedCount > 0 ? `、既存マーカー付近の${skippedCount}件はスキップ` : '';
  showTsEditorNotice(`${newTimes.length}件の候補マーカーを追加しました（${sourceNote}${skippedNote}）`);
}

export async function autoDetectSongStarts() {
  if (isAutoDetectRunning) return;
  if (!state.videoDuration) {
    showTsEditorNotice('動画の長さを取得できません', true);
    return;
  }

  const currentVideoId = getVideoId();
  const volumeDataMatchesVideo = state.volumeDataVideoId === currentVideoId;
  const numericData = volumeDataMatchesVideo
    ? state.volumeData.map(v => {
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        return Number.isFinite(v?.value) ? v.value : 0;
      })
    : [];
  const hasVolumeData = numericData.length > 0 && numericData.some(v => v > 0);

  isAutoDetectRunning = true;
  try {
    const videoId = getVideoId();
    const channelHandle = await getChannelHandleWithRetry();
    if (videoId && getVideoId() !== videoId) return;
    const extraPatterns = await loadChannelClapPatterns(channelHandle);
    const { chats, chatUnavailable } = await fetchChats(videoId);
    if (videoId && getVideoId() !== videoId) return;

    if (hasVolumeData) {
      const intervalSec = state.videoDuration / numericData.length;
      const segments = detectSongSegments(numericData, intervalSec);
      if (segments.length === 0) {
        showTsEditorNotice('楽曲らしい区間が見つかりませんでした', true);
        drawVolumeGraph();
        return;
      }

      const perMin = chatsPerMinute(chats, state.videoDuration);
      const sparse = isSparseChat(perMin);
      const bursts = detectClapBursts(chats, state.videoDuration, extraPatterns, minClapsForDensity(perMin));
      // チャットが少ないと絵文字の立ち上がり探索が当てにならないため、拍手の直後を分割位置にする（空配列で fuse 側がそう扱う）
      const chatBuckets = chats.length > 0 && !sparse
        ? buildChatBuckets(chats, state.videoDuration, CHAT_ONLY_CONFIG.BUCKET_SEC, extraPatterns)
        : [];
      const fused = fuseSegmentsWithChat(segments, bursts, chatBuckets, CHAT_ONLY_CONFIG.BUCKET_SEC, {
        allowMerge: !sparse,
        videoDurationSec: state.videoDuration,
      });
      if (fused.starts.length === 0) {
        showTsEditorNotice('楽曲らしい区間が見つかりませんでした', true);
        drawVolumeGraph();
        return;
      }

      const sourceNote = fused.chatActive
        ? '音量+拍手チャット'
        : (chats.length > 0 ? '音量のみ（拍手が少ない配信）' : (chatUnavailable ? '音量のみ（チャットなし）' : '音量のみ'));
      addDetectedMarkers(fused.starts, sourceNote);
    } else {
      const result = chatOnlyDetectSongStarts(chats, state.videoDuration, extraPatterns);
      if (result.starts.length === 0) {
        const reason = result.method === 'insufficient'
          ? 'チャットデータが不足しています'
          : 'チャットから楽曲区間を検出できませんでした';
        showTsEditorNotice(`音量データなし。${reason}`, true);
        drawVolumeGraph();
        return;
      }

      const methodLabels = {
        'emoji+clap': '絵文字+拍手チャット（⚠ 精度低）',
        'emoji': '絵文字チャット（⚠ 精度低）',
        'clap': '拍手チャット（⚠ 精度低）',
      };
      addDetectedMarkers(result.starts, methodLabels[result.method] || 'チャットのみ');
    }
  } finally {
    isAutoDetectRunning = false;
  }
}

export async function loadChatForHeatmap() {
  if (chatHeatmapLoading || state.chatHeatmapLoaded) return;
  if (!state.videoDuration) return;

  const videoId = getVideoId();
  if (!videoId) return;

  const myEpoch = chatHeatmapEpoch;
  chatHeatmapLoading = true;
  try {
    await initChatDB();
    if (chatHeatmapEpoch !== myEpoch) return;

    const chats = await loadChatDataForVideo(videoId);
    if (chatHeatmapEpoch !== myEpoch) return;

    if (chats.length > 0) {
      const channelHandle = await getChannelHandleWithRetry();
      if (chatHeatmapEpoch !== myEpoch) return;
      const extraPatterns = await loadChannelClapPatterns(channelHandle);
      if (chatHeatmapEpoch !== myEpoch) return;
      const bucketSec = CHAT_ONLY_CONFIG.BUCKET_SEC;
      state.chatHeatmapBuckets = buildChatBuckets(chats, state.videoDuration, bucketSec, extraPatterns);
      drawVolumeGraph();
    }
    state.chatHeatmapLoaded = true;
  } catch (e) {
    console.warn('[YCS] チャットヒートマップ読み込み失敗:', e);
  } finally {
    // reset 後に走り出した新しい load の loading フラグを、古い load が下ろさないようにする
    if (chatHeatmapEpoch === myEpoch) chatHeatmapLoading = false;
  }
}

/**
 * チャット保存イベント（CHATS_SAVED_EVENT）のハンドラ。
 * ヒートマップはチャット未取得でも「読み込み済み」になるため、表示中の動画のチャットが
 * 保存されたら作り直す。これがないと、チャット取得後もパターン変更やリロードまで
 * 絵文字・拍手のオーバーレイが出ない。
 */
export function handleChatsSaved(event) {
  const videoId = event?.detail?.videoId;
  if (!videoId || videoId !== getVideoId()) return;
  resetChatHeatmap();
  loadChatForHeatmap();
}

export function resetChatHeatmap() {
  chatHeatmapEpoch++;
  chatHeatmapLoading = false;
  state.chatHeatmapBuckets = [];
  state.chatHeatmapLoaded = false;
}

export function showTsEditorNotice(text, isWarning = false) {
  const noticeEl = state.volumeGraphContainer?.querySelector('#vdg-ts-notice');
  if (!noticeEl) return;
  noticeEl.textContent = text;
  noticeEl.classList.toggle('warning', isWarning);
  if (tsEditorNoticeTimer) clearTimeout(tsEditorNoticeTimer);
  tsEditorNoticeTimer = setTimeout(() => {
    noticeEl.textContent = '';
    tsEditorNoticeTimer = null;
  }, 6000);
}
