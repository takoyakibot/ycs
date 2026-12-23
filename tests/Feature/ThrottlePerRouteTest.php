<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/**
 * `throttle:N,M` 形式のレート制限がルートごとに独立していること（#1057）
 *
 * Laravel 標準の ThrottleRequests はユーザーID（未ログインならIP）だけをキーにするため、
 * 上限値の違うルート同士が1つのカウンターを共有してしまう。
 */
class ThrottlePerRouteTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Route::middleware('throttle:2,1')->get('/_test/throttle-a', fn () => 'a');
        Route::middleware('throttle:2,1')->get('/_test/throttle-b', fn () => 'b');
        Route::middleware('throttle:2,1')->post('/_test/throttle-a', fn () => 'a-post');
    }

    public function test_guest_counters_are_independent_per_route(): void
    {
        $this->get('/_test/throttle-a')->assertOk();
        $this->get('/_test/throttle-a')->assertOk();
        $this->get('/_test/throttle-a')->assertStatus(429);

        $this->get('/_test/throttle-b')->assertOk();
    }

    public function test_user_counters_are_independent_per_route(): void
    {
        $this->actingAs(User::factory()->create());

        $this->get('/_test/throttle-a')->assertOk();
        $this->get('/_test/throttle-a')->assertOk();
        $this->get('/_test/throttle-a')->assertStatus(429);

        $this->get('/_test/throttle-b')->assertOk();
    }

    public function test_same_uri_with_different_method_has_its_own_counter(): void
    {
        $this->get('/_test/throttle-a')->assertOk();
        $this->get('/_test/throttle-a')->assertOk();

        $this->withoutMiddleware(\App\Http\Middleware\VerifyCsrfToken::class)
            ->post('/_test/throttle-a')->assertOk();
    }

    public function test_route_parameters_share_one_counter(): void
    {
        Route::middleware('throttle:2,1')->get('/_test/throttle-param/{id}', fn ($id) => $id);

        // パラメータ違いで上限を回避できないこと（キーはURIの値ではなくルート定義）
        $this->get('/_test/throttle-param/1')->assertOk();
        $this->get('/_test/throttle-param/2')->assertOk();
        $this->get('/_test/throttle-param/3')->assertStatus(429);
    }
}
