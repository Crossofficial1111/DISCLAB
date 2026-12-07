const normalize = value => String(value).normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s・]/g, '');
let onlyGoalDiscs = true;

/** One shared, accessible image picker for build goals and individual slots. */
export function openDiscPicker({ discs, value, title, description, recommendedIds = [], excludedIds = [], allowGoalFilter = false }) {
  let dialog = document.getElementById('disc-picker-dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'disc-picker-dialog';
    dialog.className = 'disc-picker-dialog';
    dialog.setAttribute('aria-labelledby', 'disc-picker-title');
    dialog.setAttribute('aria-describedby', 'disc-picker-description');
    dialog.innerHTML = '<div class="disc-picker-heading"><div><span class="eyebrow">DISC LIBRARY</span><h2 id="disc-picker-title"></h2></div><button type="button" class="button subtle disc-picker-close" aria-label="ディスク選択を閉じる">×</button></div><p id="disc-picker-description"></p><input type="search" id="disc-picker-search" aria-label="ディスクセットを検索" placeholder="セット名で検索…" autocomplete="off"><div class="disc-picker-list" id="disc-picker-list" role="group" aria-label="ディスクセット一覧"></div><div class="disc-picker-footer"><button class="button" type="button" data-clear-disc>選択を解除</button><button class="button" type="button" data-cancel-disc>キャンセル</button></div>';
    document.body.append(dialog);
    const controls = document.createElement('div');
    controls.id = 'disc-goal-filter'; controls.className = 'disc-goal-filter';
    controls.innerHTML = '<label><input type="checkbox" id="disc-goal-only"><span>目標構成のみ表示</span></label><small>OFFにすると全セットを表示</small>';
    dialog.querySelector('#disc-picker-search').before(controls);
    const current = document.createElement('p');
    current.id = 'disc-picker-current'; current.className = 'disc-picker-current';
    controls.after(current);
  }
  const search = dialog.querySelector('#disc-picker-search');
  const filter = dialog.querySelector('#disc-goal-filter');
  const goalOnly = dialog.querySelector('#disc-goal-only');
  const current = dialog.querySelector('#disc-picker-current');
  const list = dialog.querySelector('.disc-picker-list');
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('#disc-picker-description').textContent = description;
  search.value = '';
  const recommended = new Set(recommendedIds.filter(Boolean)), excluded = new Set(excludedIds.filter(Boolean));
  const canFilter = allowGoalFilter && recommended.size > 0;
  filter.hidden = !canFilter;
  goalOnly.checked = onlyGoalDiscs;
  const ordered = discs.slice().sort((a, b) => Number(recommended.has(b.id)) - Number(recommended.has(a.id)));
  const render = () => {
    const query = normalize(search.value);
    const filtered = canFilter && goalOnly.checked;
    const selected = discs.find(d => d.id === value);
    current.hidden = !filtered || !selected || recommended.has(value);
    current.textContent = selected ? `現在の設定：${selected.name}（目標構成外・設定は保持されています）` : '';
    list.replaceChildren();
    for (const disc of ordered.filter(d => (!filtered || recommended.has(d.id)) && [d.name, d.id, ...(d.aliases ?? [])].some(name => normalize(name).includes(query)))) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'disc-choice'; button.dataset.discChoice = disc.id;
      button.classList.toggle('is-goal', recommended.has(disc.id));
      button.disabled = excluded.has(disc.id);
      button.setAttribute('aria-pressed', String(disc.id === value));
      const img = document.createElement('img');
      img.src = disc.image; img.alt = ''; img.width = 48; img.height = 48;
      const text = document.createElement('span');
      const name = document.createElement('strong'); name.textContent = disc.name; text.append(name);
      const note = document.createElement('small');
      note.textContent = excluded.has(disc.id) ? '別の構成枠で選択中' : recommended.has(disc.id) ? `目標構成のセット${disc.id === value ? '・選択中' : ''}` : disc.id === value ? '選択中' : 'ディスクセット';
      text.append(note); button.append(img, text); list.append(button);
    }
    if (!list.children.length) { const p = document.createElement('p'); p.className = 'picker-empty'; p.textContent = filtered ? '目標構成内に該当するセットはありません。OFFにすると全セットから検索できます。' : '該当するディスクセットはありません。'; list.append(p); }
    list.scrollTop = 0;
  };
  render();
  return new Promise(resolve => {
    const events = new AbortController();
    let result = null;
    search.addEventListener('input', render, { signal: events.signal });
    goalOnly.addEventListener('change', () => { onlyGoalDiscs = goalOnly.checked; render(); }, { signal: events.signal });
    dialog.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      if (button.dataset.discChoice) result = button.dataset.discChoice;
      else if (button.hasAttribute('data-clear-disc')) result = '';
      else if (!button.matches('[data-cancel-disc], .disc-picker-close')) return;
      dialog.close();
    }, { signal: events.signal });
    dialog.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      const buttons = [...list.querySelectorAll('button:not(:disabled)')];
      if (!buttons.length) return;
      event.preventDefault();
      const index = buttons.indexOf(document.activeElement);
      const next = index < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1) : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();
    }, { signal: events.signal });
    dialog.addEventListener('close', () => { events.abort(); resolve(result); }, { once: true });
    dialog.showModal(); search.focus();
  });
}
