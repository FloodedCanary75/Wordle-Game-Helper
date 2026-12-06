/* Wordle Practice — the game on the second page.
 *
 * Deliberately a classic script rather than an ES module: module imports are blocked on
 * file:// URLs, and these pages should work when opened straight from disk.
 *
 * Two things here are worth knowing about.
 *
 * The save. Every guess writes the whole game to localStorage, so a refresh, a crash or a
 * closed tab costs nothing: coming back restores the board and says so. The guard on F5
 * and Ctrl+R is the one place the player is asked, because a refresh is the one way to
 * throw a game away on purpose. What comes back out of storage is never trusted — the
 * answer has to be a real answer, every row a real word, and the marks are recomputed
 * rather than believed.
 *
 * The colours. The marks come from the same WordleCore the helper uses, which replays the
 * real scoring rule, so duplicate letters are right for free: guess EERIE against ERROR
 * and only the first E is green, with the second grey.
 */
(function () {
  'use strict';

  var CORE = window.WordleCore;
  var MASCOT_API = window.Mascots;
  var STATS = window.Stats;

  var ABSENT = CORE.ABSENT, PRESENT = CORE.PRESENT, CORRECT = CORE.CORRECT;

  var LANES = 6, WIDTH = 5;
  var SAVE_KEY = 'wordle-game-v1';
  var HINT_COST = 3;

  /* ------------------------------------------------------------- elements */

  var $ = function (id) { return document.getElementById(id); };

  var boardEl = $('gboard');
  var boardMsg = $('gboard-msg');
  var keyboardEl = $('keyboard');
  var knownRow = $('known-row');
  var knownTilesEl = $('known');
  var mascot = $('mascot');
  var restoreNote = $('restore-note');
  var resultWrap = $('result');
  var resultLine = $('result-line');
  var resultSub = $('result-sub');
  var statusSub = $('status-sub');
  var hintBtn = $('btn-hint');
  var hintCost = $('hint-cost');
  var newBtn = $('btn-new');
  var helperTab = $('tab-helper');
  var modal = $('modal');
  var modalTitle = $('modal-title');
  var modalText = $('modal-text');
  var modalYes = $('modal-yes');
  var modalNo = $('modal-no');

  var fx = $('fx');
  var fxImg = $('fx-img');
  var fxCap = $('fx-cap');

  var laneEls = [];    // [{ root, tiles: [5] }]
  var knownEls = [];   // [5]
  var keyEls = [];

  /* ---------------------------------------------------------------- state */

  var game = {
    answer: '',
    rows: [],                              // [{ letters: 'crane', marks: [0..2 x5] }]
    typed: ['', '', '', '', ''],           // the row being built
    revealed: ['', '', '', '', ''],        // greens from the board, plus bought hints
    hints: 0,
    done: false,
    won: false
  };

  var leaving = false;    // set before a navigation we started, so the guard stands down
  var msgTimer = null;

  /* ------------------------------------------------------------ build DOM */

  function buildBoard() {
    for (var i = 0; i < LANES; i++) {
      var row = document.createElement('div');
      row.className = 'grow';
      var tiles = [];
      for (var j = 0; j < WIDTH; j++) {
        var t = document.createElement('div');
        t.className = 'gtile';
        row.appendChild(t);
        tiles.push(t);
      }
      boardEl.appendChild(row);
      laneEls.push({ root: row, tiles: tiles });
    }
    for (var k = 0; k < WIDTH; k++) {
      var kt = document.createElement('div');
      kt.className = 'ktile';
      knownTilesEl.appendChild(kt);
      knownEls.push(kt);
    }
  }

  function buildKeyboard() {
    keyEls = window.Keyboard.build(keyboardEl);
  }

  /* ------------------------------------------------------------- storing */

  function lettersOf(value) {
    return typeof value === 'string' ? value.toLowerCase().replace(/[^a-z]/g, '') : '';
  }

  function somethingToSay() {
    if (game.rows.length || currentWord()) return true;
    for (var i = 0; i < WIDTH; i++) if (game.revealed[i]) return true;
    return false;
  }

  // A game nobody has touched is not worth a save; one with anything in it is.
  function store() {
    if (!game.done && !somethingToSay()) { forget(); return; }
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        v: 1,
        answer: game.answer,
        rows: game.rows,
        typed: game.typed,
        revealed: game.revealed,
        hints: game.hints,
        done: game.done,
        won: game.won,
        at: Date.now()
      }));
    } catch (e) { /* storage off: the game still plays, it just will not be remembered */ }
  }

  function forget() {
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* nothing to remove */ }
  }

  // Rebuilds a game from storage, or gives up and says so by returning false.
  function restore() {
    var raw;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { return false; }
    if (!raw) return false;
    var o;
    try { o = JSON.parse(raw); } catch (e) { return false; }
    if (!o || typeof o !== 'object' || o.v !== 1 || o.done) { forget(); return false; }

    var answer = lettersOf(o.answer);
    if (answer.length !== WIDTH || !CORE.IS_ANSWER[answer]) { forget(); return false; }

    var rows = [];
    if (Array.isArray(o.rows)) {
      for (var i = 0; i < o.rows.length && rows.length < LANES; i++) {
        var r = o.rows[i];
        if (!r || typeof r !== 'object') continue;
        var letters = lettersOf(r.letters);
        if (letters.length !== WIDTH || !CORE.IS_VALID[letters]) continue;
        // a save holding the answer is a finished game, however it was left behind
        if (letters === answer) { forget(); return false; }
        rows.push({ letters: letters, marks: CORE.marks(letters, answer) });
      }
    }

    var typed = ['', '', '', '', ''];
    if (Array.isArray(o.typed)) {
      for (var t = 0; t < WIDTH; t++) {
        var ch = lettersOf(o.typed[t]);
        if (ch.length === 1) typed[t] = ch;
      }
    }

    var revealed = ['', '', '', '', ''];
    if (Array.isArray(o.revealed)) {
      for (var v = 0; v < WIDTH; v++) {
        var rc = lettersOf(o.revealed[v]);
        // a revealed letter only counts if it really is the right one for that spot
        if (rc.length === 1 && answer.charAt(v) === rc) revealed[v] = rc;
      }
    }

    // A green already on the board counts as known, exactly as it would have the moment it
    // was guessed — without this a restored game forgets what it has already proved.
    for (var g = 0; g < rows.length; g++) {
      for (var p = 0; p < WIDTH; p++) {
        if (rows[g].marks[p] === CORRECT) revealed[p] = rows[g].letters.charAt(p);
      }
    }

    // nothing worth restoring: leave the page to deal a fresh word
    if (!rows.length && !typed.join('') && !revealed.join('')) { forget(); return false; }

    game.answer = answer;
    game.rows = rows;
    game.typed = typed;
    game.revealed = revealed;
    game.hints = (typeof o.hints === 'number' && o.hints > 0) ? Math.floor(o.hints) : 0;
    game.done = false;
    game.won = false;
    return true;
  }

  /* -------------------------------------------------------------- helpers */

  // "In progress" is what the guards care about: a row actually played, and no result yet.
  function inProgress() {
    return game.rows.length > 0 && !game.done;
  }

  function nextSlot() {
    for (var i = 0; i < WIDTH; i++) if (!game.typed[i]) return i;
    return -1;
  }

  function currentWord() {
    return game.typed.join('');
  }

  // What each letter is known to be worth, the best result winning.
  function letterStates() {
    var st = Object.create(null);
    for (var i = 0; i < game.rows.length; i++) {
      var row = game.rows[i];
      for (var j = 0; j < WIDTH; j++) {
        var ch = row.letters.charAt(j), m = row.marks[j], cur = st[ch];
        if (cur === CORRECT) continue;
        if (m === CORRECT) st[ch] = CORRECT;
        else if (m === PRESENT && cur !== PRESENT) st[ch] = PRESENT;
        else if (m === ABSENT && cur === undefined) st[ch] = ABSENT;
      }
    }
    return st;
  }

  function say(text, warn) {
    boardMsg.textContent = text || '';
    boardMsg.className = 'board-msg' + (warn ? ' warn' : '');
    if (msgTimer) clearTimeout(msgTimer);
    if (text) msgTimer = setTimeout(function () { boardMsg.textContent = ''; }, 4000);
  }

  function shake() {
    var row = laneEls[Math.min(game.rows.length, LANES - 1)].root;
    row.classList.remove('shake');
    void row.offsetWidth;        // force the reflow, or removing and adding changes nothing
    row.classList.add('shake');
  }

  /* --------------------------------------------------------------- render */

  function renderBoard() {
    var active = game.done ? -1 : game.rows.length;
    for (var i = 0; i < LANES; i++) {
      var row = game.rows[i];
      var tiles = laneEls[i].tiles;
      var live = (i === active && i < LANES);
      for (var j = 0; j < WIDTH; j++) {
        var t = tiles[j];
        var ch = '', cls = 'gtile';
        if (row) {
          ch = row.letters.charAt(j);
          var m = row.marks[j];
          cls += m === CORRECT ? ' t-correct' : m === PRESENT ? ' t-present' : ' t-absent';
        } else if (live) {
          ch = game.typed[j] || '';
          cls += ' is-live';
        }
        // only writing on a real change keeps the flip animation from restarting
        if (t.textContent !== ch) t.textContent = ch;
        if (t.className !== cls) t.className = cls;
      }
    }
  }

  function renderKeyboard() {
    var st = letterStates();
    for (var i = 0; i < keyEls.length; i++) {
      var b = keyEls[i], v = st[b.dataset.k];
      b.classList.remove('k-correct', 'k-present', 'k-absent');
      if (v === CORRECT) b.classList.add('k-correct');
      else if (v === PRESENT) b.classList.add('k-present');
      else if (v === ABSENT) b.classList.add('k-absent');
    }
  }

  function renderKnown() {
    var any = false;
    for (var i = 0; i < WIDTH; i++) {
      var known = !!game.revealed[i];
      if (known) any = true;
      var el = knownEls[i];
      var ch = known ? game.revealed[i] : '';
      var cls = 'ktile' + (known ? ' is-known' : '');
      if (el.textContent !== ch) el.textContent = ch;
      if (el.className !== cls) el.className = cls;
    }
    knownRow.hidden = !any;
  }

  function renderStatus() {
    var pts = STATS.get().points;
    var unknown = 0;
    for (var i = 0; i < WIDTH; i++) if (!game.revealed[i]) unknown++;

    hintBtn.disabled = (game.done || unknown === 0 || pts < HINT_COST);
    hintBtn.title = game.done ? 'The word is finished'
      : unknown === 0 ? 'Every position is already known'
      : pts < HINT_COST ? 'Needs ' + HINT_COST + ' points \u2014 you have ' + pts
      : 'Reveals one letter you have not confirmed yet';
    hintCost.textContent = HINT_COST + ' points';

    if (game.done) {
      statusSub.textContent = 'Finished \u2014 press New word for another.';
      return;
    }
    var left = LANES - game.rows.length;
    var line = left + (left === 1 ? ' row left' : ' rows left');
    var streak = STATS.get().streak;
    if (streak) line += ' \u00b7 on a streak of ' + streak;
    if (game.hints) line += ' \u00b7 ' + game.hints + (game.hints === 1 ? ' hint used' : ' hints used');
    statusSub.textContent = line;
  }

  function renderMascot() {
    var row = game.rows.length ? game.rows[game.rows.length - 1] : null;
    var green = 0, yellow = 0;
    if (row) {
      for (var i = 0; i < WIDTH; i++) {
        if (row.marks[i] === CORRECT) green++;
        else if (row.marks[i] === PRESENT) yellow++;
      }
    }
    var mood = MASCOT_API.react([mascot], green, yellow);
    // the keyboard wears the same mood as an outline, so the board's input picks up the
    // colour of the reaction the last guess earned
    window.Keyboard.mood(keyboardEl, mood);
  }

  function render() {
    renderBoard();
    renderKeyboard();
    renderKnown();
    renderStatus();
    renderMascot();
  }

  /* ------------------------------------------------------------ reactions */

  /* What each GIF says and how it arrives. The caption is the part that carries the
     meaning — it is what a screen reader is told — so the picture stays decorative. */
  var FX_KINDS = {
    // Three takes on "that is not a word", so a run of rejected guesses does not look like
    // the same picture over and over. Which one shows is decided per rejection.
    rejected: { src: ['Mascots/rejected1.gif', 'Mascots/rejected2.gif', 'Mascots/rejected3.gif'],
                op: 'toast', cap: 'Not a word', ms: 2000 },
    streak:   { src: 'Mascots/break_streak.gif', op: 'toast', ms: 2000,
                cap: 'Streak lost. Better luck next time!' },
    // A celebration is given about twice the time of a rejection: the animation and the
    // timer that takes it away are the same length, so nothing is cut off mid-move.
    yay1:     { src: 'Mascots/yay1.gif', op: 'run',  cap: 'You did it!', ms: 4200 },
    yay2:     { src: 'Mascots/yay2.gif', op: 'zoom', cap: 'Yippe!',      ms: 3600 },
    yay3:     { src: 'Mascots/yay3.gif', op: 'pop',  cap: 'Keep it up!', ms: 3600 }
  };

  var YAYS = ['yay1', 'yay2', 'yay3'];
  var fxTimer = null, fxDelay = null;

  /* Nothing here ever waits for anything. The overlay takes no clicks, the keyboard stays
     live underneath it, and a second reaction simply replaces the first — so a player who
     is already typing the next word is never held up by a two-second picture. */
  function playFx(kind, caption, afterMs) {
    var spec = FX_KINDS[kind];
    if (!fx || !spec) return;

    function show() {
      // The src is set here and nowhere else, never in the markup, so a page whose player
      // never triggers an effect never downloads the megabyte of sprite behind it.
      var src = typeof spec.src === 'string'
        ? spec.src
        : spec.src[Math.floor(Math.random() * spec.src.length)];
      fxImg.removeAttribute('src');
      fxImg.setAttribute('src', src);
      fxCap.textContent = caption || spec.cap;
      fx.hidden = false;
      // Clearing the class and forcing a reflow is what lets the same effect play twice in
      // a row: without it the animation would still be sitting where it last finished.
      fx.className = 'fx';
      void fx.offsetWidth;
      fx.className = 'fx fx--' + spec.op;
      if (fxTimer) clearTimeout(fxTimer);
      fxTimer = setTimeout(hideFx, spec.ms);
    }

    if (fxDelay) { clearTimeout(fxDelay); fxDelay = null; }
    if (afterMs) fxDelay = setTimeout(show, afterMs);
    else show();
  }

  function hideFx() {
    if (!fx) return;
    fx.hidden = true;
    fx.className = 'fx';
    fxImg.removeAttribute('src');
    if (fxTimer) { clearTimeout(fxTimer); fxTimer = null; }
    if (fxDelay) { clearTimeout(fxDelay); fxDelay = null; }
  }

  /* -------------------------------------------------------------- playing */

  function finish(won) {
    game.done = true;
    game.won = won;
    resultWrap.className = 'result ' + (won ? 'is-win' : 'is-loss');

    if (won) {
      var pts = STATS.won(game.rows.length);
      var streak = STATS.get().streak;
      resultLine.textContent = game.rows.length === 1
        ? 'Got it in one row.'
        : 'Got it in ' + game.rows.length + ' rows.';
      resultSub.textContent = '';
      var gained = document.createElement('span');
      gained.className = 'gained';
      gained.textContent = '+' + pts + (pts === 1 ? ' point' : ' points');
      resultSub.appendChild(gained);
      resultSub.appendChild(document.createTextNode(
        ' \u00b7 streak ' + streak + ' \u00b7 ' + STATS.rank(STATS.get().points)));
      // Held back half a second so the last tile's flip has finished before Om Nom runs:
      // the two animations are a pair, not a race. One of the three is picked at random.
      playFx(YAYS[Math.floor(Math.random() * YAYS.length)], '', 500);
    } else {
      var had = STATS.get().streak;
      STATS.lost();
      resultLine.textContent = 'Out of rows.';
      resultSub.textContent = 'The word was ' + game.answer.toUpperCase()
        + ' \u00b7 streak back to zero.';
      // Only worth a reaction if there was a streak to lose.
      if (had) playFx('streak', '', 500);
    }
    resultWrap.hidden = false;
  }

  function typeLetter(ch) {
    if (game.done) return;
    var i = nextSlot();
    if (i < 0) return;
    game.typed[i] = ch;
    render();
    store();
  }

  function backspace() {
    if (game.done) return;
    for (var i = WIDTH - 1; i >= 0; i--) {
      if (game.typed[i]) { game.typed[i] = ''; break; }
    }
    render();
    store();
  }

  function submit() {
    if (game.done) return;
    var word = currentWord();
    if (word.length < WIDTH) {
      shake();
      say('Not enough letters \u2014 five, please.', true);
      playFx('rejected', 'Not enough letters');
      return;
    }
    if (!CORE.IS_VALID[word]) {
      shake();
      say('\u201c' + word.toUpperCase() + '\u201d is not a word I know.', true);
      playFx('rejected');
      return;
    }

    var marks = CORE.marks(word, game.answer);
    var row = { letters: word, marks: marks };
    game.rows.push(row);
    for (var i = 0; i < WIDTH; i++) {
      if (marks[i] === CORRECT) game.revealed[i] = word.charAt(i);
    }
    game.typed = ['', '', '', '', ''];

    /* Arm the flip on this row only, and stagger it left to right. The colour classes
       land on the next render, a moment after this, which is what starts the animation —
       so a game restored from a save, whose rows are coloured without ever being armed,
       comes back still. */
    var lane = laneEls[game.rows.length - 1];
    lane.root.classList.add('anim');
    for (var j = 0; j < WIDTH; j++) lane.tiles[j].style.animationDelay = (j * 110) + 'ms';

    restoreNote.hidden = true;
    say('');
    if (word === game.answer) finish(true);
    else if (game.rows.length >= LANES) finish(false);

    render();
    store();
  }

  function useHint() {
    if (game.done) return;
    var at = -1;
    for (var i = 0; i < WIDTH; i++) if (!game.revealed[i]) { at = i; break; }
    if (at < 0) { say('Every position is already known.', true); return; }
    if (!STATS.spend(HINT_COST)) {
      say('A hint costs ' + HINT_COST + ' points \u2014 you have ' + STATS.get().points + '.', true);
      return;
    }
    game.revealed[at] = game.answer.charAt(at);
    game.hints++;
    render();
    store();
  }

  function startNew() {
    // Asking for a fresh word while one is already under way costs the streak, exactly as
    // the dialog says it will. A first word, or one that has been finished, costs nothing.
    if (inProgress()) STATS.abandon();

    game.answer = CORE.pickAnswer(game.answer);
    game.rows = [];
    game.typed = ['', '', '', '', ''];
    game.revealed = ['', '', '', '', ''];
    game.hints = 0;
    game.done = false;
    game.won = false;

    resultWrap.hidden = true;
    resultWrap.className = 'result';
    resultLine.textContent = '';
    resultSub.textContent = '';
    restoreNote.hidden = true;
    say('');
    hideFx();          // a fresh word should never start under the last one's celebration
    forget();
    render();
  }

  /* --------------------------------------------------------------- dialogs */

  var reply = null;

  function ask(o) {
    modalTitle.textContent = o.title;
    modalText.textContent = o.text;
    modalYes.textContent = o.yesLabel;
    modalNo.textContent = o.noLabel;
    modal.hidden = false;
    // Dismissing — Escape, or a click on the backdrop — is deliberately neither answer:
    // it just puts the player back where they were.
    reply = function (which) {
      modal.hidden = true;
      reply = null;
      if (which === 'yes' && o.onYes) o.onYes();
      else if (which === 'no' && o.onNo) o.onNo();
      else if (which === 'dismiss' && o.onDismiss) o.onDismiss();
    };
    modalYes.focus();
  }

  function askRefresh() {
    ask({
      title: 'Refresh the page?',
      text: 'Yes saves the game and picks it up again when the page comes back. '
        + 'No clears it and deals you a fresh word.',
      yesLabel: 'Yes, continue',
      noLabel: 'No, start fresh',
      onYes: function () { store(); leaving = true; location.reload(); },
      onNo: function () { forget(); leaving = true; location.reload(); }
    });
  }

  function go(href) {
    leaving = true;
    location.href = href;
  }

  function wantsRefresh(e) {
    if (e.shiftKey) return false;          // Shift+reload stays an escape hatch
    if (e.key === 'F5') return true;
    return !!((e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R'));
  }

  /* ----------------------------------------------------------------- wire */

  function wire() {
    document.addEventListener('keydown', function (e) {
      if (!modal.hidden) return;           // the dialog owns the keyboard while it is up
      if (wantsRefresh(e)) {
        if (!inProgress()) return;         // nothing to lose: let the browser get on with it
        e.preventDefault();
        askRefresh();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter') { e.preventDefault(); submit(); return; }
      if (e.key === 'Backspace') { e.preventDefault(); backspace(); return; }
      if (/^[a-zA-Z]$/.test(e.key)) typeLetter(e.key.toLowerCase());
    });

    document.addEventListener('keydown', function (e) {
      if (modal.hidden || !reply) return;
      if (e.key === 'Escape') { e.preventDefault(); reply('dismiss'); }
      else if (e.key === 'Enter') { e.preventDefault(); reply('yes'); }
    });

    keyboardEl.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.key') : null;
      if (!b) return;
      var k = b.dataset.k;
      if (k === 'enter') submit();
      else if (k === 'back') backspace();
      else if (k) typeLetter(k);
    });

    modalYes.addEventListener('click', function () { if (reply) reply('yes'); });
    modalNo.addEventListener('click', function () { if (reply) reply('no'); });
    modal.addEventListener('click', function (e) {
      if (e.target === modal && reply) reply('dismiss');
    });

    hintBtn.addEventListener('click', useHint);

    newBtn.addEventListener('click', function () {
      if (!inProgress()) { startNew(); return; }
      ask({
        title: 'Start a new word?',
        text: 'The word you are on is abandoned, and your streak goes back to zero.',
        yesLabel: 'Yes, new word',
        noLabel: 'Keep playing',
        onYes: startNew
      });
    });

    helperTab.addEventListener('click', function (e) {
      if (!inProgress()) return;           // nothing to save, so just follow the link
      e.preventDefault();
      ask({
        title: 'Going to Wordle Helper',
        text: 'Would you like to save your progress? Yes keeps the game for when you come '
          + 'back; No clears it and deals you a fresh word next time.',
        yesLabel: 'Yes, save it',
        noLabel: 'No, clear it',
        onYes: function () { store(); go(helperTab.getAttribute('href')); },
        onNo: function () { forget(); go(helperTab.getAttribute('href')); }
      });
    });

    // A toolbar refresh or a closed tab cannot be intercepted, so the browser asks its own
    // question; the save is already on disk either way.
    window.addEventListener('beforeunload', function (e) {
      if (leaving || !inProgress()) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  /* ----------------------------------------------------------------- init */

  function init() {
    buildBoard();
    buildKeyboard();
    MASCOT_API.begin([mascot]);
    wire();

    if (!CORE.ANSWERS.length) {
      say('The word list did not load, so there is nothing to guess.', true);
      return;
    }

    if (restore()) {
      restoreNote.hidden = false;
      render();
    } else {
      startNew();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
