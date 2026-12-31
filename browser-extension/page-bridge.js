/**
 * ページコンテキストで実行されるブリッジスクリプト
 * content scriptからはYouTubeページのJS変数にアクセスできないため、
 * このスクリプトをページに注入して字幕データを取得する。
 * web_accessible_resourcesとして登録し、<script src>で読み込むことでCSPを回避する。
 */
(function () {
  // timedtextレスポンスのキャッシュ（fetch/XHRインターセプトで収集）
  const timedTextCache = {};

  function cacheTimedText(url, text) {
    if (!text || text.trim().length === 0) return;
    try {
      const urlObj = new URL(url, location.origin);
      const lang = urlObj.searchParams.get('lang') || 'unknown';
      const videoId = urlObj.searchParams.get('v') || 'unknown';
      const key = videoId + ':' + lang;
      if (!timedTextCache[key]) {
        timedTextCache[key] = { entries: [], lastUpdated: 0 };
      }
      // 同一URLのレスポンスは更新、異なるURLは追加
      const existing = timedTextCache[key].entries.findIndex(e => e.url === url);
      const entry = { text, url, timestamp: Date.now() };
      if (existing >= 0) {
        timedTextCache[key].entries[existing] = entry;
      } else {
        timedTextCache[key].entries.push(entry);
      }
      timedTextCache[key].lastUpdated = Date.now();
    } catch (e) { /* ignore */ }
  }

  /**
   * fetchをインターセプトしてtimedtextレスポンスをキャッシュする。
   */
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await originalFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      if (url.includes('timedtext')) {
        const clone = response.clone();
        const text = await clone.text();
        cacheTimedText(url, text);
      }
    } catch (e) { /* ignore */ }
    return response;
  };

  /**
   * XMLHttpRequestもインターセプト（プレイヤーがXHRを使う場合）
   */
  const originalXHROpen = XMLHttpRequest.prototype.open;
  const originalXHRSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._ycsUrl = url;
    return originalXHROpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (this._ycsUrl && String(this._ycsUrl).includes('timedtext')) {
      this.addEventListener('load', function () {
        try { cacheTimedText(this._ycsUrl, this.responseText); } catch (e) { /* ignore */ }
      });
    }
    return originalXHRSend.apply(this, args);
  };

  /**
   * 最新のプレイヤーレスポンスを取得する。
   */
  function getPlayerResponse() {
    const player = document.querySelector('#movie_player');
    const fresh = player?.getPlayerResponse?.();
    if (fresh?.captions) return fresh;
    return window.ytInitialPlayerResponse;
  }

  /**
   * timedtextのJSON3レスポンスをセグメントに変換
   */
  function parseJson3(text) {
    const data = JSON.parse(text);
    const segments = [];
    for (const ev of (data.events || [])) {
      if (!ev.segs) continue;
      const t = ev.segs.map(s => s.utf8 || '').join('');
      if (!t.trim()) continue;
      segments.push({
        start: (ev.tStartMs || 0) / 1000,
        duration: (ev.dDurationMs || 0) / 1000,
        text: t,
      });
    }
    return segments;
  }

  /**
   * timedtextのXMLレスポンスをセグメントに変換
   */
  function parseXml(text) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'text/xml');
    const textEls = doc.querySelectorAll('text');
    const segments = [];
    for (const el of textEls) {
      const content = el.textContent || '';
      if (!content.trim()) continue;
      segments.push({
        start: parseFloat(el.getAttribute('start') || '0'),
        duration: parseFloat(el.getAttribute('dur') || '0'),
        text: content,
      });
    }
    return segments;
  }

  /**
   * 複数チャンクのセグメントを結合し、重複を除去する
   */
  function mergeSegments(entriesArray) {
    const allSegments = [];
    for (const entry of entriesArray) {
      try {
        const segments = entry.text.trim().startsWith('{')
          ? parseJson3(entry.text) : parseXml(entry.text);
        allSegments.push(...segments);
      } catch (e) { /* skip */ }
    }
    // startでソートし、重複除去（0.1秒以内は同一とみなす）
    allSegments.sort((a, b) => a.start - b.start);
    const unique = [];
    for (const seg of allSegments) {
      if (unique.length === 0 || Math.abs(seg.start - unique[unique.length - 1].start) > 0.1) {
        unique.push(seg);
      }
    }
    return unique;
  }

  // 進行中の字幕取得Promiseを保持（並行呼び出し防止）
  const pendingTimedTextRequests = {};

  /**
   * キャッシュまたはCCボタン経由でtimedtextを取得
   * 同一videoId:langで既に取得中の場合は同じPromiseを返す
   */
  function getTimedTextViaPlayer(videoId, lang) {
    const requestKey = videoId + ':' + lang;

    // 既に取得中なら同じPromiseを返す（CCボタンの多重トグルを防止）
    if (pendingTimedTextRequests[requestKey]) {
      return pendingTimedTextRequests[requestKey];
    }

    const promise = new Promise((resolve, reject) => {
      // キャッシュを確認（言語完全一致→前方一致→任意の言語）
      function findCache() {
        const exact = timedTextCache[videoId + ':' + lang];
        if (exact && (Date.now() - exact.lastUpdated) < 300000) return exact;
        for (const key of Object.keys(timedTextCache)) {
          if (key.startsWith(videoId + ':') && (Date.now() - timedTextCache[key].lastUpdated) < 300000) {
            return timedTextCache[key];
          }
        }
        return null;
      }

      // キャッシュヒット時は全エントリを結合して返す
      const cached = findCache();
      if (cached && cached.entries.length > 0) {
        try {
          const segments = mergeSegments(cached.entries);
          if (segments.length > 0) {
            resolve(segments);
            return;
          }
        } catch (e) { /* パース失敗は無視、CCボタン経由で再取得 */ }
      }

      // CCボタンをクリックして字幕を有効にし、インターセプトを待つ
      const ccButton = document.querySelector('.ytp-subtitles-button');
      if (!ccButton) {
        reject(new Error('字幕ボタンが見つかりません'));
        return;
      }

      const wasOn = ccButton.getAttribute('aria-pressed') === 'true';

      // CCクリック前に該当videoIdのキャッシュを全てクリア
      // lang=unknownなどの別言語キーが残ると古いチャンクが混入するため、
      // videoIdに紐づく全キーを削除してクリーンな状態からチャンク蓄積を開始する
      for (const key of Object.keys(timedTextCache)) {
        if (key.startsWith(videoId + ':')) delete timedTextCache[key];
      }

      let resolved = false;
      let lastEntryCount = 0;
      let stableStartTime = 0;
      // YouTubeのチャンク分割間隔は通常1秒未満のため、2秒の無通信で全チャンク到着と判定
      const STABLE_WAIT_MS = 2000;
      // 長時間動画ではチャンク数が多くなるため、タイムアウトを15秒に設定
      const TIMEOUT_MS = 15000;

      const checkInterval = setInterval(() => {
        const entry = findCache();
        if (!entry || entry.entries.length === 0) return;

        const currentCount = entry.entries.length;
        if (currentCount > lastEntryCount) {
          // 新しいチャンクが到着した → 安定タイマーをリセット
          lastEntryCount = currentCount;
          stableStartTime = Date.now();
        } else if (stableStartTime > 0 && (Date.now() - stableStartTime) >= STABLE_WAIT_MS) {
          // 安定期間経過 → 全チャンクを結合してresolve
          clearInterval(checkInterval);
          clearTimeout(timeoutId);
          if (resolved) return;
          resolved = true;

          if (!wasOn) {
            try { ccButton.click(); } catch (e) { /* ignore */ }
          }

          try {
            const segments = mergeSegments(entry.entries);
            resolve(segments);
          } catch (e) {
            if (!wasOn) {
              try { ccButton.click(); } catch (_) { /* ignore */ }
            }
            reject(new Error('字幕データのパースに失敗: ' + e.message));
          }
        }
      }, 100);

      const timeoutId = setTimeout(() => {
        clearInterval(checkInterval);
        if (resolved) return;
        resolved = true;

        if (!wasOn) {
          try { ccButton.click(); } catch (e) { /* ignore */ }
        }

        // タイムアウト時にキャッシュにあれば使う
        const lastResort = findCache();
        if (lastResort && lastResort.entries.length > 0) {
          try {
            const segments = mergeSegments(lastResort.entries);
            if (segments.length > 0) {
              resolve(segments);
              return;
            }
          } catch (e) { /* ignore */ }
        }

        reject(new Error('プレイヤー経由の字幕取得がタイムアウトしました（CCボタンクリック後にtimedtextリクエストを検出できませんでした）'));
      }, TIMEOUT_MS);

      // CCが既にONならOFF→ONでリロードを強制
      if (wasOn) {
        ccButton.click(); // OFF
        setTimeout(() => { ccButton.click(); }, 300); // ON
      } else {
        ccButton.click(); // ON
      }
    }).finally(() => {
      delete pendingTimedTextRequests[requestKey];
    });

    pendingTimedTextRequests[requestKey] = promise;
    return promise;
  }

  function resetChatContinuationOffset(token) {
    try {
      const base64 = token.replace(/-/g, '+').replace(/_/g, '/');
      const pad = (4 - base64.length % 4) % 4;
      const raw = atob(base64 + '='.repeat(pad));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);

      function readVarint(buf, pos) {
        let val = 0, shift = 0;
        while (pos < buf.length) {
          const b = buf[pos++];
          val |= (b & 0x7f) << shift;
          if ((b & 0x80) === 0) break;
          shift += 7;
        }
        return [val, pos];
      }

      function writeVarint(val) {
        const out = [];
        do {
          let b = val & 0x7f;
          val >>>= 7;
          if (val > 0) b |= 0x80;
          out.push(b);
        } while (val > 0);
        return out;
      }

      // protobufをフィールドツリーにパース
      function parseProto(buf, start, end) {
        const fields = [];
        let pos = start;
        while (pos < end) {
          const [tag, nextPos] = readVarint(buf, pos);
          if (nextPos > end) break;
          const fieldNum = tag >>> 3;
          const wireType = tag & 0x7;
          if (wireType === 0) {
            const [val, afterVarint] = readVarint(buf, nextPos);
            fields.push({ fieldNum, wireType, value: val });
            pos = afterVarint;
          } else if (wireType === 2) {
            const [len, dataStart] = readVarint(buf, nextPos);
            const data = buf.slice(dataStart, dataStart + len);
            fields.push({ fieldNum, wireType, data });
            pos = dataStart + len;
          } else if (wireType === 5) {
            const data = buf.slice(nextPos, nextPos + 4);
            fields.push({ fieldNum, wireType, data });
            pos = nextPos + 4;
          } else if (wireType === 1) {
            const data = buf.slice(nextPos, nextPos + 8);
            fields.push({ fieldNum, wireType, data });
            pos = nextPos + 8;
          } else {
            break;
          }
        }
        return fields;
      }

      // フィールドツリーをバイナリにシリアライズ
      function serializeProto(fields) {
        const out = [];
        for (const f of fields) {
          const tag = (f.fieldNum << 3) | f.wireType;
          out.push(...writeVarint(tag));
          if (f.wireType === 0) {
            out.push(...writeVarint(f.value));
          } else if (f.wireType === 2) {
            out.push(...writeVarint(f.data.length));
            out.push(...f.data);
          } else if (f.wireType === 1 || f.wireType === 5) {
            out.push(...f.data);
          }
        }
        return new Uint8Array(out);
      }

      // 再帰的にオフセット（大きなvarint値）を0にリセット
      function zeroOffsets(fields) {
        for (const f of fields) {
          if (f.wireType === 0 && f.value >= 1000000) {
            f.value = 0;
          } else if (f.wireType === 2) {
            try {
              const sub = parseProto(f.data, 0, f.data.length);
              if (sub.length > 0) {
                zeroOffsets(sub);
                f.data = serializeProto(sub);
              }
            } catch (e) {
              // バイナリ/文字列フィールドはパース失敗するので無視
            }
          }
        }
      }

      const fields = parseProto(bytes, 0, bytes.length);
      zeroOffsets(fields);
      const result = serializeProto(fields);

      let binary = '';
      for (let i = 0; i < result.length; i++) binary += String.fromCharCode(result[i]);
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch (e) {
      console.warn('[YCS] continuationオフセットリセット失敗、元のトークンを使用:', e);
      return token;
    }
  }

  /**
   * watch next レスポンス（ytInitialData と同じ形）からチャットリプレイのcontinuationを取り出す
   */
  function extractChatContinuation(watchData) {
    const liveChatRenderer = watchData
      ?.contents?.twoColumnWatchNextResults?.conversationBar?.liveChatRenderer;
    if (!liveChatRenderer) return null;

    // reloadContinuationDataから取得
    let continuation = liveChatRenderer?.continuations?.[0]?.reloadContinuationData?.continuation || null;
    if (!continuation) {
      // subMenuItemsから探す（リプレイの場合）
      const subMenu = liveChatRenderer?.header?.liveChatHeaderRenderer?.viewSelector?.sortFilterSubMenuRenderer?.subMenuItems;
      for (const item of subMenu || []) {
        if (item?.continuation?.reloadContinuationData?.continuation) {
          continuation = item.continuation.reloadContinuationData.continuation;
          break;
        }
      }
    }
    // オフセットを先頭にリセット
    return continuation ? resetChatContinuationOffset(continuation) : null;
  }

  /**
   * 指定動画のチャットリプレイcontinuationを取得する。
   * window.ytInitialData は最初のページ読み込み時にしか設定されず、SPA遷移後も前の動画のまま残る。
   * そのまま使うと別の動画のチャットを取得してしまうため、対象動画のデータであることを確かめ、
   * 一致しなければ InnerTube の next API で対象動画のデータを取り直す。
   */
  async function getChatContinuationForVideo(videoId) {
    const initialData = window.ytInitialData;
    const initialVideoId = initialData?.currentVideoEndpoint?.watchEndpoint?.videoId;
    if (!videoId || initialVideoId === videoId) {
      return extractChatContinuation(initialData);
    }

    const cfg = window.ytcfg;
    const clientVersion = cfg?.get?.('INNERTUBE_CLIENT_VERSION') || '2.20260325.00.00';
    const apiKey = cfg?.get?.('INNERTUBE_API_KEY') || '';
    const url = 'https://www.youtube.com/youtubei/v1/next'
      + (apiKey ? '?key=' + apiKey + '&prettyPrint=false' : '?prettyPrint=false');
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: clientVersion,
            hl: document.documentElement.lang || 'ja',
          },
        },
        videoId: videoId,
      }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const responseVideoId = data?.currentVideoEndpoint?.watchEndpoint?.videoId;
    if (responseVideoId && responseVideoId !== videoId) {
      throw new Error('next APIが別の動画のデータを返しました: ' + responseVideoId);
    }
    return extractChatContinuation(data);
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;

    // チャットリプレイのcontinuationトークンを取得
    if (event.data?.type === 'YCS_GET_CHAT_CONTINUATION') {
      const videoId = event.data.videoId;
      getChatContinuationForVideo(videoId)
        .then(continuation => {
          window.postMessage({ type: 'YCS_CHAT_CONTINUATION_RESPONSE', videoId, continuation }, '*');
        })
        .catch(e => {
          console.error('[YCS] チャットcontinuation取得エラー:', e);
          window.postMessage({ type: 'YCS_CHAT_CONTINUATION_RESPONSE', videoId, continuation: null }, '*');
        });
    }

    // 字幕トラック一覧の取得
    if (event.data?.type === 'YCS_GET_CAPTION_TRACKS') {
      const playerResponse = getPlayerResponse();
      const captionTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];

      window.postMessage({
        type: 'YCS_CAPTION_TRACKS_RESPONSE',
        tracks: captionTracks.map(track => ({
          languageCode: track.languageCode || '',
          name: track.name?.simpleText || '',
          kind: track.kind || '',
          baseUrl: track.baseUrl || '',
          isTranslatable: track.isTranslatable || false,
        })),
        playabilityStatus: playerResponse?.playabilityStatus?.status || '',
      }, '*');
    }

    // プレイヤー経由で字幕を取得
    if (event.data?.type === 'YCS_FETCH_TIMEDTEXT') {
      const videoId = event.data.videoId;
      const lang = event.data.lang || 'ja';

      if (!videoId) {
        window.postMessage({ type: 'YCS_TIMEDTEXT_RESPONSE', videoId, lang, error: 'videoIdが指定されていません' }, '*');
        return;
      }

      getTimedTextViaPlayer(videoId, lang)
        .then(segments => {
          window.postMessage({ type: 'YCS_TIMEDTEXT_RESPONSE', videoId, lang, segments }, '*');
        })
        .catch(err => {
          window.postMessage({ type: 'YCS_TIMEDTEXT_RESPONSE', videoId, lang, error: err.message }, '*');
        });
    }

    // get_transcript APIで字幕テキストを取得（レガシーフォールバック）
    if (event.data?.type === 'YCS_GET_TRANSCRIPT') {
      try {
        const panels = window.ytInitialData?.engagementPanels || [];
        let transcriptParams = null;

        for (const panel of panels) {
          const panelId = panel?.engagementPanelSectionListRenderer?.panelIdentifier;
          if (panelId === 'engagement-panel-searchable-transcript') {
            const content = panel?.engagementPanelSectionListRenderer?.content;
            const continuation = content?.continuationItemRenderer?.continuationEndpoint
              ?.getTranscriptEndpoint?.params;
            if (continuation) {
              transcriptParams = continuation;
            }
            break;
          }
        }

        if (!transcriptParams) {
          window.postMessage({ type: 'YCS_TRANSCRIPT_RESPONSE', error: 'この動画にはトランスクリプトがありません' }, '*');
          return;
        }

        const cfg = window.ytcfg;
        const clientVersion = cfg?.get?.('INNERTUBE_CLIENT_VERSION') || '2.20260325.00.00';
        const apiKey = cfg?.get?.('INNERTUBE_API_KEY') || '';
        const url = 'https://www.youtube.com/youtubei/v1/get_transcript'
          + (apiKey ? '?key=' + apiKey + '&prettyPrint=false' : '?prettyPrint=false');

        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'WEB',
                clientVersion: clientVersion,
                hl: document.documentElement.lang || 'ja',
              },
            },
            params: transcriptParams,
          }),
        })
          .then(res => {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
          })
          .then(data => {
            const segments = [];
            const actions = data?.actions || [];
            for (const action of actions) {
              const panelContent = action?.updateEngagementPanelAction?.content
                ?.transcriptRenderer?.content?.transcriptSearchPanelRenderer;
              const segmentList = panelContent?.body?.transcriptSegmentListRenderer?.initialSegments
                || [];

              for (const item of segmentList) {
                const seg = item?.transcriptSegmentRenderer;
                if (!seg) continue;
                const startMs = parseInt(seg.startMs || '0', 10);
                const endMs = parseInt(seg.endMs || '0', 10);
                const text = seg.snippet?.runs?.map(r => r.text).join('') || '';
                segments.push({
                  start: startMs / 1000,
                  duration: (endMs - startMs) / 1000,
                  text: text,
                });
              }
            }

            window.postMessage({ type: 'YCS_TRANSCRIPT_RESPONSE', segments }, '*');
          })
          .catch(err => {
            window.postMessage({ type: 'YCS_TRANSCRIPT_RESPONSE', error: err.message }, '*');
          });
      } catch (err) {
        window.postMessage({ type: 'YCS_TRANSCRIPT_RESPONSE', error: err.message }, '*');
      }
    }
  });
})();
