/**
 * 「検索」ボタン（一般版）: 字幕だけを使い、保存済みの文字起こしは使わないことのテスト
 */
import { vi, it, expect, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({ captions: vi.fn(), saved: vi.fn(), popup: vi.fn() }));
const dir = '../../../browser-extension/src/content';
vi.mock('../../../browser-extension/src/content/edition.js', () => ({ IS_GENERAL_EDITION: true }));
vi.mock('../../../browser-extension/src/content/utils.js', () => ({ getVideoId: () => 'video' }));
vi.mock('../../../browser-extension/src/content/song-candidates-general.js', () => ({ getSubtitleTextForPosition: m.captions }));
vi.mock('../../../browser-extension/src/content/song-candidates-shared.js', () => ({
  openSongCandidatePopup: m.popup, closeSongCandidatePopup: vi.fn(), getSongCandidateRequestSeq: () => 1,
}));
vi.mock('../../../browser-extension/src/content/transcribe.js', () => ({ fetchSavedLyrics: m.saved }));

const { default: state } = await import(`${dir}/state.js`);
const { searchLyrics } = await import(`${dir}/lyrics-search.js`);
let open;
const lastLabel = () => m.popup.mock.calls.at(-1)[1][0].label;

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset());
  open = vi.spyOn(window, 'open').mockReset().mockReturnValue(null);
  Object.defineProperty(navigator, 'userActivation', { value: { isActive: true }, configurable: true });
  state.volumeGraphContainer = { querySelector: () => ({}) };
});

it('字幕の歌詞で検索を開く', async () => {
  m.captions.mockResolvedValue('窓の外には小さな花が咲いて');
  await searchLyrics({ id: 1, time: 65 });
  expect(open.mock.calls[0][0]).toContain('https://www.google.com/search?q=');
});

it('字幕がなければ理由を出し、文字起こしは使わない', async () => {
  m.captions.mockRejectedValue(new Error('この動画には字幕がありません'));
  await searchLyrics({ id: 1, time: 65 });
  expect(open).not.toHaveBeenCalled();
  expect(m.saved).not.toHaveBeenCalled();
  expect(lastLabel()).toContain('この動画には字幕がありません');
});

it('歌詞が少なければ、文字起こしには触れずに案内する', async () => {
  m.captions.mockResolvedValue('');
  await searchLyrics({ id: 1, time: 65 });
  expect(open).not.toHaveBeenCalled();
  expect(lastLabel()).toContain('歌詞を取れませんでした');
  expect(lastLabel()).not.toContain('文字起こし');
});
