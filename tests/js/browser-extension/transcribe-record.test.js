/**
 * 文字起こし（管理者版）の聞き取り失敗の判定のテスト
 */
import { vi, describe, it, expect } from 'vitest';

globalThis.chrome = { runtime: { getManifest: vi.fn().mockReturnValue({}) } };

vi.mock('../../../browser-extension/src/content/audio.js', () => ({ initAudioAnalysis: vi.fn(), setAudioGain: vi.fn() }));

const { hearingProblem } = await import('../../../browser-extension/src/content/transcribe-record.js');

const LYRICS = '窓の外には小さな花が咲いてあなたの声が聞こえてくるような気がしました';

describe('hearingProblem', () => {
  it('実際に出た繰り返しを失敗とみなす', () => {
    expect(hearingProblem('次回予告 次回予告 次回予告 次回予告 me')).toContain('繰り返し');
    expect(hearingProblem('作詞・作曲・編曲 初音ミク '.repeat(20))).toContain('繰り返し');
  });

  it('サビが2回ある程度の繰り返しは失敗とみなさない', () => {
    expect(hearingProblem(LYRICS + LYRICS)).toBe('');
  });

  it('文字がほとんど無いときも失敗とみなす', () => {
    expect(hearingProblem('')).toContain('文字が少ない');
    expect(hearingProblem('[音楽] ららら、はい')).toContain('文字が少ない');
  });
});
