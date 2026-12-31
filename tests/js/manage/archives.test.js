import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('axios', () => ({ default: { get } }));

const NEXT_URL = '/api/manage/archives/all?page=2';
const page = { data: { data: [], prev_page_url: null, next_page_url: NEXT_URL } };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('アーカイブ管理のページ移動', () => {
    let main;

    beforeEach(async () => {
        vi.resetModules();
        get.mockReset().mockResolvedValue(page);
        document.body.innerHTML = '<main><div id="archives"></div></main>';
        main = document.querySelector('main');

        // document に残る前回分のリスナーを避けるため、登録されたハンドラを直接1度だけ呼ぶ
        const spy = vi.spyOn(document, 'addEventListener');
        await import('../../../resources/js/manage/archives.js');
        const init = spy.mock.calls.find(([type]) => type === 'DOMContentLoaded')[1];
        spy.mockRestore();
        init();
        await flush();
        main.scrollTop = 500;
    });

    it('次ページの表示後に先頭へスクロールする', async () => {
        const buttons = document.querySelectorAll('.pagination-button.next');
        buttons[buttons.length - 1].click();
        expect(get).toHaveBeenLastCalledWith(NEXT_URL);
        expect(main.scrollTop).toBe(500);

        await flush();
        expect(main.scrollTop).toBe(0);
    });

    it('無効なページ移動ボタンではスクロールしない', async () => {
        document.querySelector('.pagination-button.prev').click();
        await flush();
        expect(get).toHaveBeenCalledTimes(1);
        expect(main.scrollTop).toBe(500);
    });
});

describe('アーカイブ一覧のYouTubeリンク', () => {
    it('サムネイルとタイムスタンプのリンクは、無害化した後も新規タブ指定が残る', async () => {
        vi.resetModules();
        get.mockReset().mockResolvedValue({
            data: {
                data: [{
                    id: '1',
                    video_id: 'abcdefghijk',
                    title: 'テスト',
                    is_display: 1,
                    ts_items: [{ id: '1', video_id: 'abcdefghijk', ts_num: 10, ts_text: '0:00:10', text: '曲', is_display: 1 }],
                }],
                prev_page_url: null,
                next_page_url: null,
            },
        });
        document.body.innerHTML = '<main><div id="archives"></div></main>';

        const spy = vi.spyOn(document, 'addEventListener');
        await import('../../../resources/js/manage/archives.js');
        const init = spy.mock.calls.find(([type]) => type === 'DOMContentLoaded')[1];
        spy.mockRestore();
        init();
        await flush();

        const links = [...document.querySelectorAll('a[href^="https://youtu.be/"]')];
        expect(links).toHaveLength(2);
        expect(links[0].querySelector('img')).not.toBeNull();
        links.forEach(link => {
            expect(link.getAttribute('target')).toBe('_blank');
            expect(link.getAttribute('rel')).toContain('noopener');
        });
    });
});
