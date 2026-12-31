/**
 * 管理者版と一般版を同時に読み込んだときに、動画ページのボタンを見分けられることのテスト
 */
import { readFileSync } from 'node:fs';
import { vi, it, expect, beforeEach } from 'vitest';

const dir = '../../../browser-extension/src/content';

async function createButtons(isGeneral) {
  vi.resetModules();
  vi.doMock(`${dir}/edition.js`, () => ({ IS_GENERAL_EDITION: isGeneral }));
  vi.doMock(`${dir}/list-scan.js`, () => ({ toggleListScanPanel: vi.fn(), isListScanPanelVisible: vi.fn() }));
  vi.doMock(`${dir}/chat-search.js`, () => ({ toggleChatSearchPanel: vi.fn(), isChatSearchPanelVisible: vi.fn() }));
  vi.doMock(`${dir}/subtitle-panel.js`, () => ({ toggleSubtitlePanel: vi.fn(), isSubtitlePanelVisible: vi.fn() }));
  vi.doMock(`${dir}/highlight.js`, () => ({ toggleHighlightPanel: vi.fn(), isHighlightPanelVisible: vi.fn() }));
  vi.doMock(`${dir}/song-candidates.js`, () => ({ closeLyricsPastePopup: vi.fn(), closeSongCandidatePopup: vi.fn() }));
  vi.doMock(`${dir}/utils.js`, () => ({ updateVideoDuration: vi.fn() }));
  vi.doMock(`${dir}/volume-graph.js`, () => ({ resizeCanvas: vi.fn() }));
  const { createEmbeddedTriggerButton } = await import(`${dir}/ui.js`);
  createEmbeddedTriggerButton();
  return document.body.lastElementChild;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

it('管理者版のYCSボタンには「管理」と表示し、専用の色のクラスを付ける', async () => {
  const container = await createButtons(false);
  const btn = container.querySelector('#ycs-trigger-btn');
  expect(container.classList.contains('ycs-admin')).toBe(true);
  expect(btn.textContent).toBe('YCS管理');
  expect(btn.title).toContain('（管理者版）');
});

it('一般版のYCSボタンは変えない', async () => {
  const container = await createButtons(true);
  const btn = container.querySelector('#ycs-trigger-btn');
  expect(container.classList.contains('ycs-admin')).toBe(false);
  expect(btn.textContent).toBe('YCS');
  expect(btn.title).not.toContain('管理者版');
});

it('拡張の名前とアイコンが、管理者版と一般版で違う', () => {
  const read = (f) => JSON.parse(readFileSync(`browser-extension/${f}`, 'utf8'));
  const admin = read('manifest.json');
  const general = read('manifest.general.json');
  expect(admin.name).not.toBe(general.name);
  for (const size of ['16', '48', '128']) {
    const [a, g] = [admin, general].map((m) => readFileSync(`browser-extension/${m.icons[size]}`));
    expect(a.equals(g)).toBe(false);
    expect(admin.action.default_icon[size]).toBe(admin.icons[size]);
  }
});
