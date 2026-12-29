/**
 * 「検索」ボタン（管理者版）: 歌詞の取り方と、検索の開き方のテスト
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  captions: vi.fn(), saved: vi.fn(), popup: vi.fn(), close: vi.fn(), seq: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/utils.js', () => ({ getVideoId: () => 'video' }));
vi.mock('../../../browser-extension/src/content/song-candidates-general.js', () => ({ getSubtitleTextForPosition: m.captions }));
vi.mock('../../../browser-extension/src/content/song-candidates-shared.js', () => ({
  openSongCandidatePopup: m.popup, closeSongCandidatePopup: m.close, getSongCandidateRequestSeq: m.seq,
}));
vi.mock('../../../browser-extension/src/content/transcribe.js', () => ({ fetchSavedLyrics: m.saved }));

const { default: state } = await import('../../../browser-extension/src/content/state.js');
const { searchLyrics, addSearchButtons } = await import('../../../browser-extension/src/content/lyrics-search.js');

const CAPTION = '窓の外には小さな花が咲いて';
const SAVED = '夜の街にひとり歩いていた';
let open;
const query = () => new URL(open.mock.calls[0][0]).searchParams.get('q');
const lastItem = () => m.popup.mock.calls.at(-1)[1][0];
const setActivation = isActive => Object.defineProperty(navigator, 'userActivation', { value: { isActive }, configurable: true });

beforeEach(() => {
  Object.values(m).forEach(f => f.mockReset());
  m.seq.mockReturnValue(1);
  m.captions.mockResolvedValue(CAPTION);
  m.saved.mockResolvedValue('');
  open = vi.spyOn(window, 'open').mockReset().mockReturnValue(null);
  setActivation(true);
  state.volumeGraphContainer = { querySelector: () => ({}) };
});

describe('searchLyrics', () => {
  it('字幕の歌詞で検索を開く。「[音楽]」は除く', async () => {
    m.captions.mockResolvedValue(`[音楽] ${CAPTION}`);
    await searchLyrics({ id: 1, time: 65.5 });
    expect(query()).toBe(`${CAPTION} 曲名`);
    expect(m.saved).not.toHaveBeenCalled();
  });

  it('字幕がなければ、保存済みの文字起こしを使う', async () => {
    m.captions.mockRejectedValue(new Error('この動画には字幕がありません'));
    m.saved.mockResolvedValue(SAVED);
    await searchLyrics({ id: 1, time: 65.5 });
    expect(m.saved).toHaveBeenCalledWith('video', 65);
    expect(query()).toBe(`${SAVED} 曲名`);
  });

  it('どちらもなければ、開かずに案内を出す', async () => {
    m.captions.mockResolvedValue('');
    await searchLyrics({ id: 1, time: 65 });
    expect(open).not.toHaveBeenCalled();
    expect(lastItem().label).toContain('先に「候補」から文字起こし');
  });

  it('時間がかかってブラウザに止められるときは、もう一度押してもらう', async () => {
    setActivation(false);
    await searchLyrics({ id: 1, time: 65 });
    expect(open).not.toHaveBeenCalled();
    lastItem().action();
    expect(query()).toBe(`${CAPTION} 曲名`);
  });

  it('待っている間に別の操作に移ったら開かない', async () => {
    m.seq.mockReturnValueOnce(1).mockReturnValue(2);
    await searchLyrics({ id: 1, time: 65 });
    expect(open).not.toHaveBeenCalled();
  });
});

it('各行にボタンを1つ足し、押した行の位置で調べる', async () => {
  state.tsMarkers = [{ id: 1, time: 10 }, { id: 2, time: 20 }];
  const list = document.createElement('div');
  list.innerHTML = '<div class="vdg-ts-row" data-marker-id="1"></div><div class="vdg-ts-row" data-marker-id="2"></div>';
  addSearchButtons(list);

  expect(list.querySelectorAll('button')).toHaveLength(2);
  list.querySelectorAll('button')[1].click();
  await vi.waitFor(() => expect(open).toHaveBeenCalled());
  expect(m.captions).toHaveBeenCalledWith('video', 20);
});
