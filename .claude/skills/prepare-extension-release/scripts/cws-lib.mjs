/**
 * Chrome Web Store API v2 で一般版拡張をアップロード・提出するための部品。
 * 外部通信をしない純粋な処理（URL組み立て・JWT組み立て・バージョン比較・ZIP内manifestの読み取り）をここに置き、
 * cws-publish.mjs（CLI）から使う。単体テストは tests/js/skills/cws-lib.test.js。
 *
 * 仕様の出典:
 *   https://developer.chrome.com/docs/webstore/using-api
 *   https://developer.chrome.com/docs/webstore/api/reference/rest
 *   https://developer.chrome.com/docs/webstore/service-accounts
 */
import { createSign } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

export const DEFAULT_EXTENSION_ID = 'nefjoglljdjfkepngicpkpkebjjnkend';
export const DEFAULT_PUBLISHER_ID = 'cae3a4b5-0a93-47ed-a2bc-058f91afef9d';

export const API_BASE = 'https://chromewebstore.googleapis.com';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
export const TAG_PREFIX = 'extension-general-v';

/** 各操作の HTTP メソッドと URL（v2） */
/** 利用者向けのエラー（スタックトレースを出さずにメッセージだけ表示する） */
export class CliError extends Error {}

/**
 * コマンドライン引数を解釈する。
 * 値を取るオプションに値が無い、または次の引数がオプション（`-` 始まり）のときは止める。
 * 黙って次の引数を値として飲み込むと、`--extension-id --dry-run` で dry-run が無効になり実際に送信してしまう。
 */
export function parseCliArgs(argv, env = {}) {
    const opts = { dryRun: false, staged: false, positionals: [] };
    const takeValue = (i, name) => {
        const v = argv[i + 1];
        if (v === undefined || v === '' || v.startsWith('-')) {
            throw new CliError(`${name} には値を指定してください`);
        }
        return v;
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--dry-run') opts.dryRun = true;
        else if (a === '--staged') opts.staged = true;
        else if (a === '--extension-id') opts.extensionId = takeValue(i++, a);
        else if (a === '--publisher-id') opts.publisherId = takeValue(i++, a);
        else if (a === '-h' || a === '--help') opts.help = true;
        else if (a.startsWith('-')) throw new CliError(`未知のオプション: ${a}`);
        else opts.positionals.push(a);
    }
    opts.extensionId ||= env.CWS_EXTENSION_ID || DEFAULT_EXTENSION_ID;
    opts.publisherId ||= env.CWS_PUBLISHER_ID || DEFAULT_PUBLISHER_ID;
    return opts;
}

export function buildEndpoint(action, publisherId, extensionId) {
    const name = `publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}`;
    switch (action) {
        case 'upload':
            // パッケージ本体を送るときは /upload/ 接頭辞付きの URI を使う
            return { method: 'POST', url: `${API_BASE}/upload/v2/${name}:upload` };
        case 'fetchStatus':
            return { method: 'GET', url: `${API_BASE}/v2/${name}:fetchStatus` };
        case 'publish':
            return { method: 'POST', url: `${API_BASE}/v2/${name}:publish` };
        case 'cancelSubmission':
            return { method: 'POST', url: `${API_BASE}/v2/${name}:cancelSubmission` };
        default:
            throw new Error(`未知の操作: ${action}`);
    }
}

/** publish の要求本文。staged=true なら審査通過後に手動で公開する */
export function buildPublishBody({ staged = false } = {}) {
    return { publishType: staged ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH' };
}

/**
 * アップロードが処理中か。仕様書では using-api が IN_PROGRESS、media.upload のリファレンスが
 * UPLOAD_IN_PROGRESS と表記が揺れているため両方を処理中として扱う。
 */
export function isUploadInProgress(state) {
    return state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS';
}

function base64url(input) {
    return Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * サービスアカウントの JSON 鍵から、アクセストークン取得用の JWT（RS256）を作る。
 * nowSeconds はテスト用に差し替えられる。
 */
export function buildServiceAccountJwt(key, { nowSeconds = Math.floor(Date.now() / 1000), scope = SCOPE } = {}) {
    if (!key || !key.client_email || !key.private_key) {
        throw new Error('サービスアカウント鍵に client_email / private_key がありません');
    }
    const header = { alg: 'RS256', typ: 'JWT' };
    if (key.private_key_id) header.kid = key.private_key_id;
    const claims = {
        iss: key.client_email,
        scope,
        aud: TOKEN_URL,
        iat: nowSeconds,
        exp: nowSeconds + 3600,
    };
    const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
    const signature = createSign('RSA-SHA256').update(signingInput).sign(key.private_key);
    return `${signingInput}.${base64url(signature)}`;
}

/** JWT をアクセストークンと交換する要求本文（application/x-www-form-urlencoded） */
export function buildTokenRequestBody(jwt) {
    return new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
    }).toString();
}

/** "0.1.0" のようなバージョンを数値配列に。Chrome のバージョンは 1〜4 個の整数をドットで区切る */
export function parseVersion(version) {
    if (typeof version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(version)) {
        throw new Error(`バージョンの形式が不正です: ${version}`);
    }
    return version.split('.').map(Number);
}

/** a > b なら正、a < b なら負、等しければ 0。足りない桁は 0 とみなす（1.0 と 1.0.0 は等しい） */
export function compareVersions(a, b) {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    for (let i = 0; i < 4; i++) {
        const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

/** `git tag -l` の出力から extension-general-v* の最大バージョンを返す。無ければ null */
export function latestTagVersion(tagListText) {
    const versions = tagListText
        .split(/\r?\n/)
        .map((t) => t.trim())
        .filter((t) => t.startsWith(TAG_PREFIX))
        .map((t) => t.slice(TAG_PREFIX.length))
        .filter((v) => /^\d+(\.\d+){0,3}$/.test(v));
    if (versions.length === 0) return null;
    return versions.sort(compareVersions).at(-1);
}

/**
 * アップロードしてよいか。Store は公開済みと同じか低いバージョンを拒否するため、
 * 直近タグより大きいことを要求する。タグが無ければ確認できないので通す。
 */
export function checkVersionIsNewer(manifestVersion, tagVersion) {
    if (tagVersion === null) {
        return { ok: true, message: `${TAG_PREFIX}* タグが無いため、バージョンの比較は行いません` };
    }
    if (compareVersions(manifestVersion, tagVersion) > 0) {
        return { ok: true, message: `manifest ${manifestVersion} > 直近タグ ${tagVersion}` };
    }
    return {
        ok: false,
        message: `manifest の version ${manifestVersion} が直近タグ ${TAG_PREFIX}${tagVersion} より大きくありません。Store は同じか低いバージョンを拒否します。manifest.general.json の version を上げてビルドし直してください`,
    };
}

/**
 * ZIP のルートにあるファイルを取り出す（stored / deflate のみ対応。ZIP64 は非対応）。
 * 見つからなければ null。
 */
export function readZipEntry(zipBuffer, entryName) {
    const buf = zipBuffer;
    // End of central directory record を末尾から探す（コメント最大 65535 バイト）
    const minEocd = Math.max(0, buf.length - 22 - 0xffff);
    let eocd = -1;
    for (let i = buf.length - 22; i >= minEocd; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new Error('ZIP ファイルとして読めません（終端レコードがありません）');
    const entryCount = buf.readUInt16LE(eocd + 10);
    let offset = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < entryCount; n++) {
        if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('ZIP の中央ディレクトリが壊れています');
        const method = buf.readUInt16LE(offset + 10);
        const compressedSize = buf.readUInt32LE(offset + 20);
        const nameLen = buf.readUInt16LE(offset + 28);
        const extraLen = buf.readUInt16LE(offset + 30);
        const commentLen = buf.readUInt16LE(offset + 32);
        const localOffset = buf.readUInt32LE(offset + 42);
        const name = buf.toString('utf8', offset + 46, offset + 46 + nameLen);
        if (name === entryName) {
            const localNameLen = buf.readUInt16LE(localOffset + 26);
            const localExtraLen = buf.readUInt16LE(localOffset + 28);
            const start = localOffset + 30 + localNameLen + localExtraLen;
            const data = buf.subarray(start, start + compressedSize);
            if (method === 0) return Buffer.from(data);
            if (method === 8) return inflateRawSync(data);
            throw new Error(`未対応の圧縮方式です: ${method}`);
        }
        offset += 46 + nameLen + extraLen + commentLen;
    }
    return null;
}

/** ZIP ルートの manifest.json を読む。ルートに無ければ（フォルダごと固めた場合など）エラー */
export function readManifestFromZip(zipBuffer) {
    const data = readZipEntry(zipBuffer, 'manifest.json');
    if (!data) {
        throw new Error('ZIP のルートに manifest.json がありません（フォルダごと固めていないか確認してください）');
    }
    return JSON.parse(data.toString('utf8'));
}

/** ログに出す前に、アクセストークン・秘密鍵・JWT に見えるものを伏せる */
export function redactSecrets(text) {
    return String(text)
        .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]')
        .replace(/("(?:access_token|refresh_token|id_token|assertion|private_key)"\s*:\s*")[^"]*(")/g, '$1[REDACTED]$2')
        .replace(/ya29\.[\w\-.]+/g, '[REDACTED TOKEN]')
        .replace(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g, '[REDACTED JWT]');
}
