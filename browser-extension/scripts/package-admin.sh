#!/bin/bash
#
# 管理者版の拡張と、文字起こしサーバーの起動スクリプト・案内を1つのZIPにする。
# Node.js や Git のない人が、展開するだけで使えるようにするためのもの（配布は GitHub Releases）。
#
# 使い方: scripts/package-admin.sh [出力先のZIP]   （先に npm run build を実行しておく）

set -eu
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./manifest.json').version")
NAME="ycs-extension-admin-${VERSION}"
OUT="${1:-$PWD/dist/${NAME}.zip}"
[ -f dist/admin/manifest.json ] || { echo "dist/admin がありません。先に npm run build を実行してください" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/$NAME/dist" "$WORK/$NAME/scripts"
# WHISPER.md のコマンドが、リポジトリでも展開したフォルダでも同じになるよう、置き場所を揃える
cp -r dist/admin "$WORK/$NAME/dist/admin"
cp scripts/whisper-server.sh scripts/whisper-server.ps1 "$WORK/$NAME/scripts/"
cp WHISPER.md "$WORK/$NAME/"

rm -f "$OUT"
(cd "$WORK" && zip -rqX - "$NAME" -x '*.DS_Store') > "$OUT"
echo "$OUT"
