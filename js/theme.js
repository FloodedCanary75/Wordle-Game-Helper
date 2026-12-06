/* Wordle Helper — the theme switch, shared by both pages.
 *
 * Deliberately a classic script rather than an ES module: module imports are blocked on
 * file:// URLs, and these pages should work when opened straight from disk.
 *
 * The choice lives under its own key so the two pages agree: pick Dark on one and the
 * other opens dark too. It is applied as soon as this runs rather than on DOMContentLoaded,
 * so an explicit Light or Dark never flashes the wrong background on the way in.
 */
(function (root) {
  'use strict';

  var KEY = 'wordle-theme-v1';
  var THEMES = ['auto', 'light', 'dark'];
  var CHROME = { light: '#fbf5ea', dark: '#16151a' };

  var current = 'auto';
  var meta = document.querySelector('meta[name="theme-color"]');

  function systemPrefersDark() {
    return !!(root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function paint() {
    document.documentElement.setAttribute('data-theme', current);
    var shown = current === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : current;
    if (meta) meta.setAttribute('content', CHROME[shown]);
    // the buttons are in the DOM before this runs, but querying keeps the order free
    var btns = document.querySelectorAll('.ts-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed',
        btns[i].getAttribute('data-set-theme') === current ? 'true' : 'false');
    }
  }

  function set(name) {
    if (THEMES.indexOf(name) < 0 || name === current) return;
    current = name;
    paint();
    try { localStorage.setItem(KEY, current); } catch (e) { /* private mode: just do not remember */ }
  }

  (function start() {
    try {
      var saved = localStorage.getItem(KEY);
      if (THEMES.indexOf(saved) >= 0) current = saved;
    } catch (e) { /* nothing stored: Auto it is */ }

    paint();

    var btns = document.querySelectorAll('.ts-btn');
    for (var i = 0; i < btns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () { set(btn.getAttribute('data-set-theme')); });
      })(btns[i]);
    }

    // on "Auto" the CSS follows the OS by itself; only the browser chrome colour needs
    // telling, so there is nothing to do here unless the choice is Auto
    if (root.matchMedia) {
      var dark = root.matchMedia('(prefers-color-scheme: dark)');
      var onScheme = function () { if (current === 'auto') paint(); };
      if (dark.addEventListener) dark.addEventListener('change', onScheme);
      else if (dark.addListener) dark.addListener(onScheme);
    }
  })();

  root.Theme = { set: set, current: function () { return current; } };
})(window);
