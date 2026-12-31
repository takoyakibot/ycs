#!/usr/bin/env node
/**
 * 管理者版と一般版で共通のバージョンの点検と、リリースノートの作成。
 *
 *   node scripts/version.mjs check [比較元のコミット]
 *     両版の manifest のバージョンが同じで、CHANGELOG.md にその節があるかを確かめる。
 *     比較元を渡すと、拡張に入るファイルが変わったのにバージョンが上がっていない場合も NG にする
 *     （利用者から見て変化がなければ、環境変数 PR_LABELS の extension:no-changelog で外せる）
 *   node scripts/version.mjs notes <admin|general> [前回公開したバージョン]
 *     前回より後、今のバージョンまでの節を出力する。一般版では「【管理者版】」の項目を除く
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFESTS = ['manifest.json', 'manifest.general.json'];
// どちらかの版の成果物に入るファイル
const PACKAGE_INPUTS = [
  ...MANIFESTS, 'content.js', 'content-general.js', 'content-chat-delay.js', 'content-chat-filter.js',
  'content-google.js', 'content-ycs.js', 'background.js', 'offscreen.html', 'offscreen.js', 'page-bridge.js',
  'popup.html', 'popup.js', 'popup-general.html', 'popup-general.js', 'icons',
];
const ADMIN_ONLY = '【管理者版】';

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] || 0) - (y[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

/** CHANGELOG を [{ version, body }] に分ける。見出しは「## 0.1.0（初回公開）」の形 */
export function parseChangelog(text) {
  return text.split(/^## /m).slice(1).flatMap((section) => {
    const newline = section.indexOf('\n');
    const version = section.slice(0, newline).match(/^\d+(?:\.\d+)+/)?.[0];
    return version ? [{ version, body: section.slice(newline + 1).trim() }] : [];
  });
}

export function releaseNotes(changelog, edition, current, previous = null) {
  return parseChangelog(changelog)
    .filter(({ version }) => compareVersions(version, current) <= 0
      && (previous ? compareVersions(version, previous) > 0 : version === current))
    .map(({ version, body }) => ({
      version,
      body: edition === 'general' ? body.split('\n').filter((l) => !l.startsWith(`- ${ADMIN_ONLY}`)).join('\n').trim() : body,
    }))
    .filter(({ body }) => body)
    .map(({ version, body }) => `## ${version}\n\n${body}\n`)
    .join('\n');
}

/** 問題の一覧を返す。base は比較元のバージョン、changed は拡張に入るファイルが変わったか */
export function versionProblems({ versions, changelog, base = null, changed = false }) {
  const [admin, general] = versions;
  if (admin !== general) {
    return [`管理者版（${admin}）と一般版（${general}）のバージョンが違う。manifest.json と manifest.general.json を同じ番号にする`];
  }
  const problems = [];
  if (!parseChangelog(changelog).some(({ version, body }) => version === admin && body)) {
    problems.push(`CHANGELOG.md に ${admin} の節がない`);
  }
  if (base && changed && compareVersions(admin, base) <= 0) {
    problems.push(`拡張が変わったのにバージョンが ${base} から上がっていない。両方の manifest の version を上げ、CHANGELOG.md に節を足す（機能の追加は 0.2.0 → 0.3.0、修正だけなら 0.2.0 → 0.2.1。利用者から見て変化がなければ PR に extension:no-changelog ラベルを付ける）`);
  }
  return problems;
}

const read = (file) => readFileSync(path.join(EXT_DIR, file), 'utf8');
const git = (...args) => execFileSync('git', ['-C', EXT_DIR, ...args], { encoding: 'utf8' });

function main([command, ...args]) {
  const versions = MANIFESTS.map((f) => JSON.parse(read(f)).version);
  const changelog = read('CHANGELOG.md');

  if (command === 'notes' && ['admin', 'general'].includes(args[0])) {
    const notes = releaseNotes(changelog, args[0], versions[0], args[1] || null);
    if (!notes) throw new Error(`CHANGELOG.md に ${versions[0]} のリリースノートにする内容がない`);
    process.stdout.write(notes);
  } else if (command === 'check') {
    const [baseRef] = args;
    const exempt = (process.env.PR_LABELS || '').split('\n').includes('extension:no-changelog');
    const base = baseRef && MANIFESTS
      .map((f) => JSON.parse(git('show', `${baseRef}:./${f}`)).version).sort(compareVersions).at(-1);
    const changed = Boolean(baseRef) && !exempt && git('diff', '--name-only', baseRef, 'HEAD', '--', ...PACKAGE_INPUTS).trim() !== '';
    const problems = versionProblems({ versions, changelog, base, changed });
    problems.forEach((p) => console.log(`::error::${p}\n[NG] ${p}`));
    if (problems.length) process.exit(1);
    console.log(`[OK] 両版とも ${versions[0]}${base ? `（比較元は ${base}）` : ''}`);
  } else {
    throw new Error('使い方: version.mjs check [比較元] | notes <admin|general> [前回のバージョン]');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`[エラー] ${e.message}`);
    process.exit(1);
  }
}
