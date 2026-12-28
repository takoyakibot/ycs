<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * 曲頭の録音を文字起こしした結果。同じ位置を何度か試した結果をすべて残す
     */
    public function up(): void
    {
        Schema::create('audio_transcriptions', function (Blueprint $table) {
            $table->string('id', 26)->primary();
            $table->string('video_id', 11);
            $table->unsignedInteger('start_sec');
            $table->unsignedSmallInteger('duration_sec');
            $table->text('text');
            // 文字起こしのモデルと設定、録音時の再生速度（結果の良し悪しを後から比べるため）
            $table->string('model', 50);
            $table->string('settings', 50);
            $table->decimal('playback_rate', 3, 2)->default(1);
            // 人がこの試行を選んだ日時。選ばれていなければ候補の類似度で自動的に決める
            $table->timestamp('selected_at')->nullable();
            $table->timestamps();

            $table->index(['video_id', 'start_sec']);

            // archivesへの外部キーは張らない（#622）。アーカイブ更新はDELETE→再INSERT方式のため、
            // cascadeにすると更新のたびに消える
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('audio_transcriptions');
    }
};
