#!/usr/bin/env node
/**
 * 一般版の「外から見える面」を一覧にする。
 *
 * ストア申請の資料（store-listing.md）とプライバシーポリシーは、ここに挙がるもの
 * （権限・通信先・ブラウザ内に保存するもの）を根拠に書いている。この一覧が変わったら
 * 資料の見直しが必要、という合図にするため、結果を general-surface.json としてコミットし、
 * CI でビルド結果から作り直したものと突き合わせる。
 *
 * 使い方（事前に build.sh で dist/general/ を作っておく）:
 *   node scripts/general-surface.mjs           # 一覧を表示
 *   node scripts/general-surface.mjs --write   # general-surface.json を更新
 *   node scripts/general-surface.mjs --check   # general-surface.json と食い違えば終了コード1
 *
 * バージョン番号は申請のたびに変わるだけで資料の見直しとは関係ないので含めない。
 * 保存キーの抽出はソースの書き方に頼った近似で、chrome.storage.*.set({...}) の
 * キー（文字列・定数・`prefix_${...}` 形式の変数）を拾う。拾えなかったものは "?変数名" で残す。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(EXT_DIR, 'dist', 'general');
const SNAPSHOT = path.join(EXT_DIR, 'general-surface.json');

const uniqSorted = (arr) => [...new Set(arr)].sort();

/** ソース内の `NAME = '...'` / `NAME = \`prefix_${...}\`` / `NAME = [...]` を集める */
function collectConstants(src) {
  const map = new Map();
  const add = (name, value) => {
    if (!map.has(name)) map.set(name, new Set());
    map.get(name).add(value);
  };
  for (const [, name, value] of src.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*['"]([^'"\n]+)['"]/g)) {
    add(name, value);
  }
  for (const [, name, prefix] of src.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*`([^`$]*)\$\{/g)) {
    add(name, `${prefix}*`);
  }
  for (const [, name, body] of src.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*\[([^\]]*)\]/g)) {
    for (const [, v] of body.matchAll(/['"]([^'"\n]+)['"]/g)) add(name, v);
    for (const [, id] of body.matchAll(/^\s*([A-Za-z_$][\w$]*)\s*,?\s*$/gm)) add(name, `@${id}`);
  }
  return map;
}

function resolve(token, constants, seen = new Set()) {
  if (seen.has(token)) return [];
  seen.add(token);
  const values = constants.get(token);
  if (!values) return [`?${token}`];
  return [...values].flatMap((v) => (v.startsWith('@') ? resolve(v.slice(1), constants, seen) : [v]));
}

/** `open` 位置から対応する閉じ括弧までの中身を返す */
function argumentText(src, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < src.length && i < openIndex + 2000; i++) {
    const c = src[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') {
      depth--;
      if (depth === 0) return src.slice(openIndex + 1, i);
    }
  }
  return '';
}

/** オブジェクトリテラル直下のキーを返す（ネストした中身は見ない） */
function topLevelKeys(objText) {
  const keys = [];
  let depth = 0;
  let segmentStart = 0;
  const segments = [];
  for (let i = 0; i < objText.length; i++) {
    const c = objText[i];
    if ('({['.includes(c)) depth++;
    else if (')}]'.includes(c)) depth--;
    else if (c === ',' && depth === 0) {
      segments.push(objText.slice(segmentStart, i));
      segmentStart = i + 1;
    }
  }
  segments.push(objText.slice(segmentStart));
  for (const seg of segments) {
    const s = seg.trim();
    if (!s) continue;
    let m;
    if ((m = s.match(/^\[\s*([A-Za-z_$][\w$]*)\s*\]\s*:/))) keys.push({ ident: m[1] });
    else if ((m = s.match(/^\[\s*`([^`$]*)\$\{/))) keys.push({ literal: `${m[1]}*` });
    else if ((m = s.match(/^['"]([^'"]+)['"]\s*:/))) keys.push({ literal: m[1] });
    else if ((m = s.match(/^([A-Za-z_$][\w$]*)\s*:/))) keys.push({ literal: m[1] });
    else if ((m = s.match(/^([A-Za-z_$][\w$]*)$/))) keys.push({ literal: m[1] }); // 省略記法 { foo }
  }
  return keys;
}

function storageKeys(src, constants) {
  const keys = [];
  for (const m of src.matchAll(/chrome\.storage\.(local|sync|session)\.set\(/g)) {
    const area = m[1];
    const arg = argumentText(src, m.index + m[0].length - 1).trim();
    if (arg.startsWith('{')) {
      for (const k of topLevelKeys(arg.slice(1, arg.lastIndexOf('}')))) {
        const names = k.literal ? [k.literal] : resolve(k.ident, constants);
        names.forEach((n) => keys.push(`${area}:${n}`));
      }
    } else {
      const ident = arg.match(/^([A-Za-z_$][\w$]*)/);
      keys.push(`${area}:?${ident ? ident[1] : arg.slice(0, 30)}`);
    }
  }
  return keys;
}

function indexedDbNames(src, constants) {
  const out = [];
  for (const m of src.matchAll(/indexedDB\.open\(\s*(?:['"]([^'"]+)['"]|([A-Za-z_$][\w$]*))/g)) {
    (m[1] ? [m[1]] : resolve(m[2], constants)).forEach((n) => out.push(`db:${n}`));
  }
  for (const m of src.matchAll(/createObjectStore\(\s*(?:['"]([^'"]+)['"]|([A-Za-z_$][\w$]*))/g)) {
    (m[1] ? [m[1]] : resolve(m[2], constants)).forEach((n) => out.push(`store:${n}`));
  }
  return out;
}

function build() {
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
  const jsFiles = fs.readdirSync(DIST).filter((f) => f.endsWith('.js')).sort();
  const sources = Object.fromEntries(jsFiles.map((f) => [f, fs.readFileSync(path.join(DIST, f), 'utf8')]));
  const all = Object.values(sources).join('\n');

  const perFile = (fn) => uniqSorted(jsFiles.flatMap((f) => fn(sources[f], collectConstants(sources[f]))));

  const browserApis = [
    'indexedDB', 'localStorage', 'sessionStorage', 'document.cookie',
    'navigator.clipboard.readText', 'navigator.clipboard.writeText',
  ].filter((api) => all.includes(api));

  return {
    manifest: {
      name: manifest.name,
      description: manifest.description,
      permissions: uniqSorted(manifest.permissions || []),
      optional_permissions: uniqSorted(manifest.optional_permissions || []),
      host_permissions: uniqSorted(manifest.host_permissions || []),
      content_scripts_matches: uniqSorted((manifest.content_scripts || []).flatMap((c) => c.matches || [])),
      web_accessible_resources: uniqSorted((manifest.web_accessible_resources || []).flatMap((w) => w.resources || [])),
      background: Boolean(manifest.background),
    },
    chrome_apis: uniqSorted([...all.matchAll(/\bchrome\.([a-zA-Z]+)\b/g)].map((m) => m[1])),
    network: {
      urls: uniqSorted([...all.matchAll(/(?:https?|wss?):\/\/[a-zA-Z0-9.-]+(?:\/[a-zA-Z0-9_./-]*)?/g)].map((m) => m[0])),
      server_api_paths: uniqSorted([...all.matchAll(/\/api\/[a-zA-Z0-9/_-]+/g)].map((m) => m[0])),
      youtube_internal_apis: uniqSorted([...all.matchAll(/youtubei\/v1\/[a-zA-Z0-9_/]+|\/api\/timedtext/g)].map((m) => m[0])),
    },
    browser_storage: {
      chrome_storage_keys: perFile(storageKeys),
      indexeddb: perFile(indexedDbNames),
      web_apis: browserApis,
    },
  };
}

const mode = process.argv[2] || '';
if (!fs.existsSync(path.join(DIST, 'manifest.json'))) {
  console.error(`dist/general/manifest.json がありません。先に browser-extension/build.sh を実行してください`);
  process.exit(2);
}
const surface = `${JSON.stringify(build(), null, 2)}\n`;

if (mode === '--write') {
  fs.writeFileSync(SNAPSHOT, surface);
  console.log(`general-surface.json を更新しました`);
} else if (mode === '--check') {
  const committed = fs.existsSync(SNAPSHOT) ? fs.readFileSync(SNAPSHOT, 'utf8') : '';
  if (committed === surface) {
    console.log('general-surface.json はビルド結果と一致しています');
  } else {
    const tmp = path.join(EXT_DIR, 'dist', 'general-surface.actual.json');
    fs.writeFileSync(tmp, surface);
    console.error('general-surface.json がビルド結果と食い違っています（権限・通信先・保存するものが変わった）');
    console.error(`ビルド結果: ${path.relative(EXT_DIR, tmp)}`);
    process.exit(1);
  }
} else {
  process.stdout.write(surface);
}
