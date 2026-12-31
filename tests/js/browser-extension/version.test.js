/**
 * 管理者版と一般版で共通のバージョンの点検と、リリースノートの作成のテスト
 */
import { describe, it, expect } from 'vitest';
import { compareVersions, releaseNotes, versionProblems } from '../../../browser-extension/scripts/version.mjs';

const changelog = `# 変更履歴

## 0.3.0

- 【管理者版】管理者だけの機能

## 0.2.10

- 修正
- 【管理者版】管理者だけの修正

## 0.2.1

- 前の修正

## 0.1.0（初回公開）

- 最初
`;

it('番号は数として比べる', () => {
  expect(compareVersions('0.2.10', '0.2.9')).toBeGreaterThan(0);
  expect(compareVersions('0.2.0', '0.2')).toBe(0);
});

describe('versionProblems', () => {
  const check = (o) => versionProblems({ versions: ['0.2.10', '0.2.10'], changelog, ...o });

  it('番号が同じで節があり、上がっていれば問題なし', () => {
    expect(check({ base: '0.2.9', changed: true })).toEqual([]);
  });
  it('両版で番号が違えばNG', () => {
    expect(check({ versions: ['0.3.0', '0.2.10'] })[0]).toContain('バージョンが違う');
  });
  it('変更履歴に節がなければNG（0.2.1 を 0.2.10 と取り違えない）', () => {
    expect(check({ versions: ['0.2.100', '0.2.100'] })[0]).toContain('節がない');
  });
  it('拡張が変わったのに番号が上がっていなければNG。変わっていなければ問題なし', () => {
    expect(check({ base: '0.2.10', changed: true })[0]).toContain('上がっていない');
    expect(check({ base: '0.2.10', changed: false })).toEqual([]);
  });
});

describe('releaseNotes', () => {
  it('一般版は、前回の公開より後の節をまとめ、管理者版の項目と空になった節を除く', () => {
    const notes = releaseNotes(changelog, 'general', '0.3.0', '0.1.0');
    expect(notes).toBe('## 0.2.10\n\n- 修正\n\n## 0.2.1\n\n- 前の修正\n');
  });
  it('管理者版は、管理者版の項目も含む', () => {
    expect(releaseNotes(changelog, 'admin', '0.3.0', '0.2.10')).toBe('## 0.3.0\n\n- 【管理者版】管理者だけの機能\n');
  });
  it('前回の公開がなければ、そのバージョンの節だけ', () => {
    expect(releaseNotes(changelog, 'general', '0.2.1')).toBe('## 0.2.1\n\n- 前の修正\n');
  });
});
