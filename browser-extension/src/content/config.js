export const SAMPLING_INTERVAL_SEC = 2;
export const LEGACY_GRAPH_RESOLUTION = 500;

export const MARKER_SNAP_THRESHOLD_SEC = 3;
export const MARKER_SNAP_THRESHOLD_PX = 8;

export const ZOOM_LEVELS = [1, 1.5, 2, 3, 4, 5, 6, 7, 8];
export const DEFAULT_GRAPH_BASE_HEIGHT_PX = 60;
export const DEFAULT_GRAPH_HEIGHT_STEP_PX = 20;
export const GRAPH_BASE_HEIGHT_RANGE = { min: 40, max: 400 };
export const GRAPH_HEIGHT_STEP_RANGE = { min: 0, max: 100 };
export const SAVE_INTERVAL = 3000;

export const LIST_SCAN_AUTO_CLICK_DELAY = 3000;

export const TS_HISTORY_LIMIT = 50;
export const TS_HISTORY_COALESCE_MS = 1500;

export const AUTO_DETECT_SKIP_NEAR_MARKER_SEC = 60;

export const SONG_DETECT_CONFIG = {
  REF_PERCENTILE: 0.99,
  LOCAL_REF_WINDOW_SEC: 300,
  LOCAL_REF_PERCENTILE: 0.90,
  ACTIVE_LEVEL_RATIO: 0.45,
  ABS_ACTIVE_FLOOR_RATIO: 0.35,
  ACTIVITY_WINDOW_SEC: 30,
  ENTER_ACTIVITY: 0.4,
  EXIT_ACTIVITY: 0.2,
  EXIT_TOLERANCE_SEC: 20,
  MIN_SEGMENT_SEC: 60,
  START_ADJUST_MAX_SEC: 20,
};

export const CHAT_SIGNAL_CONFIG = {
  CHAT_DELAY_SEC: 5,
  CLUSTER_GAP_SEC: 20,
  MIN_CLAPS_PER_BURST: 3,
  // チャットが少ない配信では1回の拍手が1〜2件しか出ないため、分あたりの件数に応じて必要件数を下げる
  // （#1050 の実測: 60分230件 ≒ 3.5件/分 で、1回の拍手は1〜3件）
  SPARSE_CHAT_PER_MIN: 15,       // これ未満を「チャットが少ない配信」とみなす（拍手2件でかたまり）
  VERY_SPARSE_CHAT_PER_MIN: 5,   // これ未満は拍手1件でかたまりとみなす
  MIN_BURSTS_TO_TRUST: 3,
  MERGE_MAX_GAP_SEC: 60,
  SPLIT_MIN_HEAD_SEC: 45,
  SPLIT_MIN_TAIL_SEC: 30,
  SPLIT_START_OFFSET_SEC: 5,
  DEDUPE_SEC: 30,
};

export const CLAP_PATTERN = /8{3,}|８{3,}|👏|:_?washhands:|拍手|ぱちぱち|パチパチ|clap/i;

export const EMOJI_ONLY_RE = /^[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{So}\s‍️︎]+$/u;

export const EMOJI_SHORTCODE_RE = /:[a-zA-Z0-9_぀-ゟ゠-ヿ]+:/g;

export const CHAT_ONLY_CONFIG = {
  BUCKET_SEC: 10,
  MIN_CHATS: 10,
  SMOOTH_WINDOW_BUCKETS: 9,
  EMOJI_RATIO_ENTER: 0.25,
  EMOJI_RATIO_EXIT: 0.1,
  EXIT_TOLERANCE_BUCKETS: 6,
  MIN_SEGMENT_SEC: 30,
  MERGE_GAP_SEC: 120,
  MIN_WINDOW_MESSAGES: 2,
  FIRST_SONG_MIN_OFFSET_SEC: 120,
  NEAR_SEGMENT_TOLERANCE_SEC: 30,
  TAIL_GUARD_SEC: 60,
  REACTION_DELAY_SEC: 10,
  MAX_RISE_SEARCH_SEC: 300,
};

export const CHAT_DB_NAME = 'YCSChatDB';
export const CHAT_DB_VERSION = 1;
export const CHAT_STORE_NAME = 'chats';
export const CHAT_MAX_AGE_DAYS = 30;
// 保存したチャットの取得方法の版。印のない・古い版のデータは、別の動画のチャット（0be733f で修正）や
// 途中で欠けたチャットの可能性があるため使わず、取り直す。取得の誤りを直したときは上げること
export const CHAT_FETCH_VERSION = 4;
// チャットの取得を分ける区間の長さ（秒）と、同時に取得する区間の数
export const CHAT_FETCH_SEGMENT_SEC = 300;
export const CHAT_FETCH_CONCURRENCY = 6;
// チャットを IndexedDB に保存し終えたときに window へ発火するイベント（detail: { videoId }）
export const CHATS_SAVED_EVENT = 'ycs:chats-saved';
// 動画の長さ（state.videoDuration）が変わったときに window へ発火するイベント
export const VIDEO_DURATION_CHANGED_EVENT = 'ycs:video-duration-changed';

export const HIGHLIGHT_DB_NAME = 'YCSHighlightDB';
export const HIGHLIGHT_DB_VERSION = 1;
export const HIGHLIGHT_STORE_NAME = 'highlights';
export const HIGHLIGHT_MAX_AGE_DAYS = 90;

export const DEFAULT_YCS_SERVER_URL = 'https://ycs.alpacasandbag.jp';
