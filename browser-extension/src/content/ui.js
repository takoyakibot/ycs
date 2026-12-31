import state from './state.js';
import { IS_GENERAL_EDITION } from './edition.js';
import { toggleListScanPanel } from './list-scan.js';
import { toggleChatSearchPanel } from './chat-search.js';
import { toggleSubtitlePanel } from './subtitle-panel.js';
import { toggleHighlightPanel } from './highlight.js';
import { isListScanPanelVisible } from './list-scan.js';
import { isChatSearchPanelVisible } from './chat-search.js';
import { isSubtitlePanelVisible } from './subtitle-panel.js';
import { isHighlightPanelVisible } from './highlight.js';
import { closeLyricsPastePopup, closeSongCandidatePopup } from './song-candidates.js';
import { updateVideoDuration } from './utils.js';
import { resizeCanvas } from './volume-graph.js';

export function createEmbeddedTriggerButton() {
  if (state.embeddedTriggerButton) return;

  // ボタンコンテナを作成
  const buttonContainer = document.createElement('div');
  buttonContainer.id = 'ycs-button-container';
  buttonContainer.innerHTML = `
    <style>
      #ycs-button-container {
        position: fixed;
        bottom: 80px;
        right: 16px;
        z-index: 9999;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #ycs-button-container.hidden {
        display: none !important;
      }
      .ycs-btn {
        width: 40px;
        height: 40px;
        border-radius: 50%;
        border: none;
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        color: white;
        font-size: 12px;
        font-weight: bold;
        cursor: pointer;
        box-shadow: 0 2px 10px rgba(0,0,0,0.3);
        transition: all 0.2s;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .ycs-btn:hover {
        transform: scale(1.1);
        box-shadow: 0 4px 16px rgba(0,0,0,0.4);
      }
      .ycs-btn.active {
        background: linear-gradient(135deg, #4caf50 0%, #2e7d32 100%);
      }
    </style>
    <button class="ycs-btn" id="ycs-trigger-btn" title="タイムスタンプ検出グラフを表示/非表示">YCS</button>
    ${!IS_GENERAL_EDITION ? `
    <style>
      /* 一般版と同時に読み込んでも見分けられるようにする。一般版も同じ id と .ycs-btn を使い、
         互いの <style> が効き合うため、管理者版だけのクラスで指定する */
      #ycs-button-container.ycs-admin .ycs-btn:not(.active) {
        background: linear-gradient(135deg, #f57c00 0%, #e65100 100%);
      }
      #ycs-button-container.ycs-admin #ycs-trigger-btn {
        flex-direction: column;
        line-height: 1.1;
      }
      #ycs-button-container.ycs-admin .ycs-edition-label {
        font-size: 9px;
      }
      /* 一般版のボタンがあるときは、重ならないよう左にずらす */
      body:has(> #ycs-button-container:not(.ycs-admin)) > #ycs-button-container.ycs-admin {
        right: 64px;
      }
      #ycs-list-btn {
        font-size: 16px;
      }
      #ycs-chat-btn {
        font-size: 14px;
      }
      #ycs-subtitle-btn {
        font-size: 14px;
      }
      #ycs-highlight-btn {
        font-size: 14px;
      }
    </style>
    <button class="ycs-btn" id="ycs-list-btn" title="リストスキャンパネルを開く">☰</button>
    <button class="ycs-btn" id="ycs-chat-btn" title="チャット検索パネルを開く">💬</button>
    <button class="ycs-btn" id="ycs-subtitle-btn" title="字幕取得パネルを開く">📝</button>
    <button class="ycs-btn" id="ycs-highlight-btn" title="ハイライト検出パネルを開く">✨</button>
    ` : ''}
  `;

  document.body.appendChild(buttonContainer);
  state.embeddedTriggerButton = buttonContainer;

  // マウスで押した後にフォーカスが残ると、マーカー操作のEnterやNがボタンに奪われるため外す
  // （キーボードで押したとき（detail が 0）は、Tab移動の位置を失わないよう残す）
  buttonContainer.addEventListener('click', (e) => {
    if (e.detail > 0) e.target.closest('button')?.blur();
  });

  // YCSボタンのイベント
  buttonContainer.querySelector('#ycs-trigger-btn').addEventListener('click', () => {
    toggleEmbeddedUI();
  });

  if (!IS_GENERAL_EDITION) {
    buttonContainer.classList.add('ycs-admin');
    const triggerBtn = buttonContainer.querySelector('#ycs-trigger-btn');
    triggerBtn.title += '（管理者版）';
    triggerBtn.insertAdjacentHTML('beforeend', '<span class="ycs-edition-label">管理</span>');

    // リストボタンのイベント
    buttonContainer.querySelector('#ycs-list-btn')?.addEventListener('click', () => {
      toggleListScanPanel();
    });

    // チャット検索ボタンのイベント
    buttonContainer.querySelector('#ycs-chat-btn')?.addEventListener('click', () => {
      toggleChatSearchPanel();
    });

    // 字幕取得ボタンのイベント
    buttonContainer.querySelector('#ycs-subtitle-btn')?.addEventListener('click', () => {
      toggleSubtitlePanel();
    });

    // ハイライト検出ボタンのイベント
    buttonContainer.querySelector('#ycs-highlight-btn')?.addEventListener('click', () => {
      toggleHighlightPanel();
    });
  }

  updateTriggerButtonState();
}

export function toggleEmbeddedUI() {
  if (state.volumeGraphContainer) {
    const isVisible = state.volumeGraphContainer.classList.contains('visible');
    if (isVisible) {
      hideVolumeGraphPanel();
    } else {
      state.volumeGraphContainer.classList.add('visible');
      state.isGraphVisible = true;
      updateVideoDuration();
      resizeCanvas();
    }
    updateTriggerButtonState();
  }
}

export function updateTriggerButtonState() {
  if (!state.embeddedTriggerButton) return;

  const ycsBtn = state.embeddedTriggerButton.querySelector('#ycs-trigger-btn');
  if (ycsBtn) {
    if (state.isGraphVisible) {
      ycsBtn.classList.add('active');
    } else {
      ycsBtn.classList.remove('active');
    }
  }

  if (!IS_GENERAL_EDITION) {
    const listBtn = state.embeddedTriggerButton.querySelector('#ycs-list-btn');
    if (listBtn) {
      if (isListScanPanelVisible()) {
        listBtn.classList.add('active');
      } else {
        listBtn.classList.remove('active');
      }
    }

    const chatBtn = state.embeddedTriggerButton.querySelector('#ycs-chat-btn');
    if (chatBtn) {
      chatBtn.classList.toggle('active', isChatSearchPanelVisible());
    }

    const subtitleBtn = state.embeddedTriggerButton.querySelector('#ycs-subtitle-btn');
    if (subtitleBtn) {
      subtitleBtn.classList.toggle('active', isSubtitlePanelVisible());
    }

    const highlightBtn = state.embeddedTriggerButton.querySelector('#ycs-highlight-btn');
    if (highlightBtn) {
      highlightBtn.classList.toggle('active', isHighlightPanelVisible());
    }
  }
}

export function showEmbeddedUI() {
  state.embeddedUIVisible = true;
  if (state.embeddedTriggerButton) {
    state.embeddedTriggerButton.classList.remove('hidden');
  }
}

// ペースト変換ポップアップのリスナー残留を防ぐため、非表示化は必ずここを経由すること
export function hideVolumeGraphPanel() {
  closeLyricsPastePopup();
  closeSongCandidatePopup();
  if (state.volumeGraphContainer) {
    state.volumeGraphContainer.classList.remove('visible');
  }
  state.isGraphVisible = false;
}

export function hideEmbeddedUI() {
  state.embeddedUIVisible = false;
  if (state.embeddedTriggerButton) {
    state.embeddedTriggerButton.classList.add('hidden');
  }
  // グラフも非表示
  hideVolumeGraphPanel();
}
