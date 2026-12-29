/**
 * 管理者版: ほかの人が登録したチャンネルの動画（403）で、字幕を保存せずに候補を出すテスト
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) }, storage: { local: { get: vi.fn(), set: vi.fn() } } };


const captions = vi.hoisted(() => ({
  WINDOW_DURATION_SEC: 120, pickPreferredCaptionTrack: vi.fn(t => t[0]), getCaptionTracks: vi.fn(),
  fetchSubtitleSegments: vi.fn(async () => [{ start: 0 }]), extractSubtitleWindow: vi.fn(),
}));
const shared = vi.hoisted(() => ({
  isLyricsPastePopupOpen: vi.fn(), isSongCandidatePopupOpen: vi.fn(), buildLyricsSplitCandidates: vi.fn(), closeLyricsPastePopup: vi.fn(),
  showLyricsPastePopup: vi.fn(), closeSongCandidatePopup: vi.fn(), openSongCandidatePopup: vi.fn(), cancelSongSuggest: vi.fn(),
  onSongInputForSuggest: vi.fn(), getSongCandidateRequestSeq: vi.fn(() => 1),
}));
const showTranscribedCandidates = vi.hoisted(() => vi.fn());
const postSubtitlesToServer = vi.hoisted(() => vi.fn());
vi.mock('../../../browser-extension/src/content/caption-fetch.js', () => captions);
vi.mock('../../../browser-extension/src/content/song-candidates-shared.js', () => shared);
vi.mock('../../../browser-extension/src/content/transcribe.js', () => ({ showTranscribedCandidates }));
vi.mock('../../../browser-extension/src/content/subtitle-scan.js', () => ({ reportSubtitlesUnavailable: vi.fn() }));
vi.mock('../../../browser-extension/src/content/utils.js', () => ({ getVideoId: vi.fn(() => globalThis.testVideoId) }));
vi.mock('../../../browser-extension/src/content/api.js', () => ({
  loadYcsApiSettings: vi.fn(), postSubtitlesToServer, missingTokenMessage: vi.fn(),
}));

const { default: state } = await import('../../../browser-extension/src/content/state.js');
const { showSongCandidates } = await import('../../../browser-extension/src/content/song-candidates.js');

const LYRICS = '窓の外には小さな花が咲いて';
let videoSeq = 0;

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.testVideoId = `video${videoSeq++}`; // 字幕は動画ごとにキャッシュされる
  state.ycsApiToken = 'token';
  state.ycsServerUrl = 'https://example.test';
  state.volumeGraphContainer = { querySelector: () => ({}) };
  captions.getCaptionTracks.mockResolvedValue({ tracks: [{ languageCode: 'ja' }] });
  captions.extractSubtitleWindow.mockReturnValue(LYRICS);
  globalThis.fetch = vi.fn(async url => (url.includes('/public/')
    ? { ok: true, status: 200, json: async () => ({ candidates: [{ song_title: '春の歌', song_artist: '歌手', similarity: 0.4 }] }) }
    : { ok: false, status: 403 }));
});

describe('showSongCandidates（403のとき）', () => {
  it('字幕を保存せず、公開の照合で候補を出す', async () => {
    await showSongCandidates({ id: 1, time: 65 });

    expect(shared.openSongCandidatePopup.mock.calls.at(-1)[1][0]).toMatchObject({ type: 'candidate', insertValue: '春の歌 / 歌手' });
    expect(postSubtitlesToServer).not.toHaveBeenCalled();
    expect(showTranscribedCandidates).not.toHaveBeenCalled();
  });

  it('字幕がなければ文字起こしに進む', async () => {
    captions.getCaptionTracks.mockResolvedValue({ tracks: [] });
    await showSongCandidates({ id: 1, time: 65 });
    expect(showTranscribedCandidates).toHaveBeenCalledOnce();
  });

  it('その位置の字幕が少なければ文字起こしに進む', async () => {
    captions.extractSubtitleWindow.mockReturnValue('ららら');
    await showSongCandidates({ id: 1, time: 65 });
    expect(showTranscribedCandidates).toHaveBeenCalledOnce();
  });
});
