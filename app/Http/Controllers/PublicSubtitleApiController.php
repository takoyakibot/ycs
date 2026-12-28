<?php

namespace App\Http\Controllers;

use App\Services\SubtitleFingerprintService;
use App\Services\SubtitleMatchingService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\Rule;

class PublicSubtitleApiController extends Controller
{
    /**
     * duration_sec を送らないクライアントの字幕の長さ
     *
     * 一般版拡張 0.1.0 は60秒ぶんの字幕を duration_sec なしで送ってくる（#1079）。
     * 0.1.0 が使われなくなったら、60秒の受け付けごと外してよい。
     */
    private const LEGACY_DURATION_SEC = 60;

    public function __construct(
        private SubtitleMatchingService $matchingService,
    ) {}

    /**
     * 公開字幕照合API
     *
     * クライアントから曲頭の字幕テキストを受け取り、サーバー側でトライグラムを生成して照合する。
     * 認証不要・読み取り専用・IPスロットル。
     */
    public function match(Request $request)
    {
        $validated = $request->validate([
            'subtitle_text' => ['required', 'string', 'max:5000'],
            'duration_sec' => ['sometimes', 'integer', Rule::in([self::LEGACY_DURATION_SEC, SubtitleFingerprintService::WINDOW_DURATION_SEC])],
            'threshold' => ['sometimes', 'numeric', 'between:0.01,1'],
        ]);

        $text = $validated['subtitle_text'];
        $durationSec = $validated['duration_sec'] ?? self::LEGACY_DURATION_SEC;
        $threshold = isset($validated['threshold'])
            ? (float) $validated['threshold']
            : SubtitleMatchingService::DEFAULT_THRESHOLD;

        $normalized = SubtitleFingerprintService::normalizeForFingerprint($text);
        $trigrams = SubtitleFingerprintService::generateTrigrams($normalized);

        if (count($trigrams) < SubtitleFingerprintService::MIN_TRIGRAM_COUNT) {
            return response()->json([
                'candidates' => [],
                'trigram_count' => count($trigrams),
                'message' => 'テキストが短すぎます（トライグラム不足）',
            ]);
        }

        try {
            $candidates = $this->matchingService->getCandidateSongsForTrigrams(
                $trigrams,
                $durationSec,
                $threshold,
            );

            $filtered = array_map(fn ($c) => [
                'song_id' => $c['song_id'],
                'song_title' => $c['song_title'],
                'song_artist' => $c['song_artist'],
                'text' => $c['text'],
                'similarity' => $c['similarity'],
                'match_count' => $c['match_count'],
            ], $candidates);

            return response()->json([
                'candidates' => $filtered,
                'trigram_count' => count($trigrams),
            ]);
        } catch (\Throwable $e) {
            Log::error('公開字幕照合エラー', [
                'error' => $e->getMessage(),
                'ip' => $request->ip(),
            ]);

            return response()->json(['message' => '照合に失敗しました'], 500);
        }
    }
}
