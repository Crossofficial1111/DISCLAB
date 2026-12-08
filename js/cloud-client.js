// Supabase Auth/PostgREST over HTTPS. No administrator key is used by this client.
export function createCloudClient(config, sessionStore, fetcher = fetch) {
  const base = new URL(config.url);
  if (base.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(base.hostname) || base.pathname !== '/' || base.username || base.password || base.search || base.hash || !/^sb_publishable_[\w-]+$/.test(config.publishableKey)) throw Error('アカウント接続設定を確認してください。');
  const key = `zzz:auth:${base.hostname}`;
  let session = null, refreshing;
  try { session = JSON.parse(sessionStore.getItem(key)); } catch { sessionStore.removeItem(key); }
  const clear = () => { session = null; sessionStore.removeItem(key); };
  async function request(path, { method = 'GET', body, token } = {}) {
    const response = await fetcher(new URL(path, base).href, { method, cache: 'no-store', signal: AbortSignal.timeout(12000),
      headers: { apikey: config.publishableKey, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const error = Error(data?.message === 'Save rate limit' ? '短時間の保存回数が上限に達しました。変更は手元に保持しています。バックアップを保存し、1分以上待ってからサーバーの状態を読み直してください。' : data?.code === '40001' ? '別の画面で先に保存されました。バックアップしてから再読み込みしてください。' : response.status === 401 ? 'ログインの有効期限が切れました。バックアップしてから再ログインしてください。' : response.status === 403 ? 'メンテナンスまたは利用制限により保存先に接続できません。未送信の変更がある場合はバックアップを保存してください。' : 'アカウントへの接続に失敗しました。接続状態と利用許可を確認してください。');
      error.status = response.status; error.code = data?.code; throw error;
    }
    return data;
  }
  function remember(data) {
    if (!data?.access_token || !data?.refresh_token || !data?.user?.id) throw Error('ログイン情報を確認できません。');
    session = { access_token: data.access_token, refresh_token: data.refresh_token, user: { id: data.user.id }, expires_at: data.expires_at ?? Math.floor(Date.now() / 1000) + data.expires_in };
    sessionStore.setItem(key, JSON.stringify(session));
    return session.user;
  }
  async function token() {
    if (!session) throw Error('ログインしてください。');
    if (session.expires_at * 1000 < Date.now() + 60000) {
      refreshing ??= request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh_token } }).then(remember).finally(() => { refreshing = null; });
      await refreshing;
    }
    return session.access_token;
  }
  const authenticated = async (path, options = {}) => request(path, { ...options, token: await token() });
  return {
    async user() {
      if (!session) return null;
      try { const user = await authenticated('/auth/v1/user'); if (user.id !== session.user.id) throw Error('アカウントが一致しません。'); return user; }
      catch (error) { if (error.status === 401 || error.status === 400) clear(); throw error; }
    },
    async begin(redirect) {
      const bytes = crypto.getRandomValues(new Uint8Array(48));
      const verifier = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const challenge = btoa(String.fromCharCode(...digest)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
      sessionStore.setItem(`${key}:pkce`, JSON.stringify({ verifier, created: Date.now() }));
      const url = new URL('/auth/v1/authorize', base);
      url.search = new URLSearchParams({ provider: 'discord', redirect_to: redirect, code_challenge: challenge, code_challenge_method: 's256', scopes: 'identify email' });
      return url.href;
    },
    async finish(code) {
      const pending = JSON.parse(sessionStore.getItem(`${key}:pkce`) ?? 'null');
      sessionStore.removeItem(`${key}:pkce`);
      if (!pending || Date.now() - pending.created > 600000 || !/^[\w.-]{8,2048}$/.test(code)) throw Error('ログインをやり直してください。');
      return remember(await request('/auth/v1/token?grant_type=pkce', { method: 'POST', body: { auth_code: code, code_verifier: pending.verifier } }));
    },
    async logout() { try { if (session) await authenticated('/auth/v1/logout?scope=local', { method: 'POST' }); } finally { clear(); } },
    async member(userId) {
      const rows = await authenticated(`/rest/v1/zzz_members?select=user_id&user_id=eq.${encodeURIComponent(userId)}`);
      return rows.some(row => row.user_id === userId);
    },
    async read(userId) {
      const rows = await authenticated(`/rest/v1/zzz_states?select=revision,payload&user_id=eq.${encodeURIComponent(userId)}`);
      return rows.length ? { revision: String(rows[0].revision), payload: rows[0].payload } : { revision: '0', payload: null };
    },
    save: (revision, payload) => authenticated('/rest/v1/rpc/zzz_save_state', { method: 'POST', body: { expected_revision: revision, next_payload: payload } })
  };
}
