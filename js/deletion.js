import { validateState } from './domain.js?v=6bd2a0de4f0d';
import { deletionExpired, MAX_DELETION_HISTORY } from './history-retention.js?v=6bd2a0de4f0d';

/** Keep independent batches for seven days; never evict a recoverable deletion. */
export function deleteCharacters(state, ids, catalog, deletedAt = new Date().toISOString()) {
  const safe = validateState(state, catalog);
  const targets = new Set(ids);
  if (!targets.size || [...targets].some(id => !safe.chars.some(c => c.characterId === id))) throw new Error('削除対象が変わっています。選び直してください。');
  if (safe.deletionHistory.length >= MAX_DELETION_HISTORY) throw new Error('削除履歴の保存上限に達しました。履歴の復元または期限切れの整理後に削除してください。');
  const characters = safe.chars.flatMap((character, index) => {
    if (!targets.has(character.characterId)) return [];
    const before = safe.chars.slice(0, index).reverse().find(c => !targets.has(c.characterId));
    const after = safe.chars.slice(index + 1).find(c => !targets.has(c.characterId));
    return [{ index, beforeId: before?.characterId ?? null, afterId: after?.characterId ?? null, character }];
  });
  const history = { id: crypto.randomUUID(), deletedAt, originalCount: characters.length, characters };
  if (!Number.isFinite(Date.parse(deletedAt)) || deletionExpired(history)) throw new Error('削除日時が不正または復元期限を過ぎています。');
  return validateState({ ...safe, chars: safe.chars.filter(c => !targets.has(c.characterId)), deletionHistory: [...safe.deletionHistory, history] }, catalog);
}

export function undoCharacterDeletion(state, catalog, historyId, now = Date.now()) {
  const next = validateState(state, catalog, now);
  const history = historyId ? next.deletionHistory.find(h => h.id === historyId) : next.deletionHistory.at(-1);
  if (!history) throw new Error('この削除履歴は復元済み、または7日間の復元期限を過ぎています。');
  const existing = new Set(next.chars.map(c => c.characterId));
  let restored = 0, skipped = 0, previousInserted = null;
  const remaining = [];
  for (const entry of [...history.characters].sort((a, b) => a.index - b.index)) {
    const id = entry.character.characterId;
    if (existing.has(id)) { skipped++; remaining.push(entry); continue; }
    const after = next.chars.findIndex(c => c.characterId === entry.afterId);
    const before = next.chars.findIndex(c => c.characterId === entry.beforeId);
    const prior = next.chars.findIndex(c => c.characterId === previousInserted);
    const index = after >= 0 ? after : before >= 0 ? Math.max(before, prior) + 1 : Math.min(entry.index, next.chars.length);
    next.chars.splice(index, 0, entry.character);
    existing.add(id); previousInserted = id; restored++;
  }
  next.deletionHistory = next.deletionHistory.flatMap(h => h.id !== history.id ? [h] : remaining.length ? [{ ...h, characters: remaining }] : []);
  return { state: validateState(next, catalog, now), restored, skipped };
}
