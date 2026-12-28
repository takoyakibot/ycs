<?php

use App\Http\Controllers\AudioTranscriptionApiController;
use App\Http\Controllers\ChatReplayApiController;
use App\Http\Controllers\HighlightDetectionApiController;
use App\Http\Controllers\PublicSubtitleApiController;
use App\Http\Controllers\SpectralApiController;
use App\Http\Controllers\SubtitleApiController;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| API Routes
|--------------------------------------------------------------------------
|
| Here is where you can register API routes for your application. These
| routes are loaded by the RouteServiceProvider and all of them will
| be assigned to the "api" middleware group. Make something great!
|
*/

Route::middleware('auth:sanctum')->get('/user', function (Request $request) {
    return $request->user();
});

// 公開API（認証不要・IPスロットル）
Route::post('public/subtitle-matches', [PublicSubtitleApiController::class, 'match'])
    ->middleware('throttle:public-match');
Route::get('public/song-suggest', [SubtitleApiController::class, 'songSuggest'])
    ->middleware('throttle:public-suggest');

// Chrome拡張用API（Sanctumトークン認証）
Route::middleware(['auth:sanctum', 'admin'])->group(function () {
    Route::post('manage/archives/subtitles/store', [SubtitleApiController::class, 'store'])
        ->middleware('throttle:30,1');

    Route::post('extension/highlights/detect', [HighlightDetectionApiController::class, 'detect'])
        ->middleware('throttle:10,1');

    Route::get('extension/subtitle-matches', [SubtitleApiController::class, 'matchByPosition'])
        ->middleware('throttle:song-match');

    Route::get('extension/subtitle-targets', [SubtitleApiController::class, 'subtitleTargets'])
        ->middleware('throttle:10,1');

    Route::get('extension/scan-targets', [SubtitleApiController::class, 'scanTargets'])
        ->middleware('throttle:10,1');

    Route::post('extension/subtitles/unavailable', [SubtitleApiController::class, 'markSubtitlesUnavailable'])
        ->middleware('throttle:30,1');

    Route::post('extension/spectral-data', [SpectralApiController::class, 'store'])
        ->middleware('throttle:30,1');

    Route::post('extension/chat-replay-data', [ChatReplayApiController::class, 'store'])
        ->middleware('throttle:30,1');

    Route::get('extension/transcriptions', [AudioTranscriptionApiController::class, 'index'])
        ->middleware('throttle:song-match');

    Route::post('extension/transcriptions', [AudioTranscriptionApiController::class, 'store'])
        ->middleware('throttle:song-match');

    Route::post('extension/transcriptions/{transcription}/select', [AudioTranscriptionApiController::class, 'select'])
        ->middleware('throttle:song-match');

    Route::get('extension/timestamp-status', [SubtitleApiController::class, 'timestampStatus'])
        ->middleware('throttle:30,1');

    Route::get('extension/song-suggest', [SubtitleApiController::class, 'songSuggest'])
        ->middleware('throttle:song-suggest');
});
