# 文字起こし用の whisper.cpp サーバーを起動する（Windows用）。Ctrl+C で停止。
# このPCの中（127.0.0.1）からの接続だけを受け付ける。準備は WHISPER.md を参照。
#
# 使い方: powershell -ExecutionPolicy Bypass -File scripts\whisper-server.ps1 [whisper-server に足す引数]
#
# 置き場所は WHISPER_HOME、モデルは WHISPER_MODEL で変更できる
# （whisper.cpp が日本語を含むパスを扱えないことがあるため、既定はユーザーフォルダの外に置く）
# Windows PowerShell 5.1 が文字化けしないよう、このファイルは BOM 付き UTF-8 で保存すること
# ポートは manifest.json の host_permissions・background.js の WHISPER_SERVER_URL と揃えること

$ErrorActionPreference = 'Stop'

$whisperHome = if ($env:WHISPER_HOME) { $env:WHISPER_HOME } else { 'C:\whisper-cpp' }
$model = if ($env:WHISPER_MODEL) { $env:WHISPER_MODEL } else { Join-Path $whisperHome 'ggml-large-v3-turbo.bin' }
$server = Join-Path (Join-Path $whisperHome 'Release') 'whisper-server.exe'

$problem = if (-not (Test-Path -LiteralPath $server)) { "whisper-server.exe がありません: $server" }
elseif (-not (Test-Path -LiteralPath $model)) { "モデルがありません: $model" }
elseif (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { 'ffmpeg がありません（入れた直後なら PowerShell を開き直してください）' }
if ($problem) {
    Write-Host $problem -ForegroundColor Red
    Write-Host '準備の手順は browser-extension\WHISPER.md を参照してください'
    exit 1
}

$tmp = Join-Path $whisperHome 'tmp'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
# Windows版の whisper-server はフォルダ名との区切りを正しく付けないため、末尾に付けて渡す
$tmp += [IO.Path]::DirectorySeparatorChar

& $server -m $model --host 127.0.0.1 --port 8178 -l ja --convert --tmp-dir $tmp @args
exit $LASTEXITCODE
