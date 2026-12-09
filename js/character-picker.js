// Select on pointerup: mobile browsers need not emit a click after search blurs.
// Scrolls and cancelled gestures must never select a character.
export function installCharacterPicker(document, { close, choose }) {
  let gesture = null, suppress = null;
  document.addEventListener('pointerdown', event => {
    if (!['touch', 'pen'].includes(event.pointerType)) return;
    const button = event.target.closest('[data-pick-agent]');
    gesture = button && !button.disabled ? { button, id: event.pointerId, x: event.clientX, y: event.clientY } : null;
    // Keep the search keyboard/focus from changing layout before pointerup.
    // Native scrolling is controlled by touch-action and remains available.
    if (gesture && event.cancelable) event.preventDefault();
  }, true);
  document.addEventListener('pointermove', event => {
    if (gesture?.id === event.pointerId && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 10) gesture = null;
  }, { capture: true, passive: true });
  document.addEventListener('pointercancel', () => { gesture = null; }, true);
  document.addEventListener('pointerup', event => {
    const current = gesture; gesture = null;
    if (!current || current.id !== event.pointerId || !current.button.isConnected || current.button.disabled) return;
    if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > 10) return;
    if (document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-pick-agent]') !== current.button) return;
    if (event.cancelable) event.preventDefault();
    suppress = { x: event.clientX, y: event.clientY, until: Date.now() + 700 };
    choose(current.button.dataset.pickAgent);
  }, { capture: true, passive: false });
  // Suppress the delayed click, which could hit a new button after re-rendering.
  document.addEventListener('click', event => {
    if (!suppress || Date.now() > suppress.until || event.detail === 0) return;
    if (Math.hypot(event.clientX - suppress.x, event.clientY - suppress.y) > 25) return;
    suppress = null; event.preventDefault(); event.stopImmediatePropagation();
  }, true);
  // Mobile browsers may focus body between pointerdown and pointerup. Only
  // keyboard Tab should close on focus changes. The app handles outside clicks.
  document.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    setTimeout(() => { if (!document.activeElement?.closest('#picker')) close(); }, 0);
  });
}
