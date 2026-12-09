import { deletionExpiresAt, deletionExpired } from './history-retention.js?v=6bd2a0de4f0d';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const dateFormatter = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export const deletionDateLabel = value => dateFormatter.format(new Date(value));
export function deletionTimeLeft(expires, now = Date.now()) {
  const remaining = Math.max(0, expires - now);
  if (!remaining) return '復元期限切れ';
  const days = Math.floor(remaining / 86400000), hours = Math.floor(remaining % 86400000 / 3600000);
  if (days) return `残り${days}日${hours}時間`;
  if (hours) return `残り${hours}時間${Math.floor(remaining % 3600000 / 60000)}分`;
  return `残り${Math.max(1, Math.ceil(remaining / 60000))}分`;
}

export function renderDeletionHistory(state, catalog, now = Date.now()) {
  const histories = state.deletionHistory.filter(history => !deletionExpired(history, now)).slice().reverse();
  const registered = new Set(state.chars.map(c => c.characterId));
  return `<section class="panel data-panel deletion-history" id="deletion-history" aria-labelledby="deletion-history-title" tabindex="-1"><div class="history-heading"><h2 id="deletion-history-title">削除したデータを元に戻す</h2><span class="badge muted">${histories.length}件の履歴</span></div><p class="history-retention-note"><strong>削除から7日を過ぎると、ここから元に戻すことはできません。</strong>通知を閉じても、期限内はここから復元できます。</p><p class="settings-help">日時は日本時間です。期限切れの履歴は、画面を開いている間または次回アクセス時に整理します。サーバー上で7日後に自動削除する方式ではありません。起動やバックアップの読み込みで期限は延長されません。</p>${histories.length ? `<div class="deletion-history-list">${histories.map((history, i) => {
    const expires = deletionExpiresAt(history);
    const available = history.characters.filter(entry => !registered.has(entry.character.characterId)).length;
    const skipped = history.characters.length - available;
    return `<details class="deletion-history-entry" id="deletion-${esc(history.id)}" tabindex="-1" ${i === 0 ? 'open' : ''}><summary><span><strong>${history.originalCount}人の登録を削除</strong><time datetime="${esc(history.deletedAt)}">${deletionDateLabel(history.deletedAt)}</time></span><span class="history-countdown" data-deletion-expires="${expires}">${deletionTimeLeft(expires, now)}</span></summary><div class="history-entry-body"><dl class="history-dates"><dt>削除日時</dt><dd><time datetime="${esc(history.deletedAt)}">${deletionDateLabel(history.deletedAt)}</time></dd><dt>復元期限</dt><dd><time datetime="${new Date(expires).toISOString()}">${deletionDateLabel(expires)}</time></dd></dl><div class="history-characters" role="list" aria-label="削除したキャラクター">${history.characters.map(entry => {
      const agent = catalog.characters.find(c => c.id === entry.character.characterId);
      return `<div class="history-character" role="listitem"><img src="${esc(agent.image)}" alt="${esc(agent.name)}の顔アイコン" width="36" height="36" loading="lazy"><span><strong>${esc(agent.name)}</strong><small>${registered.has(agent.id) ? '登録済み・現在の設定を保持' : '未復元・6部位の設定を保存'}</small></span></div>`;
    }).join('')}</div><div class="history-restore-actions"><p>未復元 ${history.characters.length}人${skipped ? ` ／ ${skipped}人は登録済みのため上書きしません。履歴は期限まで残します。` : ''}</p><button class="button" data-history-restore="${esc(history.id)}" ${available ? '' : 'disabled'}>この削除を元に戻す${available ? `（${available}人）` : '（全員登録済み）'}</button></div></div></details>`;
  }).join('')}</div>` : '<div class="history-empty">復元できる削除履歴はありません。キャラクターを削除すると、7日間ここに表示されます。</div>'}</section>`;
}
