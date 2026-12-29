# 曲頭の文字起こし（管理者版）の準備

字幕のない動画で曲名候補を出す機能は、自分のPCで動かす文字起こしサーバー（[whisper.cpp](https://github.com/ggml-org/whisper.cpp)）を使います。録音した音声はPCの外に出ません。機能の説明は [README.md](README.md) の「曲頭の文字起こし」を参照してください。

> **ご注意**
> 推奨環境は目安で、動作や速さ、聞き取りの精度を保証するものではありません。実際に動かして確認したのは Mac（M5・メモリ32GB）だけです。Windows の手順は、公式の配布物とソースコードをもとに書いたもので、**実機では未確認**です。

## 推奨環境（目安）

120秒の録音1回の文字起こしが **30秒以内** に終わることを基準にしています。Chrome の拡張は応答に30秒以上かかる通信を打ち切ることがあり、それより遅いPCでは失敗する可能性があります。

| | 推奨 | 動く見込み | おすすめしない |
|---|---|---|---|
| Mac | M1以降・メモリ16GB以上 | M1以降・メモリ8GB | Intel |
| Windows（64bit） | NVIDIA製GPU（VRAM 4GB以上）・メモリ16GB以上 | — | 上記のGPUなし（CPUだけで処理するため遅い） |

- 空き容量: Mac は約2GB。Windows は GPU版で約4GB、CPU版で約2GB（ほかに ffmpeg など）
- メモリ: サーバーだけで約2GB使う
- 参考（120秒の合成音声1回）: M5 の Mac で約9秒。同じ Mac で GPU を使わず CPU 4スレッドだけにすると約54秒
- 1曲につき最大3回文字起こしする。録音に2分かかるのは、PCの性能に関係なく同じ（1倍の場合）

どの環境でも、Chrome・Git・Node.js と、歌枠履歴er:D の管理者の権限・APIトークンが必要です。先にこのリポジトリを clone してください。

## Mac

[Homebrew](https://brew.sh/ja/) を入れたうえで、ターミナルで実行します。

```bash
brew install whisper-cpp ffmpeg
mkdir -p ~/.local/share/whisper-models
curl -fL -C - -o ~/.local/share/whisper-models/ggml-large-v3-turbo.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
```

起動します（リポジトリのフォルダで）。使う間はターミナルを開いたままにします。止めるのは Ctrl+C です。

```bash
browser-extension/scripts/whisper-server.sh
```

## Windows

PowerShell で実行します。

1. ffmpeg・Git・Node.js を入れる（入っているものは不要）。終わったら PowerShell を開き直す
   ```powershell
   winget install Gyan.FFmpeg
   winget install Git.Git
   winget install OpenJS.NodeJS.LTS
   ```
2. whisper.cpp を `C:\whisper-cpp` に置く。`$zip` は、NVIDIA製GPUがあれば1行目、なければ2行目だけを実行する
   ```powershell
   $zip = "whisper-bin-win-cuda-12.4.0-x64.zip"   # NVIDIA製GPUあり（約740MB）
   $zip = "whisper-bin-x64.zip"                   # なし（約9MB）
   ```
   ```powershell
   mkdir C:\whisper-cpp
   cd C:\whisper-cpp
   curl.exe -fL -o whisper.zip "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/$zip"
   Expand-Archive whisper.zip -DestinationPath .
   ```
   `C:\whisper-cpp\Release\whisper-server.exe` ができていればOK。`whisper.zip` は消してよい
3. モデルを置く（約1.6GB）
   ```powershell
   curl.exe -fL -C - -o C:\whisper-cpp\ggml-large-v3-turbo.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
   ```
4. 起動する（リポジトリのフォルダで）。使う間はウィンドウを開いたままにする。止めるのは Ctrl+C
   ```powershell
   powershell -ExecutionPolicy Bypass -File browser-extension\scripts\whisper-server.ps1
   ```

## モデルの確認（共通）

うまく動かないときは、ダウンロードが途中で切れていないかを確かめます。値が `1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69` なら正常です（大文字・小文字の違いは問題ありません）。

```bash
shasum -a 256 ~/.local/share/whisper-models/ggml-large-v3-turbo.bin   # Mac
```
```powershell
Get-FileHash C:\whisper-cpp\ggml-large-v3-turbo.bin                    # Windows
```

## 拡張を入れる（共通）

1. リポジトリのフォルダでビルドする。Windows は PowerShell ではなく **Git Bash** で実行する
   ```bash
   cd browser-extension && npm ci && npm run build
   ```
2. `chrome://extensions` でデベロッパーモードをオンにし、「パッケージ化されていない拡張機能を読み込む」で `browser-extension/dist/admin` を選ぶ
3. 拡張のポップアップで、サーバーURLとAPIトークンを設定する
4. YouTube を再読み込みし、字幕のない動画で「候補」を押す。録音から候補の表示まで進めば完了

更新するときは、`git pull` のあと1を実行し、`chrome://extensions` で「更新」を押して YouTube を再読み込みします。

## 速さを測る

サーバーを起動した状態で、手元の音声か動画のファイル（`song.mp4` の部分を置き換える）を使って測ります。30秒を大きく下回れば快適に使えます。

```bash
# Mac
ffmpeg -y -stream_loop -1 -i song.mp4 -vn -t 120 test.webm
time curl -s http://127.0.0.1:8178/inference -F file=@test.webm -F response_format=json
```
```powershell
# Windows
ffmpeg -y -stream_loop -1 -i song.mp4 -vn -t 120 test.webm
Measure-Command { curl.exe -s http://127.0.0.1:8178/inference -F file=@test.webm -F response_format=json | Out-Host }
```

## 困ったとき

| 症状 | 対処 |
|---|---|
| 「文字起こしサーバーに接続できません」 | サーバーを起動する（Windows は `whisper-server.ps1`）。起動しているのに途中で出る場合は、処理が遅すぎる可能性があるので速さを測る |
| 遅い | 下の軽いモデルを試す。CPUだけの場合は、起動コマンドの末尾に `-t 8` のようにスレッド数を足すと速くなることがある（Windows の起動スクリプトのみ対応） |
| Windows で GPU が使われない | `nvidia-smi` が動くか確かめ、NVIDIA のドライバーを更新する |
| Windows で DLL がないと出る | [Visual C++ 再頒布可能パッケージ（x64）](https://aka.ms/vs/17/release/vc_redist.x64.exe) を入れる |

**軽いモデル**: [ggml-large-v3-turbo-q5_0.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin)（約550MB）を同じ場所に置き、`WHISPER_MODEL` で指定して起動します。歌の聞き取り精度がどれだけ変わるかは未確認です。

```bash
WHISPER_MODEL=~/.local/share/whisper-models/ggml-large-v3-turbo-q5_0.bin browser-extension/scripts/whisper-server.sh
```
```powershell
$env:WHISPER_MODEL = "C:\whisper-cpp\ggml-large-v3-turbo-q5_0.bin"
powershell -ExecutionPolicy Bypass -File browser-extension\scripts\whisper-server.ps1
```
