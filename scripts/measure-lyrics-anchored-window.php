<?php

/**
 * 字幕照合の窓の起点を「歌い出し」に変えたときの効果を、保存済みの字幕だけで測る（読み取り専用）
 *
 * タイムスタンプから60秒の窓では、前奏が長い曲で歌詞がほとんど入らない。
 * 公開済みの拡張 0.1.0 が送る字幕でも、120秒の照合データで候補が出るかも測る（#1079）。
 * 同じ曲の別動画どうしが正しく引き当てられるかを、窓の取り方ごとに比べる（関連: #547）。
 *
 * デプロイ不要。手元のファイルを標準入力で渡し、アプリのディレクトリで実行する:
 *   ssh <本番> 'cd <アプリのパス> && php' < scripts/measure-lyrics-anchored-window.php
 * 規模を変える場合: 'cd <アプリのパス> && MAX_SONGS=100 php'
 *
 * 出力は集計値だけで、曲名・動画ID・字幕の本文は出さない。
 */

use App\Services\SubtitleFingerprintService as Fingerprint;
use App\Services\SubtitleMatchingService as Matching;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

require getcwd().'/vendor/autoload.php';
$app = require getcwd().'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

ini_set('memory_limit', '512M');

// 誤って書き込むコードが混ざっても DB 側で拒否させる
if (DB::connection()->getDriverName() === 'mysql') {
    DB::statement('SET SESSION TRANSACTION READ ONLY');
}

// 対象にする曲数・1曲あたりの動画数の上限（共用サーバーの負荷を抑えるため）
$maxSongs = (int) (getenv('MAX_SONGS') ?: 300);
$maxTakes = 4;
// 歌い出しを探す範囲（秒）。見つからなければ現行と同じ位置を使う
$anchorLimitSec = 120;

$variants = [
    'short' => 'TSから60秒（#1079 以前）',
    'long' => 'TSから120秒（現行）',
    'anchored' => '歌い出しから60秒',
    'legacyBefore' => '拡張0.1.0（TSの前後30秒）→ 60秒の照合データ',
    'legacyAfter' => '拡張0.1.0（TSの前後30秒）→ 120秒の照合データ（補正あり）',
];
// 照合元と照合先で窓が違うもの: [照合元の窓, 照合先の窓]
$pairs = [
    'legacyBefore' => ['legacy', 'short'],
    'legacyAfter' => ['legacy', 'long'],
];
$buckets = ['0-14秒' => 15, '15-29秒' => 30, '30-44秒' => 45, '45秒以上' => PHP_INT_MAX];
$startedAt = microtime(true);

// 曲に紐付いた表示中のタイムスタンプのうち、字幕がある動画のもの
$rows = DB::table('ts_items')
    ->join('archives', 'archives.video_id', '=', 'ts_items.video_id')
    ->join('timestamp_song_mappings as m', 'm.normalized_text', '=', 'ts_items.normalized_text')
    ->where('ts_items.is_display', 1)
    ->where('archives.is_display', 1)
    ->where('m.is_not_song', false)
    ->whereNotNull('m.song_id')
    ->whereNotNull('ts_items.ts_num')
    ->whereIn('ts_items.video_id', DB::table('video_subtitles')->select('video_id'))
    ->orderBy('ts_items.id')
    ->get(['ts_items.id', 'ts_items.video_id', 'ts_items.ts_num', 'm.song_id']);

// 1曲につき1動画1件。概要欄とコメントで同じ歌唱が重複していることがあるため
$takesBySong = [];
foreach ($rows as $row) {
    $takesBySong[$row->song_id][$row->video_id] ??= $row;
}
$takesBySong = array_filter($takesBySong, fn ($takes) => count($takes) >= 2);
$songsAvailable = count($takesBySong);

// 毎回同じ標本になるよう、乱数ではなくハッシュ順で選ぶ
uksort($takesBySong, fn ($a, $b) => strcmp(md5((string) $a), md5((string) $b)));
$itemsByVideo = [];
foreach (array_slice($takesBySong, 0, $maxSongs, true) as $takes) {
    uksort($takes, fn ($a, $b) => strcmp(md5((string) $a), md5((string) $b)));
    foreach (array_slice($takes, 0, $maxTakes, true) as $take) {
        $itemsByVideo[$take->video_id][] = $take;
    }
}
unset($rows, $takesBySong);

$service = app(Fingerprint::class);

/** TS以降で最初に文字のある字幕（[音楽] などの注記だけのものは除く）の開始秒。なければ null */
$findAnchor = function (array $segments, int $tsNum) use ($anchorLimitSec): ?int {
    $found = null;
    foreach ($segments as $segment) {
        $start = (float) ($segment['start'] ?? 0);
        if ($start < $tsNum - Fingerprint::WINDOW_LEAD_SEC || $start > $tsNum + $anchorLimitSec) {
            continue;
        }
        if ($found !== null && $start >= $found) {
            continue;
        }
        if (Fingerprint::normalizeForFingerprint((string) ($segment['text'] ?? '')) !== '') {
            $found = $start;
        }
    }

    return $found === null ? null : (int) floor($found);
};

$items = [];
$trigrams = array_fill_keys(['short', 'long', 'anchored', 'legacy'], []);
$noAnchor = 0;
foreach ($itemsByVideo as $videoId => $takes) {
    // 動画ごとに読んで捨てる（字幕の全文は大きい）
    $segments = $service->findPreferredSubtitle((string) $videoId)?->subtitle_data ?? [];
    foreach ($takes as $take) {
        $tsNum = (int) $take->ts_num;
        $anchor = $findAnchor($segments, $tsNum);
        if ($anchor === null) {
            $noAnchor++;
        }
        $i = count($items);
        $items[$i] = [
            'song' => $take->song_id,
            'video' => (string) $videoId,
            'intro' => $anchor === null ? null : max(0, $anchor - $tsNum),
        ];
        $windows = [
            'short' => [$tsNum, 60],
            'long' => [$tsNum, 120],
            'anchored' => [$anchor ?? $tsNum, 60],
            'legacy' => [$tsNum - 30 + Fingerprint::WINDOW_LEAD_SEC, 60 - Fingerprint::WINDOW_LEAD_SEC],
        ];
        foreach ($windows as $key => [$from, $duration]) {
            $trigrams[$key][$i] = Fingerprint::generateTrigrams($service->extractSubtitleWindow($segments, $from, $duration));
        }
    }
}
unset($itemsByVideo, $segments);

$percent = fn (int $n, int $total) => $total === 0 ? '   -  ' : sprintf('%5.1f%%', $n / $total * 100);
$quantile = function (array $values, float $q): string {
    if ($values === []) {
        return '-';
    }
    sort($values);

    return sprintf('%.3f', $values[(int) floor((count($values) - 1) * $q)]);
};
$bucketOf = function (?int $intro) use ($buckets): string {
    if ($intro === null) {
        return '歌詞なし';
    }
    foreach ($buckets as $label => $upper) {
        if ($intro < $upper) {
            return $label;
        }
    }

    return '歌詞なし';
};

echo "# 字幕照合の窓の比較\n";
printf("対象: %d曲 / %d件（字幕のある動画が2本以上ある曲は全部で%d曲）\n", count(array_unique(array_column($items, 'song'))), count($items), $songsAvailable);
printf("TSから%d秒以内に文字のある字幕がない: %d件\n", $anchorLimitSec, $noAnchor);

foreach ($variants as $key => $label) {
    [$queryKey, $poolKey] = $pairs[$key] ?? [$key, $key];
    $sets = $trigrams[$queryKey];
    $pool = $trigrams[$poolKey];

    // 総当たりを避けるため、トライグラム → 件 の索引で共通数を数える
    $index = [];
    foreach ($pool as $i => $set) {
        if (count($set) < Fingerprint::MIN_TRIGRAM_COUNT) {
            continue;
        }
        foreach ($set as $t) {
            $index[$t][] = $i;
        }
    }

    $stats = [];
    $sameBest = [];
    $otherBest = [];
    foreach ($items as $i => $item) {
        $bucket = $bucketOf($item['intro']);
        foreach (['全体', $bucket] as $b) {
            $stats[$b] ??= ['n' => 0, 'usable' => 0, 'top1' => 0, 'top5' => 0, 'wrong' => 0];
            $stats[$b]['n']++;
        }
        $size = count($sets[$i]);
        if ($size < Fingerprint::MIN_TRIGRAM_COUNT) {
            continue;
        }

        $common = [];
        foreach ($sets[$i] as $t) {
            foreach ($index[$t] ?? [] as $j) {
                $common[$j] = ($common[$j] ?? 0) + 1;
            }
        }
        // 曲ごとの最高類似度（同じ動画の件は除く）
        $bySong = [];
        foreach ($common as $j => $n) {
            if ($items[$j]['video'] === $item['video']) {
                continue;
            }
            // legacyAfter は Matching::shortQuerySimilarity と同じ補正
            $poolSize = $key === 'legacyAfter' ? min($size, count($pool[$j])) : count($pool[$j]);
            $similarity = $n / ($size + $poolSize - $n);
            $song = $items[$j]['song'];
            $bySong[$song] = max($bySong[$song] ?? 0, $similarity);
        }
        $same = $bySong[$item['song']] ?? 0;
        $sameBest[] = $same;
        unset($bySong[$item['song']]);
        $other = $bySong === [] ? 0 : max($bySong);
        $otherBest[] = $other;

        $rank = 1 + count(array_filter($bySong, fn ($s) => $s >= $same));
        $hit = $same >= Matching::DEFAULT_THRESHOLD;
        foreach (['全体', $bucket] as $b) {
            $stats[$b]['usable']++;
            $stats[$b]['top1'] += $hit && $rank === 1 ? 1 : 0;
            $stats[$b]['top5'] += $hit && $rank <= 5 ? 1 : 0;
            $stats[$b]['wrong'] += $other >= Matching::DEFAULT_THRESHOLD && $other >= $same ? 1 : 0;
        }
    }

    echo "\n## {$label}\n";
    echo "前奏 | 件数 | 照合できる | 正解が1位 | 正解が5位以内 | 別の曲が1位\n";
    foreach (['全体', ...array_keys($buckets), '歌詞なし'] as $b) {
        if (! isset($stats[$b])) {
            continue;
        }
        $s = $stats[$b];
        echo implode(' | ', [
            $b, $s['n'], $percent($s['usable'], $s['n']), $percent($s['top1'], $s['n']),
            $percent($s['top5'], $s['n']), $percent($s['wrong'], $s['n']),
        ])."\n";
    }
    echo '同じ曲の最高類似度: 下位25% '.$quantile($sameBest, 0.25).' / 中央値 '.$quantile($sameBest, 0.5)."\n";
    echo '別の曲の最高類似度: 中央値 '.$quantile($otherBest, 0.5).' / 上位1% '.$quantile($otherBest, 0.99)."\n";
    unset($index);
}

printf("\n割合の分母はすべて件数。しきい値 %.2f・最小トライグラム数 %d は現行と同じ\n", Matching::DEFAULT_THRESHOLD, Fingerprint::MIN_TRIGRAM_COUNT);
printf("所要 %.1f秒 / 最大メモリ %dMB\n", microtime(true) - $startedAt, memory_get_peak_usage(true) / 1048576);
