/**
 * マーカー削除後の選択のテスト
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../browser-extension/src/content/utils.js', () => ({ escapeHtml: vi.fn(), updateTimeMarker: vi.fn() }));
vi.mock('../../../browser-extension/src/content/volume-graph.js', () => ({ drawVolumeGraph: vi.fn(), getZoomLevel: vi.fn() }));
vi.mock('../../../browser-extension/src/content/timestamp-io.js', () => ({ saveMarkersToStorage: vi.fn() }));
vi.mock('../../../browser-extension/src/content/song-candidates.js', () => ({
  closeLyricsPastePopup: vi.fn(), closeSongCandidatePopup: vi.fn(), showSongCandidates: vi.fn(), buildLyricsSplitCandidates: vi.fn(),
  showLyricsPastePopup: vi.fn(), onSongInputForSuggest: vi.fn(), cancelSongSuggest: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/transcribe.js', () => ({ addTranscribeButton: vi.fn() }));
vi.mock('../../../browser-extension/src/content/lyrics-search.js', () => ({ addSearchButtons: vi.fn() }));

const { default: state } = await import('../../../browser-extension/src/content/state.js');
const { deleteSelectedMarker } = await import('../../../browser-extension/src/content/timestamp-editor.js');

const remove = (id) => {
  state.selectedMarkerId = id;
  deleteSelectedMarker();
  return { ids: state.tsMarkers.map(m => m.id), selected: state.selectedMarkerId };
};

beforeEach(() => {
  state.volumeGraphContainer = null;
  state.tsMarkers = [{ id: 5, time: 10, text: '' }, { id: 2, time: 20, text: '' }, { id: 9, time: 30, text: '曲' }];
});

describe('deleteSelectedMarker', () => {
  it('次のマーカーを選ぶ', () => {
    expect(remove(5)).toEqual({ ids: [2, 9], selected: 2 });
  });

  it('末尾を消したら1つ前を選び、最後の1件なら選択なしにする', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    expect(remove(9)).toEqual({ ids: [5, 2], selected: 2 });
    expect(remove(2)).toEqual({ ids: [5], selected: 5 });
    expect(remove(5)).toEqual({ ids: [], selected: null });
  });

  it('曲名入りの削除をやめたら、選択もそのまま', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(remove(9)).toEqual({ ids: [5, 2, 9], selected: 9 });
  });
});
