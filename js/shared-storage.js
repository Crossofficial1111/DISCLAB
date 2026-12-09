import { STORAGE_KEY, LEGACY_KEY, PREVIOUS_KEY, loadState } from './storage.js?v=6bd2a0de4f0d';
import { localAccessHeaders } from './local-access.js?v=6bd2a0de4f0d';

const keys = [STORAGE_KEY, LEGACY_KEY, PREVIOUS_KEY];

// A synchronous Storage facade keeps domain transactions atomic in the UI;
// network writes are serialized and protected by server-side compare-and-swap.
export async function connectStorage(local, catalog, { changed, status, failed }, fetcher = fetch) {
  const request = async (method = 'GET', body) => {
    const response = await fetcher('/api/state', { method, cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: { ...localAccessHeaders(), ...(body ? { 'Content-Type': 'application/json', 'X-ZZZ-State': '1' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    if (!response.ok) {
      const error = new Error(response.status === 401 ? 'PC内の接続認証が必要です。起動中のZZZ DISC LABのメニューから「ブラウザで開く」を選ぶか、専用アプリを開き直してください。' : response.status === 409 ? '別の画面で先に保存されました。手元の変更をバックアップし、再読み込みしてください。' : `共有保存に接続できません (${response.status})。バックアップ後に再読み込みしてください。`);
      error.status = response.status; throw error;
    }
    return response.json();
  };
  let remote;
  try { remote = await request(); }
  catch (error) {
    // Static hosting remains supported; connection failures must not silently fork data.
    if (!/\((403|404)\)/.test(error.message)) throw error;
    return { storage: local, shared: false, pending: () => false };
  }
  const readLocal = () => Object.fromEntries(keys.map(key => [key, local.getItem(key)]));
  const original = readLocal();
  let values = remote.values ?? original;
  let revision = remote.revision, generation = 0, saved = 0, running = false, stopped = false;
  const validate = data => {
    const result = loadState({ getItem: key => data[key] ?? null, setItem: () => {} }, catalog);
    if (result.blocked) throw new Error(result.message);
  };
  validate(values);
  const stop = error => { stopped = true; failed(error.message); };
  const flush = async () => {
    if (running || stopped) return;
    running = true;
    try {
      while (saved < generation) {
        const version = generation;
        status('共有先に保存中…');
        const snapshot = { ...values };
        let result;
        try { result = await request('PUT', { revision, values: snapshot }); }
        catch (error) {
          if (error.status !== 409) throw error;
          const latest = await request();
          // Several open clients may expire the same history simultaneously.
          if (!latest.values || keys.some(key => (latest.values[key] ?? null) !== (snapshot[key] ?? null))) throw error;
          result = latest;
        }
        revision = result.revision; saved = version;
      }
      status('共有保存済み');
    } catch (error) { stop(error); }
    finally { running = false; }
  };
  const storage = {
    getItem: key => values[key] ?? null,
    setItem(key, value) {
      if (stopped) throw new Error('共有保存が停止しています。');
      if (!keys.includes(key)) throw new Error('Unknown storage key');
      const candidate = { ...values, [key]: String(value) };
      if (new TextEncoder().encode(JSON.stringify({ revision, values: candidate })).length > 2_000_000) throw new Error('共有保存の容量上限です。データをバックアップしてください。削除履歴は期限まで保持します。');
      values = candidate; generation++;
      // Batch restore's PREVIOUS_KEY and state writes in one request.
      queueMicrotask(flush);
    }
  };
  if (!remote.values && (original[STORAGE_KEY] || original[LEGACY_KEY])) {
    generation++; await flush();
    if (stopped) throw new Error('既存データの共有保存への移行に失敗しました。元データは保持しています。');
  }
  const timer = setInterval(async () => {
    if (running || stopped || saved < generation) return;
    running = true;
    try {
      const next = await request();
      if (next.revision !== revision) {
        const incoming = next.values ?? {};
        validate(incoming);
        // Edits may have occurred while GET was in flight. Do not replace them.
        if (saved < generation) throw new Error('別の画面と同時に編集されました。バックアップ後に再読み込みしてください。');
        values = incoming; revision = next.revision; changed();
      }
    } catch (error) { stop(error); }
    finally { running = false; if (!stopped && saved < generation) void flush(); }
  }, 2000);
  window.addEventListener('beforeunload', event => {
    if (saved < generation) { event.preventDefault(); event.returnValue = ''; }
  });
  return { storage, shared: true, pending: () => saved < generation, close: () => clearInterval(timer) };
}
