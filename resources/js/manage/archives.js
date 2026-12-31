import axios from 'axios';
import DOMPurify from 'dompurify';
import { escapeHTML, toggleButtonDisabled, formatDate } from "../utils";
import toast from '../utils/toast.js';

document.addEventListener('DOMContentLoaded', function () {
    const registerForm = document.getElementById('archiveRegisterForm');
    const registerButton = document.getElementById('registerButton');
    const resultsContainer = document.getElementById('archives');
    const errorMessage = document.getElementById('errorMessage');
    const handle = document.getElementById('handle');
    const isCrossChannel = !handle;

    // 初期状態の表示フラグは「しぼりこみなし」になっているので、デフォルトで設定されるようにする
    function firstUrl(params = 'visible=2') {
        if (isCrossChannel) {
            return `/api/manage/archives/all?page=1` + (params ? `&${params}` : '');
        }
        return `/api/manage/channels/${handle.value}?page=1` + (params ? `&${params}` : '');
    };

    // アーカイブ一覧の取得処理
    function fetchArchives(url = null, { scrollToTop = false } = {}) {
        if (!url) url = firstUrl();

        axios.get(url)
            .then(function (response) {
                const d = response.data
                let archives = [];
                if (Array.isArray(d['data'])) {
                    archives = d['data'];
                } else {
                    console.error('データの形式が不正です');
                }

                const paginationButtons = `
                    <div id="paginationButtons" class="flex gap-2 justify-center w-[100%]">
                        <!-- 前へボタン -->
                        <button class="pagination-button prev ${d['prev_page_url'] ? '' : 'pagination-button-disabled'}" aria-label="Prev page" data-url="${d['prev_page_url']}">
                            <
                        </button>

                        <!-- 次へボタン -->
                        <button class="pagination-button next ${d['next_page_url'] ? '' : 'pagination-button-disabled'}" aria-label="Next page" data-url="${d['next_page_url']}">
                            >
                        </button>
                    </div>
                `;

                let html = paginationButtons;

                archives.forEach(archive => {
                    const youtubeUrl = "https://youtu.be/" + encodeURIComponent(archive.video_id || '');
                    html += `
                        <div class="archive flex flex-col w-[100%] max-w-5xl border rounded-lg shadow-lg p-4 gap-4 mb-6 ${archive.is_display ? 'bg-white' : 'bg-gray-200'}" data-video-id="${archive.video_id}">
                          <div class="flex flex-col sm:flex-row gap-4">
                            <div class="flex flex-col flex-shrink-0 sm:w-1/3">
                                <div class="flex flex-col gap-2">
                                    <a href="${youtubeUrl}" target="_blank" rel="noopener noreferrer">
                                        <img src="${escapeHTML(archive.thumbnail || '')}" alt="サムネイル" loading="lazy"
                                            class="h-auto rounded-md object-cover filter ${archive.is_display ? 'grayscale-0' : 'grayscale'}" />
                                    </a>
                                    <div>
                                        ${archive.channel ? `<p class="text-xs text-gray-500">${escapeHTML(archive.channel.title || '')}</p>` : ''}
                                        <h4 class="archive-title font-semibold ${archive.is_display ? 'text-gray-800' : 'text-gray-500'}">
                                            ${escapeHTML(archive.title || '')}
                                        </h4>
                                        <p class="text-sm text-gray-600" title="元の値: ${escapeHTML(archive.published_at || '')}">
                                            公開日: ${formatDate(archive.published_at)}
                                        </p>
                                        ${getSubtitleStatusBadges(archive.subtitle_status)}
                                        ${getDuplicateCommentBadge(archive.duplicate_pair_count, archive.video_id)}
                                    </div>
                                    <div class="flex flex-col">
                                        <div class="flex gap-2">
                                            <button 
                                                class="toggle-display-btn ${archive.is_display ? 'bg-red-500' : 'bg-green-500'} text-white px-4 py-1 rounded-full font-semibold w-auto"
                                                data-id="${archive.id}"
                                                data-display="${archive.is_display}">
                                                ${archive.is_display ? '非表示にする' : '表示にする'}
                                            </button>
                                            <button
                                                class="fetch-comments-btn bg-blue-500 text-white px-4 py-1 rounded-full font-semibold w-auto"
                                                data-id="${archive.id}">
                                                コメント取得
                                            </button>
                                        </div>
                                        <div class="error-message mt-1 text-red-500 text-sm"></div>
                                    </div>
                                </div>
                            </div>
                            <div class="flex flex-col flex-grow sm:w-2/3 gap-2">
                                <div class="timestamps flex flex-col gap-2 sm:gap-0">
                    `;

                    if (archive.ts_items) {
                        html += getTsItems(archive.ts_items);
                    }

                    html += `
                                </div>
                                <div>
                                    <button 
                                        class="edit-timestamps-btn bg-blue-500 text-white ${archive.is_display || archive.ts_items.length ? '' : 'hidden'} px-4 py-1 rounded-full font-semibold w-auto"
                                        data-id="${archive.id}"
                                        data-is-edit="0">
                                        タイムスタンプ編集
                                    </button>
                                    <button class="cancel-timestamps-btn ml-1 bg-gray-200 text-gray-500 hidden px-4 py-1 rounded-full font-semibold w-auto">
                                        編集をキャンセル
                                    </button>
                                    <!-- エラーメッセージ表示 -->
                                    <div class="error-message mt-1 text-red-500 text-sm"></div>
                                </div>
                            </div>
                          </div>
                        </div>
                    `;
                });
                html += paginationButtons;

                // DOMPurify は既定で target を取り除くため、新規タブで開くリンク用に許可する
                resultsContainer.innerHTML = DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });

                if (scrollToTop) {
                    // スクロールするのは window ではなくレイアウトの <main>（body は overflow-hidden）
                    const scrollContainer = resultsContainer.closest('main');
                    if (scrollContainer) scrollContainer.scrollTop = 0;
                }
            })
            .catch(function (error) {
                console.error("Error fetching channels:", error);
                resultsContainer.innerHTML = '<p class="text-red-500">アーカイブの取得に失敗しました。</p>';
            })
            .finally(() => {
                isProcessing = false;
            });
    }

    // 初期表示でアーカイブ一覧を取得
    fetchArchives();

    let isProcessing = false;

    // アーカイブ登録処理（横断ビューでは登録ボタンなし）
    if (registerButton) {
    registerButton.addEventListener('click', function () {
        if (isProcessing) { return; }
        isProcessing = true;

        toggleButtonDisabled(registerButton, isProcessing);

        // 確認メッセージを表示
        if (!confirm('アーカイブを取得します。すでに取得済みの場合、編集内容などが初期化されますがよろしいですか？')) {
            isProcessing = false;
            toggleButtonDisabled(registerButton, isProcessing);
            return;
        }

        const formData = new FormData(registerForm);

        // エラーメッセージをクリア
        errorMessage.textContent = '';

        axios.post('/api/manage/archives', formData)
            .then(function (response) {
                const data = response.data;
                // 非同期実行の場合はメッセージを表示
                if (data.async) {
                    toast.info(data.message || 'アーカイブの更新処理をキューに登録しました。完了までしばらくお待ちください。');
                }
                // 登録成功後にアーカイブ一覧を再取得
                fetchArchives();
            })
            .catch(function (error) {
                if (error.response && error.response.data && error.response.data.message) {
                    errorMessage.textContent = error.response.data.message;
                } else {
                    errorMessage.textContent = 'エラーが発生しました。';
                }
            })
            .finally(() => {
                isProcessing = false;
                toggleButtonDisabled(registerButton, isProcessing);
            });
    });
    }

    // アーカイブ編集ボタン類イベント追加
    // 親要素全体のクリックイベントを拾い、それがボタンなど処理が必要なものかどうかを判定する
    resultsContainer.addEventListener('click', function (event) {
        if (isProcessing) { return; }
        isProcessing = true;
        const target = event.target;
        // 一旦非活性に変更
        toggleButtonDisabled(target, isProcessing);

        const errorProcessing = (errorMessage) => {
            console.error(errorMessage);
            cleanup(target);
        };

        const cleanup = (target) => {
            isProcessing = false;
            toggleButtonDisabled(target, isProcessing);
        };

        // 重複コメントバッジクリック時
        if (target.classList.contains('duplicate-comment-badge')) {
            const videoId = target.getAttribute('data-video-id');
            if (videoId) {
                toggleDuplicatePanel(videoId, target).finally(() => cleanup(target));
            } else {
                cleanup(target);
            }
            return;
        }

        // 表示非表示切り替えボタン押下時
        if (target.classList.contains('toggle-display-btn')) {
            const archiveElement = target.closest('.archive'); // 親要素を取得
            const id = target.getAttribute('data-id');
            const isDisplay = target.getAttribute('data-display'); // 現在のフラグ
            if (!id || !isDisplay) {
                errorProcessing('Invalid data attributes for toggle display');
                return;
            }

            const errorMessage = target.parentElement.parentElement.querySelector('.error-message');
            errorMessage.textContent = '';

            // サーバーに送信するデータ
            const data = {
                id: id,
                is_display: isDisplay,
            };

            // Ajaxリクエスト
            axios.patch('/api/manage/archives/toggle-display', data)
                .then(response => {
                    // サーバーからのレスポンスを処理
                    const newDisplay = response.data;
                    if (!newDisplay) {
                        console.error('Invalid response from toggle display API');
                        errorMessage.textContent = 'サーバーからの応答が無効です。';
                        return;
                    }
                    toggleDisplay(archiveElement, newDisplay);
                })
                .catch(error => {
                    console.error('エラーが発生しました:', error);
                    errorMessage.textContent = '変更に失敗しました。もう一度お試しください。';
                })
                .finally(() => {
                    cleanup(target);
                });
        }

        // コメント取得ボタン押下時
        if (target.classList.contains('fetch-comments-btn')) {
            const timestampsElement = target.closest('.archive').querySelector('.timestamps');
            const id = target.getAttribute('data-id');
            if (!id) {
                errorProcessing('Invalid data attributes for fetch comment');
                return;
            }

            const errorMessage = target.parentElement.parentElement.querySelector('.error-message');
            errorMessage.textContent = '';

            // サーバーに送信するデータ
            const data = {
                id: id,
            };

            // Ajaxリクエスト
            axios.patch('/api/manage/archives/fetch-comments', data)
                .then(response => {
                    // サーバーからのレスポンスを処理
                    const ts_items = response.data;
                    if (!ts_items) {
                        console.error('Invalid response from fetch comment API');
                        errorMessage.textContent = 'サーバーからの応答が無効です。';
                        return;
                    }
                    timestampsElement.innerHTML = getTsItems(ts_items);
                    if (ts_items.length > 0) {
                        toast.success("コメント取得完了");
                    } else {
                        toast.warning("抽出できるコメントがありませんでした");
                    }
                })
                .catch(error => {
                    console.error('エラーが発生しました:', error);
                    errorMessage.textContent = 'コメント取得に失敗しました。もう一度お試しください。';
                })
                .finally(() => {
                    cleanup(target);
                });
        }

        // タイムスタンプ編集ボタン押下時
        if (target.classList.contains('edit-timestamps-btn')) {
            toggleButtonDisabled(target, isProcessing);

            const id = target.getAttribute('data-id');
            const isEdit = target.getAttribute('data-is-edit');
            if (!id || !isEdit) {
                errorProcessing('Invalid data attributes for edit timestamps');
                return;
            }

            const errorMessage = target.parentElement.querySelector('.error-message');
            errorMessage.textContent = '';

            // 編集状態かどうかで処理を分岐
            if (isEdit !== "1") {
                try {
                    // 編集状態ではない場合、表示を編集モードに切り替える
                    toggleTsItemsStyle(target, isEdit);
                } catch (e) {
                    errorProcessing('Failed to toggle timestamp styles:', e);
                    return;
                }
            } else {
                // 編集後の表示非表示状態を取得してAPIの引数を作成する
                const updateTsItems = [];
                const tsItems = target.closest('.archive').querySelectorAll('.timestamp');
                tsItems.forEach(tsItem => {
                    const id = tsItem.dataset.key;
                    const commentId = tsItem.dataset.comment;
                    const isDisplay = tsItem.classList.contains('is-display');
                    updateTsItems.push({
                        id: id,
                        comment_id: commentId,
                        is_display: isDisplay ? '1' : '0',
                    });
                });

                // Ajaxリクエスト
                axios.patch('/api/manage/archives/edit-timestamps', updateTsItems)
                    .then(response => {
                        toast.success(response.data.message);
                        // 通常モードに戻す
                        toggleTsItemsStyle(target, isEdit);
                    })
                    .catch(error => {
                        console.error('エラーが発生しました:', error);
                        errorMessage.textContent = 'タイムスタンプの編集に失敗しました。もう一度お試しください。';
                    })
                    .finally(() => {
                        cleanup(target);
                    });
            }
        }

        // タイムスタンプ押下時（編集モードのみ）
        // 子要素のクリックでも反応させる
        // Shiftキー押下時はコメント単位、通常クリックはタイムスタンプ単位でトグル
        if (target.classList.contains('timestamp')) {
            toggleTsItemGrayout(target, event.shiftKey);
        } else {
            const parent = target.closest('.timestamp');
            if (parent) {
                toggleTsItemGrayout(parent, event.shiftKey);
            }
        }

        // キャンセルボタン押下時
        if (target.classList.contains('cancel-timestamps-btn')) {
            toggleButtonDisabled(target, isProcessing);

            const tsItems = target.closest('.archive').querySelectorAll('.timestamp')
            tsItems.forEach(tsItem => {
                const isDisplay = tsItem.classList.contains('is-display');
                const defaultDisplay = tsItem.classList.contains('default-display');
                // フラグが異なる場合は値と見た目を戻す
                if (isDisplay !== defaultDisplay) {
                    toggleTsItemGrayout(tsItem);
                }
            });
            // 通常モードに戻す
            // 編集時しか表示しないので固定値
            toast.info('タイムスタンプの編集をキャンセルしました');
            toggleTsItemsStyle(target, '1');

            // エラーメッセージをクリア
            const errorMessage = target.parentElement.querySelector('.error-message');
            if (errorMessage) {
                errorMessage.textContent = '';
            }
        }

        // ページネーションボタン押下時
        if (target.classList.contains('pagination-button') && !target.classList.contains('pagination-button-disabled')) {
            toggleButtonDisabled(target, isProcessing);
            // data-urlから対応するURLを取得
            const url = target.dataset.url;
            // URLがnullの場合は何もしない（たぶん押せないのでありえないが一応挙動を合わせておく）
            if (!url) {
                errorProcessing('pagination-url is not existed.');
                return;
            }
            // アーカイブ一覧を取得し、表示後に画面の先頭へ戻す
            fetchArchives(url, { scrollToTop: true });
        }

        // 空振りの場合も含めて、最終的に状態を戻す
        cleanup(target);
    });

    // 検索コンポーネントのイベントのリスナーを定義
    document.addEventListener('search-results', (e) => {
        // 渡されたクエリを付与したurlでfetchする
        fetchArchives(firstUrl(e.detail));
    });
});

function toggleDisplay(element, newDisplay) {
    // 文字列なので'0'もtrueになってしまうため、ややこしくないように内部ではboolで扱う
    const newDisplayFlg = newDisplay === '1';
    // ボタンのテキストとクラスを更新
    const toggleButton = element.querySelector('.toggle-display-btn');
    if (toggleButton) {
        toggleButton.textContent = newDisplayFlg ? '非表示にする' : '表示にする';
        toggleButton.setAttribute('data-display', newDisplayFlg ? '1' : '0');
        toggleButton.classList.toggle('bg-red-500', newDisplayFlg);
        toggleButton.classList.toggle('bg-green-500', !newDisplayFlg);
    }

    // サムネイルのグレースケール
    const thumbnail = element.querySelector('img');
    if (thumbnail) {
        thumbnail.classList.toggle('filter', true);
        thumbnail.classList.toggle('grayscale-0', newDisplayFlg);
        thumbnail.classList.toggle('grayscale', !newDisplayFlg);
    }

    // タイトルのスタイル
    const title = element.querySelector('h4');
    if (title) {
        title.classList.toggle('text-gray-800', newDisplayFlg);
        title.classList.toggle('text-gray-500', !newDisplayFlg);
    }

    //NOTE: よく考えると表示にした瞬間に編集できてないとだめだから、他のボタンは出しっぱなしにしなきゃだわ
    // // コメント取得ボタンの表示非表示
    // const commentButton = element.querySelector('.fetch-comments-btn');
    // if (commentButton) {
    //     commentButton.classList.toggle('hidden', !newDisplayFlg);
    // }

    // タイムスタンプ編集ボタンの表示非表示
    // const editButton = element.querySelector('.edit-timestamps-btn');
    // // ts_itemが存在しなければ非表示のまま
    // if (editButton && element.querySelectorAll('.timestamp').length > 0) {
    //     editButton.classList.toggle('hidden', !newDisplayFlg);
    // }

    // 全体の背景色
    element.classList.toggle('bg-white', newDisplayFlg);
    element.classList.toggle('bg-gray-200', !newDisplayFlg);
}

// 編集モードと通常モードの表示切り替え
function toggleTsItemsStyle(btn, currentIsEdit) {
    const timestampsElement = btn.closest('.archive').querySelector('.timestamps');
    const editBtn = btn.closest('.archive').querySelector('.edit-timestamps-btn');
    const camcelBtn = btn.closest('.archive').querySelector('.cancel-timestamps-btn');
    const tsItems = timestampsElement.querySelectorAll('.timestamp');
    // 現在のisEditと逆の状態をnewIsEditとし、その状態に各要素を更新していく
    // 現在が通常時で編集ボタンを押した場合は、newIsEdit = true となり編集モードのスタイルが適用される
    // 現在が編集中で完了ボタンを押した場合は、newIsEdit = false となり通常モードのスタイルが適用される
    const newIsEditFlg = currentIsEdit !== '1'
    if (editBtn) {
        editBtn.setAttribute('data-is-edit', newIsEditFlg ? '1' : '0');
        editBtn.textContent = newIsEditFlg ? '編集を完了する' : 'タイムスタンプ編集';
        editBtn.classList.toggle('bg-blue-500', !newIsEditFlg);
        editBtn.classList.toggle('bg-orange-500', newIsEditFlg);
    }
    if (camcelBtn) {
        // キャンセルボタンの表示
        camcelBtn.classList.toggle('hidden', !newIsEditFlg);
    }
    // 編集モードのヒント表示/非表示
    let hintElement = timestampsElement.querySelector('.edit-hint');
    if (newIsEditFlg) {
        if (!hintElement) {
            hintElement = document.createElement('div');
            hintElement.className = 'edit-hint text-xs text-gray-500 mb-2 bg-yellow-50 p-1 rounded';
            hintElement.textContent = 'クリック: 個別切替 / Shift+クリック: コメント一括切替';
            timestampsElement.insertBefore(hintElement, timestampsElement.firstChild);
        }
    } else {
        if (hintElement) {
            hintElement.remove();
        }
    }
    // TS項目のモード変更
    tsItems.forEach(tsItem => {
        tsItem.classList.toggle('border-[0.5px]', newIsEditFlg);
        tsItem.classList.toggle('mb-[1px]', newIsEditFlg);
        tsItem.classList.toggle('px-2', newIsEditFlg);
        tsItem.classList.toggle('hover:cursor-pointer', newIsEditFlg);
        tsItem.classList.toggle('hover:shadow-md', newIsEditFlg);
        tsItem.classList.toggle('hover:border-red-500', newIsEditFlg);
        tsItem.querySelector('a').classList.toggle('hidden', newIsEditFlg);
        tsItem.querySelector('span').classList.toggle('hidden', !newIsEditFlg);
    });
}

/**
 * TS項目クリック時の表示切替
 * shiftKey=true: コメント単位でトグル（同じcomment_idを持つ全タイムスタンプ）
 * shiftKey=false: タイムスタンプ単位でトグル（クリックした項目のみ）
 */
function toggleTsItemGrayout(tsItem, shiftKey = false) {
    // 編集モードでなければ終了（リンクが非表示の場合は通常モードなので終了）
    const linkElement = tsItem.querySelector('a');
    if (!linkElement || !linkElement.classList.contains('hidden')) { return; }

    // 現在の表示状態を取得し、状態を反転させてそれに合わせてclassを更新する
    const newIsDisplayFlg = !tsItem.classList.contains('is-display');

    if (shiftKey) {
        // Shiftキー押下時: コメント単位でトグル（既存の動作）
        const commentId = tsItem.dataset.comment;
        const container = tsItem.closest('.timestamps');
        if (!container) { return; }

        const matchingItems = container.querySelectorAll(`.timestamp[data-comment="${commentId}"]`);
        matchingItems.forEach(item => {
            updateTsItemStyle(item, newIsDisplayFlg);
        });
    } else {
        // 通常クリック: タイムスタンプ単位でトグル（新機能）
        updateTsItemStyle(tsItem, newIsDisplayFlg);
    }
}

/**
 * タイムスタンプ項目のスタイルを更新
 */
function updateTsItemStyle(item, isDisplay) {
    // 表示時
    item.classList.toggle('is-display', isDisplay);
    item.classList.toggle('text-gray-700', isDisplay);
    // 非表示時
    item.classList.toggle('text-gray-500', !isDisplay);
    item.classList.toggle('pl-4', !isDisplay);
    item.classList.toggle('bg-gray-200', !isDisplay);
}

/**
 * 字幕・フィンガープリントの状況バッジを生成（#592）
 * @param {{has_subtitles: boolean, subtitle_tracks: Array<{language_code: string, kind: string}>, fingerprint_count: number}|undefined} status
 * @returns {string} バッジのHTML
 */
function getSubtitleStatusBadges(status) {
    if (!status) {
        return '';
    }

    const badge = (text, colorClasses) =>
        `<span class="inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${colorClasses}">${text}</span>`;

    let html = '<div class="flex flex-wrap gap-1 mt-1">';

    if (status.has_subtitles) {
        const tracks = (status.subtitle_tracks || [])
            .map(t => escapeHTML(`${t.language_code}${t.kind ? '/' + t.kind : ''}`))
            .join(', ');
        html += badge(`字幕 ${tracks}`, 'bg-green-100 text-green-800');

        if (status.fingerprint_count > 0) {
            html += badge(`FP ${status.fingerprint_count}件`, 'bg-blue-100 text-blue-800');
        } else {
            html += badge('FP なし', 'bg-yellow-100 text-yellow-800');
        }
    } else {
        html += badge('字幕未取得', 'bg-gray-100 text-gray-500');
    }

    html += '</div>';

    return html;
}

/**
 * 重複コメントタイムスタンプのバッジを生成
 */
function getDuplicateCommentBadge(count, videoId) {
    if (!count || count <= 0) {
        return '';
    }
    return `<div class="flex flex-wrap gap-1 mt-1">
        <button class="duplicate-comment-badge inline-block px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 cursor-pointer hover:bg-red-200" data-video-id="${escapeHTML(videoId)}">
            重複 ${count}件
        </button>
    </div>`;
}

/**
 * 重複コメント詳細パネルを展開/閉じる
 */
async function toggleDuplicatePanel(videoId, badgeButton) {
    const card = badgeButton.closest('.archive');
    const existingPanel = card.querySelector('.duplicate-panel');
    if (existingPanel) {
        existingPanel.remove();
        return;
    }

    try {
        const response = await axios.get(`/api/manage/archives/${encodeURIComponent(videoId)}/duplicate-comments`);
        const data = response.data;

        if (!data.duplicate_pairs || data.duplicate_pairs.length === 0) {
            toast.info('重複するタイムスタンプはありません');
            return;
        }

        let panelHtml = `<div class="duplicate-panel w-full mt-2 p-3 bg-red-50 dark:bg-red-900/20 rounded-lg border border-red-200 dark:border-red-800">
            <div class="flex justify-between items-center mb-2">
                <span class="text-sm font-semibold text-red-800 dark:text-red-300">重複コメントタイムスタンプ（${data.total_pairs}ペア）</span>
                <button class="duplicate-panel-close text-red-500 hover:text-red-700 text-sm">閉じる</button>
            </div>
            <div class="space-y-2">`;

        data.duplicate_pairs.forEach(pair => {
            panelHtml += `
                <div class="flex flex-col gap-1 p-2 bg-white dark:bg-gray-800 rounded text-sm">
                    <div class="flex items-center gap-2">
                        <span class="tabular-nums text-blue-600 font-mono">${escapeHTML(pair.item_a.ts_text || '')}</span>
                        <span>${escapeHTML(pair.item_a.text || '')}</span>
                        <span class="text-xs text-gray-400">(${escapeHTML((pair.item_a.comment_id || '').substring(0, 8))}…)</span>
                    </div>
                    <div class="flex items-center gap-2">
                        <span class="tabular-nums text-blue-600 font-mono">${escapeHTML(pair.item_b.ts_text || '')}</span>
                        <span>${escapeHTML(pair.item_b.text || '')}</span>
                        <span class="text-xs text-gray-400">(${escapeHTML((pair.item_b.comment_id || '').substring(0, 8))}…)</span>
                    </div>
                    <div class="text-xs text-red-600 dark:text-red-400 text-right">差: ${pair.diff_seconds}秒</div>
                </div>`;
        });

        panelHtml += '</div></div>';

        card.insertAdjacentHTML('beforeend', DOMPurify.sanitize(panelHtml));

        card.querySelector('.duplicate-panel-close').addEventListener('click', () => {
            card.querySelector('.duplicate-panel').remove();
        });
    } catch (error) {
        console.error('重複コメント取得エラー:', error);
        toast.error('重複コメントの取得に失敗しました');
    }
}

function getTsItems(tsItems) {
    let html = '';
    let lastCommentId = '';
    tsItems.forEach(tsItem => {
        // マッピング状態に応じたスタイルとテキストを決定
        const mappingStatus = getMappingStatusDisplay(tsItem.mapping_status);

        html += `
                <div class="timestamp text-sm ${tsItem.is_display ? 'text-gray-700 is-display default-display' : 'text-gray-500 pl-4 bg-gray-200'}
                    ${lastCommentId != tsItem.comment_id && lastCommentId != '' ? 'mt-2' : ''}" data-key="${tsItem.id}" data-comment="${tsItem.comment_id}">
                    <a href="${"https://youtu.be/" + encodeURIComponent(tsItem.video_id || '')}?t=${parseInt(tsItem.ts_num) || 0}s"
                        target="_blank" rel="noopener noreferrer" class="text-blue-500 tabular-nums hover:underline">
                        ${tsItem.ts_text || '0:00:00'}
                    </a>
                    <span class="tabular-nums hidden">
                        ${tsItem.ts_text || '0:00:00'}
                    </span>
                    <span class="ml-2">${escapeHTML(tsItem.text || '')}</span>
                    <span class="ml-2 text-xs ${mappingStatus.class}" title="${escapeHTML(mappingStatus.title)}">${escapeHTML(mappingStatus.text)}</span>
                </div>
        `;
        lastCommentId = tsItem.comment_id;
    });
    return html;
}

/**
 * マッピング状態に応じた表示情報を返す
 */
function getMappingStatusDisplay(mappingStatus) {
    if (!mappingStatus) {
        return { class: 'text-gray-400', text: '[未紐付]', title: '未紐付' };
    }

    switch (mappingStatus.status) {
        case 'not_song':
            return { class: 'text-red-500 font-semibold', text: '[楽曲ではない]', title: '楽曲ではない' };
        case 'linked':
            return { class: 'text-green-600', text: '[紐付済]', title: mappingStatus.song_info || '紐付済' };
        case 'auto_linked':
            return { class: 'text-yellow-600', text: '[自動]', title: mappingStatus.song_info || '自動紐付' };
        case 'unlinked':
        default:
            return { class: 'text-gray-400', text: '[未紐付]', title: '未紐付' };
    }
}

// ページネーション関連を追加する