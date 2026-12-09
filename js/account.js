import { createCloudClient } from './cloud-client.js?v=6bd2a0de4f0d';
import { localAccessHeaders } from './local-access.js?v=6bd2a0de4f0d';

export async function prepareAccount(config) {
  if (!config.enabled) return null;
  const client = createCloudClient(config, sessionStorage, fetch, localStorage);
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  let authError = '';
  try {
  if (code || url.searchParams.has('error')) {
    const denied = url.searchParams.has('error');
    for (const name of ['code', 'error', 'error_code', 'error_description']) url.searchParams.delete(name);
    history.replaceState(null, '', url);
    if (denied) throw Error('Discordログインが中止されました。もう一度ログインしてください。');
    await client.finish(code); sessionStorage.setItem('zzz:save-mode', 'cloud');
  }
  } catch (error) { authError = error.message; }
  const savedMode = sessionStorage.getItem('zzz:save-mode') ?? localStorage.getItem('zzz:save-mode');
  const cloud = savedMode === 'cloud' || (savedMode !== 'local' && client.hasSession());
  let user = null;
  try { user = cloud ? await client.user() : null; } catch (error) { authError = error.message; }
  return { client, user, cloud, authError };
}

export function installAccountUI(account, { pending = () => false, onError = () => {} } = {}) {
  const button = document.getElementById('account-button');
  button.hidden = !account;
  if (!account) return;
  button.textContent = account.cloud && account.user ? 'アカウント' : 'Discordでログイン';
  let dialog;
  function show(message = '') {
    if (!dialog) {
      dialog = document.createElement('dialog'); dialog.className = 'account-dialog';
      dialog.setAttribute('aria-labelledby', 'account-title');
      dialog.innerHTML = '<h2 id="account-title">アカウント同期</h2><p class="account-description"></p><label class="account-remember"><input type="checkbox" data-remember><span>ログイン状態を保持する（この端末）</span></label><p class="settings-help">共有端末ではOFFにしてください。認証が失効した場合は再ログインが必要です。</p><p class="account-message" role="status"></p><div class="account-actions"><button type="button" class="button primary" data-login>Discordでログイン</button><button type="button" class="button" data-local>端末内の保存に切り替える</button><button type="button" class="button" data-logout>ログアウト</button><button type="button" class="button" data-close>閉じる</button></div>';
      dialog.querySelector('[data-remember]').onchange = event => {
        try { account.client.setKeepLogin(event.target.checked); }
        catch (error) { show(error.message); }
      };
      document.body.append(dialog);
      dialog.querySelector('[data-close]').onclick = () => dialog.close();
      dialog.querySelector('[data-local]').onclick = () => {
        if (pending()) { show('未送信の変更があります。先にバックアップを保存してください。'); return; }
        sessionStorage.setItem('zzz:save-mode', 'local'); localStorage.setItem('zzz:save-mode', 'local'); location.reload();
      };
      dialog.querySelector('[data-logout]').onclick = async () => {
        if (pending()) { show('未送信の変更があります。先にバックアップを保存してください。'); return; }
        try { await account.client.logout(); }
        catch { /* Local credentials are removed by the client even if offline. */ }
        finally { sessionStorage.removeItem('zzz:save-mode'); localStorage.removeItem('zzz:save-mode'); location.reload(); }
      };
      dialog.querySelector('[data-login]').onclick = async event => {
        if (pending()) { show('保存が終わってからログインしてください。'); return; }
        event.target.disabled = true;
        try {
          sessionStorage.setItem('zzz:save-mode', 'cloud');
          localStorage.setItem('zzz:save-mode', 'cloud');
          if (account.client.hasSession()) { location.reload(); return; }
          if (window.zzzDesktop) {
            const flow = crypto.randomUUID();
            const response = await fetch('/api/auth', { method: 'PUT', headers: { ...localAccessHeaders(), 'Content-Type': 'application/json', 'X-ZZZ-Auth': '1' }, body: JSON.stringify({ flow }) });
            if (!response.ok) throw Error('専用アプリを更新してからログインしてください。');
            const redirect = new URL('auth-callback', location.href); redirect.search = new URLSearchParams({ flow }); redirect.hash = '';
            const authorize = await account.client.begin(redirect.href);
            window.chrome.webview.postMessage({ type: 'open-auth', url: authorize });
            dialog.querySelector('.account-message').textContent = 'ブラウザでDiscordログインを完了してください。完了するとこの画面へ反映します。';
            const deadline = Date.now() + 600000;
            while (Date.now() < deadline && dialog.open) {
              await new Promise(resolve => setTimeout(resolve, 1200));
              const check = await fetch(`/api/auth?flow=${encodeURIComponent(flow)}`, { cache: 'no-store', headers: { ...localAccessHeaders(), 'X-ZZZ-Auth': '1' } });
              if (!check.ok) throw Error('ログインをやり直してください。');
              const result = await check.json();
              if (result.code) { await account.client.finish(result.code); location.reload(); return; }
            }
            throw Error('ログインを中止しました。もう一度お試しください。');
          }
          const redirect = new URL(location.href); redirect.search = ''; redirect.hash = '';
          location.assign(await account.client.begin(redirect.href));
        } catch (error) { show(error.message); onError(error.message); }
        finally { event.target.disabled = false; }
      };
    }
    dialog.querySelector('.account-description').textContent = account.cloud && account.user
      ? `${account.user.user_metadata?.full_name || account.user.user_metadata?.name || 'ログイン中のアカウント'}で接続しています。同じDiscordアカウントでログインしたWeb・スマートフォン・専用アプリで厳選状況を共有します。端末内の以前のデータは、バックアップから取り込めます。`
      : 'Discordでログインすると自動登録され、アカウントごとに厳選状況を保存できます。Discordのメールアドレス・利用者ID・プロフィール情報を認証に使用し、厳選状況とともにSupabaseで管理します。管理者はこれらの情報を確認できます。アカウント識別・同期・問い合わせ対応に使用します。削除をご希望の場合は管理者へご連絡ください。Discordのパスワードは受け取りません。端末内の以前のデータは自動送信せず、ログイン後にバックアップから取り込みます。';
    dialog.querySelector('.account-message').textContent = message;
    dialog.querySelector('[data-remember]').checked = account.client.keepsLogin();
    dialog.querySelector('[data-login]').hidden = Boolean(account.user);
    dialog.querySelector('[data-logout]').hidden = !account.user;
    dialog.querySelector('[data-local]').hidden = !account.cloud;
    if (!dialog.open) dialog.showModal();
  }
  button.onclick = () => show();
  return { show };
}
