<?php

use App\Models\User;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * 文字起こしを保存した人。結果と選択を人ごとに分け、ほかの人の選択を上書きしないようにする
     */
    public function up(): void
    {
        Schema::table('audio_transcriptions', function (Blueprint $table) {
            $table->unsignedBigInteger('user_id')->nullable()->after('id');
            $table->foreign('user_id')->references('id')->on('users')->cascadeOnDelete();
        });

        // これまでの結果は、機能を試していたスーパー管理者が保存したもの
        $ownerId = DB::table('users')->where('role', User::ROLE_SUPER_ADMIN)->orderBy('id')->value('id');
        if ($ownerId !== null) {
            DB::table('audio_transcriptions')->whereNull('user_id')->update(['user_id' => $ownerId]);
        }
    }

    public function down(): void
    {
        Schema::table('audio_transcriptions', function (Blueprint $table) {
            $table->dropForeign(['user_id']);
            $table->dropColumn('user_id');
        });
    }
};
