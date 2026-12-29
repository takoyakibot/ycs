<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class AudioTranscription extends Model
{
    /**
     * 同じ曲頭とみなす開始位置のずれ（秒）
     *
     * 文字起こしの後にタイムスタンプを数秒動かしても、結果を引き継げるようにする
     */
    public const SAME_POSITION_SEC = 10;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = [
        'id',
        'user_id',
        'video_id',
        'start_sec',
        'duration_sec',
        'text',
        'model',
        'settings',
        'playback_rate',
        'selected_at',
    ];

    protected $casts = [
        'user_id' => 'integer',
        'start_sec' => 'integer',
        'duration_sec' => 'integer',
        'playback_rate' => 'float',
        'selected_at' => 'datetime',
    ];

    protected static function booted(): void
    {
        static::creating(function (AudioTranscription $model) {
            if (empty($model->id)) {
                $model->id = Str::ulid();
            }
        });
    }

    public function scopeOwnedBy(Builder $query, int $userId): Builder
    {
        return $query->where('user_id', $userId);
    }

    public function scopeAtPosition(Builder $query, string $videoId, int $sec): Builder
    {
        return $query->where('video_id', $videoId)
            ->whereBetween('start_sec', [max(0, $sec - self::SAME_POSITION_SEC), $sec + self::SAME_POSITION_SEC]);
    }
}
