<?php

namespace App\Services;

use App\Models\Archive;
use App\Models\SubtitleFingerprint;
use App\Models\TsItem;
use Illuminate\Support\Collection;

class SubtitleMatchingService
{
    private const MIN_CHANNEL_CANDIDATES = 3;

    /**
     * 候補として採用する最小Jaccard類似度
     *
     * 2026-08-15の本番実測（FP2182件・同一曲395組・異曲3000ペア）:
     * - 同一曲ペアの最高類似度は0.15以上が88%、0.5以上は16%しかない
     *   （ASR字幕は歌唱ごとの認識ブレやMCの混入で類似度が下がる）
     * - 異曲ペアのノイズは最大0.089で、0.15とは明確に分離している
     * 0.5では大半の同一曲を取りこぼすため0.15とする
     *
     * 窓を120秒に延ばした際の再実測（2026-12-28、#1079）でも、同一曲の最高類似度は中央値0.329、
     * 異曲の最高類似度は上位1%で0.099に収まっており、0.15のままとした
     */
    public const DEFAULT_THRESHOLD = 0.15;

    public function __construct(private SubtitleFingerprintService $fingerprintService) {}

    /**
     * 候補楽曲を返す（チャンネル内優先→全体フォールバック）
     */
    public function getCandidateSongs(string $tsItemId, float $threshold = self::DEFAULT_THRESHOLD): array
    {
        $fingerprint = SubtitleFingerprint::where('ts_item_id', $tsItemId)->first();

        if (! $fingerprint) {
            return [
                'ts_item_id' => $tsItemId,
                'has_fingerprint' => false,
                'candidates' => [],
            ];
        }

        return [
            'ts_item_id' => $tsItemId,
            'has_fingerprint' => true,
            'candidates' => $this->findCandidates(
                $fingerprint->trigrams,
                $fingerprint->duration_sec,
                $fingerprint->video_id,
                $fingerprint->ts_item_id,
                $threshold
            ),
        ];
    }

    /**
     * 再生位置から候補楽曲を返す（拡張のマーカー用。ts_item不要）
     *
     * 保存済み字幕から指定位置の窓を切り出し、保存済みフィンガープリントと照合する
     */
    public function getCandidateSongsForPosition(string $videoId, int $sec, float $threshold = self::DEFAULT_THRESHOLD): array
    {
        $subtitle = $this->fingerprintService->findPreferredSubtitle($videoId);

        if (! $subtitle) {
            return [
                'has_subtitles' => false,
                'has_fingerprint' => false,
                'candidates' => [],
            ];
        }

        $text = $this->fingerprintService->extractSubtitleWindow($subtitle->subtitle_data ?? [], $sec);
        $trigrams = SubtitleFingerprintService::generateTrigrams($text);

        if (count($trigrams) < SubtitleFingerprintService::MIN_TRIGRAM_COUNT) {
            return [
                'has_subtitles' => true,
                'has_fingerprint' => false,
                'candidates' => [],
            ];
        }

        return [
            'has_subtitles' => true,
            'has_fingerprint' => true,
            'candidates' => $this->findCandidates(
                $trigrams,
                SubtitleFingerprintService::WINDOW_DURATION_SEC,
                $videoId,
                null,
                $threshold
            ),
        ];
    }

    /**
     * トライグラム配列から候補楽曲を返す（公開API用。チャンネルコンテキストなし→常に全件検索）
     *
     * @param  int  $durationSec  照合したい字幕が何秒ぶんか。現行の窓より短い場合（旧版の拡張）は、
     *                            窓の長さの差で類似度が下がらないように補正して比べる
     */
    public function getCandidateSongsForTrigrams(array $trigrams, int $durationSec = SubtitleFingerprintService::WINDOW_DURATION_SEC, float $threshold = self::DEFAULT_THRESHOLD): array
    {
        if (count($trigrams) < SubtitleFingerprintService::MIN_TRIGRAM_COUNT) {
            return [];
        }

        $results = collect();

        $displayTsItemIds = TsItem::where('is_display', '1')->select('id');

        $isShortQuery = $durationSec < SubtitleFingerprintService::WINDOW_DURATION_SEC;

        SubtitleFingerprint::where('duration_sec', SubtitleFingerprintService::WINDOW_DURATION_SEC)
            ->whereIn('ts_item_id', $displayTsItemIds)
            ->chunkById(500, function ($chunk) use ($trigrams, $isShortQuery, $threshold, &$results) {
                foreach ($chunk as $other) {
                    $similarity = $isShortQuery
                        ? self::shortQuerySimilarity($trigrams, $other->trigrams)
                        : self::jaccardSimilarity($trigrams, $other->trigrams);
                    if ($similarity >= $threshold) {
                        $results->push([
                            'fingerprint' => $other,
                            'similarity' => round($similarity, 4),
                            'source' => 'all',
                        ]);
                    }
                }
            });

        return $this->rankCandidates($results->sortByDesc('similarity'), collect());
    }

    /**
     * トライグラム集合に対する候補検索の共通処理
     *
     * @param  string|null  $excludeTsItemId  照合対象から除外するts_item（自分自身との照合を防ぐ）
     */
    private function findCandidates(
        array $trigrams,
        int $durationSec,
        string $videoId,
        ?string $excludeTsItemId,
        float $threshold
    ): array {
        $channelId = Archive::where('video_id', $videoId)->first()?->channel_id;

        // 同一チャンネル内で検索
        $channelCandidates = collect();
        $channelMatchedIds = collect();
        if ($channelId) {
            $channelCandidates = $this->findSimilarInChannel($trigrams, $durationSec, $excludeTsItemId, $channelId, $threshold);
            $channelMatchedIds = $channelCandidates->pluck('fingerprint.ts_item_id');
        }

        // 候補が少なければ全チャンネルにフォールバック（チャンネル内の結果は除外）
        $otherCandidates = collect();
        if ($channelCandidates->count() < self::MIN_CHANNEL_CANDIDATES) {
            $otherCandidates = $this->findSimilarOtherChannels($trigrams, $durationSec, $excludeTsItemId, $channelMatchedIds->toArray(), $threshold);
        }

        return $this->rankCandidates($channelCandidates, $otherCandidates);
    }

    /**
     * トライグラムJaccard類似度
     */
    public static function jaccardSimilarity(array $trigramsA, array $trigramsB): float
    {
        if (empty($trigramsA) || empty($trigramsB)) {
            return 0.0;
        }

        $setA = array_flip($trigramsA);
        $setB = array_flip($trigramsB);

        $intersectionCount = count(array_intersect_key($setA, $setB));
        $unionCount = count($setA) + count($setB) - $intersectionCount;

        if ($unionCount === 0) {
            return 0.0;
        }

        return $intersectionCount / $unionCount;
    }

    /**
     * 短い窓のトライグラムを、長い窓のフィンガープリントと比べるときの類似度
     *
     * そのままのJaccardでは、照合先にしかない後半の歌詞が分母に入り、同じ曲でも値が半分近くまで下がる。
     * 照合先の大きさを照合元と同じまでに抑えて計算する。
     */
    public static function shortQuerySimilarity(array $queryTrigrams, array $targetTrigrams): float
    {
        if (empty($queryTrigrams) || empty($targetTrigrams)) {
            return 0.0;
        }

        $query = array_flip($queryTrigrams);
        $target = array_flip($targetTrigrams);
        $intersectionCount = count(array_intersect_key($query, $target));

        return $intersectionCount / (count($query) + min(count($query), count($target)) - $intersectionCount);
    }

    /**
     * 同一チャンネル内で類似フィンガープリントを検索
     *
     * 窓の長さ（duration_sec）が異なるものは比較しない。短い窓のトライグラム集合は
     * 長い窓のほぼ部分集合になるため、同一楽曲でもJaccard類似度が構造的に低く出て
     * しきい値を下回る。窓の長さを変更した直後の混在状態で静かに取りこぼすのを防ぐ。
     */
    private function findSimilarInChannel(array $targetTrigrams, int $durationSec, ?string $excludeTsItemId, string $channelId, float $threshold): Collection
    {
        $videoIds = Archive::where('channel_id', $channelId)
            ->pluck('video_id')
            ->toArray();

        $results = collect();

        $displayTsItemIds = TsItem::where('is_display', '1')->select('id');

        SubtitleFingerprint::whereIn('video_id', $videoIds)
            ->whereIn('ts_item_id', $displayTsItemIds)
            ->when($excludeTsItemId, fn ($q) => $q->where('ts_item_id', '!=', $excludeTsItemId))
            ->where('duration_sec', $durationSec)
            ->chunkById(500, function ($chunk) use ($targetTrigrams, $threshold, &$results) {
                foreach ($chunk as $other) {
                    $similarity = self::jaccardSimilarity($targetTrigrams, $other->trigrams);
                    if ($similarity >= $threshold) {
                        $results->push([
                            'fingerprint' => $other,
                            'similarity' => round($similarity, 4),
                            'source' => 'same_channel',
                        ]);
                    }
                }
            });

        return $results->sortByDesc('similarity');
    }

    /**
     * 他チャンネルで検索（フォールバック、チャンネル内の結果は除外）
     */
    private function findSimilarOtherChannels(array $targetTrigrams, int $durationSec, ?string $excludeTsItemId, array $excludeTsItemIds, float $threshold): Collection
    {
        $results = collect();

        $displayTsItemIds = TsItem::where('is_display', '1')->select('id');

        $query = SubtitleFingerprint::query()
            ->whereIn('ts_item_id', $displayTsItemIds)
            ->when($excludeTsItemId, fn ($q) => $q->where('ts_item_id', '!=', $excludeTsItemId))
            ->where('duration_sec', $durationSec);
        if (! empty($excludeTsItemIds)) {
            $query->whereNotIn('ts_item_id', $excludeTsItemIds);
        }

        $query->chunkById(500, function ($chunk) use ($targetTrigrams, $threshold, &$results) {
            foreach ($chunk as $other) {
                $similarity = self::jaccardSimilarity($targetTrigrams, $other->trigrams);
                if ($similarity >= $threshold) {
                    $results->push([
                        'fingerprint' => $other,
                        'similarity' => round($similarity, 4),
                        'source' => 'other_channel',
                    ]);
                }
            }
        });

        return $results->sortByDesc('similarity');
    }

    /**
     * 候補をsong単位でグループ化・ランク付け
     */
    private function rankCandidates(Collection $channelMatches, Collection $otherMatches): array
    {
        // 全マッチを統合（重複はチャンネル内を優先）
        $seenTsItemIds = [];
        $allResults = collect();

        foreach ($channelMatches as $match) {
            $tsItemId = $match['fingerprint']->ts_item_id;
            $seenTsItemIds[$tsItemId] = true;
            $allResults->push($match);
        }

        foreach ($otherMatches as $match) {
            $tsItemId = $match['fingerprint']->ts_item_id;
            if (! isset($seenTsItemIds[$tsItemId])) {
                $seenTsItemIds[$tsItemId] = true;
                $allResults->push($match);
            }
        }

        // ts_item情報をまとめて取得
        $tsItemIds = $allResults->pluck('fingerprint.ts_item_id')->toArray();
        $tsItems = TsItem::whereIn('id', $tsItemIds)->get()->keyBy('id');

        // マッピング情報を取得（normalized_text → song）
        $normalizedTexts = $tsItems->pluck('normalized_text')->unique()->filter()->toArray();
        $mappings = \App\Models\TimestampSongMapping::whereIn('normalized_text', $normalizedTexts)
            ->where('is_not_song', false)
            ->whereNotNull('song_id')
            ->with('song')
            ->get()
            ->keyBy('normalized_text');

        // 「楽曲ではない」に分類されたnormalized_textを候補から除外する
        $notSongTexts = array_flip(
            \App\Models\TimestampSongMapping::whereIn('normalized_text', $normalizedTexts)
                ->where('is_not_song', true)
                ->pluck('normalized_text')
                ->all()
        );

        // song_id（またはnormalized_text）でグループ化
        $groups = [];
        foreach ($allResults as $match) {
            $tsItem = $tsItems->get($match['fingerprint']->ts_item_id);
            if (! $tsItem) {
                continue;
            }

            $normalizedText = $tsItem->normalized_text;

            if (isset($notSongTexts[$normalizedText])) {
                continue;
            }
            $mapping = $mappings->get($normalizedText);
            $song = $mapping?->song;

            // グループキー: song_idがあればそれ、なければnormalized_text
            $groupKey = $song ? 'song:'.$song->id : 'text:'.$normalizedText;

            if (! isset($groups[$groupKey])) {
                $groups[$groupKey] = [
                    'song_id' => $song?->id,
                    'song_title' => $song?->title,
                    'song_artist' => $song?->artist,
                    'normalized_text' => $normalizedText,
                    'max_similarity' => 0,
                    'total_similarity' => 0,
                    'matches' => [],
                ];
            }

            $groups[$groupKey]['matches'][] = [
                'ts_item_id' => $tsItem->id,
                'video_id' => $match['fingerprint']->video_id,
                'text' => $tsItem->text,
                'similarity' => $match['similarity'],
                'source' => $match['source'],
            ];

            $groups[$groupKey]['max_similarity'] = max(
                $groups[$groupKey]['max_similarity'],
                $match['similarity']
            );
            $groups[$groupKey]['total_similarity'] += $match['similarity'];
        }

        // ランク付け: 類似度平均 × マッチ数でスコア算出
        $ranked = collect($groups)->map(function ($group) {
            $matchCount = count($group['matches']);
            $avgSimilarity = $matchCount > 0 ? $group['total_similarity'] / $matchCount : 0;

            // 同一チャンネル内のマッチを優先
            $sameChannelCount = collect($group['matches'])->where('source', 'same_channel')->count();

            // マスタ未登録の候補向けに、代表の元テキスト（大文字小文字等の表記を保持）を返す。
            // normalized_textは小文字寄せ済みで表示・挿入には不向きなため（#633）
            $bestMatch = collect($group['matches'])->sortByDesc('similarity')->first();

            return [
                'song_id' => $group['song_id'],
                'song_title' => $group['song_title'],
                'song_artist' => $group['song_artist'],
                'text' => $bestMatch['text'] ?? null,
                'normalized_text' => $group['normalized_text'],
                'similarity' => round($group['max_similarity'], 4),
                'match_count' => $matchCount,
                'source' => $sameChannelCount > 0 ? 'same_channel' : 'other_channel',
                'matches' => array_slice($group['matches'], 0, 10),
            ];
        })
            ->sortByDesc('similarity')
            ->values()
            ->toArray();

        return $ranked;
    }
}
