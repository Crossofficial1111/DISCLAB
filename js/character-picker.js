// Safari/touch clicks can blur the search input with relatedTarget=null before
// the candidate receives its click. Close on a real outside focus, not blur.
export function installCharacterPickerFocus(document, close) {
  document.addEventListener('focusin', event => {
    if (!event.target.closest('#picker')) close();
  });
}
