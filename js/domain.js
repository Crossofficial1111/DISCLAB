import { emptySetPlan, validateSetPlan } from './set-plan.js?v=6bd2a0de4f0d';
import { deletionExpired, MAX_DELETION_HISTORY } from './history-retention.js?v=6bd2a0de4f0d';
export const SCHEMA_VERSION = 1;
const fail = message => { throw new Error(message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const boundedInt = (value, max = 999999) => Number.isInteger(value) && value >= 0 && value <= max;

export function createState() {
  return { schemaVersion: SCHEMA_VERSION, chars: [], customStages: null, economy: { hiFi: 0, salvage: 0, mode: 'slot' }, deletionHistory: [] };
}

export function createCharacter(characterId, rules) {
  return { characterId, setPlan: emptySetPlan(), slots: rules.mainBySlot.map((mains, i) => ({ discId: '', main: i < 3 ? mains[0] : '', subs: [], priority: 'normal', done: false, note: '' })) };
}

export function validateStages(stages, catalog) {
  if (!Array.isArray(stages) || stages.length === 0 || stages.length > 100) fail('ステージは1〜100件必要です。');
  const ids = new Set();
  return stages.map(stage => {
    if (!object(stage) || typeof stage.id !== 'string' || !/^[a-z0-9-]{1,80}$/.test(stage.id) || ids.has(stage.id)) fail('ステージIDが不正または重複しています。');
    ids.add(stage.id);
    if (typeof stage.name !== 'string' || !stage.name.trim() || stage.name.length > 120) fail('ステージ名を確認してください。');
    if (!Array.isArray(stage.discIds) || stage.discIds.length !== 2 || new Set(stage.discIds).size !== 2 || stage.discIds.some(id => !catalog.discs.some(d => d.id === id))) fail('各ステージには異なる既知のディスク2種類が必要です。');
    return { id: stage.id, name: stage.name.trim(), discIds: [...stage.discIds], nameVerified: stage.nameVerified === true, note: typeof stage.note === 'string' ? stage.note.slice(0, 300) : '' };
  });
}

/** Validate and project onto the schema; never merge untrusted object keys. */
export function validateState(raw, catalog, now = Date.now()) {
  if (!object(raw) || raw.schemaVersion !== SCHEMA_VERSION) fail('対応していないバックアップ形式です。');
  if (!Array.isArray(raw.chars) || raw.chars.length > catalog.characters.length) fail('キャラクターデータが不正です。');
  const seen = new Set();
  const { rules } = catalog;
  const chars = raw.chars.map(char => {
    if (!object(char) || !catalog.characters.some(c => c.id === char.characterId)) fail('不明なキャラクターが含まれています。元データを保持しました。');
    if (seen.has(char.characterId)) fail('同じキャラクターが重複しています。');
    seen.add(char.characterId);
    if (!Array.isArray(char.slots) || char.slots.length !== 6) fail('キャラクターには6部位が必要です。');
    const plan = validateSetPlan(char.setPlan, catalog);
    return { characterId: char.characterId, setPlan: plan, slots: char.slots.map((slot, index) => {
      if (!object(slot) || typeof slot.discId !== 'string' || (slot.discId && !catalog.discs.some(d => d.id === slot.discId))) fail('不明なディスクが含まれています。');
      if (!(index >= 3 && slot.main === '') && !rules.mainBySlot[index].includes(slot.main)) fail(`${index + 1}番に設定できないメインステータスです。`);
      if (!Array.isArray(slot.subs) || slot.subs.length > rules.maxSubs) fail('サブステータスは最大4種類です。');
      const subSeen = new Set();
      const subs = slot.subs.map(sub => {
        if (!object(sub) || !rules.subStats.includes(sub.stat) || sub.stat === slot.main || subSeen.has(sub.stat)) fail('サブステータスの重複またはメインとの競合があります。');
        subSeen.add(sub.stat);
        if (!boundedInt(sub.rolls, rules.maxRolls)) fail('目標強化回数は0〜5の整数です。');
        return { stat: sub.stat, rolls: sub.rolls };
      });
      if (subs.reduce((sum, sub) => sum + sub.rolls, 0) > rules.maxRolls) fail('目標強化回数の合計は5回までです。');
      if (!rules.priorities.some(p => p.id === slot.priority) || typeof slot.done !== 'boolean' || typeof slot.note !== 'string' || slot.note.length > 1000) fail('優先度・完了状態・メモが不正です。');
      return { discId: slot.discId, main: slot.main, subs, priority: slot.priority, done: slot.done, note: slot.note };
    }) };
  });
  if (!object(raw.economy) || !boundedInt(raw.economy.hiFi) || !boundedInt(raw.economy.salvage) || !['slot', 'random'].includes(raw.economy.mode)) fail('原盤の予算設定が不正です。');
  let histories = raw.deletionHistory;
  if (histories === undefined) histories = raw.lastDeletion == null ? [] : [{ ...raw.lastDeletion, id: `legacy-${raw.lastDeletion.deletedAt}` }];
  if (!Array.isArray(histories) || histories.length > MAX_DELETION_HISTORY) fail('削除履歴の件数が不正です。');
  const historyIds = new Set();
  const deletionHistory = histories.flatMap(history => {
    if (!object(history) || typeof history.id !== 'string' || !/^[a-zA-Z0-9:._-]{1,100}$/.test(history.id) || historyIds.has(history.id) || typeof history.deletedAt !== 'string' || history.deletedAt.length > 40 || !Number.isFinite(Date.parse(history.deletedAt))) fail('削除履歴のID・日時が不正です。');
    historyIds.add(history.id);
    if (deletionExpired(history, now)) return [];
    if (!Array.isArray(history.characters) || !history.characters.length || history.characters.length > catalog.characters.length) fail('削除の取り消し履歴が不正です。');
    const originalCount = history.originalCount ?? history.characters.length;
    if (!boundedInt(originalCount, catalog.characters.length) || originalCount < history.characters.length) fail('削除時の人数が不正です。');
    const indexes = new Set();
    for (const entry of history.characters) {
      if (!object(entry) || !boundedInt(entry.index, catalog.characters.length - 1) || indexes.has(entry.index)) fail('削除履歴の順序が不正です。');
      indexes.add(entry.index);
      for (const key of ['beforeId', 'afterId']) if (entry[key] != null && (entry[key] === entry.character?.characterId || !catalog.characters.some(c => c.id === entry[key]))) fail('削除履歴の位置情報が不正です。');
      if (entry.beforeId && entry.beforeId === entry.afterId) fail('削除履歴の位置情報が重複しています。');
    }
    const checked = validateState({ ...raw, chars: history.characters.map(entry => entry.character), deletionHistory: [], lastDeletion: null }, catalog, now).chars;
    return [{ id: history.id, deletedAt: new Date(history.deletedAt).toISOString(), originalCount, characters: checked.map((character, i) => ({ index: history.characters[i].index, beforeId: history.characters[i].beforeId ?? null, afterId: history.characters[i].afterId ?? null, character })) }];
  });
  return { schemaVersion: SCHEMA_VERSION, chars, customStages: raw.customStages === null ? null : validateStages(raw.customStages, catalog), economy: { hiFi: raw.economy.hiFi, salvage: raw.economy.salvage, mode: raw.economy.mode }, deletionHistory };
}

export function lookupName(items, name) {
  return items.find(item => item.name === name || item.aliases?.includes(name));
}

export function parseStageText(value, catalog) {
  if (typeof value !== 'string' || value.length > 50000) fail('ステージ設定が長すぎます。');
  const rows = value.split(/\r?\n/).filter(row => row.trim());
  return validateStages(rows.map((row, index) => {
    const parts = row.split('|').map(s => s.trim());
    if (parts.length !== 3 || parts.some(p => !p)) fail(`${index + 1}行目は「ステージ名 | セットA | セットB」で入力してください。`);
    const discs = parts.slice(1).map(name => lookupName(catalog.discs, name));
    if (discs.some(d => !d)) fail(`${index + 1}行目に不明なセット名があります。先にdata/discs.jsonを更新してください。`);
    return { id: `custom-${index + 1}`, name: parts[0], discIds: discs.map(d => d.id), nameVerified: false, note: 'ユーザー設定' };
  }), catalog);
}

export function migrateLegacy(raw, catalog) {
  if (!object(raw) || !Array.isArray(raw.chars) || typeof raw.config !== 'string') fail('旧形式のデータが不正です。');
  const next = createState();
  next.chars = raw.chars.map(char => {
    const agent = lookupName(catalog.characters, char.name);
    if (!agent) fail(`旧データの「${String(char.name).slice(0, 80)}」は現在のマスターにありません。元データを保持しました。`);
    if (!Array.isArray(char.slots) || char.slots.length !== 6) fail('旧データの部位数が不正です。');
    return { characterId: agent.id, slots: char.slots.map(slot => {
      const disc = slot.disc && slot.disc !== '未設定' ? lookupName(catalog.discs, slot.disc) : null;
      if (slot.disc && slot.disc !== '未設定' && !disc) fail(`旧データのディスク「${slot.disc}」が見つかりません。`);
      if (!Array.isArray(slot.subs)) fail('旧データのサブステータスが不正です。');
      return { discId: disc?.id || '', main: slot.main === '指定なし' ? '' : slot.main, subs: slot.subs.map(stat => ({ stat, rolls: 0 })), priority: slot.priority === '最優先' ? 'high' : slot.priority === '低' ? 'low' : 'normal', done: slot.done, note: slot.note ?? '' };
    }) };
  });
  // Exact old default supplied with the app is upgraded; explicit user edits survive.
  if (raw.config.trim() !== catalog.legacyConfig.trim()) next.customStages = parseStageText(raw.config, catalog);
  return validateState(next, catalog);
}

export function readBackup(raw, catalog, now = Date.now()) {
  if (raw?.app === 'zzz-disc-lab' && raw.formatVersion === 1) return validateState(raw.state, catalog, now);
  if (raw?.schemaVersion !== undefined) return validateState(raw, catalog, now);
  return migrateLegacy(raw, catalog);
}
