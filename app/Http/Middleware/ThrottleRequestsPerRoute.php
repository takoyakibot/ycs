<?php

namespace App\Http\Middleware;

use Illuminate\Routing\Middleware\ThrottleRequests;

/**
 * `throttle:N,M` 形式のレート制限を、ルートごとに独立したカウンターにする。
 *
 * Laravel 標準の ThrottleRequests は、キーがユーザーID（未ログインならドメインとIP）だけで
 * ルートを含まない。そのため上限値の違うルート同士が1つのカウンターを共有し、
 * あるルートを叩くと無関係な別ルートまで 429 になっていた（#1057）。
 *
 * キーにルート定義（HTTPメソッドとURIのパターン）を加える。URIの実際の値ではなく
 * パターンを使うので、ルートパラメータを変えて上限を回避することはできない。
 * 名前付きリミッター（`throttle:public-match` など）は別の経路でキーを作るため影響しない。
 */
class ThrottleRequestsPerRoute extends ThrottleRequests
{
    protected function resolveRequestSignature($request)
    {
        $signature = parent::resolveRequestSignature($request);
        $route = $request->route();

        return sha1($signature.'|'.implode(',', $route->methods()).'|'.$route->uri());
    }
}
