const loopback = location => location?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname);
export function initializeLocalAccess(location = globalThis.location, store = globalThis.sessionStorage, history = globalThis.history) {
  if (!loopback(location)) return;
  const match = /^#local-key=([a-f0-9]{64})$/.exec(location.hash);
  if (!match) return;
  store.setItem('zzz:local-access', match[1]);
  history.replaceState(null, '', location.pathname + location.search + '#dashboard');
}
export function localAccessHeaders(location = globalThis.location, store = globalThis.sessionStorage) {
  if (!loopback(location)) return {};
  const key = store?.getItem('zzz:local-access');
  return /^[a-f0-9]{64}$/.test(key ?? '') ? { 'X-ZZZ-Local-Key': key } : {};
}
