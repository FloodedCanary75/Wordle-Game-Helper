/* Wordle Helper — the on-screen keyboard both pages draw.
 *
 * Presentation only: it builds the buttons and hands them back, leaving the click
 * handling to the page, so each one decides what a key means.
 *
 * Deliberately a classic script rather than an ES module: module imports are blocked on
 * file:// URLs, and these pages should work when opened straight from disk.
 */
(function (root) {
  'use strict';

  // the spaces in the last row are just spacing in the source, not keys
  var ROWS = ['qwertyuiop', 'asdfghjkl', '\u21b5 zxcvbnm \u232b'];

  // Fills `container` and returns the key buttons, each carrying data-k: a letter,
  // 'enter' or 'back'.
  function build(container) {
    var keys = [];
    for (var r = 0; r < ROWS.length; r++) {
      var row = document.createElement('div');
      row.className = 'kb-row';
      var spec = ROWS[r];
      for (var i = 0; i < spec.length; i++) {
        var ch = spec.charAt(i);
        if (ch === ' ') continue;
        var wide = (ch === '\u21b5' || ch === '\u232b');
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'key' + (wide ? ' wide' : '');
        b.textContent = ch;
        b.dataset.k = ch === '\u21b5' ? 'enter' : (ch === '\u232b' ? 'back' : ch);
        if (wide) b.setAttribute('aria-label', ch === '\u21b5' ? 'Enter' : 'Delete');
        row.appendChild(b);
        keys.push(b);
      }
      container.appendChild(row);
    }
    return keys;
  }

  /* The mood ring is drawn on the panel the keyboard sits in, not on the keys: a glow per
     key would be chopped into twelve pieces by the key borders, and the whole point is one
     line of colour around the board's input. Naming the mood and leaving every colour to
     the stylesheet keeps the ring and the tiles from being tuned apart by accident. */
  function mood(container, name) {
    if (!container) return;
    var panel = container.closest ? container.closest('.panel') : null;
    if (!panel) panel = container;
    if (name) panel.setAttribute('data-kb-mood', name);
    else panel.removeAttribute('data-kb-mood');
  }

  root.Keyboard = { build: build, mood: mood };
})(window);
