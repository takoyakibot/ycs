// @vitest-environment node
/**
 * Chrome Web Store API v2 提出スクリプトの部品（外部通信をしない部分）のテスト
 */
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import {
    CliError,
    DEFAULT_EXTENSION_ID,
    parseCliArgs,
    buildEndpoint,
    buildPublishBody,
    buildServiceAccountJwt,
    buildTokenRequestBody,
    checkVersionIsNewer,
    compareVersions,
    isUploadInProgress,
    latestTagVersion,
    readManifestFromZip,
    redactSecrets,
} from '../../../.claude/skills/prepare-extension-release/scripts/cws-lib.mjs';

const PUB = 'cae3a4b5-0a93-47ed-a2bc-058f91afef9d';
const EXT = 'nefjoglljdjfkepngicpkpkebjjnkend';

function decodePart(part) {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/** テスト用の最小 ZIP（各エントリを deflate または stored で格納） */
function makeZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const { name, content, store = false } of entries) {
        const nameBuf = Buffer.from(name);
        const raw = Buffer.from(content);
        const data = store ? raw : deflateRawSync(raw);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(store ? 0 : 8, 8);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        locals.push(local, nameBuf, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(store ? 0 : 8, 10);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);
        offset += 30 + nameBuf.length + data.length;
    }
    const cd = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, eocd]);
}

describe('buildEndpoint', () => {
    it('upload は /upload/v2/ の URI に POST する', () => {
        expect(buildEndpoint('upload', PUB, EXT)).toEqual({
            method: 'POST',
            url: `https://chromewebstore.googleapis.com/upload/v2/publishers/${PUB}/items/${EXT}:upload`,
        });
    });

    it('fetchStatus は GET、publish と cancelSubmission は POST', () => {
        expect(buildEndpoint('fetchStatus', PUB, EXT)).toEqual({
            method: 'GET',
            url: `https://chromewebstore.googleapis.com/v2/publishers/${PUB}/items/${EXT}:fetchStatus`,
        });
        expect(buildEndpoint('publish', PUB, EXT)).toEqual({
            method: 'POST',
            url: `https://chromewebstore.googleapis.com/v2/publishers/${PUB}/items/${EXT}:publish`,
        });
        expect(buildEndpoint('cancelSubmission', PUB, EXT)).toEqual({
            method: 'POST',
            url: `https://chromewebstore.googleapis.com/v2/publishers/${PUB}/items/${EXT}:cancelSubmission`,
        });
    });

    it('ID に含まれるパス区切りはエスケープする', () => {
        expect(buildEndpoint('publish', 'a/b', EXT).url).toContain('publishers/a%2Fb/items/');
    });

    it('未知の操作はエラー', () => {
        expect(() => buildEndpoint('delete', PUB, EXT)).toThrow();
    });
});

describe('buildPublishBody', () => {
    it('既定は承認後すぐ公開、staged は承認後に手動公開', () => {
        expect(buildPublishBody()).toEqual({ publishType: 'DEFAULT_PUBLISH' });
        expect(buildPublishBody({ staged: true })).toEqual({ publishType: 'STAGED_PUBLISH' });
    });
});

describe('isUploadInProgress', () => {
    it('ドキュメントの表記揺れ（IN_PROGRESS / UPLOAD_IN_PROGRESS）を両方処理中とみなす', () => {
        expect(isUploadInProgress('IN_PROGRESS')).toBe(true);
        expect(isUploadInProgress('UPLOAD_IN_PROGRESS')).toBe(true);
        expect(isUploadInProgress('SUCCEEDED')).toBe(false);
        expect(isUploadInProgress('FAILED')).toBe(false);
        expect(isUploadInProgress(undefined)).toBe(false);
    });
});

describe('buildServiceAccountJwt', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const key = {
        client_email: 'cws@example.iam.gserviceaccount.com',
        private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
        private_key_id: 'kid-123',
    };

    it('RS256 のヘッダーと、トークン取得用のクレームを持つ', () => {
        const jwt = buildServiceAccountJwt(key, { nowSeconds: 1000 });
        const [h, p] = jwt.split('.');
        expect(decodePart(h)).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'kid-123' });
        expect(decodePart(p)).toEqual({
            iss: 'cws@example.iam.gserviceaccount.com',
            scope: 'https://www.googleapis.com/auth/chromewebstore',
            aud: 'https://oauth2.googleapis.com/token',
            iat: 1000,
            exp: 4600,
        });
    });

    it('署名が公開鍵で検証でき、base64url（パディングなし）で符号化されている', () => {
        const jwt = buildServiceAccountJwt(key, { nowSeconds: 1000 });
        expect(jwt).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
        const [h, p, s] = jwt.split('.');
        const ok = createVerify('RSA-SHA256')
            .update(`${h}.${p}`)
            .verify(publicKey, Buffer.from(s, 'base64url'));
        expect(ok).toBe(true);
    });

    it('client_email / private_key が無い鍵はエラー', () => {
        expect(() => buildServiceAccountJwt({ client_email: 'x' })).toThrow();
    });

    it('トークン要求本文は jwt-bearer グラント', () => {
        const params = new URLSearchParams(buildTokenRequestBody('a.b.c'));
        expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
        expect(params.get('assertion')).toBe('a.b.c');
    });
});

describe('バージョン比較', () => {
    it('数値として比較し、足りない桁は 0 とみなす', () => {
        expect(compareVersions('0.1.1', '0.1.0')).toBeGreaterThan(0);
        expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0);
        expect(compareVersions('1.0', '1.0.0')).toBe(0);
        expect(compareVersions('0.1.0', '0.2')).toBeLessThan(0);
    });

    it('不正な形式はエラー', () => {
        expect(() => compareVersions('1.0.0-beta', '1.0.0')).toThrow();
    });

    it('タグ一覧から最大バージョンを選ぶ（文字列順ではない）', () => {
        const tags = 'extension-general-v0.9.0\nextension-general-v0.10.0\nextension-general-v0.2.0\nother-v9.9.9\n';
        expect(latestTagVersion(tags)).toBe('0.10.0');
        expect(latestTagVersion('')).toBeNull();
    });

    it('直近タグより大きい場合だけ通す', () => {
        expect(checkVersionIsNewer('0.1.1', '0.1.0').ok).toBe(true);
        expect(checkVersionIsNewer('0.1.0', '0.1.0').ok).toBe(false);
        expect(checkVersionIsNewer('0.0.9', '0.1.0').ok).toBe(false);
        expect(checkVersionIsNewer('0.1.0', null).ok).toBe(true);
    });
});

describe('readManifestFromZip', () => {
    it('ルートの manifest.json を読む（deflate / stored）', () => {
        const manifest = JSON.stringify({ name: 'x', version: '0.2.0' });
        const zip = makeZip([
            { name: 'icons/icon16.png', content: 'png' },
            { name: 'manifest.json', content: manifest },
        ]);
        expect(readManifestFromZip(zip).version).toBe('0.2.0');
        const stored = makeZip([{ name: 'manifest.json', content: manifest, store: true }]);
        expect(readManifestFromZip(stored).version).toBe('0.2.0');
    });

    it('フォルダごと固めてルートに manifest.json が無い場合はエラー', () => {
        const zip = makeZip([{ name: 'general/manifest.json', content: '{}' }]);
        expect(() => readManifestFromZip(zip)).toThrow(/ルートに manifest.json がありません/);
    });

    it('ZIP でないものはエラー', () => {
        expect(() => readManifestFromZip(Buffer.from('not a zip file at all, definitely'))).toThrow();
    });
});

describe('redactSecrets', () => {
    it('アクセストークン・秘密鍵・JWT を伏せる', () => {
        // 秘密情報の検出ツールが本物と誤検知しないよう、偽の値は実行時に組み立てる
        const tokenPrefix = ['ya', '29.'].join('');
        const pem = (label) => ['-----', label, ' PRIVATE KEY-----'].join('');
        const text = JSON.stringify({
            access_token: `${tokenPrefix}abc-DEF_123`,
            private_key: `${pem('BEGIN')}\nMIIE\n${pem('END')}\n`,
            error: 'invalid_grant',
        });
        const out = redactSecrets(text);
        expect(out).not.toContain(`${tokenPrefix}abc`);
        expect(out).not.toContain('MIIE');
        expect(out).toContain('invalid_grant');
        expect(redactSecrets(`Bearer ${tokenPrefix}xyz`)).toBe('Bearer [REDACTED TOKEN]');
        expect(redactSecrets('eyJhbGciOi.eyJpc3Mi.c2ln')).toBe('[REDACTED JWT]');
    });
});

describe('parseCliArgs', () => {
    it('サブコマンド・フラグ・ID指定を解釈する', () => {
        const opts = parseCliArgs(['publish', '--staged', '--dry-run', '--extension-id', 'abc', '--publisher-id', 'pub']);
        expect(opts).toMatchObject({ positionals: ['publish'], staged: true, dryRun: true, extensionId: 'abc', publisherId: 'pub' });
    });

    it('ID指定が無ければ環境変数、それも無ければ既定値を使う', () => {
        expect(parseCliArgs(['status'], { CWS_EXTENSION_ID: 'env-id' }).extensionId).toBe('env-id');
        expect(parseCliArgs(['status'], {}).extensionId).toBe(DEFAULT_EXTENSION_ID);
    });

    it('値を取るオプションの直後がオプションなら止める（--dry-run を値として飲み込まない）', () => {
        expect(() => parseCliArgs(['upload', 'x.zip', '--extension-id', '--dry-run'])).toThrow(CliError);
    });

    it('値を取るオプションが末尾で値が無ければ止める（既定IDに黙って戻らない）', () => {
        expect(() => parseCliArgs(['status', '--publisher-id'])).toThrow(CliError);
    });

    it('未知のオプションは止める', () => {
        expect(() => parseCliArgs(['status', '--dryrun'])).toThrow(CliError);
    });
});
