/**
 * YouTube Live チャットの特定発言の非表示 - Content Script（管理者版のみ）
 *
 * 「〇〇さんはランキングで…」を含むチャット項目を非表示にする。
 * live_chat / live_chat_replay の iframe 内で動作する。
 *
 * 項目そのものは消さず、印（属性）を付けて CSS で隠す。
 * 設定を OFF にしたときは <html> のクラスを外すだけで元に戻る。
 */

(function() {
  'use strict';

  const STORAGE_KEY_HIDE_RANKING_CHAT = 'hideRankingChat';
  const HIDDEN_PHRASES = ['さんはランキングで'];

  const ENABLED_CLASS = 'ycs-hide-ranking-chat';
  const MARK_ATTR = 'data-ycs-ranking-chat';
  // チャット一覧（とティッカー）の1項目
  const ITEM_SELECTOR = '#items > *';

  function injectStyles() {
    if (document.getElementById('ycs-chat-filter-style')) return;
    const style = document.createElement('style');
    style.id = 'ycs-chat-filter-style';
    style.textContent = `html.${ENABLED_CLASS} [${MARK_ATTR}] { display: none !important; }`;
    (document.head || document.documentElement).appendChild(style);
  }

  function setEnabled(enabled) {
    document.documentElement.classList.toggle(ENABLED_CLASS, enabled);
  }

  /**
   * 項目の本文を見て印を付け外しする（項目が使い回されて本文が変わる場合にも備える）
   */
  function evaluateItem(item) {
    const text = item.textContent || '';
    const matched = HIDDEN_PHRASES.some(phrase => text.includes(phrase));
    if (matched) {
      item.setAttribute(MARK_ATTR, '');
    } else if (item.hasAttribute(MARK_ATTR)) {
      item.removeAttribute(MARK_ATTR);
    }
  }

  /**
   * ノードを含む項目を評価する。
   * scanDescendants が true なら、項目の外のノード（一覧ごと差し込まれた場合など）の配下にある項目も見る
   */
  function evaluateNode(node, scanDescendants) {
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element) return;

    const item = element.closest(ITEM_SELECTOR);
    if (item) {
      evaluateItem(item);
    } else if (scanDescendants) {
      element.querySelectorAll(ITEM_SELECTOR).forEach(evaluateItem);
    }
  }

  function startObserver() {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        // 項目内の本文が書き換わった場合
        evaluateNode(mutation.target, false);
        // 新しく追加された項目
        mutation.addedNodes.forEach(node => evaluateNode(node, true));
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    // 読み込み時点で既に表示されている項目
    document.querySelectorAll(ITEM_SELECTOR).forEach(evaluateItem);
  }

  async function init() {
    injectStyles();

    const result = await chrome.storage.local.get([STORAGE_KEY_HIDE_RANKING_CHAT]);
    setEnabled(result[STORAGE_KEY_HIDE_RANKING_CHAT] !== false); // デフォルトはtrue

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes[STORAGE_KEY_HIDE_RANKING_CHAT]) return;
      setEnabled(changes[STORAGE_KEY_HIDE_RANKING_CHAT].newValue !== false);
    });

    startObserver();
  }

  init();
})();
