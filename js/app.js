import { prepareAccount, installAccountUI } from './account.js?v=6bd2a0de4f0d';
import { initializeLocalAccess, localAccessHeaders } from './local-access.js?v=6bd2a0de4f0d';
import { installCharacterPicker } from './character-picker.js?v=6bd2a0de4f0d';
import { connectCloudStorage } from './cloud-storage.js?v=6bd2a0de4f0d';
import { openStageDetails } from './stage-details.js?v=6bd2a0de4f0d';
import { CLOSE_ICON } from './ui-icons.js?v=6bd2a0de4f0d';
import { installCharacterSorter, reorderCharacters } from './character-sort.js?v=6bd2a0de4f0d';
import { deletionExpiresAt, deletionExpired } from './history-retention.js?v=6bd2a0de4f0d';
import { renderDeletionHistory, deletionTimeLeft, deletionDateLabel } from './deletion-history-view.js?v=6bd2a0de4f0d';
import { summarizeSetPlan, PLAN_LAYOUTS } from './set-plan.js?v=6bd2a0de4f0d';
import { openDiscPicker } from './disc-picker.js?v=6bd2a0de4f0d';
import { connectStorage } from './shared-storage.js?v=6bd2a0de4f0d';
import { createCharacter, createState, validateState, validateStages, readBackup } from './domain.js?v=6bd2a0de4f0d';
import { optimize } from './optimizer.js?v=6bd2a0de4f0d';
import { loadState, saveState, restoreState, backupPayload, STORAGE_KEY, LEGACY_KEY, PREVIOUS_KEY, purgeExpiredDeletionStorage } from './storage.js?v=6bd2a0de4f0d';
import { deleteCharacters, undoCharacterDeletion } from './deletion.js?v=6bd2a0de4f0d';

const publicMode = document.querySelector('meta[name=zzz-deployment]')?.content === 'public';
let storage = localStorage, sharedConnection, characterSorter, account, accountUI;
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
let catalog, state, model, selectedId = '', chosenId = '', blocked = false, loadMessage = '', toastTimer, activeView = '';
let registeredQuery = '';
let deletionNoticeId = '', pendingHistoryFocus = '', deletionCleanupTimer;
let selectionMode = false;
const selectedForDeletion = new Set();
const views = { dashboard: 'ダッシュボード', characters: 'キャラクター', data: 'データ・設定' };
const character = id => catalog.characters.find(c => c.id === id);
const disc = id => catalog.discs.find(d => d.id === id);
const percent = (n, total) => total ? Math.round(n / total * 100) : 0;
const progress = (n, total) => `<div class="progress" role="progressbar" aria-label="完了率" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent(n, total)}"><span style="width:${percent(n, total)}%"></span></div>`;
const portrait = (agent, cls = '') => `<img class="portrait ${cls}" src="${esc(agent.image)}" alt="${esc(agent.name)}の顔アイコン" width="44" height="44" loading="lazy">`;
const discImage = id => id ? `<img src="${esc(disc(id).image)}" alt="${esc(disc(id).name)}" width="43" height="43" loading="lazy">` : '<span class="disc-placeholder" aria-hidden="true">◎</span>';
const option = (value, label, selected) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;

function notify(message, error = false) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 10000 : 4500);
}

function confirmAction(title, message, button = '実行', { danger = false, targets = [], detail = '' } = {}) {
  const dialog = $('confirm-dialog');
  $('dialog-title').textContent = title;
  $('dialog-message').textContent = message;
  $('dialog-confirm').textContent = button;
  dialog.classList.toggle('destructive', danger);
  $('dialog-confirm').className = `button ${danger ? 'danger' : 'primary'}`;
  $('dialog-targets').hidden = !targets.length;
  $('dialog-targets').innerHTML = targets.map(char => {
    const agent = character(char.characterId);
    return `<div class="dialog-target" role="listitem">${portrait(agent)}<div><strong>${esc(agent.name)}</strong><span>${char.slots.filter(s => s.done).length} / 6 部位完了 · 全6部位の設定</span></div></div>`;
  }).join('');
  $('dialog-detail').textContent = detail;
  $('dialog-detail').hidden = !detail;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  $('dialog-cancel').focus({ preventScroll: true });
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
}

function clearDeletionSelection() {
  selectionMode = false;
  selectedForDeletion.clear();
}

function visibleCharacters() {
  const query = normalize(registeredQuery);
  return state.chars.filter(c => matches(character(c.characterId), query));
}

function selectionToolbar() {
  if (!selectionMode) return '';
  const visible = new Set(visibleCharacters().map(c => c.characterId));
  const hiddenCount = [...selectedForDeletion].filter(id => !visible.has(id)).length;
  return `<div class="selection-toolbar" role="region" aria-label="一括削除の選択">
    <div><strong>${selectedForDeletion.size}人を選択中</strong><small>${hiddenCount ? `検索結果の外に${hiddenCount}人選択されています` : 'チェックを付けたキャラクターだけを削除します'}</small></div>
    <button class="button small" data-action="select-visible">${registeredQuery ? '検索結果' : '全キャラクター'}を全選択</button>
    <button class="button small" data-action="clear-selected" ${selectedForDeletion.size ? '' : 'disabled'}>選択解除</button>
    <button class="button danger" data-action="delete-selected" ${selectedForDeletion.size && !blocked ? '' : 'disabled'}>選択した${selectedForDeletion.size}人を削除</button>
  </div>`;
}

function hideDeletionNotice() {
  deletionNoticeId = '';
  $('deletion-notice').hidden = true;
}
function showDeletionNotice(history) {
  deletionNoticeId = history.id;
  $('deletion-notice').innerHTML = `<div class="deletion-notice-card"><div role="status"><strong>${history.originalCount}人の登録を削除しました</strong><small>7日間は復元できます。対象の確認は「データ・設定」へ。</small></div><button class="button" data-action="open-deletion-history">削除を元に戻す</button><button class="notice-close" data-action="dismiss-deletion-notice" aria-label="削除通知を閉じる">${CLOSE_ICON}</button></div>`;
  $('deletion-notice').hidden = false;
}
function scheduleDeletionCleanup() {
  clearTimeout(deletionCleanupTimer);
  if (!state || blocked) return;
  const nearest = Math.min(...state.deletionHistory.map(deletionExpiresAt));
  deletionCleanupTimer = setTimeout(cleanupDeletionHistory, Math.max(50, Math.min(60000, nearest - Date.now() + 20)));
}
function cleanupDeletionHistory() {
  if (!catalog || !state || blocked) return;
  try {
    const next = validateState(state, catalog);
    const changed = next.deletionHistory.length !== state.deletionHistory.length;
    purgeExpiredDeletionStorage(storage);
    if (changed) {
      state = next;
      if ($('confirm-dialog').open) $('confirm-dialog').close('cancel');
      renderPage();
    } else {
      document.querySelectorAll('[data-deletion-expires]').forEach(node => { node.textContent = deletionTimeLeft(Number(node.dataset.deletionExpires)); });
    }
    if (deletionNoticeId && !state.deletionHistory.some(h => h.id === deletionNoticeId)) hideDeletionNotice();
  } catch (error) {
    notify(`削除履歴を整理できませんでした。${error.message}`, true);
    clearTimeout(deletionCleanupTimer);
    deletionCleanupTimer = setTimeout(cleanupDeletionHistory, 60000);
    return;
  }
  scheduleDeletionCleanup();
}
async function restoreDeletedCharacters(id) {
  if (blocked) { notify('保存状態を確認してから復元してください。', true); return; }
  const history = state.deletionHistory.find(h => h.id === id);
  if (!history || deletionExpired(history)) { cleanupDeletionHistory(); notify('この履歴は復元済み、または7日間の復元期限を過ぎています。', true); return; }
  const targets = history.characters.map(entry => entry.character).filter(char => !state.chars.some(c => c.characterId === char.characterId));
  if (!targets.length) { notify('対象は全員登録済みです。現在の設定を保持します。'); return; }
  const accepted = await confirmAction('削除した登録を元に戻す', `${deletionDateLabel(history.deletedAt)}に削除した、以下の${targets.length}人を復元します。`, '元に戻す', { targets, detail: '各キャラクターの目標構成と6部位の設定を復元します。現在登録されているキャラクターの編集内容は保持します。' });
  if (!accepted) return;
  try {
    const result = undoCharacterDeletion(state, catalog, id);
    if (commit(result.state, { render: false, requireSave: true })) {
      clearDeletionSelection();
      if (deletionNoticeId === id) hideDeletionNotice();
      renderPage();
      notify(`${result.restored}人を元に戻しました。${result.skipped ? `登録済みの${result.skipped}人は現在の設定を保持し、履歴を残しました。` : ''}`);
    }
  } catch (error) { cleanupDeletionHistory(); notify(error.message, true); }
}

async function requestCharacterDeletion(ids) {
  if (blocked) { notify('保存データを復元してから操作してください。', true); return; }
  const targets = state.chars.filter(c => ids.includes(c.characterId));
  if (!targets.length) return;
  const count = targets.length;
  const accepted = await confirmAction(
    `${count}人の登録を削除しますか？`,
    '以下のキャラクターと、その6部位の厳選設定を削除します。',
    `この${count}人を削除`,
    { danger: true, targets, detail: '削除から7日間は「データ・設定」の削除履歴から元に戻せます。7日を過ぎると復元できません。期限切れの履歴は、画面を開いている間または次回アクセス時に整理されます。以前の履歴は置き換えません。' }
  );
  if (!accepted) return;
  try {
    const next = deleteCharacters(state, targets.map(c => c.characterId), catalog);
    if (commit(next, { render: false, requireSave: true })) {
      clearDeletionSelection();
      chosenId = '';
      renderPage();
      showDeletionNotice(state.deletionHistory.at(-1));
    }
  } catch (error) { notify(error.message, true); }
}

function saveIndicator(message, error = false) {
  $('save-status').innerHTML = `${error ? '' : '<span class="status-dot"></span>'}${esc(message)}`;
  $('save-status').classList.toggle('error', error);
}

function commit(next, { render = true, message = '', requireSave = false } = {}) {
  if (blocked) { notify('保全中のデータがあります。バックアップから復元してから編集してください。', true); if (render) renderPage(); return false; }
  try {
    const safe = validateState(next, catalog);
    // Validation is atomic. A storage failure keeps valid edits in memory for export.
    if (requireSave) {
      try { saveState(storage, safe, catalog); }
      catch (error) { notify(`保存できないため操作を中止しました。${error.message}`, true); return false; }
    }
    state = safe;
    try { if (!requireSave) saveState(storage, state, catalog); saveIndicator(sharedConnection?.cloud ? 'アカウントに保存中…' : sharedConnection?.shared ? '共有先に保存中…' : '保存済み'); }
    catch { saveIndicator('保存失敗 · バックアップ推奨', true); notify('ブラウザへの保存に失敗しました。バックアップを保存してください。', true); }
    model = optimize(state, catalog);
    if (render) renderPage();
    if (message) notify(message);
    return true;
  } catch (error) { notify(error.message, true); if (render) renderPage(); return false; }
}

function heading(eyebrow, title, description, action = '') {
  return `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${description}</p></div><div class="page-actions">${action}<span class="version-tag">DATA VER. ${esc(catalog.version)} ↗</span></div></div>`;
}
function sectionHeading(n, title, label = '') {
  return `<div class="section-heading"><span class="section-number">${n}</span><h2>${title}</h2><span class="tiny-label">${label}</span></div>`;
}
function empty(title, message, actions = '') {
  return `<div class="empty"><div class="empty-graphic" aria-hidden="true">◎</div><h3>${title}</h3><p>${message}</p>${actions}</div>`;
}
function renderStats() {
  const cards = [
    ['登録キャラクター', '♙', state.chars.length, '人', `${catalog.characters.length}人のエージェントから登録`],
    ['厳選中のディスク', '◎', model.pending, '部位', `部位未定の需要 ${model.flexible}枚 · セット未選択 ${model.unset}部位`, true],
    ['厳選進捗', '↗', percent(model.done, model.total), '%', `${model.done} / ${model.total} 部位が完了`],
    ['周回候補ステージ', '◫', model.ranking.length, 'ステージ', `${model.ranking.filter(s => s.both).length}ステージで両セットに需要`],
  ];
  return `<div class="stats-grid">${cards.map(([label, icon, value, unit, note, accent], i) => `<div class="stat-card"><div class="stat-label"><span>${label}</span><span aria-hidden="true">${icon}</span></div><div class="stat-value ${accent ? 'accent' : ''}">${value}<em>${unit}</em></div><small>${note}</small>${i === 2 ? progress(model.done, model.total) : ''}</div>`).join('')}</div>`;
}
function stageRewardPair(stage, className = '') {
  return `<div class="stage-reward-pair ${className}">${stage.discIds.map(id => `<div class="stage-reward">${discImage(id)}<span>${esc(disc(id).name)}</span></div>`).join('')}</div>`;
}
function renderRanking() {
  if (!model.ranking.length) return `<div class="panel">${empty(model.total && model.done === model.total ? 'すべての部位が厳選完了です' : '周回先を比較しましょう', state.chars.length ? '目標構成または各部位のセットを選ぶと、必要な報酬を比較できます。' : 'キャラクターと目標構成を登録すると、周回とCDショップの選択肢を表示します。', '<div class="empty-actions"><a class="button primary" href="#characters">＋ キャラクターを登録</a>' + (!state.chars.length ? '<button class="button" data-action="sample">サンプルを試す</button>' : '') + '</div>')}</div>`;
  const group = (both, title, description) => {
    const stages = model.ranking.filter(stage => stage.both === both);
    if (!stages.length) return '';
    return `<section class="route-group"><div class="route-group-heading"><h3>${title}</h3><p>${description}</p></div><div class="route-stage-list">${stages.map(stage => `<article class="route-stage"><div class="route-stage-heading"><h4>${esc(stage.name)}</h4><span class="badge ${both ? 'lime' : 'muted'}">${both ? '両方に需要' : '片方に需要'}</span></div>${stageRewardPair(stage)}<div class="route-stage-footer"><span>未完成 ${stage.count}部位 · 需要スコア ${stage.score}</span><small>${both ? '2種類を同時に集める選択肢' : '相方の需要がないため、調律も比較候補'}</small></div></article>`).join('')}</div></section>`;
  };
  return group(true, '両方の報酬が必要なステージ', '登録中の構成で2種類とも未完成の需要があります。') + group(false, '片方の報酬だけが必要なステージ', '周回で相方のディスクが余りやすいため、CDショップで狙う方法と比較してください。');
}
function tuneRow(need) {
  const reason = { 'one-sided': '相方の未完成需要なし · 調律で狙う選択肢', paired: '相方にも需要あり · 周回と調律を比較', 'no-stage': '収録ステージなし · 調律可否をゲーム内で確認' }[need.route];
  return `<article class="tune-option"><div class="tune-row">${discImage(need.discId)}<div class="tune-info"><div class="tune-name">${esc(disc(need.discId).name)}</div><p class="tune-reason">${reason}</p><p>${need.targets.map(t => `${esc(character(t.characterId).name)} ${t.flexible ? `部位未定 ×${t.count}（候補：${t.slots.join('・')}番）` : `${t.slot}番`}`).join('・')}</p></div><div class="tune-score">${need.count}<small>部位</small></div></div><div class="tune-sources">${need.sources.map(source => `<div><span>${esc(source.name)}</span><div class="tune-partner">${discImage(source.partnerId)}<span>${esc(disc(source.partnerId).name)}<small>${source.partnerCount ? `現在の未完成需要 ${source.partnerCount}部位` : '現在の未完成需要なし'}</small></span></div></div>`).join('')}</div></article>`;
}
function renderTuning() {
  return `<div class="panel tune-card"><div class="panel-title"><span class="icon-box" aria-hidden="true">◉</span><div><h3>CDショップとの使い分け</h3><p>同じステージの相方ディスクの需要を確認</p></div></div><p class="explanation">相方が不要なステージを周回する代わりに、原盤で欲しいセットを狙う方法があります。下の一覧は選択肢で、調律の必須順ではありません。</p>${model.tuning.length ? `<div class="tune-list">${model.tuning.slice(0, 3).map(tuneRow).join('')}</div>${model.tuning.length > 3 ? `<details class="all-tunes"><summary>残り${model.tuning.length - 3}セットを表示</summary><div class="tune-list">${model.tuning.slice(3).map(tuneRow).join('')}</div></details>` : ''}` : '<p class="explanation">目標構成や各部位のセットを選ぶと、比較候補を表示します。</p>'}<p class="explanation">需要は登録中の未完成設定だけで判定します。ディスク全体の汎用性を評価したものではありません。手持ち原盤や今後育てるキャラクターも考慮して選んでください。</p><p class="explanation">高級調律はセットを指定できます。4〜6番のメイン指定には別途「調律チューナー」が必要です。目標サブステータスの獲得は保証されません。</p></div>`;
}
function renderBudget() {
  return `<div class="panel budget-card"><div class="panel-title"><span class="icon-box" aria-hidden="true">↻</span><div><h3>原盤のリサイクル</h3><p>S級ディスクの分解 → 高級調律</p></div></div><div class="budget-inputs"><div class="field"><label for="hiFi">所持Hi-Fi原盤</label><input id="hiFi" type="number" min="0" max="999999" step="1" data-economy="hiFi" value="${state.economy.hiFi}"></div><div class="field"><label for="salvage">分解予定のS級枚数</label><input id="salvage" type="number" min="0" max="999999" step="1" data-economy="salvage" value="${state.economy.salvage}"></div></div><label for="tuning-mode" class="field-label" style="margin-top:13px">調律方法</label><select id="tuning-mode" data-economy="mode" style="margin-top:0">${option('slot', '部位指定あり · 6原盤 / 回', state.economy.mode)}${option('random', '部位指定なし · 3原盤 / 回', state.economy.mode)}</select><div class="budget-result"><span>実行可能な調律回数<br>原盤 ${model.budget.totalMasters}枚 / 余り ${model.budget.remainder}枚</span><div><strong>${model.budget.attempts}</strong><em>回</em></div></div><p class="budget-small">分解予定を含む試算です。所持原盤の残高は変更しません。</p></div>`;
}
function agentPreview(char) {
  const agent = character(char.characterId), done = char.slots.filter(s => s.done).length;
  const plan = summarizeSetPlan(char);
  const pending = char.slots.filter(s => s.discId && !s.done).length + (plan.feasible ? plan.missing : 0);
  return `<button class="agent-preview" data-open-agent="${agent.id}">${portrait(agent)}<div><h3>${esc(agent.name)}</h3><p>${done} / 6 完了 <span> · </span> 厳選中 ${pending}部位</p>${progress(done, 6)}</div><span class="muted" aria-hidden="true">↗</span></button>`;
}
function renderDashboard() {
  return heading('FARM SMARTER. BUILD BETTER.', '厳選を最適化。', '全員の理想をまとめて、次に向かうステージを見つけましょう。') + renderStats() + `<div class="dashboard-columns"><section>${sectionHeading('01', '周回先を比較', 'ROUTINE CLEANUP')}${renderRanking()}<p class="explanation">両方に需要があるステージと片方だけのステージを分け、各一覧内は需要スコア順に表示します（低0.5点・通常1点・最優先2点）。スコアは必要量の目安で、出現率を用いたバッテリー効率の保証ではありません。</p></section><section>${sectionHeading('02', '原盤を活かす', 'MUSIC STORE')}<div class="dashboard-right">${renderTuning()}${renderBudget()}</div></section></div><section class="subsection">${sectionHeading('03', 'キャラクターの厳選状況', `<a href="#characters">すべて管理 ↗</a>`)}<div class="roster-preview">${state.chars.map(agentPreview).join('')}</div>${!state.chars.length ? '<div class="panel empty"><p>登録したキャラクターの進捗がここに表示されます。</p></div>' : ''}</section>`;
}

function picker() {
  const chosen = character(chosenId);
  return `<div class="picker" id="picker"><button id="pick" class="button picker-trigger" aria-expanded="false" aria-controls="pickmenu" aria-haspopup="dialog" ${blocked ? 'disabled' : ''}>${chosen ? portrait(chosen) + esc(chosen.name) : '<span aria-hidden="true">♙</span> キャラクターを選択'}<span class="arrow" aria-hidden="true">⌄</span></button><div id="pickmenu" class="picker-menu" role="dialog" aria-label="キャラクター選択" hidden><input id="character-search" type="search" placeholder="名前・別名で検索…" aria-label="キャラクターを検索" autocomplete="off"><div class="picklist" id="picklist"></div></div></div>`;
}
function renderCharacterTabs() {
  const chars = visibleCharacters();
  return `<input id="registered-search" class="search-registered" type="search" aria-label="登録キャラクターを検索" placeholder="登録キャラを検索" value="${esc(registeredQuery)}"><p id="character-sort-help" class="character-sort-help">${selectionMode ? '選択中は並べ替えできません' : registeredQuery ? '検索中のキャラ同士で並べ替え' : '長押しで移動 · Alt＋↑↓'}<small>${!selectionMode && !registeredQuery ? '右端のつまみでも移動できます' : ''}</small></p><div class="character-order-list" data-sort-disabled="${selectionMode || blocked || chars.length < 2}">${chars.map(c => {
    const agent = character(c.characterId);
    const button = `<button class="character-tab ${selectedId === c.characterId ? 'active' : ''}" data-select-agent="${c.characterId}" aria-pressed="${selectedId === c.characterId}" data-sort-id="${c.characterId}" aria-describedby="character-sort-help">${portrait(agent)}<span><b>${esc(agent.name)}</b><small>${c.slots.filter(s => s.done).length} / 6 完了</small></span><span class="sort-grip" aria-hidden="true" title="ドラッグして順番を変更">⠿</span></button>`;
    return selectionMode ? `<div class="character-select-row ${selectedForDeletion.has(c.characterId) ? 'selected' : ''}"><label class="character-select-box"><input type="checkbox" data-delete-select="${c.characterId}" aria-label="${esc(agent.name)}を削除対象に選択" ${selectedForDeletion.has(c.characterId) ? 'checked' : ''}></label>${button}</div>` : button;
  }).join('')}${!chars.length ? '<p class="explanation">該当するキャラクターはいません。</p>' : ''}</div>`;
}

function discPickerTrigger(value, context, id, label) {
  return `<button type="button" id="${id}" class="disc-picker-trigger" data-disc-picker="${context}" aria-haspopup="dialog" aria-label="${label}：${value ? esc(disc(value).name) : 'セットを選択'}">${discImage(value)}<span>${value ? esc(disc(value).name) : 'セットを選択'}</span><span class="arrow" aria-hidden="true">⌄</span></button>`;
}

function renderSetPlan(char) {
  const plan = summarizeSetPlan(char), layout = PLAN_LAYOUTS[plan.mode];
  const choices = (layout?.counts ?? []).map((count, index) => {
    const goal = plan.goals.find(goal => goal.index === index);
    const label = plan.mode === '2-2-2' ? `${index + 1}つ目の2セット` : `${count}セット`;
    return `<div class="set-plan-choice"><label class="field-label">${label}</label>${discPickerTrigger(char.setPlan.sets[index], `goal-${index}`, `plan-${index}`, `${label}の目標`)}${goal ? `<div class="plan-counts"><span>配置済み <b>${goal.assigned} / ${count}</b></span><span>厳選完了 <b>${goal.done} / ${count}</b></span></div><p class="plan-remaining">${goal.pending ? `あと <strong>${goal.pending}枚</strong> を厳選` : '<strong>厳選完了</strong>'}${goal.missing ? ` <small>うち${goal.missing}枚は部位未定</small>` : ''}</p>` : '<p class="plan-empty">使いたいセットを選択してください</p>'}</div>`;
  }).join('');
  const needed = plan.goals.filter(goal => goal.missing);
  return `<section class="panel set-plan-panel" aria-labelledby="set-plan-title"><div class="set-plan-heading"><div><span class="eyebrow">TARGET BUILD</span><h3 id="set-plan-title">目標のセット構成</h3><p>最初に組み方を選び、各セットを設定してください。使う部位は後から決められます。</p></div>${layout ? `<span class="badge lime">${layout.label}</span>` : ''}</div><div class="plan-mode-picker" role="group" aria-label="セット構成のタイプ">${Object.entries(PLAN_LAYOUTS).map(([mode, item]) => `<button class="plan-mode-option" data-plan-mode="${mode}" aria-pressed="${plan.mode === mode}"><strong>${item.label}</strong><span>${item.counts.join('枚 ＋ ')}枚</span></button>`).join('')}</div>${layout ? `<div class="set-plan-grid ${plan.mode === '2-2-2' ? 'three-sets' : ''}">${choices}</div>` : '<p class="settings-help">4枚＋2枚、または2枚ずつ3種類の組み合わせから選択できます。</p>'}${plan.active ? `<div class="plan-demand"><div><strong>${needed.length ? 'これから欲しいセットと部位' : 'すべてのセットを部位に配置済み'}</strong><p>${needed.length ? needed.map(goal => `${esc(disc(goal.discId).name)} ×${goal.missing}`).join(' ／ ') : '各部位の厳選完了をチェックして進捗を更新してください。'}</p>${needed.length ? `<p>候補部位：${plan.candidates.length ? plan.candidates.join('・') + '番' : '空き部位なし'} <span class="muted">（未完了・セット未選択）</span></p>` : ''}</div><label class="plan-priority">部位未定分の優先度<select id="plan-priority" data-plan-priority>${catalog.rules.priorities.map(p => option(p.id, p.label, plan.priority)).join('')}</select></label></div>` : layout ? '<p class="settings-help">セットを選ぶと、未配置の部位も必要枚数として周回・調律候補に反映します。</p>' : ''}${plan.issues.map(issue => `<p class="warning-inline" role="status">${esc(issue)}</p>`).join('')}</section>`;
}

function renderSlot(slot, index, slotPlan) {
  const key = `slot-${index}`;
  return `<article class="slot ${slot.done ? 'done' : ''}" data-slot="${index}"><div class="slot-heading"><div class="track"><span>TRACK</span>${String(index + 1).padStart(2, '0')}</div><label class="done-control"><input type="checkbox" data-field="done" aria-label="${index + 1}番の厳選完了" ${slot.done ? 'checked' : ''}>厳選完了</label></div><div class="field"><label for="${key}-disc">ディスクセット</label>${discPickerTrigger(slot.discId, `slot-${index}`, `${key}-disc`, `${index + 1}番のディスクセット`) }${!slot.discId && slotPlan?.active ? `<p class="slot-plan-hint">${slot.done ? 'セットを選ぶと構成の完了枚数に反映します' : slotPlan.goals.filter(goal => goal.missing).map(goal => `${esc(disc(goal.discId).name)}（あと${goal.missing}枚・部位未定）`).join(' ／ ') || '目標構成の配置を確認してください'}</p>` : ''}</div><div class="field"><label for="${key}-main">メインステータス ${index < 3 ? '<span class="fixed-main">/ 固定</span>' : ''}</label><select id="${key}-main" data-field="main" ${index < 3 ? 'disabled' : ''}>${index >= 3 ? option('', '指定なし', slot.main) : ''}${catalog.rules.mainBySlot[index].map(m => option(m, m, slot.main)).join('')}</select></div><div class="field"><div class="field-label" id="${key}-subs">欲しいサブステータス <small>最大4種類</small></div><div class="chips" role="group" aria-labelledby="${key}-subs">${catalog.rules.subStats.map(stat => { const checked = slot.subs.some(s => s.stat === stat); return `<label class="sub-chip"><input type="checkbox" data-sub="${esc(stat)}" ${checked ? 'checked' : ''} ${stat === slot.main || (!checked && slot.subs.length >= 4) ? 'disabled' : ''}>${esc(stat)}</label>`; }).join('')}</div><div class="roll-list">${slot.subs.map(sub => `<label class="roll-row">${esc(sub.stat)}<select data-roll="${esc(sub.stat)}" aria-label="${index + 1}番 ${esc(sub.stat)}の目標強化回数">${Array.from({ length: 6 }, (_, n) => option(String(n), `+${n}`, String(sub.rolls))).join('')}</select></label>`).join('')}</div><p class="roll-note">目標強化 ${slot.subs.reduce((sum, s) => sum + s.rolls, 0)} / 5回 · 初期付与は含みません</p></div><div class="slot-bottom"><div class="field"><label for="${key}-priority">優先度</label><select id="${key}-priority" data-field="priority">${catalog.rules.priorities.map(p => option(p.id, p.label, slot.priority)).join('')}</select></div><div class="field"><label for="${key}-note">目標・メモ</label><input id="${key}-note" data-field="note" value="${esc(slot.note)}" maxlength="1000" placeholder="例：会心率を優先"></div></div></article>`;
}
function renderCharacterDetail() {
  const char = state.chars.find(c => c.characterId === selectedId);
  if (!char) return '';
  const agent = character(char.characterId);
  const sets = new Map();
  char.slots.forEach(s => { if (s.discId) sets.set(s.discId, (sets.get(s.discId) || 0) + 1); });
  return `<div class="character-header">${portrait(agent)}<div><h2>${esc(agent.name)}</h2><p>${agent.rarity}級エージェント <span> · </span> ${char.slots.filter(s => s.done).length} / 6 部位が完了</p><div class="set-summary">${[...sets].map(([id, n]) => `${esc(disc(id).name)} ×${n}`).join(' / ') || 'ディスクセットは未設定です'}</div></div><button class="button text" data-action="delete-agent">登録を削除</button></div>${renderSetPlan(char)}<div class="slots-grid">${char.slots.map((slot, index) => renderSlot(slot, index, summarizeSetPlan(char))).join('')}</div>`;
}
function renderCharacters() {
  if (!state.chars.some(c => c.characterId === selectedId)) selectedId = state.chars[0]?.characterId || '';
  return heading('AGENT LOADOUTS', 'キャラクター管理', '6つのトラックに、理想のディスクと厳選の目標を。') + `<div class="characters-toolbar">${picker()}<button id="add-character" class="button primary" ${!chosenId ? 'disabled' : ''}>＋ 追加</button><button class="button selection-toggle" data-action="toggle-selection" aria-pressed="${selectionMode}" ${state.chars.length && !blocked ? '' : 'disabled'}>${selectionMode ? '選択を終了' : 'まとめて選択'}</button></div>${selectionToolbar()}${state.chars.length ? `<div class="character-layout"><aside class="character-tabs" aria-label="登録キャラクター">${renderCharacterTabs()}</aside><section id="character-detail">${renderCharacterDetail()}</section></div>` : `<div class="panel">${empty('最初のキャラクターを登録', '上のメニューからキャラクターを選び、「追加」を押してください。名前や別名で検索できます。', '<button class="button" data-action="sample">サンプルを試す</button>')}</div>`}`;
}
function renderStageCatalog() {
  const row = stage => `<button type="button" class="stage-catalog-row stage-catalog-trigger" data-stage-detail="${esc(stage.id)}" aria-haspopup="dialog" aria-label="${esc(stage.name)}の報酬とセット効果を確認"><span class="stage-catalog-row-heading"><strong>${esc(stage.name)}</strong><span>詳細を見る ↗</span></span><span class="stage-reward-pair">${stage.discIds.map(id => `<span class="stage-reward">${discImage(id)}<span>${esc(disc(id).name)}</span></span>`).join('')}</span>${!stage.nameVerified ? '<span class="warning-inline">正式名称は未確認です。</span>' : ''}</button>`;
  const remaining = catalog.stages.slice(3);
  return `<section class="panel data-panel stage-catalog" aria-labelledby="stage-catalog-title"><div class="stage-catalog-heading"><h2 id="stage-catalog-title">定期掃討のステージ</h2><span class="badge muted">${catalog.stages.length}ステージ</span></div><p>各ステージの報酬を画像と名前で確認できます。最初の3ステージを表示しています。</p><div class="stage-catalog-list">${catalog.stages.slice(0, 3).map(row).join('')}</div>${remaining.length ? `<details class="stage-catalog-more"><summary><span class="stages-expand-label">残り${remaining.length}ステージを表示</span><span class="stages-collapse-label">4件目以降を折りたたむ</span></summary><div class="stage-catalog-list">${remaining.map(row).join('')}</div></details>` : ''}${state.customStages ? '<p class="settings-help">旧バージョンのステージ設定はバックアップ内に保持しています。現在の集計はこの一覧の報酬を使用します。</p>' : ''}</section>`;
}
function renderData() {
  return heading('WORKSPACE SETTINGS', 'データ・設定', 'ステージの報酬を確認し、保存データとバックアップを管理。') + `<div class="data-layout"><section><div class="panel data-panel"><h2>マスターデータ</h2><p>Ver.${esc(catalog.version)} / 確認日 ${esc(catalog.checkedAt)}。掲載中のキャラクター・ディスク・ステージを確認できます。</p><div class="data-stats"><div><strong>${catalog.characters.length}</strong><span>キャラクター</span></div><div><strong>${catalog.discs.length}</strong><span>ディスク</span></div><div><strong>${catalog.stages.length}</strong><span>ステージ</span></div></div><p>入手可能な実装済みエージェントのみ掲載しています。${catalog.excluded.length ? '選択対象外：' + catalog.excluded.map(c => esc(c.name)).join('・') + '。' : ''}</p>${catalog.stages.some(stage => !stage.nameVerified) ? '<p class="warning-inline">正式名称を確認できていないステージは、セット名で表示しています。</p>' : '<p>全' + catalog.stages.length + 'ステージの名称とセット組合せを確認済みです。</p>'}<details><summary>キャラクターと顔アイコンを確認</summary><div class="catalog-scroll"><table class="master-table"><thead><tr><th>キャラクター</th><th>等級</th><th>確認元</th></tr></thead><tbody>${catalog.characters.map(c => `<tr><td>${portrait(c)}${esc(c.name)}</td><td>${esc(c.rarity)}</td><td><a href="${esc(c.nameSource || c.source)}" target="_blank" rel="noopener noreferrer">参照 ↗</a></td></tr>`).join('')}</tbody></table></div></details></div>${renderStageCatalog()}${renderDeletionHistory(state, catalog)}<div class="panel data-panel"><h2>バックアップ</h2><p>${sharedConnection?.cloud ? '同じDiscordアカウントでログインした画面と厳選状況を共有します。変更は約4秒でほかの画面にも反映されます。' : sharedConnection?.shared ? '専用アプリとブラウザで同じ保存データを使用しています。変更は約2秒で他の画面にも反映されます。保存中は画面を閉じずにお待ちください。' : '厳選状況はお使いのブラウザに自動保存されます。他の利用者には共有されません。ブラウザのデータ削除に備え、定期的にバックアップしてください。'}</p><div class="data-actions"><button class="button" data-action="backup">↓ バックアップを保存</button><button class="button" data-action="restore">↥ バックアップから復元</button><button class="button" data-action="import-local">以前のブラウザ内データを取り込む</button><button class="button" data-action="undo-restore">前回の復元を取り消す</button></div><p>別の端末へ移す場合は、バックアップを保存して移行先で復元してください。</p></div></section><aside><div class="panel data-panel"><h2>計算の考え方</h2><ul><li>未完了の部位と、目標構成の未配置分を集計します。</li><li>低0.5点・通常1点・最優先2点。同点では両セットに需要があるステージを優先します。</li><li>周回の相方ディスクに需要がない場合は、調律で狙う選択肢も表示します。</li><li>S級1枚の分解でHi-Fi原盤1枚。高級調律は3枚、部位指定は6枚を使います。</li><li>出現率や成功率は推測しません。必要バッテリーの厳密な最小化は扱いません。</li></ul></div><div class="panel data-panel"><h2>画像と利用条件</h2><p>キャラクター：SignalSearch / ディスク：Game8。画像の権利はHoYoverseに帰属します。</p><a class="source-link" href="https://www.hoyolab.com/article/30075725?lang=ja-jp" target="_blank" rel="noopener noreferrer">公式 二次創作ガイドライン ↗</a><p>このアプリは非公式のファンツールです。HoYoverseとは提携していません。</p></div><div class="panel data-panel"><h2>データの出典</h2>${Object.entries(catalog.sources.sources).filter(([id]) => id !== 'guidelines').map(([id, s]) => `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc({ agents: 'キャラクター一覧（Game8）', 'wiki-agents': 'エージェント一覧（Wiki）', stages: '定期掃討のセット組合せ（Game8）', 'official-3.4': '公式Ver.3.4アップデート', rules: 'ディスク仕様（Wiki）', portraits: '顔アイコン（SignalSearch）', 'wiki-stages': 'ステージ名称（Wiki）', 'image-host-terms': '画像提供元の条件確認' }[id] || id)} ↗</a>`).join('')}</div></aside></div>`;
}

function renderPage() {
  characterSorter?.cancel();
  const view = Object.hasOwn(views, location.hash.slice(1)) ? location.hash.slice(1) : 'dashboard';
  $('main').classList.toggle('view-enter', view !== activeView);
  activeView = view;
  if (state.chars.some(c => c.characterId === chosenId)) chosenId = '';
  model = optimize(state, catalog);
  $('page-crumb').textContent = views[view];
  $('nav-count').textContent = state.chars.length;
  document.querySelectorAll('[data-nav]').forEach(a => { a.classList.toggle('active', a.dataset.nav === view); if (a.dataset.nav === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if ($('disc-picker-dialog')?.open) $('disc-picker-dialog').close();
  $('main').innerHTML = `${blocked ? `<div class="notice" role="alert">${esc(loadMessage)} <button class="button small" data-action="export-raw">元データを保存</button>${sharedConnection?.cloud ? '<button class="button small" data-action="reload-cloud">サーバーの状態を読み直す</button>' : ''}</div>` : ''}` + ({ dashboard: renderDashboard, characters: renderCharacters, data: renderData }[view])();
  if (view === 'characters') updatePickerList();
  if (deletionNoticeId && !state.deletionHistory.some(h => h.id === deletionNoticeId && !deletionExpired(h))) hideDeletionNotice();
  if (view === 'data' && pendingHistoryFocus) {
    const id = pendingHistoryFocus; pendingHistoryFocus = '';
    requestAnimationFrame(() => {
      const target = document.getElementById(`deletion-${id}`) ?? $('deletion-history');
      if (target instanceof HTMLDetailsElement) target.open = true;
      target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      target.focus({ preventScroll: true });
    });
  }
  scheduleDeletionCleanup();
}
function normalize(value) { return String(value).normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s・「」＆&]/g, ''); }
function matches(agent, query) { return [agent.name, agent.id, ...(agent.aliases ?? [])].some(name => normalize(name).includes(query)); }
function updatePickerList() {
  if (!$('picklist')) return;
  const query = normalize($('character-search')?.value || '');
  const registered = new Set(state.chars.map(c => c.characterId));
  const available = catalog.characters.filter(c => !registered.has(c.id));
  const agents = available.filter(c => matches(c, query));
  $('picklist').innerHTML = agents.length ? agents.map(c => `<button class="pickitem" data-pick-agent="${c.id}">${portrait(c)}<span>${esc(c.name)}</span><small>${esc(c.rarity)}級</small></button>`).join('') : `<p class="picker-empty">${available.length ? '未登録のキャラクターに該当するものはありません。' : 'すべてのキャラクターを登録済みです。'}</p>`;
}
function closePicker(returnFocus = false) { if (!$('pickmenu')) return; $('pickmenu').hidden = true; $('pick').setAttribute('aria-expanded', 'false'); if (returnFocus) $('pick').focus(); }
function chooseCharacter(id) {
  if (blocked || !character(id) || state.chars.some(c => c.characterId === id)) return;
  chosenId = id; renderPage(); $('add-character').focus({ preventScroll: true });
}
function downloadJSON(payload, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function backup() { const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); downloadJSON(backupPayload(state), `zzz-disc-lab-${date}.json`); notify('バックアップを書き出しました。'); }
function openRestore() { $('restore-file').click(); }
async function sample() {
  if (state.chars.length) { notify('サンプルは登録がない状態で使用できます。'); return; }
  const next = createState();
  const plans = [ ['miyabi', '折枝の刀歌', 'ウッドペッカー・エレクトロ'], ['astra-yao', '静寂のアストラ', 'スイング・ジャズ'], ['ellen', '極地のヘヴィメタル', 'ウッドペッカー・エレクトロ'] ];
  next.chars = plans.map(([id, a, b]) => { const c = createCharacter(id, catalog.rules); c.setPlan = { mode: '4-2', sets: [a, b].map(name => catalog.discs.find(d => d.name === name).id), priority: 'normal' }; c.slots.forEach((s, i) => { s.discId = catalog.discs.find(d => d.name === (i < 4 ? a : b)).id; s.main = i === 3 ? '会心率' : s.main; s.subs = [{ stat: '会心ダメージ', rolls: 2 }, { stat: '攻撃力%', rolls: 1 }]; s.priority = id === 'miyabi' ? 'high' : 'normal'; }); return c; });
  next.economy.hiFi = 12; next.economy.salvage = 6;
  if (commit(next, { message: '操作確認用のサンプル3人を追加しました。装備の推奨ビルドではありません。' })) selectedId = next.chars[0].characterId;
}

document.addEventListener('click', async event => {
  if (!catalog) return;
  const target = event.target.closest('button, [data-open-agent]');
  if (!event.target.closest('#picker')) closePicker();
  if (!target) return;
  if (target.dataset.stageDetail) {
    const stage = catalog.stages.find(stage => stage.id === target.dataset.stageDetail);
    if (stage) openStageDetails(stage, catalog, target);
    return;
  }
  if (target.dataset.planMode) {
    if (blocked) { notify('保存データを確認してから操作してください。', true); return; }
    const id = selectedId, mode = target.dataset.planMode;
    const current = state.chars.find(c => c.characterId === id);
    if (current.setPlan.mode === mode) return;
    if (mode === '4-2' && current.setPlan.sets[2] && !await confirmAction('構成を4＋2に変更', '1つ目を4枚、2つ目を2枚の目標に変更し、3つ目の目標セットを解除します。各部位の設定と完了状態は保持します。', '構成を変更')) return;
    const next = structuredClone(state), char = next.chars.find(c => c.characterId === id);
    if (!char) return;
    char.setPlan = { mode, sets: PLAN_LAYOUTS[mode].counts.map((_, i) => char.setPlan.sets[i] ?? ''), priority: char.setPlan.priority };
    commit(next); return;
  }
  if (target.dataset.discPicker) {
    if (blocked) { notify('保存データを確認してから操作してください。', true); return; }
    const id = selectedId, context = target.dataset.discPicker, focusId = target.id;
    const char = state.chars.find(c => c.characterId === id);
    const isSlot = context.startsWith('slot-'), index = Number(context.slice(5));
    const goalIndex = Number(context.slice(5));
    const value = isSlot ? char.slots[index].discId : char.setPlan.sets[goalIndex];
    const result = await openDiscPicker({ discs: catalog.discs, value,
      title: isSlot ? `${index + 1}番のディスクセット` : `${goalIndex + 1}つ目・${PLAN_LAYOUTS[char.setPlan.mode].counts[goalIndex]}セットの目標を選択`,
      description: isSlot ? char.setPlan.sets.some(Boolean) ? '目標構成のセットは赤い枠で表示します。「目標構成のみ表示」をOFFにすると、ほかのセットも選択できます。' : '目標構成が未設定のため、全セットから選択できます。画像と名前を確認してください。' : '目標にするセットを選びます。赤い枠は現在の目標構成です。既に各部位に設定したセットは変更しません。',
      allowGoalFilter: isSlot,
      recommendedIds: char.setPlan.sets,
      excludedIds: isSlot ? [] : char.setPlan.sets.filter((_, i) => i !== goalIndex)
    });
    if (result !== null) {
      const next = structuredClone(state), current = next.chars.find(c => c.characterId === id);
      if (!current) return;
      if (isSlot) current.slots[index].discId = result;
      else current.setPlan.sets[goalIndex] = result;
      commit(next);
    }
    document.getElementById(focusId)?.focus();
    return;
  }
  if (target.id === 'pick') { const menu = $('pickmenu'); menu.hidden = !menu.hidden; target.setAttribute('aria-expanded', String(!menu.hidden)); if (!menu.hidden) { updatePickerList(); if (matchMedia('(pointer: fine) and (hover: hover)').matches) $('character-search').focus(); } return; }
  if (target.dataset.pickAgent) { chooseCharacter(target.dataset.pickAgent); return; }
  if (target.id === 'add-character') {
    if (!chosenId || state.chars.some(c => c.characterId === chosenId)) return;
    const next = structuredClone(state); next.chars.push(createCharacter(chosenId, catalog.rules));
    const previousId = selectedId; selectedId = chosenId;
    if (commit(next, { render: false, requireSave: true, message: 'キャラクターを登録しました。' })) {
      chosenId = ''; registeredQuery = ''; clearDeletionSelection();
    } else selectedId = previousId;
    renderPage();
    return;
  }
  if (target.dataset.selectAgent || target.dataset.openAgent) { selectedId = target.dataset.selectAgent || target.dataset.openAgent; if (activeView !== 'characters') location.hash = 'characters'; else renderPage(); return; }
  if (target.dataset.historyRestore) { await restoreDeletedCharacters(target.dataset.historyRestore); return; }
  if (target.dataset.action === 'dismiss-deletion-notice') {
    hideDeletionNotice();
    if (activeView === 'data') $('deletion-history')?.focus({ preventScroll: true }); else $('main').focus({ preventScroll: true });
    return;
  }
  if (target.dataset.action === 'open-deletion-history') {
    pendingHistoryFocus = deletionNoticeId;
    hideDeletionNotice();
    if (activeView !== 'data') location.hash = 'data'; else renderPage();
    return;
  }
  if (target.id === 'backup' || target.dataset.action === 'backup') { backup(); return; }
  if (target.id === 'restore' || target.dataset.action === 'restore') { openRestore(); return; }
  switch (target.dataset.action) {
    case 'import-local': {
      let importSource = localStorage;
      if (account?.cloud && !publicMode) {
        try {
          const response = await fetch('/api/state', { cache: 'no-store', headers: localAccessHeaders() });
          if (!response.ok) throw Error('Local import unavailable');
          const previous = await response.json(); if (previous.values) importSource = { getItem: key => previous.values[key] ?? null, setItem() {} };
        } catch { notify('以前の端末データを確認できません。バックアップから復元してください。', true); break; }
      }
      const old = loadState(importSource, catalog);
      if (old.blocked) { notify(old.message, true); break; }
      if (!importSource.getItem(STORAGE_KEY) && !importSource.getItem(LEGACY_KEY)) { notify('この画面に以前の保存データはありません。'); break; }
      if (await confirmAction('以前のデータを取り込みますか？', `以前の保存データ（${old.state.chars.length}人）で共有データを置き換えます。現在のデータは「前回の復元を取り消す」で戻せます。`, '取り込む')) {
        state = restoreState(storage, backupPayload(old.state), state, catalog); renderPage();
      }
      break;
    }
    case 'reload-cloud':
      if (await confirmAction('サーバーの状態を読み直しますか？', '未送信の変更は画面から外れます。必要な変更はバックアップを保存してから実行してください。', '読み直す')) { sharedConnection.discardDraft(); location.reload(); }
      break;
    case 'sample': await sample(); break;
    case 'delete-agent': await requestCharacterDeletion([selectedId]); break;
    case 'toggle-selection': selectionMode = !selectionMode; selectedForDeletion.clear(); renderPage(); break;
    case 'select-visible': visibleCharacters().forEach(c => selectedForDeletion.add(c.characterId)); renderPage(); break;
    case 'clear-selected': selectedForDeletion.clear(); renderPage(); break;
    case 'delete-selected': await requestCharacterDeletion([...selectedForDeletion]); break;
    case 'undo-restore': {
      try {
        const raw = storage.getItem(PREVIOUS_KEY); if (!raw) { notify('取り消せる復元履歴はありません。'); break; }
        const next = readBackup(JSON.parse(raw), catalog);
        if (await confirmAction('前回の復元を取り消す', '復元直前のデータに戻します。現在の状態も取り消し用に保持します。', '元に戻す')) { state = restoreState(storage, next, state, catalog); blocked = false; clearDeletionSelection(); saveIndicator(sharedConnection?.cloud ? 'アカウントに保存中…' : sharedConnection?.shared ? '共有先に保存中…' : '保存済み'); renderPage(); notify('復元前のデータに戻しました。'); }
      } catch (error) { notify(`復元履歴を読み込めません。${error.message}`, true); } break;
    }
    case 'export-raw': {
      try { const raw = storage.getItem(STORAGE_KEY) ?? storage.getItem(LEGACY_KEY); if (raw !== null) { const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = 'zzz-disc-lab-original.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); } } catch (error) { notify(error.message, true); } break;
    }
  }
});

document.addEventListener('input', event => {
  if (!catalog) return;
  if (event.target.id === 'character-search') updatePickerList();
  if (event.target.id === 'registered-search') {
    characterSorter?.cancel();
    registeredQuery = event.target.value;
    const selection = event.target.selectionStart;
    document.querySelector('.character-tabs').innerHTML = renderCharacterTabs();
    if (selectionMode) document.querySelector('.selection-toolbar').outerHTML = selectionToolbar();
    $('registered-search').focus(); $('registered-search').setSelectionRange(selection, selection);
  }
  if (event.target.dataset.field === 'note') {
    const next = structuredClone(state), index = Number(event.target.closest('[data-slot]').dataset.slot);
    next.chars.find(c => c.characterId === selectedId).slots[index].note = event.target.value;
    commit(next, { render: false });
  }
});

document.addEventListener('change', async event => {
  if (!catalog) return;
  const target = event.target;
  if (target.dataset.deleteSelect) {
    if (target.checked) selectedForDeletion.add(target.dataset.deleteSelect);
    else selectedForDeletion.delete(target.dataset.deleteSelect);
    renderPage();
    document.querySelector(`[data-delete-select="${target.dataset.deleteSelect}"]`)?.focus();
    return;
  }
  if (target.id === 'restore-file') {
    const file = target.files[0]; target.value = ''; if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('バックアップは2MB以下のJSONファイルを選択してください。');
      const raw = JSON.parse(await file.text()); const next = readBackup(raw, catalog);
      if (await confirmAction('バックアップを復元', `${next.chars.length}人の設定で現在の厳選状況を置き換えます。復元前のデータは「データ・設定」から戻せます。`, '復元する')) {
        state = restoreState(storage, next, state, catalog); blocked = false; loadMessage = ''; saveIndicator(sharedConnection?.cloud ? 'アカウントに保存中…' : sharedConnection?.shared ? '共有先に保存中…' : '保存済み'); clearDeletionSelection(); chosenId = ''; renderPage(); notify('バックアップを復元しました。');
      }
    } catch (error) { notify(`復元できませんでした。${error.message}`, true); } return;
  }
  if (target.dataset.economy) {
    const next = structuredClone(state), field = target.dataset.economy;
    next.economy[field] = field === 'mode' ? target.value : target.value.trim() === '' ? NaN : Number(target.value);
    commit(next); return;
  }
  if (target.hasAttribute('data-plan-priority')) {
    const next = structuredClone(state);
    next.chars.find(c => c.characterId === selectedId).setPlan.priority = target.value;
    commit(next); $('plan-priority')?.focus(); return;
  }
  const container = target.closest('[data-slot]'); if (!container || target.dataset.field === 'note') return;
  const next = structuredClone(state), index = Number(container.dataset.slot);
  const slot = next.chars.find(c => c.characterId === selectedId).slots[index];
  let message = '';
  if (target.dataset.field) {
    const field = target.dataset.field;
    slot[field] = target.type === 'checkbox' ? target.checked : target.value;
    if (field === 'main') { const before = slot.subs.length; slot.subs = slot.subs.filter(s => s.stat !== slot.main); if (before !== slot.subs.length) message = 'メインと重複するサブステータスを解除しました。'; }
  } else if (target.dataset.sub) {
    slot.subs = target.checked ? [...slot.subs, { stat: target.dataset.sub, rolls: 0 }] : slot.subs.filter(s => s.stat !== target.dataset.sub);
  } else if (target.dataset.roll) slot.subs.find(s => s.stat === target.dataset.roll).rolls = Number(target.value);
  const focusId = target.id;
  if (commit(next, { message }) && focusId) document.getElementById(focusId)?.focus();
});

document.addEventListener('keydown', event => {
  if (!$('pickmenu') || $('pickmenu').hidden) return;
  if (event.key === 'Escape') { event.preventDefault(); closePicker(true); }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault(); const buttons = [...$('picklist').querySelectorAll('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement), delta = event.key === 'ArrowDown' ? 1 : -1;
    const next = index < 0 ? (delta > 0 ? 0 : buttons.length - 1) : (index + delta + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
});
installCharacterPicker(document, { close: closePicker, choose: chooseCharacter });
window.addEventListener('hashchange', () => { if (catalog) { registeredQuery = ''; clearDeletionSelection(); renderPage(); window.scrollTo(0, 0); $('main').focus({ preventScroll: true }); } });
window.addEventListener('storage', event => {
  if (sharedConnection?.shared || event.key !== STORAGE_KEY || !catalog) return;
  if ($('confirm-dialog').open) $('confirm-dialog').close('cancel');
  clearDeletionSelection();
  const loaded = loadState(storage, catalog); state = loaded.state; blocked = loaded.blocked; loadMessage = loaded.message; saveIndicator(blocked ? '保存データを確認してください' : '別タブから同期', blocked); renderPage(); notify(blocked ? loadMessage : '別タブの変更を反映しました。', blocked);
});

async function init() {
  try {
    initializeLocalAccess();
    const files = ['characters', 'discs', 'stages', 'rules', 'sources', 'legacy-config'];
    const data = await Promise.all(files.map(async name => { const response = await fetch(`data/${name}.json`); if (!response.ok) throw new Error(`${name}.json (${response.status})`); return response.json(); }));
    catalog = { characters: data[0].characters, excluded: data[0].excluded ?? [], discs: data[1].discs, stages: data[2].stages, rules: data[3], sources: data[4], legacyConfig: data[5].config, version: data[0].version, checkedAt: data[0].checkedAt };
    validateStages(catalog.stages, catalog);
    for (const list of [catalog.characters, catalog.discs]) {
      if (new Set(list.map(item => item.id)).size !== list.length) throw new Error('マスターIDが重複しています。');
      if (list.some(item => !/^assets\/(characters|discs)\/[a-z0-9-]+\.webp$/.test(item.image))) throw new Error('画像のローカルパスが不正です。');
    }
    const configResponse = await fetch('data/cloud-config.json', { cache: 'no-store' });
    if (!configResponse.ok) throw Error('接続設定を読み込めませんでした。');
    account = await prepareAccount(await configResponse.json());
    accountUI = installAccountUI(account, { pending: () => sharedConnection?.pending() ?? false, onError: message => notify(message, true) });
    if (account?.cloud && !account.user) throw Error(account.authError || 'Discordでログインしてください。上部のログインボタンから再開できます。');
    sharedConnection = account?.cloud ? await connectCloudStorage(account.client, account.user.id, localStorage, catalog, {
      status: message => { saveIndicator(message); window.chrome?.webview?.postMessage(message.includes('保存中') ? 'save-pending' : 'save-complete'); },
      failed: message => { blocked = true; loadMessage = message; saveIndicator('アカウント保存が停止しました', true); renderPage(); notify(message, true); },
      changed: () => {
        if ($('confirm-dialog').open) $('confirm-dialog').close('cancel');
        const loaded = loadState(storage, catalog); state = loaded.state; blocked = loaded.blocked; loadMessage = loaded.message;
        clearDeletionSelection(); renderPage(); saveIndicator('アカウントから同期済み');
      }
    }) : publicMode ? { storage: localStorage, shared: false, pending: () => false } : await connectStorage(localStorage, catalog, {
      status: message => { saveIndicator(message); window.chrome?.webview?.postMessage(message === '共有先に保存中…' ? 'save-pending' : 'save-complete'); },
      failed: message => { blocked = true; loadMessage = message; saveIndicator('共有保存が停止しました', true); renderPage(); notify(message, true); },
      changed: () => {
        if ($('confirm-dialog').open) $('confirm-dialog').close('cancel');
        const loaded = loadState(storage, catalog);
        state = loaded.state; blocked = loaded.blocked; loadMessage = loaded.message;
        clearDeletionSelection(); renderPage(); saveIndicator('共有データを同期');
      }
    });
    storage = sharedConnection.storage;
    $('open-browser').hidden = !window.zzzDesktop;
    $('open-browser').addEventListener('click', () => window.chrome?.webview?.postMessage('open-browser'));
    const loaded = loadState(storage, catalog); state = loaded.state; blocked = loaded.blocked; loadMessage = loaded.message;
    if (sharedConnection.recoveryMessage) { blocked = true; loadMessage = sharedConnection.recoveryMessage; }
    saveIndicator(blocked ? '保存データを確認してください' : sharedConnection.cloud ? 'アカウント同期 · 接続済み' : sharedConnection.shared ? '共有保存 · 接続済み' : '自動保存', blocked);
    if (!blocked) purgeExpiredDeletionStorage(storage);
    $('main').removeAttribute('aria-busy');
    renderPage(); if (loadMessage) notify(loadMessage, blocked);
  } catch (error) {
    $('main').removeAttribute('aria-busy');
    $('backup').disabled = $('restore').disabled = true;
    $('main').innerHTML = `<div class="error-panel"><span class="eyebrow">WORKSPACE COULD NOT START</span><h1>データを読み込めませんでした</h1><p>${esc(error.message)}</p>${error.userId ? `<p>利用者ID：<code>${esc(error.userId)}</code></p>` : ''}<p>ページを再読み込みしてください。解決しない場合はサイト管理者にお問い合わせください。</p></div>`;
    $('backup').disabled = true; $('restore').disabled = true; saveIndicator('起動失敗', true);
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) cleanupDeletionHistory(); });
window.addEventListener('focus', cleanupDeletionHistory);
characterSorter = installCharacterSorter({
  canStart: () => Boolean(state) && activeView === 'characters' && !selectionMode && !blocked,
  getState: () => state,
  announce: message => { $('character-sort-status').textContent = message; },
  onCommit: (originalIds, orderedIds, stateToken) => {
    if (stateToken !== state) { renderPage(); notify('ほかの変更を反映しました。もう一度並べ替えてください。'); return false; }
    try {
      const next = reorderCharacters(state, originalIds, orderedIds);
      return commit(next, { requireSave: true, message: 'キャラクターの順番を保存しました。' });
    } catch (error) { renderPage(); notify(error.message, true); return false; }
  }
});
// Also reject embedding if this module is loaded without the normal HTML guard.
if (window.self === window.top) void init();
