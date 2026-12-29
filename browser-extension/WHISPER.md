# 管理者版の拡張と、曲頭の文字起こしの準備

字幕のない動画で曲名候補を出す機能は、自分のPCで動かす文字起こしサーバー（[whisper.cpp](https://github.com/ggml-org/whisper.cpp)）を使います。録音した音声はPCの外に出ません。文字起こしした歌詞は歌枠履歴er:D に保存されます。機能の説明は [README](https://github.com/takoyakibot/ycs/blob/develop/browser-extension/README.md) の「曲頭の文字起こし」を参照してください。

文字起こしを使わない場合は、「はじめに」と「拡張を入れる」だけで済みます。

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

## はじめに

必要なのは Chrome と、歌枠履歴er:D のアカウントです。[サイト](https://ycs.alpacasandbag.jp/login)にGoogleアカウントでログインし、プロフィール画面で API トークンを発行しておきます。トークンは人に見せないでください。

次のどちらかで、ファイル一式を用意します。

- **ZIP**（Git も Node.js も不要）: [Releases](https://github.com/takoyakibot/ycs/releases) の「管理者版」から `ycs-extension-admin-….zip` をダウンロードして展開する
- **clone**（開発する人向け）: このリポジトリを clone し、`browser-extension` フォルダでビルドする。Git と Node.js が必要。Windows は PowerShell ではなく **Git Bash** で実行する
  ```bash
  npm ci && npm run build
  ```

以下で「**拡張のフォルダ**」と書いたものは、ZIP なら展開してできたフォルダ（`WHISPER.md` があるところ）、clone なら `browser-extension` フォルダです。

## Mac

[Homebrew](https://brew.sh/ja/) を入れたうえで、ターミナルで実行します。

```bash
brew install whisper-cpp ffmpeg
mkdir -p ~/.local/share/whisper-models
curl -fL -C - -o ~/.local/share/whisper-models/ggml-large-v3-turbo.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
```

起動します（`cd` で拡張のフォルダに移ってから）。使う間はターミナルを開いたままにします。止めるのは Ctrl+C です。

```bash
bash scripts/whisper-server.sh
```

## Windows

PowerShell で実行します。

1. ffmpeg を入れる。終わったら PowerShell を開き直す
   ```powershell
   winget install Gyan.FFmpeg
   ```
   clone して使う場合は、`Git.Git` と `OpenJS.NodeJS.LTS` も同じように入れる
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
4. 起動する（`cd` で拡張のフォルダに移ってから）。使う間はウィンドウを開いたままにする。止めるのは Ctrl+C
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\whisper-server.ps1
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

1. ストアから一般版を入れている場合は、`chrome://extensions` でオフにする（両方が動くと画面が重複する）
2. `chrome://extensions` でデベロッパーモードをオンにし、「パッケージ化されていない拡張機能を読み込む」で、拡張のフォルダの中の `dist/admin` を選ぶ。フォルダは後から動かさない
3. 拡張のポップアップで、API トークンを設定する
4. YouTube を再読み込みし、動画の下に音量のグラフが出れば完了。文字起こしも使う場合は、字幕のない動画で「候補」を押し、録音から候補の表示まで進むことを確かめる

自動では更新されません。更新するときは、ZIP なら新しいものを展開して `dist/admin` の中身を入れ替え、clone なら `git pull` のあとビルドし直します。その後 `chrome://extensions` で「更新」を押し、YouTube を再読み込みします。

### 使える動画

曲名候補（字幕・文字起こし）は、どの動画でも出せます。文字起こしの結果は自分だけに見えます。字幕などのデータをサイトに保存する機能は、ほかの人がサイトに登録したチャンネルの動画では使えません（「アクセス権限がありません」と出ます）。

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
WHISPER_MODEL=~/.local/share/whisper-models/ggml-large-v3-turbo-q5_0.bin bash scripts/whisper-server.sh
```
```powershell
$env:WHISPER_MODEL = "C:\whisper-cpp\ggml-large-v3-turbo-q5_0.bin"
powershell -ExecutionPolicy Bypass -File scripts\whisper-server.ps1
```
