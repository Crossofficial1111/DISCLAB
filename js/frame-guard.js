// Run synchronously before loading the application. Do not navigate the parent:
// a sandbox can prevent frame busting, but it cannot make our hidden UI usable.
if (window.self !== window.top) {
  document.documentElement.hidden = true;
  window.stop();
}
