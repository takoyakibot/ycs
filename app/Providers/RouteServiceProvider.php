<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Foundation\Support\Providers\RouteServiceProvider as ServiceProvider;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Route;

class RouteServiceProvider extends ServiceProvider
{
    /**
     * The path to your application's "home" route.
     *
     * Typically, users are redirected here after authentication.
     *
     * @var string
     */
    public const HOME = '/manage';

    /**
     * Define your route model bindings, pattern filters, and other route configuration.
     */
    public function boot(): void
    {
        // api グループ全体の安全網。/api/* の全ルートで1つの枠を共有するため、
        // 個別ルートの上限（候補取得60回/分など）より十分大きくしておく
        RateLimiter::for('api', function (Request $request) {
            return Limit::perMinute(300)->by($request->user()?->id ?: $request->ip());
        });

        // 楽曲候補・サジェストのレート制限。
        // `throttle:N,M` 形式はユーザーID（未ログインならIP）だけをキーにするため、
        // ルートをまたいで1つのカウンターを共有してしまう（打鍵ごとのサジェストが候補取得の枠を食う）。
        // 名前付きリミッターはキーにリミッター名が入るので、用途ごとに独立した枠になる。
        // 照合1回の処理時間は約0.2秒（指紋約5千件時点）
        RateLimiter::for('public-match', fn (Request $request) => [
            Limit::perMinute(60)->by($request->ip()),
            Limit::perDay(1000)->by('day:'.$request->ip()),
        ]);

        RateLimiter::for('public-suggest', fn (Request $request) => [
            Limit::perMinute(120)->by($request->ip()),
            Limit::perDay(2000)->by('day:'.$request->ip()),
        ]);

        RateLimiter::for('song-match', fn (Request $request) => Limit::perMinute(60)->by($request->user()?->id ?: $request->ip()));

        RateLimiter::for('song-suggest', fn (Request $request) => Limit::perMinute(120)->by($request->user()?->id ?: $request->ip()));

        $this->routes(function () {
            Route::middleware('api')
                ->prefix('api')
                ->group(base_path('routes/api.php'));

            Route::middleware('web')
                ->group(base_path('routes/web.php'));
        });
    }
}
