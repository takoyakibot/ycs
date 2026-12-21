#!/usr/bin/env node
/**
 * 一般版ブラウザ拡張を Chrome Web Store API v2 でアップロード・審査提出する。
 *
 * 使い方:
 *   node cws-publish.mjs status                 審査・アップロードの状態を表示（fetchStatus）
 *   node cws-publish.mjs upload <zip>           ZIP をアップロード（処理中なら完了までポーリング）
 *   node cws-publish.mjs publish [--staged]     審査に提出（--staged: 審査通過後に手動で公開）
 *   node cws-publish.mjs cancel                 審査中の提出を取り消す（cancelSubmission）
 *
 * 共通オプション:
 *   --dry-run                  送信せず、送る内容（メソッド・URL・本文・ZIP情報）を表示して終わる。鍵は不要
 *   --extension-id <id>        既定: 環境変数 CWS_EXTENSION_ID、無ければ一般版の ID
 *   --publisher-id <id>        既定: 環境変数 CWS_PUBLISHER_ID、無ければ一般版のパブリッシャー ID
 *
 * 認証: 環境変数 CWS_SERVICE_ACCOUNT_KEY にサービスアカウントの JSON 鍵のパス（リポジトリ外に置く）。
 * 鍵・アクセストークンは表示しない。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    DEFAULT_EXTENSION_ID,
    DEFAULT_PUBLISHER_ID,
    TAG_PREFIX,
    TOKEN_URL,
    buildEndpoint,
    buildPublishBody,
    buildServiceAccountJwt,
    buildTokenRequestBody,
    checkVersionIsNewer,
    isUploadInProgress,
    latestTagVersion,
    readManifestFromZip,
    redactSecrets,
} from './cws-lib.mjs';

const POLL_INTERVAL_MS = 5000;
const POLL_MAX_TRIES = 60;

class CliError extends Error {}

function usage() {
    console.error(
        [
            '使い方: cws-publish.mjs <status|upload <zip>|publish [--staged]|cancel> [--dry-run]',
            '        [--extension-id <id>] [--publisher-id <id>]',
            '認証: CWS_SERVICE_ACCOUNT_KEY=<サービスアカウントJSON鍵のパス>',
        ].join('\n'),
    );
}

function parseArgs(argv) {
    const opts = { dryRun: false, staged: false, positionals: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--dry-run') opts.dryRun = true;
        else if (a === '--staged') opts.staged = true;
        else if (a === '--extension-id') opts.extensionId = argv[++i];
        else if (a === '--publisher-id') opts.publisherId = argv[++i];
        else if (a === '-h' || a === '--help') opts.help = true;
        else if (a.startsWith('--')) throw new CliError(`未知のオプション: ${a}`);
        else opts.positionals.push(a);
    }
    opts.extensionId ||= process.env.CWS_EXTENSION_ID || DEFAULT_EXTENSION_ID;
    opts.publisherId ||= process.env.CWS_PUBLISHER_ID || DEFAULT_PUBLISHER_ID;
    return opts;
}

function printRequest({ method, url }, extra = {}) {
    console.log(`${method} ${url}`);
    for (const [k, v] of Object.entries(extra)) console.log(`  ${k}: ${v}`);
}

async function getAccessToken() {
    const keyPath = process.env.CWS_SERVICE_ACCOUNT_KEY;
    if (!keyPath) {
        throw new CliError('環境変数 CWS_SERVICE_ACCOUNT_KEY にサービスアカウントの JSON 鍵のパスを設定してください');
    }
    let key;
    try {
        key = JSON.parse(readFileSync(keyPath, 'utf8'));
    } catch (e) {
        // 鍵の中身を出さないよう、メッセージはパスと例外の種類だけにする
        throw new CliError(`サービスアカウント鍵を読めません: ${keyPath}（${e.code || e.name}）`);
    }
    const jwt = buildServiceAccountJwt(key);
    const res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: buildTokenRequestBody(jwt),
    });
    const text = await res.text();
    if (!res.ok) {
        throw new CliError(`アクセストークンを取得できません（HTTP ${res.status}）\n${redactSecrets(text)}`);
    }
    const token = JSON.parse(text).access_token;
    if (!token) throw new CliError('トークン応答に access_token がありません');
    return token;
}

async function callApi(endpoint, token, { body, contentType } = {}) {
    const headers = { Authorization: `Bearer ${token}` };
    if (contentType) headers['Content-Type'] = contentType;
    const res = await fetch(endpoint.url, { method: endpoint.method, headers, body });
    const text = await res.text();
    if (!res.ok) {
        throw new CliError(`${endpoint.method} ${endpoint.url} が失敗しました（HTTP ${res.status}）\n${redactSecrets(text)}`);
    }
    return text ? JSON.parse(text) : {};
}

function printJson(obj) {
    console.log(redactSecrets(JSON.stringify(obj, null, 2)));
}

function gitTagList() {
    try {
        return execFileSync('git', ['tag', '-l', `${TAG_PREFIX}*`], { encoding: 'utf8' });
    } catch {
        throw new CliError('git tag を取得できません。リポジトリ内で実行してください');
    }
}

async function cmdStatus(opts) {
    const endpoint = buildEndpoint('fetchStatus', opts.publisherId, opts.extensionId);
    if (opts.dryRun) {
        console.log('[dry-run] 送信しません');
        printRequest(endpoint);
        return;
    }
    const token = await getAccessToken();
    printJson(await callApi(endpoint, token));
}

async function cmdUpload(opts) {
    const zipArg = opts.positionals[1];
    if (!zipArg) throw new CliError('アップロードする ZIP のパスを指定してください');
    const zipPath = resolve(zipArg);
    let size;
    try {
        size = statSync(zipPath).size;
    } catch {
        throw new CliError(`ZIP がありません: ${zipPath}`);
    }
    const zip = readFileSync(zipPath);
    const manifest = readManifestFromZip(zip);
    const tagVersion = latestTagVersion(gitTagList());
    const check = checkVersionIsNewer(manifest.version, tagVersion);

    const endpoint = buildEndpoint('upload', opts.publisherId, opts.extensionId);
    if (opts.dryRun) console.log('[dry-run] 送信しません');
    printRequest(endpoint, {
        'Content-Type': 'application/zip',
        ZIP: zipPath,
        サイズ: `${size} bytes`,
        'manifest name': manifest.name,
        'manifest version': manifest.version,
        バージョン確認: `${check.ok ? 'OK' : 'NG'}: ${check.message}`,
    });
    if (!check.ok) throw new CliError('バージョン確認で止めました');
    if (opts.dryRun) return;

    const token = await getAccessToken();
    const res = await callApi(endpoint, token, { body: zip, contentType: 'application/zip' });
    printJson(res);
    let state = res.uploadState;
    if (isUploadInProgress(state)) {
        const statusEndpoint = buildEndpoint('fetchStatus', opts.publisherId, opts.extensionId);
        for (let i = 0; i < POLL_MAX_TRIES && isUploadInProgress(state); i++) {
            console.log(`アップロード処理中… ${POLL_INTERVAL_MS / 1000}秒後に再確認します`);
            await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
            const status = await callApi(statusEndpoint, token);
            state = status.lastAsyncUploadState;
            if (!isUploadInProgress(state)) printJson(status);
        }
        if (isUploadInProgress(state)) throw new CliError('アップロードの処理が終わりません。後で status で確認してください');
    }
    if (state !== 'SUCCEEDED') throw new CliError(`アップロードが成功しませんでした（${state}）`);
    console.log('アップロードが完了しました。提出は publish で行います');
}

async function cmdPublish(opts) {
    const endpoint = buildEndpoint('publish', opts.publisherId, opts.extensionId);
    const body = JSON.stringify(buildPublishBody({ staged: opts.staged }));
    if (opts.dryRun) {
        console.log('[dry-run] 送信しません');
        printRequest(endpoint, { 'Content-Type': 'application/json', 本文: body });
        return;
    }
    const token = await getAccessToken();
    const res = await callApi(endpoint, token, { body, contentType: 'application/json' });
    printJson(res);
    for (const w of res.warningInfo?.warnings ?? []) {
        console.log(`[警告] ${w.reason}: ${w.description}`);
    }
}

async function cmdCancel(opts) {
    const endpoint = buildEndpoint('cancelSubmission', opts.publisherId, opts.extensionId);
    if (opts.dryRun) {
        console.log('[dry-run] 送信しません');
        printRequest(endpoint);
        return;
    }
    const token = await getAccessToken();
    printJson(await callApi(endpoint, token));
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    const command = opts.positionals[0];
    if (opts.help || !command) {
        usage();
        process.exit(opts.help ? 0 : 1);
    }
    console.log(`拡張機能ID: ${opts.extensionId} / パブリッシャーID: ${opts.publisherId}`);
    const commands = { status: cmdStatus, upload: cmdUpload, publish: cmdPublish, cancel: cmdCancel };
    const fn = commands[command];
    if (!fn) {
        usage();
        throw new CliError(`未知のサブコマンド: ${command}`);
    }
    await fn(opts);
}

main().catch((e) => {
    console.error(`[エラー] ${redactSecrets(e instanceof CliError ? e.message : e.stack || e.message)}`);
    process.exit(1);
});
