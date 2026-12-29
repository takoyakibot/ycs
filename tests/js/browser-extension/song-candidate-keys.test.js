/**
 * 曲名欄にカーソルがないときの、候補ポップアップのキー操作のテスト
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) }, storage: { local: { get: vi.fn(), set: vi.fn() } } };
Element.prototype.scrollIntoView = vi.fn();

const { default: state } = await import('../../../browser-extension/src/content/state.js');
const { openSongCandidatePopup, isSongCandidatePopupOpen, handleSongCandidateKeydown } = await import('../../../browser-extension/src/content/song-candidates-shared.js');

const candidates = [
  { type: 'candidate', label: '曲A', insertValue: '曲A', similarity: 0.4 },
  { type: 'candidate', label: '曲B', insertValue: '曲B', similarity: 0.2 },
];
let input;
const press = (key, init = {}) => {
  const e = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
  return { handled: handleSongCandidateKeydown(e), prevented: e.defaultPrevented };
};
const selected = () => state.volumeGraphContainer.querySelector('.selected')?.textContent;

beforeEach(() => {
  document.body.innerHTML = '<div id="box"><div id="vdg-ts-list"><input type="text"></div></div>';
  state.volumeGraphContainer = document.getElementById('box');
  input = document.querySelector('input');
  document.execCommand = vi.fn();
  openSongCandidatePopup(input, candidates);
});

describe('handleSongCandidateKeydown', () => {
  it('上下で候補を選び、Enterで曲名欄に入れる', () => {
    expect(press('ArrowDown')).toEqual({ handled: true, prevented: true });
    expect(selected()).toContain('曲A');
    press('ArrowDown');
    expect(selected()).toContain('曲B');
    press('ArrowUp');
    expect(press('Enter').handled).toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith('insertText', false, '曲A');
    expect(isSongCandidatePopupOpen()).toBe(false);
  });

  it('Escapeで閉じる', () => {
    expect(press('Escape').handled).toBe(true);
    expect(isSongCandidatePopupOpen()).toBe(false);
  });

  it('候補の選択に使わないキーは受け取らず、開いたままにする', () => {
    for (const key of [' ', 'n', 'ArrowLeft', 'Enter']) expect(press(key).handled).toBe(false);
    expect(press('ArrowDown', { ctrlKey: true }).handled).toBe(false);
    expect(isSongCandidatePopupOpen()).toBe(true);
  });

  it('選べる候補がない・閉じているときは、マーカーの移動に任せる', () => {
    openSongCandidatePopup(input, [{ type: 'message', label: '候補が見つかりませんでした' }]);
    expect(press('ArrowDown').handled).toBe(false);
    press('Escape');
    expect(press('ArrowDown').handled).toBe(false);
  });
});
