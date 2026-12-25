#!/bin/bash
#
# 一般版ブラウザ拡張の申請資料が実装に追いついているかを確かめる（CI の「Extension (general)」job）。
# ルールとして「変更のたびに資料を直す」と決めても抜けが出るため、直していなければ CI を落とす。
#
# 使い方: scripts/check-general.sh [比較元のコミット]
#   比較元を渡すと（PR では merge-base）、その差分について ③④ の資料チェックも行う。
#   ラベルは環境変数 PR_LABELS（改行区切り）で渡す。
#
# チェック内容:
#   ① ビルド済みファイル（content.js / content-general.js / popup-general.*）がソースから作り直したものと一致する
#   ② 点検スクリプト（inspect-general.sh）で NG が出ない
#   ③ general-surface.json（権限・通信先・保存するもの）がビルド結果と一致する。
#      PR でこれが変わったら、store-listing.md かプライバシーポリシーも直す（不要なら extension:no-docs-change ラベル）
#   ④ 一般版のパッケージに入るファイルが変わったら CHANGELOG.general.md も直す（不要なら extension:no-changelog ラベル）

set -u
cd "$(dirname "$0")/.."
EXT_DIR=$(pwd)
ROOT=$(git rev-parse --show-toplevel)
BASE="${1:-}"
PR_LABELS="${PR_LABELS:-}"
NG=0

ng() { echo "::error::$1"; echo "[NG] $1"; NG=1; }
has_label() { printf '%s\n' "$PR_LABELS" | grep -qxF "$1"; }
changed_in_pr() { [ -n "$(git -C "$ROOT" diff --name-only "$BASE" HEAD -- "$@")" ]; }

echo "== ビルド"
if ! BUILD_OUT=$(bash build.sh 2>&1); then
  echo "$BUILD_OUT"
  ng "build.sh が失敗した"
  exit 1
fi

echo "== ① ビルド済みファイルとソースの一致"
ARTIFACTS=(content.js content-general.js popup-general.js popup-general.html)
if git diff --quiet -- "${ARTIFACTS[@]}"; then
  echo "[OK] 一致"
else
  git --no-pager diff --stat -- "${ARTIFACTS[@]}"
  ng "ビルド済みファイルがソースと一致しない。browser-extension/build.sh を実行して生成物もコミットする"
fi

echo "== ② 点検スクリプト"
if INSPECT_OUT=$("$ROOT/.claude/skills/prepare-extension-release/scripts/inspect-general.sh" "$ROOT"); then
  echo "[OK] NG なし"
else
  # [NG] の行と、その直後の字下げされた詳細行だけを出す
  echo "$INSPECT_OUT" | awk '/^\[NG\]/{p=1; print; next} p && /^  /{print; next} {p=0}'
  ng "点検スクリプト（inspect-general.sh）で NG が出た"
fi

echo "== ③ 外から見える面（権限・通信先・保存するもの）"
if node scripts/general-surface.mjs --check; then
  echo "[OK] general-surface.json と一致"
else
  diff -u general-surface.json dist/general-surface.actual.json | tail -n +3
  ng "権限・通信先・保存するものが変わった。store-listing.md とプライバシーポリシーを見直し、node scripts/general-surface.mjs --write で general-surface.json を更新する"
fi

if [ -n "$BASE" ]; then
  if changed_in_pr browser-extension/general-surface.json; then
    if changed_in_pr browser-extension/store-listing.md resources/lang/ja/extensionPrivacyPolicy.md; then
      echo "[OK] general-surface.json の変更に合わせて資料も更新されている"
    elif has_label extension:no-docs-change; then
      echo "[OK] general-surface.json は変わったが、extension:no-docs-change ラベルで資料の更新不要と明示されている"
    else
      ng "general-surface.json が変わったのに store-listing.md もプライバシーポリシーも変わっていない。資料を見直す（直す必要がなければ PR に extension:no-docs-change ラベルを付け、理由を PR 本文に書く）"
    fi
  fi

  echo "== ④ 変更履歴"
  PACKAGE_INPUTS=(
    browser-extension/content-general.js browser-extension/popup-general.js browser-extension/popup-general.html
    browser-extension/page-bridge.js browser-extension/manifest.general.json
    browser-extension/icons/icon16.png browser-extension/icons/icon48.png browser-extension/icons/icon128.png
  )
  if ! changed_in_pr "${PACKAGE_INPUTS[@]}"; then
    echo "[OK] 一般版のパッケージは変わっていない"
  elif changed_in_pr browser-extension/CHANGELOG.general.md; then
    echo "[OK] CHANGELOG.general.md が更新されている"
  elif has_label extension:no-changelog; then
    echo "[OK] extension:no-changelog ラベルで変更履歴不要と明示されている"
  else
    git -C "$ROOT" diff --stat "$BASE" HEAD -- "${PACKAGE_INPUTS[@]}"
    ng "一般版のパッケージが変わったのに CHANGELOG.general.md が更新されていない（利用者から見て変化がなければ PR に extension:no-changelog ラベルを付ける）"
  fi
fi

echo
if [ $NG -eq 0 ]; then echo "結果: OK"; else echo "結果: NG あり"; fi
exit $NG
