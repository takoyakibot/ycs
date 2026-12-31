import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const base = '../../../browser-extension/src/content';
vi.mock('../../../browser-extension/src/content/timestamp-editor.js', () => ({
  updateTimestampList: vi.fn(), pushMarkerHistory: vi.fn(), snapshotMarkers: vi.fn(() => []),
  undoMarkers: vi.fn(), redoMarkers: vi.fn(), deleteSelectedMarker: vi.fn(), moveSelectedMarker: vi.fn(),
  deselectMarker: vi.fn(), blurMarkerTextInput: vi.fn(), updateTimestampListSelection: vi.fn(),
  scrollSelectedRowIntoView: vi.fn(), addMarkerAtCurrentTime: vi.fn(),
}));

const { default: state } = await import(`${base}/state.js`);
const { setupVolumeGraphEvents } = await import(`${base}/volume-graph.js`);

// scrollbar-color / scrollbar-width が auto 以外だと Chrome は ::-webkit-scrollbar を無視する。
// YouTube はダークテーマで html に scrollbar-color を指定していて継承されるため、
// グラフ側で auto に戻さないと macOS ではスクロール中しかバーが出ない。
describe('グラフの横スクロールバー', () => {
  it.each(['content.js', 'content-general.js'])('%s は YouTube から継承した scrollbar-color を打ち消す', (file) => {
    const source = readFileSync(`browser-extension/${file}`, 'utf8');
    const rule = source.match(/\.vdg-canvas-container \{[^}]*\}/)[0];

    expect(rule).toMatch(/scrollbar-color:\s*auto/);
    expect(rule).toMatch(/scrollbar-width:\s*auto/);
    expect(source).toContain('.vdg-canvas-container::-webkit-scrollbar {');
  });
});

describe('グラフ上の mousedown', () => {
  let container;

  beforeEach(() => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="vdg-canvas-container" id="vdg-canvas-container"><div id="vdg-canvas-wrapper"></div></div>';
    container = root.firstChild;
    // 高さ60pxのうち下10pxが横スクロールバー
    container.getBoundingClientRect = () => ({ left: 0, top: 100, width: 1000, height: 60, right: 1000, bottom: 160 });
    Object.defineProperty(container, 'clientHeight', { value: 50 });
    Object.assign(state, {
      volumeGraphContainer: root, volumeCanvas: null, volumeCtx: null, zoomIndex: 0, tsEditorMode: 'marker',
      videoElement: { currentTime: 0 }, videoDuration: 1000, selectedMarkerId: null,
      tsMarkers: [{ id: 1, time: 500, text: '' }],
    });
    setupVolumeGraphEvents();
  });

  const press = (clientY) => container.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 500, clientY }));

  it('波形の上ならマーカーを選択する', () => {
    press(149);
    expect(state.selectedMarkerId).toBe(1);
  });

  it('横スクロールバーの上ならマーカーを選択しない', () => {
    press(150);
    expect(state.selectedMarkerId).toBeNull();
  });
});
