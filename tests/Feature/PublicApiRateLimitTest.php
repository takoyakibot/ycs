<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Tests\TestCase;

/**
 * 公開API（楽曲候補・サジェスト）のレート制限
 */
class PublicApiRateLimitTest extends TestCase
{
    use RefreshDatabase;

    public function test_subtitle_matches_allows_60_requests_per_minute(): void
    {
        for ($i = 0; $i < 60; $i++) {
            $this->postJson('/api/public/subtitle-matches', ['subtitle_text' => 'あいうえお'])
                ->assertOk();
        }

        $this->postJson('/api/public/subtitle-matches', ['subtitle_text' => 'あいうえお'])
            ->assertStatus(429);
    }

    public function test_song_suggest_does_not_consume_subtitle_matches_quota(): void
    {
        for ($i = 0; $i < 70; $i++) {
            $this->getJson('/api/public/song-suggest?q=test')->assertOk();
        }

        $this->postJson('/api/public/subtitle-matches', ['subtitle_text' => 'あいうえお'])
            ->assertOk();
    }

    public function test_other_throttled_routes_do_not_consume_subtitle_matches_quota(): void
    {
        // throttle:N,M 形式のルート（同じIPキーを共有する）を上限まで叩いても影響しない
        for ($i = 0; $i < 10; $i++) {
            $this->getJson('/api/extension/subtitle-targets');
        }

        $this->postJson('/api/public/subtitle-matches', ['subtitle_text' => 'あいうえお'])
            ->assertOk();
    }

    public function test_public_limiters_have_daily_cap(): void
    {
        $request = Request::create('/', 'GET', server: ['REMOTE_ADDR' => '203.0.113.1']);

        $match = RateLimiter::limiter('public-match')($request);
        $suggest = RateLimiter::limiter('public-suggest')($request);

        $this->assertSame([60, 1000], array_map(fn ($l) => $l->maxAttempts, $match));
        $this->assertSame([120, 2000], array_map(fn ($l) => $l->maxAttempts, $suggest));
        $this->assertSame(300, RateLimiter::limiter('api')($request)->maxAttempts);
    }
}
