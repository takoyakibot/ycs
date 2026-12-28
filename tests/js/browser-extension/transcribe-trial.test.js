/**
 * 文字起こし（試験）の比較処理のテスト
 * サーバー側（SubtitleFingerprintService / SubtitleMatchingService）と同じ計算であることを固定する
 */
import { vi, describe, it, expect } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) } };

vi.mock('../../../browser-extension/src/content/audio.js', () => ({
  initAudioAnalysis: vi.fn(),
  setAudioGain: vi.fn(),
}));

const { normalizeForFingerprint, trigramSimilarity } =
  await import('../../../browser-extension/src/content/transcribe-trial.js');

describe('normalizeForFingerprint', () => {
  it('効果音の注記・記号・空白を除き小文字にする', () => {
    expect(normalizeForFingerprint('[音楽] Hello, 世界！ ［拍手］♪')).toBe('hello世界');
  });

  it('20文字を超える括弧内は歌詞とみなして残す', () => {
    const long = 'あ'.repeat(21);
    expect(normalizeForFingerprint(`[${long}]`)).toBe(long);
  });
});

describe('trigramSimilarity', () => {
  it('記号や空白だけの違いは同一とみなす', () => {
    expect(trigramSimilarity('春の風が、吹く町', '春の風が 吹く町')).toBe(1);
  });

  it('共通トライグラム数を和集合で割る', () => {
    // {あいう, いうえ} と {いうえ, うえお} → 1 / 3
    expect(trigramSimilarity('あいうえ', 'いうえお')).toBeCloseTo(1 / 3);
  });

  it('短すぎる・空の文字列は0になる', () => {
    expect(trigramSimilarity('あい', 'あい')).toBe(0);
    expect(trigramSimilarity('', 'あいうえ')).toBe(0);
  });
});
