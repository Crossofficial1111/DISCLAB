import { STORAGE_KEY, LEGACY_KEY, PREVIOUS_KEY, loadState } from './storage.js';

const keys = [STORAGE_KEY, LEGACY_KEY, PREVIOUS_KEY];
export async function connectCloudStorage(client, userId, recovery, catalog, { changed, status, failed }, interval = 4000) {
  if (!(await client.member(userId))) { const error = Error('このアカウントは利用許可待ちです。管理者に利用者IDを伝えてください。'); error.userId = userId; throw error; }
  const draftKey = `zzz:cloud-draft:${userId}`;
  const validate = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) throw Error('保存内容の形式を確認してください。');
    for (const key of keys) if (value[key] !== undefined && value[key] !== null && typeof value[key] !== 'string') throw Error('保存内容の形式を確認してください。');
    const result = loadState({ getItem: key => value[key] ?? null, setItem() {} }, catalog);
    if (result.blocked) throw Error(result.message);
  };
  const remote = await client.read(userId);
  let values = remote.payload ?? {}, revision = remote.revision, generation = 0, saved = 0, running = false, stopped = false, closed = false;
  validate(values);
  const stop = error => { stopped = true; failed(error.message); };
  let recoveryMessage = '';
  const draft = recovery.getItem(draftKey);
  if (draft) {
    const previous = JSON.parse(draft); validate(previous.values);
    if (JSON.stringify(previous.values) === JSON.stringify(values)) recovery.removeItem(draftKey);
    else { values = previous.values; stopped = true; recoveryMessage = '未送信の変更を復旧しました。バックアップを保存してから「サーバーの状態を読み直す」を選び、必要な設定を復元してください。'; }
  }
  async function flush() {
    if (running || stopped || closed) return;
    running = true;
    try {
      while (saved < generation && !closed) {
        const version = generation, snapshot = { ...values };
        status('アカウントに保存中…');
        const result = await client.save(revision, snapshot);
        revision = result.revision; saved = version;
        if (saved === generation) recovery.removeItem(draftKey);
      }
      if (!closed) status('アカウントに保存済み');
    } catch (error) { if (!closed) stop(error); }
    finally { running = false; }
  }
  const storage = {
    getItem: key => values[key] ?? null,
    setItem(key, value) {
      if (stopped || closed) throw Error('アカウント保存が停止しています。バックアップしてください。');
      if (!keys.includes(key)) throw Error('保存対象ではありません。');
      const candidate = { ...values, [key]: String(value) };
      if (new TextEncoder().encode(JSON.stringify(candidate)).length > 1900000) throw Error('保存容量を超えています。');
      validate(candidate);
      // Keep a recoverable copy before acknowledging a destructive UI transaction.
      recovery.setItem(draftKey, JSON.stringify({ revision, values: candidate }));
      values = candidate; generation++; queueMicrotask(flush);
    }
  };
  async function poll() {
    if (running || stopped || closed || saved < generation) return;
    running = true;
    try {
      const next = await client.read(userId);
      if (closed) return;
      if (next.revision !== revision) {
        if (saved < generation) throw Error('同時に編集されました。バックアップ後に再読み込みしてください。');
        validate(next.payload ?? {}); values = next.payload ?? {}; revision = next.revision; changed();
      }
    } catch (error) { if (!closed) stop(error); }
    finally { running = false; if (!stopped && saved < generation) void flush(); }
  }
  const timer = setInterval(poll, interval);
  const beforeUnload = event => { if (saved < generation) { event.preventDefault(); event.returnValue = ''; } };
  globalThis.window?.addEventListener?.('beforeunload', beforeUnload);
  return { storage, shared: true, cloud: true, recoveryMessage, pending: () => saved < generation, poll,
    close() { closed = true; clearInterval(timer); globalThis.window?.removeEventListener?.('beforeunload', beforeUnload); },
    discardDraft() { recovery.removeItem(draftKey); }
  };
}
