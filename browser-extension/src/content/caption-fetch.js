import { getVideoId } from './utils.js';
import { getCaptionTracksFromPage, fetchTimedText } from './page-bridge-loader.js';

const INNERTUBE_API_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';

function parseJson3(data) {
  const segments = [];
  for (const ev of (data.events || [])) {
    if (!ev.segs) continue;
    const t = ev.segs.map(s => s.utf8 || '').join('');
    if (!t.trim()) continue;
    segments.push({
      start: (ev.tStartMs || 0) / 1000,
      duration: (ev.dDurationMs || 0) / 1000,
      text: t,
    });
  }
  return segments;
}

function parseXml(text) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'text/xml');
  const textEls = doc.querySelectorAll('text');
  const segments = [];
  for (const el of textEls) {
    const content = el.textContent || '';
    if (!content.trim()) continue;
    segments.push({
      start: parseFloat(el.getAttribute('start') || '0'),
      duration: parseFloat(el.getAttribute('dur') || '0'),
      text: content,
    });
  }
  return segments;
}

export function pickPreferredCaptionTrack(tracks) {
  const ja = tracks.filter(t => (t.languageCode || '').startsWith('ja'));
  return ja.find(t => t.kind !== 'asr') || ja[0] || tracks[0];
}

export async function getCaptionTracksViaInnerTube(videoId) {
  const response = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${INNERTUBE_API_KEY}&prettyPrint=false`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20250911.01.00',
          hl: document.documentElement.lang || 'ja',
        },
      },
      videoId: videoId,
    }),
  });
  if (!response.ok) throw new Error(`InnerTube API error: ${response.status}`);
  const data = await response.json();
  // 再生不可のエラー応答にも字幕トラックは含まれない。「字幕なし」と取り違えないようエラーにする（#1074）
  const status = data.playabilityStatus?.status;
  if (status !== 'OK') {
    throw new Error(`字幕の有無を確認できませんでした（${status || '応答が不正'}）`);
  }
  const captionTracks = data.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  return captionTracks.map(track => ({
    languageCode: track.languageCode || '',
    name: track.name?.simpleText || '',
    kind: track.kind || '',
    baseUrl: track.baseUrl || '',
  }));
}

export async function fetchTimedTextDirect(baseUrl) {
  const url = new URL(baseUrl);
  url.searchParams.set('fmt', 'json3');
  const response = await fetch(url.toString());
  if (!response.ok) throw new Error(`timedtext fetch error: ${response.status}`);
  const text = await response.text();
  if (text.trim().startsWith('{')) {
    return parseJson3(JSON.parse(text));
  }
  return parseXml(text);
}

export async function getCaptionTracks(videoId) {
  let confirmedEmpty = false;
  try {
    const tracks = await getCaptionTracksFromPage();
    if (tracks && tracks.length > 0) return { tracks, direct: false };
    confirmedEmpty = Array.isArray(tracks);
  } catch (e) {
    if (e.message.includes('動画を取得できません')) throw e;
    console.warn('[YCS] page bridge経由の字幕トラック取得に失敗:', e.message);
  }
  try {
    return { tracks: await getCaptionTracksViaInnerTube(videoId), direct: true };
  } catch (e) {
    // 再生できているページ自体が「字幕なし」を示していれば、InnerTube 側の失敗に関わらずそれを採用する
    if (confirmedEmpty) return { tracks: [], direct: true };
    throw e;
  }
}

export async function fetchSubtitleSegments(track, videoId, direct) {
  if (direct) {
    if (!track.baseUrl) throw new Error('字幕トラックのURLを取得できませんでした');
    return fetchTimedTextDirect(track.baseUrl);
  }
  return fetchTimedText(videoId, track.languageCode);
}

// サーバーの照合データと同じ窓（SubtitleFingerprintService の WINDOW_LEAD_SEC / WINDOW_DURATION_SEC）。
// ずれると同じ曲でも類似度が下がるため、変更するときは必ず両方そろえること
export const WINDOW_LEAD_SEC = 1;
export const WINDOW_DURATION_SEC = 120;

export function extractSubtitleWindow(segments, sec) {
  const start = Math.max(0, sec - WINDOW_LEAD_SEC);
  const end = sec + WINDOW_DURATION_SEC;
  return segments
    .filter(s => s.start + s.duration > start && s.start < end)
    .map(s => s.text)
    .join(' ');
}
