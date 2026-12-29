<?php

namespace Tests\Feature;

use App\Models\Archive;
use App\Models\AudioTranscription;
use App\Models\Channel;
use App\Models\SubtitleFingerprint;
use App\Models\TsItem;
use App\Models\User;
use App\Services\SubtitleFingerprintService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * 拡張（管理者版）向け: 録音の文字起こしの保存・取得・選択（#1082）
 */
class AudioTranscriptionApiTest extends TestCase
{
    use RefreshDatabase;

    private const VIDEO_ID = 'dQw4w9WgXcQ';

    private const LYRICS_TEXT = 'あいうえおかきくけこさしすせそたちつてとなにぬねの';

    private User $user;

    private Channel $channel;

    protected function setUp(): void
    {
        parent::setUp();

        $this->user = User::factory()->create(['email_verified_at' => now(), 'role' => User::ROLE_ADMIN]);
        $this->channel = Channel::factory()->create(['user_id' => $this->user->id]);
        Archive::factory()->create(['channel_id' => $this->channel->channel_id, 'video_id' => self::VIDEO_ID]);
        Sanctum::actingAs($this->user);
    }

    private function payload(array $overrides = []): array
    {
        return array_merge([
            'video_id' => self::VIDEO_ID,
            'start_sec' => 100,
            'duration_sec' => 120,
            'text' => self::LYRICS_TEXT,
            'model' => 'large-v3-turbo',
            'settings' => 'default',
            'playback_rate' => 1,
        ], $overrides);
    }

    private function createAttempt(array $overrides = []): AudioTranscription
    {
        return AudioTranscription::create($this->payload($overrides + ['user_id' => $this->user->id]));
    }

    /** 別の動画で歌われた曲の照合データを作る */
    private function createFingerprint(string $songText): void
    {
        $archive = Archive::factory()->create(['channel_id' => $this->channel->channel_id, 'video_id' => 'otherVideo1']);
        $tsItem = TsItem::factory()->create([
            'video_id' => $archive->video_id, 'text' => $songText, 'ts_num' => 10, 'is_display' => '1',
        ]);
        SubtitleFingerprint::create([
            'video_id' => $archive->video_id,
            'ts_item_id' => $tsItem->id,
            'start_sec' => 10,
            'duration_sec' => 120,
            'fingerprint_text' => self::LYRICS_TEXT,
            'trigrams' => SubtitleFingerprintService::generateTrigrams(self::LYRICS_TEXT),
        ]);
    }

    public function test_store_saves_attempt_and_returns_candidates(): void
    {
        $this->createFingerprint('春の歌 / 歌手');

        $this->postJson('/api/extension/transcriptions', $this->payload())
            ->assertCreated()
            ->assertJsonPath('attempt.selected', false)
            ->assertJsonPath('attempt.candidates.0.text', '春の歌 / 歌手')
            ->assertJsonPath('attempt.candidates.0.similarity', 1);

        $this->assertDatabaseHas('audio_transcriptions', [
            'video_id' => self::VIDEO_ID, 'start_sec' => 100, 'text' => self::LYRICS_TEXT, 'settings' => 'default',
        ]);
    }

    public function test_store_keeps_every_attempt_at_the_same_position(): void
    {
        $this->postJson('/api/extension/transcriptions', $this->payload())->assertCreated();
        $this->postJson('/api/extension/transcriptions', $this->payload(['settings' => 'no_context']))->assertCreated();

        $this->assertDatabaseCount('audio_transcriptions', 2);
    }

    public function test_store_rejects_window_length_that_cannot_be_matched(): void
    {
        $this->postJson('/api/extension/transcriptions', $this->payload(['duration_sec' => 60]))
            ->assertJsonValidationErrors('duration_sec');
    }

    public function test_index_returns_attempts_near_the_position_only(): void
    {
        $near = $this->createAttempt(['start_sec' => 104]);
        $this->createAttempt(['start_sec' => 300]);
        $this->createAttempt(['video_id' => 'otherVideo2']);

        $this->getJson('/api/extension/transcriptions?video_id='.self::VIDEO_ID.'&sec=100')
            ->assertOk()
            ->assertJsonCount(1, 'attempts')
            ->assertJsonPath('attempts.0.id', (string) $near->id);
    }

    public function test_index_picks_up_songs_registered_after_the_transcription(): void
    {
        $this->createAttempt();
        $url = '/api/extension/transcriptions?video_id='.self::VIDEO_ID.'&sec=100';
        $this->getJson($url)->assertJsonCount(0, 'attempts.0.candidates');

        $this->createFingerprint('春の歌');

        $this->getJson($url)->assertJsonPath('attempts.0.candidates.0.text', '春の歌');
    }

    public function test_index_keeps_selected_attempt_even_when_many_newer_exist(): void
    {
        $selected = $this->createAttempt(['selected_at' => now()]);
        for ($i = 0; $i < 12; $i++) {
            $this->createAttempt();
        }

        $this->getJson('/api/extension/transcriptions?video_id='.self::VIDEO_ID.'&sec=100')
            ->assertJsonCount(10, 'attempts')
            ->assertJsonPath('attempts.0.id', (string) $selected->id)
            ->assertJsonPath('attempts.0.selected', true);
    }

    public function test_index_without_sec_returns_transcribed_positions(): void
    {
        $this->createAttempt(['start_sec' => 300]);
        $this->createAttempt();
        $this->createAttempt();

        $this->getJson('/api/extension/transcriptions?video_id='.self::VIDEO_ID)
            ->assertOk()
            ->assertJsonPath('positions', [100, 300]);
    }

    public function test_select_replaces_previous_selection_at_the_same_position(): void
    {
        $old = $this->createAttempt(['selected_at' => now()->subDay()]);
        $new = $this->createAttempt(['start_sec' => 102]);
        $elsewhere = $this->createAttempt(['start_sec' => 300, 'selected_at' => now()]);

        $this->postJson("/api/extension/transcriptions/{$new->id}/select")->assertOk();

        $this->assertNull($old->fresh()->selected_at);
        $this->assertNotNull($new->fresh()->selected_at);
        $this->assertNotNull($elsewhere->fresh()->selected_at);
    }

    public function test_attempts_and_selections_are_separated_by_user(): void
    {
        $mine = $this->createAttempt(['selected_at' => now()]);
        // 動画のチャンネルを登録したのは $this->user だが、ほかの人も自分の結果を保存できる
        $other = User::factory()->create(['email_verified_at' => now(), 'role' => User::ROLE_USER]);
        Sanctum::actingAs($other);
        $url = '/api/extension/transcriptions?video_id='.self::VIDEO_ID;

        $this->getJson($url)->assertOk()->assertJsonPath('positions', []);
        $id = $this->postJson('/api/extension/transcriptions', $this->payload(['user_id' => $this->user->id]))
            ->assertCreated()->json('attempt.id');
        $this->assertDatabaseHas('audio_transcriptions', ['id' => $id, 'user_id' => $other->id]);
        $this->getJson($url.'&sec=100')->assertJsonCount(1, 'attempts')->assertJsonPath('attempts.0.id', $id);

        $this->postJson("/api/extension/transcriptions/{$id}/select")->assertOk();
        $this->assertNotNull($mine->fresh()->selected_at);

        $this->postJson("/api/extension/transcriptions/{$mine->id}/select")->assertNotFound();
    }

    public function test_migration_assigns_existing_attempts_to_super_admin(): void
    {
        $superAdmin = User::factory()->create(['role' => User::ROLE_SUPER_ADMIN]);

        Schema::drop('audio_transcriptions');
        (require database_path('migrations/2026_12_29_000001_create_audio_transcriptions_table.php'))->up();
        DB::table('audio_transcriptions')->insert($this->payload(['id' => 'existing']));
        (require database_path('migrations/2026_12_29_000002_add_user_id_to_audio_transcriptions_table.php'))->up();

        $this->assertSame($superAdmin->id, AudioTranscription::find('existing')->user_id);
    }
}
