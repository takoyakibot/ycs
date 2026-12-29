/** 照合APIの候補を、候補ポップアップ・挿入用の形にする */
export function toCandidateItem(c) {
  // マスタ未登録の候補は元の表記（text）を優先する
  const title = c.song_title || c.text || c.normalized_text || '';
  return {
    type: 'candidate',
    label: title,
    artist: c.song_artist || '',
    // 挿入値はタイムスタンプの表記慣習（「曲名 / アーティスト」）に合わせる
    insertValue: c.song_artist ? `${title} / ${c.song_artist}` : title,
    similarity: c.similarity,
  };
}
