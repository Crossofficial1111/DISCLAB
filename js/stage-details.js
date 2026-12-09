import { CLOSE_ICON } from './ui-icons.js?v=6bd2a0de4f0d';

export function openStageDetails(stage, catalog, opener) {
  let dialog = document.getElementById('stage-details-dialog');
  if (dialog?.open) return;
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'stage-details-dialog'; dialog.className = 'stage-details-dialog';
    dialog.setAttribute('aria-labelledby', 'stage-details-title');
    dialog.innerHTML = `<div class="stage-details-heading"><div><span class="eyebrow">ROUTINE CLEANUP</span><h2 id="stage-details-title"></h2></div><button class="icon-close stage-details-close" type="button" aria-label="ステージ詳細を閉じる">${CLOSE_ICON}</button></div><p class="stage-details-instruction">報酬のディスクを選ぶと、2セット・4セット効果を表示します。</p><div class="stage-disc-options" role="group" aria-label="入手できるディスク"></div><div class="stage-disc-effects"></div><p class="visually-hidden stage-effect-status" role="status" aria-live="polite"></p>`;
    document.body.append(dialog);
  }
  dialog.querySelector('h2').textContent = stage.name;
  const options = dialog.querySelector('.stage-disc-options');
  const effects = dialog.querySelector('.stage-disc-effects');
  options.replaceChildren(); effects.replaceChildren();
  const placeholder = document.createElement('p');
  placeholder.className = 'stage-effects-placeholder';
  placeholder.textContent = '上のディスクをクリックして効果を確認してください。'; effects.append(placeholder);
  const status = dialog.querySelector('.stage-effect-status'); status.textContent = '';
  for (const id of stage.discIds) {
    const disc = catalog.discs.find(d => d.id === id);
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'stage-disc-option'; button.dataset.effectDisc = id;
    button.setAttribute('aria-pressed', 'false'); button.setAttribute('aria-label', `${disc.name}のセット効果を表示`);
    const img = document.createElement('img'); img.src = disc.image; img.alt = ''; img.width = 76; img.height = 76;
    const name = document.createElement('strong'); name.textContent = disc.name;
    const hint = document.createElement('small'); hint.textContent = '2セット・4セット効果を見る';
    button.append(img, name, hint); options.append(button);
  }
  const events = new AbortController();
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.matches('.stage-details-close')) { dialog.close(); return; }
    const disc = catalog.discs.find(d => d.id === button.dataset.effectDisc);
    if (!disc || !stage.discIds.includes(disc.id)) return;
    options.querySelectorAll('button').forEach(option => option.setAttribute('aria-pressed', String(option === button)));
    effects.replaceChildren();
    const heading = document.createElement('h3'); heading.textContent = disc.name; effects.append(heading);
    for (const [key, label] of [['two', '2セット効果'], ['four', '4セット効果']]) {
      const section = document.createElement('section'); section.className = 'disc-effect-section';
      const title = document.createElement('h4'); title.textContent = label;
      const content = document.createElement('p'); content.textContent = disc.effects?.[key] ?? '効果をまだ確認できていません。';
      section.append(title, content); effects.append(section);
    }
    if (disc.effects) {
      const source = document.createElement('p'); source.className = 'disc-effect-source';
      source.append(`確認日：${disc.effects.checkedAt} · 効果は確認元の数値と条件を整理して表示しています。 `);
      if (/^https:\/\//.test(disc.effects.source)) {
        const link = document.createElement('a'); link.href = disc.effects.source;
        link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = '効果の確認元 ↗'; source.append(link);
      }
      effects.append(source);
    }
    status.textContent = `${disc.name}のセット効果を表示しました。`;
  }, { signal: events.signal });
  dialog.addEventListener('close', () => {
    events.abort();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }, { once: true });
  dialog.showModal(); dialog.querySelector('.stage-details-close').focus();
}
