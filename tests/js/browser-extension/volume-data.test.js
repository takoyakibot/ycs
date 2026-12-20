/**
 * 音量データの保存・読み込み（リロードで消える問題）のテスト
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const storage = {};
globalThis.chrome = {
  storage: {
    local: {
      get: vi.fn((key, cb) => {
        const result = { [key]: storage[key] };
        if (cb) cb(result);
        return Promise.resolve(result);
      }),
      set: vi.fn((items, cb) => {
        Object.assign(storage, items);
        if (cb) cb();
      }),
      remove: vi.fn((key) => {
        delete storage[key];
        return Promise.resolve();
      }),
      getBytesInUse: vi.fn((keys, cb) => cb(0)),
    },
  },
  runtime: { getManifest: vi.fn().mockReturnValue({}), lastError: undefined },
};

vi.mock('../../../browser-extension/src/content/edition.js', () => ({
  IS_GENERAL_EDITION: true,
}));
vi.mock('../../../browser-extension/src/content/volume-graph.js', () => ({
  drawVolumeGraph: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/api.js', () => ({
  loadYcsApiSettings: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/playlist.js', () => ({
  proceedToNextVideoOrFinish: vi.fn(),
}));
vi.mock('../../../browser-extension/src/content/list-scan.js', () => ({
  hideListScanButton: vi.fn(),
  showListScanButton: vi.fn(),
  proceedToNextListScanVideo: vi.fn(),
}));

const { default: state } = await import('../../../browser-extension/src/content/state.js');
const { isSavedVolumeDataStale, isCurrentVideoScanned } = await import('../../../browser-extension/src/content/utils.js');
const { saveVolumeData, loadVolumeData } = await import('../../../browser-extension/src/content/audio.js');

const VIDEO_ID = 'cTv8TVua5GU';
const KEY = `volumeData_${VIDEO_ID}`;

function setAdShowing(showing) {
  document.body.innerHTML = `<div class="html5-video-player${showing ? ' ad-showing' : ''}"></div>`;
}

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  history.replaceState(null, '', `/watch?v=${VIDEO_ID}`);
  setAdShowing(false);
  state.videoElement = { duration: 3346 };
  state.volumeData = [];
  state.spectralData = [];
  state.detectedTimestamps = [];
  state.videoDuration = 0;
});

describe('isSavedVolumeDataStale', () => {
  it('広告再生中は広告の長さと比べず、壊れていると判定しない', () => {
    setAdShowing(true);
    state.videoElement = { duration: 15 };
    expect(isSavedVolumeDataStale({ duration: 3346 })).toBe(false);
  });

  it('広告がなく長さが大きくずれていれば壊れていると判定する', () => {
    state.videoElement = { duration: 15 };
    expect(isSavedVolumeDataStale({ duration: 3346 })).toBe(true);
  });
});

describe('長さがずれたデータを削除しない', () => {
  it('loadVolumeData は読み込まないだけで保存データを残す', () => {
    storage[KEY] = { data: [0.5, 0.5], duration: 3346 };
    state.videoElement = { duration: 15 };

    loadVolumeData();

    expect(storage[KEY]).toBeDefined();
    expect(state.volumeData).toEqual([]);
  });

  it('isCurrentVideoScanned は未スキャン扱いにするが保存データを残す', async () => {
    storage[KEY] = { data: [0.5, 0.5], duration: 3346 };
    state.videoElement = { duration: 15 };

    expect(await isCurrentVideoScanned()).toBe(false);
    expect(storage[KEY]).toBeDefined();
  });

  it('広告再生中のリロードでも保存データを読み込める', () => {
    storage[KEY] = { data: [0.5, 0.5], duration: 3346 };
    setAdShowing(true);
    state.videoElement = { duration: 15 };

    loadVolumeData();

    expect(state.volumeData).toEqual([0.5, 0.5]);
  });
});

describe('saveVolumeData', () => {
  it('skipCapacityCheck なら同期的に storage.local.set まで到達する（beforeunload 用）', () => {
    state.volumeData = [0.5];
    state.videoDuration = 3346;

    saveVolumeData({ skipCapacityCheck: true }); // await しない

    expect(storage[KEY]?.data).toEqual([0.5]);
  });
});
