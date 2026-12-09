import { createState, readBackup, validateState } from './domain.js?v=6bd2a0de4f0d';
import { cleanExpiredDeletionSnapshots } from './history-retention.js?v=6bd2a0de4f0d';

export const STORAGE_KEY = 'zzz-disc-lab:v1';
export const LEGACY_KEY = 'zzz-disc-lab';
export const PREVIOUS_KEY = 'zzz-disc-lab:before-restore';

export function loadState(storage, catalog) {
  try {
    const current = storage.getItem(STORAGE_KEY);
    if (current !== null) return { state: validateState(JSON.parse(current), catalog), message: '', blocked: false };
    const legacy = storage.getItem(LEGACY_KEY);
    if (legacy !== null) {
      const state = readBackup(JSON.parse(legacy), catalog);
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
      return { state, message: '旧バージョンの厳選状況を移行しました。旧データも保持しています。', blocked: false };
    }
    return { state: createState(), message: '', blocked: false };
  } catch (error) {
    return { state: createState(), message: `保存データを読み込めませんでした。上書きせず保全しています。${error.message}`, blocked: true };
  }
}

export function saveState(storage, state, catalog) {
  const safe = validateState(state, catalog);
  storage.setItem(STORAGE_KEY, JSON.stringify(safe));
}

export function restoreState(storage, incoming, previous, catalog) {
  const next = readBackup(incoming, catalog);
  // Preserve raw storage too when loading had failed; never overwrite corrupt input silently.
  const raw = storage.getItem(STORAGE_KEY) ?? storage.getItem(LEGACY_KEY);
  storage.setItem(PREVIOUS_KEY, raw ?? JSON.stringify(previous));
  saveState(storage, next, catalog);
  return next;
}

export function backupPayload(state) {
  return { app: 'zzz-disc-lab', formatVersion: 1, exportedAt: new Date().toISOString(), state };
}

export function purgeExpiredDeletionStorage(storage, now = Date.now()) {
  let changed = false;
  for (const key of [STORAGE_KEY, PREVIOUS_KEY, LEGACY_KEY]) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    let parsed;
    try { parsed = JSON.parse(raw); } catch { continue; }
    const clean = cleanExpiredDeletionSnapshots(parsed, now);
    if (JSON.stringify(clean) !== JSON.stringify(parsed)) {
      storage.setItem(key, JSON.stringify(clean)); changed = true;
    }
  }
  return changed;
}
