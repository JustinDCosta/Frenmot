// Runs before the stylesheet paints so a dark-mode user never sees a white flash.
(function () {
  try {
    var pref = localStorage.getItem('frenmot.theme') || 'system';
    var mode = pref === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : pref;
    document.documentElement.setAttribute('data-theme', mode);
  } catch (e) { /* storage blocked: stay on the light theme */ }
})();
