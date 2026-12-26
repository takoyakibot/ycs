#!/bin/bash
#
# 文字起こし（試験）用の whisper.cpp サーバーを起動する。Ctrl+C で停止。
# このPCの中（127.0.0.1）からの接続だけを受け付ける。
#
# 準備: brew install whisper-cpp ffmpeg
#       モデルは ~/.local/share/whisper-models/ に置く（WHISPER_MODEL で変更可）
# ポートは manifest.json の host_permissions・background.js の WHISPER_SERVER_URL と揃えること

set -eu
MODEL="${WHISPER_MODEL:-$HOME/.local/share/whisper-models/ggml-large-v3-turbo.bin}"

for cmd in whisper-server ffmpeg; do
  command -v "$cmd" >/dev/null || { echo "$cmd がありません: brew install whisper-cpp ffmpeg" >&2; exit 1; }
done
if [ ! -f "$MODEL" ]; then
  echo "モデルがありません: $MODEL" >&2
  echo "https://huggingface.co/ggerganov/whisper.cpp から ggml-large-v3-turbo.bin を取得してください" >&2
  exit 1
fi

exec whisper-server -m "$MODEL" --host 127.0.0.1 --port 8178 -l ja --convert --tmp-dir "${TMPDIR:-/tmp}"
