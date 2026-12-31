<x-app-layout>
    <x-slot name="ogp">
        <meta property="og:title" content="ブラウザ拡張「歌枠タイムスタンプ検出」 - {{ config('app.name') }}">
        <meta property="og:description" content="歌枠アーカイブの曲目タイムスタンプ作成を支援するChrome拡張機能。音量とチャットの拍手から曲の開始位置を検出します。">
        <meta property="og:image" content="{{ asset('images/ogp-default.png') }}">
        <meta property="og:url" content="{{ route('extension.intro') }}">
    </x-slot>

    @php
        $features = [
            [
                'title' => '音量スキャンと波形グラフ',
                'body' => '動画全体を再生しながら音量を解析し、プレーヤーの下に波形グラフを表示します。歌っている区間がひと目でわかり、グラフをクリックするとその位置へ移動できます。解析結果は動画ごとにブラウザ内へ保存されるので、次に開いたときはすぐにグラフが表示されます。再生リスト内の動画を順番にスキャンすることもできます。',
            ],
            [
                'title' => '楽曲開始の自動検出',
                'body' => '音量の変化と、チャットリプレイの拍手（8888 や 👏 など）の集中から、楽曲が始まった位置を推定し、タイムスタンプ候補としてまとめて追加します。拍手として数える文字列は、チャンネルごとに追加できます。',
            ],
            [
                'title' => 'タイムスタンプエディタ',
                'body' => 'マーカーの追加・移動・削除、元に戻す／やり直しに対応しています。再生中に N キーを押すと、その位置にマーカーを追加できます。完成したタイムスタンプはテキストとしてコピーでき、既存のタイムスタンプをクリップボードから取り込むこともできます。',
            ],
            [
                'title' => '曲名候補',
                'body' => 'マーカー付近の字幕から曲名の候補を表示し、曲名の入力中には候補をサジェストします。候補は歌枠履歴er:Dの楽曲データベースから取得します。候補が見つからないときは、その位置の歌詞（字幕）を使った Google 検索を開くこともできます。',
            ],
        ];

        $screenshots = [
            ['file' => 'screenshot-1.webp', 'alt' => '音量の波形グラフに楽曲開始位置のマーカーが並び、その下にタイムスタンプの一覧が表示されている画面'],
            ['file' => 'screenshot-2.webp', 'alt' => '動画ページのプレーヤーの下に波形グラフとタイムスタンプエディタが表示されている画面'],
            ['file' => 'screenshot-3.webp', 'alt' => '拡張機能のポップアップでグラフの高さや拍手パターン、スキャン済みの動画を管理している画面'],
        ];

        $steps = [
            'Chrome ウェブストアから拡張機能を追加します。',
            '歌枠配信のアーカイブ動画のページを開きます。',
            'プレーヤーの下に表示されるグラフから、動画をスキャンします。',
            '「自動検出」で楽曲の開始位置の候補をまとめて追加し、位置や曲名を整えます。',
            '「コピー」でタイムスタンプをテキストとしてコピーします。',
        ];
    @endphp

    <div class="extension-intro">
        {{-- Hero --}}
        <div class="channel-hero relative overflow-hidden">
            <div class="channel-hero-bg"></div>
            <div class="relative z-10 max-w-5xl mx-auto px-4 py-10 sm:py-14">
                <div class="flex flex-col items-center text-center">
                    <p class="channel-hero-subtitle text-sm">ブラウザ拡張機能</p>
                    <h1 class="channel-hero-title mt-1 text-3xl sm:text-4xl font-bold">
                        歌枠タイムスタンプ検出
                    </h1>
                    <p class="channel-hero-subtitle mt-3 text-sm sm:text-base max-w-2xl">
                        歌枠配信のアーカイブで「何曲目が何分何秒から始まるか」のタイムスタンプ（曲目リスト）を作る作業を手助けする拡張機能です。動画ページに音量の波形グラフとタイムスタンプエディタを表示し、楽曲の開始位置の候補を自動で見つけます。
                    </p>
                    <a href="{{ $storeUrl }}" target="_blank" rel="noopener noreferrer"
                       class="mt-6 inline-flex items-center gap-2 rounded-lg bg-amber-400 px-6 py-3 text-base font-bold text-gray-900 shadow-md hover:bg-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-gray-900">
                        Chrome ウェブストアで追加
                        <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                        <span class="sr-only">（新しいタブで開きます）</span>
                    </a>
                    <p class="channel-hero-subtitle mt-3 text-xs">対応ブラウザ: Chrome（PC）／無料</p>
                </div>
            </div>
        </div>

        <div class="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-12 text-sm sm:text-base text-gray-700 dark:text-gray-300">
            {{-- 主な機能 --}}
            <section aria-labelledby="extension-features">
                <h2 id="extension-features" class="text-xl sm:text-2xl font-bold text-gray-800 dark:text-gray-100">主な機能</h2>
                <div class="mt-4 grid gap-4 sm:grid-cols-2">
                    @foreach ($features as $feature)
                        <div class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 shadow-sm">
                            <h3 class="text-base sm:text-lg font-semibold text-gray-800 dark:text-gray-100">{{ $feature['title'] }}</h3>
                            <p class="mt-2">{{ $feature['body'] }}</p>
                        </div>
                    @endforeach
                </div>
            </section>

            {{-- スクリーンショット --}}
            <section aria-labelledby="extension-screenshots">
                <h2 id="extension-screenshots" class="text-xl sm:text-2xl font-bold text-gray-800 dark:text-gray-100">画面イメージ</h2>
                <div class="mt-4 mx-auto grid max-w-3xl gap-6">
                    @foreach ($screenshots as $shot)
                        <a href="{{ asset('images/extension/' . $shot['file']) }}" target="_blank" rel="noopener"
                           class="block overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700 shadow-sm hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
                            <img src="{{ asset('images/extension/' . $shot['file']) }}"
                                 alt="{{ $shot['alt'] }}"
                                 width="1280" height="800" loading="lazy"
                                 class="block h-auto w-full" />
                        </a>
                    @endforeach
                </div>
            </section>

            {{-- 使い方 --}}
            <section aria-labelledby="extension-usage">
                <h2 id="extension-usage" class="text-xl sm:text-2xl font-bold text-gray-800 dark:text-gray-100">使い方</h2>
                <ol class="mt-4 space-y-3">
                    @foreach ($steps as $i => $step)
                        <li class="flex gap-3">
                            <span class="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-amber-400 text-sm font-bold text-gray-900" aria-hidden="true">{{ $i + 1 }}</span>
                            <span class="pt-0.5">{{ $step }}</span>
                        </li>
                    @endforeach
                </ol>
            </section>

            {{-- ご利用にあたって --}}
            <section aria-labelledby="extension-notes">
                <h2 id="extension-notes" class="text-xl sm:text-2xl font-bold text-gray-800 dark:text-gray-100">ご利用にあたって</h2>
                <ul class="mt-4 list-disc space-y-2 pl-6">
                    <li>アカウント登録やログインは不要です。</li>
                    <li>音量の解析結果、タイムスタンプ、チャットリプレイ、設定はブラウザ内にのみ保存されます。</li>
                    <li>曲名候補の取得のため、字幕の一部と入力中の曲名を歌枠履歴er:Dに送信します。個人を特定する情報は送信しません。</li>
                    <li>「検索」ボタンを押したときに限り、字幕の一部を検索語として Google 検索を開きます。</li>
                    <li>対応ブラウザは Chrome（PC）です。</li>
                </ul>
                <p class="mt-4">
                    詳しくは<a href="{{ route('extension.privacy') }}" class="text-blue-600 dark:text-blue-400 underline hover:text-blue-800 dark:hover:text-blue-300">ブラウザ拡張機能 プライバシーポリシー</a>をご確認ください。
                </p>
            </section>

            <div class="text-center">
                <a href="{{ $storeUrl }}" target="_blank" rel="noopener noreferrer"
                   class="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-6 py-3 text-base font-bold text-gray-900 shadow-md hover:bg-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 focus-visible:ring-offset-2">
                    Chrome ウェブストアで追加
                    <span class="sr-only">（新しいタブで開きます）</span>
                </a>
            </div>
        </div>
    </div>
</x-app-layout>
