/** Replace only visible positions; hidden characters and every saved setting stay intact. */
export function reorderCharacters(state, originalIds, orderedIds) {
  const ids = new Set(originalIds);
  const current = new Map(state.chars.map(char => [char.characterId, char]));
  if (!ids.size || ids.size !== originalIds.length || orderedIds.length !== originalIds.length || new Set(orderedIds).size !== ids.size || orderedIds.some(id => !ids.has(id)) || originalIds.some(id => !current.has(id))) throw new Error('並べ替え対象が変わっています。もう一度操作してください。');
  let index = 0;
  return { ...state, chars: state.chars.map(char => ids.has(char.characterId) ? current.get(orderedIds[index++]) : char) };
}

/** Pointer/keyboard controller. Drag previews never mutate or save application state. */
export function installCharacterSorter({ canStart, getState, onCommit, announce }) {
  let gesture = null, suppressClick = null;
  const animations = new Map();
  const rows = list => [...list.querySelectorAll(':scope > [data-sort-id]')];
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clearAnimations = () => { animations.forEach(animation => animation.cancel()); animations.clear(); };
  function cleanup() {
    const g = gesture;
    if (!g) return;
    gesture = null;
    clearTimeout(g.timer); cancelAnimationFrame(g.frame); g.events.abort(); clearAnimations();
    g.ghost?.remove(); g.item.classList.remove('sort-pressing', 'is-drag-source');
    document.body.classList.remove('character-sorting');
    if (g.list.hasPointerCapture(g.pointerId)) g.list.releasePointerCapture(g.pointerId);
  }
  function cancel(speak = false) {
    const g = gesture;
    if (!g) return;
    if (g.active) {
      for (const id of g.originalIds) { const item = g.items.find(node => node.dataset.sortId === id); if (item?.isConnected) g.list.append(item); }
      suppressClick = { item: g.item, until: performance.now() + 400 };
    }
    cleanup();
    if (speak && g.active) announce('並べ替えを取り消しました。');
  }
  function preview() {
    const g = gesture;
    if (!g?.active) return;
    const all = rows(g.list), others = all.filter(item => item !== g.item);
    const rect = g.list.getBoundingClientRect();
    const coordinate = g.horizontal ? g.x - rect.left + g.list.scrollLeft : g.y - rect.top + g.list.scrollTop;
    const index = others.filter(item => coordinate > (g.horizontal ? item.offsetLeft + item.offsetWidth / 2 : item.offsetTop + item.offsetHeight / 2)).length;
    if (all.indexOf(g.item) === index) return;
    const before = new Map(all.map(item => [item, item.getBoundingClientRect()]));
    clearAnimations();
    if (index < others.length) g.list.insertBefore(g.item, others[index]); else g.list.append(g.item);
    if (!reduced()) for (const item of others) {
      const old = before.get(item), next = item.getBoundingClientRect();
      const x = old.left - next.left, y = old.top - next.top;
      if (!x && !y) continue;
      const animation = item.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }], { duration: 170, easing: 'cubic-bezier(.2,.7,.2,1)' });
      animations.set(item, animation);
    }
    announce(`${g.name}、${index + 1}番目、全${all.length}人。`);
  }
  function frame() {
    const g = gesture;
    if (!g?.active) return;
    if (!g.list.isConnected || getState() !== g.stateToken || !canStart()) { cancel(true); return; }
    g.ghost.style.transform = `translate3d(${g.x - g.offsetX}px, ${g.y - g.offsetY}px, 0) rotate(-1deg)`;
    const rect = g.list.getBoundingClientRect();
    const start = g.horizontal ? rect.left : Math.max(0, rect.top);
    const end = g.horizontal ? rect.right : Math.min(innerHeight, rect.bottom);
    const point = g.horizontal ? g.x : g.y;
    const edge = Math.min(38, (end - start) / 3);
    const speed = point < start + edge ? -Math.min(16, (start + edge - point) / 2) : point > end - edge ? Math.min(16, (point - end + edge) / 2) : 0;
    if (g.horizontal) g.list.scrollLeft += speed; else g.list.scrollTop += speed;
    preview();
    if (gesture === g) g.frame = requestAnimationFrame(frame);
  }
  function activate() {
    const g = gesture;
    if (!g || !g.item.isConnected || !canStart() || getState() !== g.stateToken) { cancel(); return; }
    g.active = true;
    const rect = g.item.getBoundingClientRect();
    g.offsetX = g.x - rect.left; g.offsetY = g.y - rect.top;
    g.ghost = g.item.cloneNode(true);
    g.ghost.classList.remove('sort-pressing'); g.ghost.classList.add('character-sort-ghost');
    g.ghost.setAttribute('aria-hidden', 'true'); g.ghost.inert = true; g.ghost.tabIndex = -1;
    g.ghost.removeAttribute('data-sort-id'); g.ghost.removeAttribute('data-select-agent');
    g.ghost.style.width = `${rect.width}px`; g.ghost.style.height = `${rect.height}px`;
    document.body.append(g.ghost);
    g.item.classList.remove('sort-pressing'); g.item.classList.add('is-drag-source');
    document.body.classList.add('character-sorting');
    // The row moves in the DOM; capture on the stable list so insertion cannot
    // cancel pointer capture halfway through a live preview.
    g.list.setPointerCapture(g.pointerId);
    announce(`${g.name}を移動中。移動先で離すと保存、Escapeで取り消します。`);
    frame();
  }
  function finish(event) {
    const g = gesture;
    if (!g || event.pointerId !== g.pointerId || event.button !== 0) return;
    if (!g.active) { cleanup(); return; }
    event.preventDefault(); g.x = event.clientX; g.y = event.clientY; preview();
    const orderedIds = rows(g.list).map(item => item.dataset.sortId);
    const changed = orderedIds.some((id, index) => id !== g.originalIds[index]);
    suppressClick = { item: g.item, until: performance.now() + 400 };
    cleanup();
    if (changed) {
      const saved = onCommit(g.originalIds, orderedIds, g.stateToken);
      announce(saved ? `${g.name}を${orderedIds.indexOf(g.id) + 1}番目に移動しました。` : '並べ替えを保存できませんでした。');
    } else announce('順番は変更していません。');
    document.querySelector(`[data-sort-id="${g.id}"]`)?.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', event => {
    if (gesture || !event.isPrimary || event.button !== 0 || !canStart()) return;
    const item = event.target.closest('[data-sort-id]'), list = item?.closest('.character-order-list');
    if (!item || !list || rows(list).length < 2) return;
    // Touch can scroll the row normally; its dedicated grip starts sorting.
    const grip = event.target.closest('.sort-grip');
    if (event.pointerType === 'touch' && !grip) return;
    const events = new AbortController();
    const g = gesture = { item, list, items: rows(list), id: item.dataset.sortId, name: item.querySelector('b').textContent, originalIds: rows(list).map(node => node.dataset.sortId), stateToken: getState(), x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId, events, horizontal: getComputedStyle(list).display === 'flex', active: false };
    item.classList.add('sort-pressing');
    document.addEventListener('pointermove', e => {
      if (gesture !== g || e.pointerId !== g.pointerId) return;
      g.x = e.clientX; g.y = e.clientY;
      if (!g.active) { if (Math.hypot(g.x - g.startX, g.y - g.startY) > 8) cancel(); }
      else e.preventDefault();
    }, { capture: true, passive: false, signal: events.signal });
    document.addEventListener('pointerup', finish, { capture: true, signal: events.signal });
    document.addEventListener('pointercancel', e => { if (e.pointerId === g.pointerId) cancel(true); }, { signal: events.signal });
    list.addEventListener('lostpointercapture', () => { if (gesture === g) cancel(true); }, { signal: events.signal });
    if (grip) { event.preventDefault(); activate(); } else g.timer = setTimeout(activate, 320);
  });
  document.addEventListener('click', event => {
    if (suppressClick && performance.now() < suppressClick.until && (suppressClick.item.contains(event.target) || event.target.closest('[data-sort-id]')?.dataset.sortId === suppressClick.item.dataset.sortId)) {
      event.preventDefault(); event.stopImmediatePropagation(); suppressClick = null;
    }
  }, true);
  document.addEventListener('dragstart', event => { if (event.target.closest('.character-order-list')) event.preventDefault(); });
  document.addEventListener('contextmenu', event => { if (gesture?.active) event.preventDefault(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && gesture) { event.preventDefault(); event.stopImmediatePropagation(); cancel(true); return; }
    if (!event.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key) || !canStart()) return;
    const item = event.target.closest('[data-sort-id]'), list = item?.closest('.character-order-list');
    if (!list) return;
    event.preventDefault();
    const original = rows(list).map(node => node.dataset.sortId), ordered = [...original];
    const index = ordered.indexOf(item.dataset.sortId), next = index + (['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1);
    if (next < 0 || next >= ordered.length) return;
    [ordered[index], ordered[next]] = [ordered[next], ordered[index]];
    if (onCommit(original, ordered, getState())) announce(`${item.querySelector('b').textContent}を${next + 1}番目に移動しました。`);
    const focused = document.querySelector(`[data-sort-id="${item.dataset.sortId}"]`);
    focused?.focus({ preventScroll: true });
    focused?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  window.addEventListener('blur', () => cancel(true));
  return { cancel };
}
