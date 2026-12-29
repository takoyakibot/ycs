<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Concerns\ManageAccessControl;
use App\Models\Archive;
use App\Models\AudioTranscription;
use App\Services\SubtitleFingerprintService;
use App\Services\SubtitleMatchingService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * 曲頭の録音の文字起こし（Chrome拡張の管理者版用、#1082）
 *
 * 音声は受け取らず、拡張側で文字起こしした文字だけを保存する。
 */
class AudioTranscriptionApiController extends Controller
{
    use ManageAccessControl;

    /**
     * 候補として返す最小の類似度
     *
     * 文字起こしは字幕より類似度が低く出ることがあり、正解が0.1前後になる例があった。
     * 人が選ぶための候補なので、採用のしきい値（0.15）より低いものも返す。
     */
    private const CANDIDATE_THRESHOLD = 0.05;

    private const CANDIDATE_LIMIT = 5;

    /** 1か所について返す試行の上限（新しい順。人が選んだものは必ず含める） */
    private const ATTEMPT_LIMIT = 10;

    public function __construct(private SubtitleMatchingService $matchingService) {}

    /**
     * 文字起こしの試行を保存し、その文字から引いた曲名候補を返す
     */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'video_id' => ['required', 'string', 'size:11', 'regex:/^[A-Za-z0-9_-]{11}$/'],
            'start_sec' => ['required', 'integer', 'min:0', 'max:86400'],
            'duration_sec' => ['required', 'integer', Rule::in([SubtitleFingerprintService::WINDOW_DURATION_SEC])],
            'text' => ['required', 'string', 'max:5000'],
            'model' => ['required', 'string', 'max:50'],
            'settings' => ['required', 'string', 'max:50'],
            'playback_rate' => ['required', 'numeric', 'between:0.25,4'],
        ]);
        $this->authorizeVideo($validated['video_id']);

        $transcription = AudioTranscription::create($validated);

        return response()->json(['attempt' => $this->present($transcription)], 201);
    }

    /**
     * 保存済みの試行を取得する
     *
     * sec を指定するとその位置の試行を候補つきで、省略すると試行のある位置だけを返す
     */
    public function index(Request $request)
    {
        $validated = $request->validate([
            'video_id' => ['required', 'string', 'size:11', 'regex:/^[A-Za-z0-9_-]{11}$/'],
            'sec' => ['sometimes', 'integer', 'min:0', 'max:86400'],
        ]);
        $videoId = $validated['video_id'];
        $this->authorizeVideo($videoId);

        if (! isset($validated['sec'])) {
            return response()->json([
                'video_id' => $videoId,
                'positions' => AudioTranscription::where('video_id', $videoId)
                    ->distinct()->orderBy('start_sec')->pluck('start_sec'),
            ]);
        }

        // 候補は保存せず毎回引き直す。照合データが増えれば、録り直さなくても候補が出るようになる
        $attempts = AudioTranscription::atPosition($videoId, (int) $validated['sec'])
            ->orderByRaw('selected_at IS NULL')
            ->orderByDesc('selected_at')
            ->orderByDesc('id')
            ->limit(self::ATTEMPT_LIMIT)
            ->get()
            ->map(fn (AudioTranscription $t) => $this->present($t));

        return response()->json([
            'video_id' => $videoId,
            'sec' => (int) $validated['sec'],
            'attempts' => $attempts,
        ]);
    }

    /**
     * 使う試行を人が選ぶ。同じ位置のほかの試行の選択は外す
     */
    public function select(AudioTranscription $transcription)
    {
        $this->authorizeVideo($transcription->video_id);

        DB::transaction(function () use ($transcription) {
            AudioTranscription::atPosition($transcription->video_id, $transcription->start_sec)
                ->whereKeyNot($transcription->id)
                ->whereNotNull('selected_at')
                ->update(['selected_at' => null]);
            $transcription->update(['selected_at' => now()]);
        });

        return response()->json(['id' => $transcription->id, 'selected_at' => $transcription->selected_at]);
    }

    /**
     * アーカイブに登録済みの動画は、そのチャンネルの管理者だけが扱える（字幕の保存と同じ条件）
     */
    private function authorizeVideo(string $videoId): void
    {
        $archive = Archive::where('video_id', $videoId)->first();
        if (! $archive) {
            return;
        }

        $channel = $archive->channel;
        if (! $channel || ! $this->canAccessChannel($channel)) {
            abort(response()->json(['message' => 'このチャンネルへのアクセス権限がありません'], 403));
        }
    }

    private function present(AudioTranscription $transcription): array
    {
        $trigrams = SubtitleFingerprintService::generateTrigrams(
            SubtitleFingerprintService::normalizeForFingerprint($transcription->text)
        );
        $candidates = $this->matchingService->getCandidateSongsForTrigrams(
            $trigrams,
            $transcription->duration_sec,
            self::CANDIDATE_THRESHOLD,
        );

        return [
            'id' => $transcription->id,
            'start_sec' => $transcription->start_sec,
            'text' => $transcription->text,
            'model' => $transcription->model,
            'settings' => $transcription->settings,
            'playback_rate' => $transcription->playback_rate,
            'selected' => $transcription->selected_at !== null,
            'created_at' => $transcription->created_at,
            'candidates' => array_map(fn ($c) => [
                'song_title' => $c['song_title'],
                'song_artist' => $c['song_artist'],
                'text' => $c['text'],
                'similarity' => $c['similarity'],
                'match_count' => $c['match_count'],
            ], array_slice($candidates, 0, self::CANDIDATE_LIMIT)),
        ];
    }
}
