/**
 * YCSボタンを押した後のフォーカスのテスト
 */
import { vi, it, expect, beforeEach } from 'vitest';

vi.mock('../../../browser-extension/src/content/list-scan.js', () => ({ toggleListScanPanel: vi.fn(), isListScanPanelVisible: vi.fn() }));
vi.mock('../../../browser-extension/src/content/chat-search.js', () => ({ toggleChatSearchPanel: vi.fn(), isChatSearchPanelVisible: vi.fn() }));
vi.mock('../../../browser-extension/src/content/subtitle-panel.js', () => ({ toggleSubtitlePanel: vi.fn(), isSubtitlePanelVisible: vi.fn() }));
vi.mock('../../../browser-extension/src/content/highlight.js', () => ({ toggleHighlightPanel: vi.fn(), isHighlightPanelVisible: vi.fn() }));
vi.mock('../../../browser-extension/src/content/song-candidates.js', () => ({ closeLyricsPastePopup: vi.fn(), closeSongCandidatePopup: vi.fn() }));
vi.mock('../../../browser-extension/src/content/utils.js', () => ({ updateVideoDuration: vi.fn() }));
vi.mock('../../../browser-extension/src/content/volume-graph.js', () => ({ resizeCanvas: vi.fn() }));

const { default: state } = await import('../../../browser-extension/src/content/state.js');
const { createEmbeddedTriggerButton } = await import('../../../browser-extension/src/content/ui.js');

const press = (detail) => {
  const btn = document.querySelector('#ycs-trigger-btn');
  btn.focus();
  btn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  return btn;
};

beforeEach(() => {
  document.body.innerHTML = '';
  state.embeddedTriggerButton = null;
  createEmbeddedTriggerButton();
});

it('マウスで押したらフォーカスを残さない', () => {
  press(1);
  expect(document.activeElement).toBe(document.body);
});

it('キーボードで押したときはフォーカスを残す', () => {
  expect(press(0)).toBe(document.activeElement);
});
