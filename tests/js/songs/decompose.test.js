import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import axios from 'axios';

vi.mock('axios', () => ({
    default: {
        defaults: { withCredentials: true, headers: { common: {} } },
        get: vi.fn(),
        post: vi.fn(),
    },
}));
vi.mock('@/utils/toast.js', () => ({
    default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const IDS = [
    'archiveTitle', 'artistCandidatesArea', 'artistCandidatesList', 'bulkLinkBtn', 'cardArea',
    'cleanupArtistRemoved', 'cleanupTitleRemoved', 'cleanupNoChange', 'cleanupPanel',
    'confidenceArea', 'confidenceBar', 'confidenceValue', 'confirmBtn', 'decomposeSkipBack',
    'decomposeSkipForward', 'loadingModal', 'notSongBtn', 'originalText', 'partsContainer',
    'previewArtist', 'previewTitle', 'resetBtn', 'resetSkippedBtn', 'scanBtn', 'skipBtn',
    'statAutoMatched', 'statPending', 'statSelected', 'statSkipped', 'undoBtn',
    'videoPreviewArea', 'videoToggleBtn', 'wholeTitleBtn', 'cleanupCancelBtn', 'cleanupConfirmBtn',
];

const STATS = { pending: 2, selected: 0, auto_matched: 0, skipped: 0 };

function item(id, parts) {
    return {
        id,
        original_text: parts.join(' / '),
        parts,
        cleaned_parts: parts,
        title_part_index: 0,
        artist_part_index: 1,
        confidence: 0.9,
        video_id: null,
    };
}

function deferred() {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const press = (key) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

describe('タイムスタンプ分解・選別画面', () => {
    let nextResponses;
    let documentListeners;

    beforeEach(async () => {
        vi.resetModules();
        // 前のテストで作った画面のインスタンスが document のキー操作に反応しないよう、
        // 登録されたリスナーを記録してテストごとに外す
        documentListeners = [];
        const originalAdd = document.addEventListener.bind(document);
        vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
            documentListeners.push([type, listener, options]);
            originalAdd(type, listener, options);
        });
        document.body.innerHTML = IDS.map((id) => `<div id="${id}" class="hidden"></div>`).join('')
            + '<div id="noCard"><p></p></div>'
            + '<input id="cleanupTitle"><input id="cleanupArtist">';
        window.YT = { Player: vi.fn() };

        nextResponses = [];
        axios.get.mockImplementation((url) => {
            if (url.endsWith('/statistics')) return Promise.resolve({ data: STATS });
            return nextResponses.shift();
        });
        axios.post.mockReset();

        nextResponses.push(Promise.resolve({ data: { item: item('first', ['前の曲', '前の歌手']) } }));
        await import('@/songs/decompose.js');
        document.dispatchEvent(new Event('DOMContentLoaded'));
        await flush();
    });

    afterEach(() => {
        documentListeners.forEach(([type, listener, options]) => {
            document.removeEventListener(type, listener, options);
        });
    });

    it('Enterで確定した直後、次のアイテムが届く前に]を押しても前の楽曲でパネルが開かない', async () => {
        const next = deferred();
        nextResponses.push(next.promise);
        axios.post.mockResolvedValue({ data: { song: { id: 's1' }, cascaded_count: 0 } });

        press('Enter');
        await flush();
        // 次のアイテム取得待ちの間に ] を押す
        press(']');

        expect(document.getElementById('cleanupPanel').classList.contains('hidden')).toBe(true);
        expect(document.getElementById('cleanupTitle').value).toBe('');
        // 処理中はローディング表示が出たまま（内側の loadNext が終わるまで消えない）
        expect(document.getElementById('loadingModal').classList.contains('hidden')).toBe(false);

        next.resolve({ data: { item: item('second', ['次の曲', '次の歌手']) } });
        await flush();

        expect(document.getElementById('cleanupPanel').classList.contains('hidden')).toBe(true);
        expect(document.getElementById('loadingModal').classList.contains('hidden')).toBe(true);

        // 読み込み後は次のアイテムの内容でパネルが開く
        press(']');
        expect(document.getElementById('cleanupPanel').classList.contains('hidden')).toBe(false);
        expect(document.getElementById('cleanupTitle').value).toBe('次の曲');
    });

    it('確定処理中にもう一度Enterを押しても二重に送信しない', async () => {
        const next = deferred();
        nextResponses.push(next.promise);
        axios.post.mockResolvedValue({ data: { song: { id: 's1' }, cascaded_count: 0 } });

        press('Enter');
        await flush();
        press('Enter');
        press('s');

        next.resolve({ data: { item: item('second', ['次の曲', '次の歌手']) } });
        await flush();

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post.mock.calls[0][1].id).toBe('first');
    });

    it('次のアイテムの取得に失敗しても、処理済みのアイテムをもう一度確定できない', async () => {
        nextResponses.push(Promise.reject(new Error('network')));
        axios.post.mockResolvedValue({ data: { song: { id: 's1' }, cascaded_count: 0 } });

        press('Enter');
        await flush();
        await flush();

        expect(document.getElementById('loadingModal').classList.contains('hidden')).toBe(true);
        expect(document.getElementById('cardArea').classList.contains('hidden')).toBe(true);
        expect(document.getElementById('noCard').classList.contains('hidden')).toBe(false);

        press('Enter');
        press(']');
        press('s');
        await flush();

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(document.getElementById('cleanupPanel').classList.contains('hidden')).toBe(true);
    });
});
