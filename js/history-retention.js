export const DELETION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_DELETION_HISTORY = 100;
export const deletionExpiresAt = history => Date.parse(history.deletedAt) + DELETION_RETENTION_MS;
export const deletionExpired = (history, now = Date.now()) => deletionExpiresAt(history) <= now;

/** Clean only expired deletion snapshots; never change character data or malformed JSON. */
export function cleanExpiredDeletionSnapshots(value, now = Date.now()) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (value.app === 'zzz-disc-lab' && value.state) return { ...value, state: cleanExpiredDeletionSnapshots(value.state, now) };
  if (value.schemaVersion !== 1 || !Array.isArray(value.chars)) return value;
  const next = { ...value };
  if (Array.isArray(value.deletionHistory)) next.deletionHistory = value.deletionHistory.filter(history => !history || !deletionExpired(history, now));
  if (value.lastDeletion && deletionExpired(value.lastDeletion, now)) next.lastDeletion = null;
  return next;
}
