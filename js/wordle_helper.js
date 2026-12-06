/* Wordle Helper — the behaviour of the helper page.
 *
 * Deliberately a classic script rather than an ES module: module imports are blocked
 * on file:// URLs, and this page should work when opened straight from disk.
 *
 * The rules this page is built on — replaying the real Wordle scoring pattern, and which
 * words the game accepts — live in core.js, because the practice game needs exactly the
 * same ones. The mascots live in moods.js and the theme switch in theme.js, for the same
 * reason: one implementation, two pages.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ data */

  // Aliased to short local names because everything below reads better for it.
  var CORE = window.WordleCore;
  var MASCOT_API = window.Mascots;

  var ANSWERS = CORE.ANSWERS;
  var ALL = CORE.ALL;
  var IS_VALID = CORE.IS_VALID;
  var IS_ANSWER = CORE.IS_ANSWER;
  var patternIndex = CORE.patternIndex;
  var marksToIndex = CORE.marksToIndex;

  var ABSENT = CORE.ABSENT, PRESENT = CORE.PRESENT, CORRECT = CORE.CORRECT;

  var LANES = 6;             // rows on the board, same as the game
  var FIRST_SHOWN = 200;     // words rendered before the "show all" button
  var STORE_KEY = 'wordle-helper-v1';

  /* ------------------------------------------------------------- helpers */

  function sanitize(value, max) {
    if (typeof value !== 'string') return '';
    var out = value.toLowerCase().replace(/[^a-z]/g, '');
    return max ? out.slice(0, max) : out;
  }

  function unique(str) {
    var seen = Object.create(null), out = [];
    for (var i = 0; i < str.length; i++) {
      if (!seen[str.charAt(i)]) { seen[str.charAt(i)] = true; out.push(str.charAt(i)); }
    }
    return out;
  }

  /* One of each letter, in the order they were typed, plus the ones turned away. Present
     and Absent are a statement about which letters are in the word, and typing E twice
     says nothing the first E did not — the boxes are not a place to record how many of a
     letter a guess used up. */
  function dedupe(value) {
    var seen = Object.create(null), out = '', dropped = [];
    for (var i = 0; i < value.length; i++) {
      var ch = value.charAt(i);
      if (seen[ch]) {
        if (dropped.indexOf(ch) < 0) dropped.push(ch);
        continue;
      }
      seen[ch] = true;
      out += ch;
    }
    return { text: out, dropped: dropped };
  }

  /* --------------------------------------------------------------- state */

  var state = {
    rows: [],                                                // { letters, marks[5], applied }
    quick: { correct: ['', '', '', '', ''], present: '', absent: '' },
    pool: 'answers'
  };

  var forceAllPool = false;    // "also consider non-answer words", suggestions only
  var expanded = false;        // word list expanded past FIRST_SHOWN

  var storageOK = (function () {
    try {
      localStorage.setItem('__wh_probe', '1');
      localStorage.removeItem('__wh_probe');
      return true;
    } catch (e) { return false; }
  })();

  function save() {
    if (!storageOK) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      storageOK = false;
      showStorageNote();
    }
  }

  function load() {
    if (!storageOK) return;
    var raw;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { return; }
    if (!raw) return;
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return; }
    applyStored(parsed);
  }

  // Nothing from storage is trusted: every field is re-validated before use.
  function applyStored(o) {
    if (!o || typeof o !== 'object') return;

    var rows = [];
    if (Array.isArray(o.rows)) {
      for (var i = 0; i < o.rows.length && rows.length < LANES; i++) {
        var r = o.rows[i];
        if (!r || typeof r !== 'object') continue;
        var letters = sanitize(r.letters, 5);
        if (!letters) continue;
        var marks = [0, 0, 0, 0, 0];
        if (Array.isArray(r.marks)) {
          for (var j = 0; j < 5; j++) {
            var m = r.marks[j];
            marks[j] = (m === PRESENT || m === CORRECT) ? m : ABSENT;
          }
        }
        rows.push({ letters: letters, marks: marks, applied: r.applied !== false });
      }
    }
    // only the final row may still be un-applied
    for (var k = 0; k < rows.length - 1; k++) rows[k].applied = true;
    state.rows = rows;

    var q = o.quick;
    if (q && typeof q === 'object') {
      var cor = ['', '', '', '', ''];
      if (Array.isArray(q.correct)) {
        for (var c = 0; c < 5; c++) cor[c] = sanitize(q.correct[c], 1);
      }
      state.quick.correct = cor;
      state.quick.present = dedupe(sanitize(q.present, 26)).text;
      state.quick.absent = dedupe(sanitize(q.absent, 26)).text;
    }

    if (o.pool === 'all' || o.pool === 'answers') state.pool = o.pool;
  }

  /* ------------------------------------------------------------ filtering */

  function activeIndex() {
    var n = state.rows.length;
    if (n === 0) return 0;
    return state.rows[n - 1].applied ? n : n - 1;
  }

  function normalizeRows() {
    for (var i = 0; i < state.rows.length - 1; i++) state.rows[i].applied = true;
  }

  /* Everything the board knows, gathered once and handed back as a single test. Both the
     list of words that fit and the suggestions are decided by this one predicate, so the
     two can never disagree about what fits. */
  function knowledge() {
    var rows = [];
    for (var i = 0; i < state.rows.length; i++) {
      var r = state.rows[i];
      if (r && r.applied && r.letters.length === 5) {
        rows.push({ g: r.letters, t: marksToIndex(r.marks) });
      }
    }

    var qc = state.quick.correct;
    var qp = unique(state.quick.present);

    // A letter you have marked green or present is never treated as absent.
    var known = Object.create(null);
    for (i = 0; i < 5; i++) if (qc[i]) known[qc[i]] = true;
    for (i = 0; i < qp.length; i++) known[qp[i]] = true;

    var absentAll = unique(state.quick.absent);
    var qa = [];
    for (i = 0; i < absentAll.length; i++) if (!known[absentAll[i]]) qa.push(absentAll[i]);

    return function (w) {
      var j;
      for (j = 0; j < rows.length; j++) {
        if (patternIndex(rows[j].g, w) !== rows[j].t) return false;
      }
      for (j = 0; j < 5; j++) if (qc[j] && w.charAt(j) !== qc[j]) return false;
      for (j = 0; j < qp.length; j++) if (w.indexOf(qp[j]) < 0) return false;
      for (j = 0; j < qa.length; j++) if (w.indexOf(qa[j]) >= 0) return false;
      return true;
    };
  }

  function currentCandidates() {
    var pool = state.pool === 'all' ? ALL : ANSWERS;
    var fits = knowledge(), out = [];
    for (var i = 0; i < pool.length; i++) if (fits(pool[i])) out.push(pool[i]);
    return out;
  }

  function knownLetters() {
    var s = Object.create(null), i, j;
    var qc = state.quick.correct;
    for (i = 0; i < 5; i++) if (qc[i]) s[qc[i]] = true;
    var qp = state.quick.present;
    for (i = 0; i < qp.length; i++) s[qp[i]] = true;
    for (i = 0; i < state.rows.length; i++) {
      var r = state.rows[i];
      if (!r.applied) continue;
      for (j = 0; j < 5; j++) {
        if (r.marks[j] !== ABSENT && r.letters.charAt(j)) s[r.letters.charAt(j)] = true;
      }
    }
    return s;
  }

  function letterStates() {
    var st = Object.create(null);
    function put(ch, v) {
      if (!ch) return;
      var cur = st[ch];
      if (cur === undefined || v > cur) st[ch] = v;
    }
    var i, j;
    for (i = 0; i < state.rows.length; i++) {
      var r = state.rows[i];
      if (!r.applied) continue;
      for (j = 0; j < 5; j++) put(r.letters.charAt(j), r.marks[j]);
    }
    var qc = state.quick.correct;
    for (i = 0; i < 5; i++) put(qc[i], CORRECT);
    var qp = state.quick.present;
    for (i = 0; i < qp.length; i++) put(qp[i], PRESENT);
    var qa = state.quick.absent;
    for (i = 0; i < qa.length; i++) put(qa[i], ABSENT);
    return st;
  }

  /* A letter that is already green or yellow somewhere can never also be "not in the
   * word at all". Rather than let the two boxes contradict each other silently — which
   * would drop every possible answer — the letter is taken out of Absent and the fact
   * is said out loud. */

  /* One note per field, each with its own timer, so a message about the Present box can
     never appear under the Absent one or cut that one's message short. */
  var noteTimers = Object.create(null);

  function flashNote(el, text, ms) {
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    var key = el.id || 'note';
    if (noteTimers[key]) clearTimeout(noteTimers[key]);
    noteTimers[key] = setTimeout(function () { el.hidden = true; }, ms || 6000);
  }

  function noteAbsent(dropped) {
    flashNote(absentNote, dropped.join(', ').toUpperCase() +
      (dropped.length === 1 ? ' is' : ' are') + ' already marked green or yellow, so ' +
      (dropped.length === 1 ? 'it was' : 'they were') + ' taken back out of Absent.', 8000);
  }

  function noteRepeat(el, dropped) {
    flashNote(el, 'One of each letter, please \u2014 ' + dropped.join(', ').toUpperCase() +
      (dropped.length === 1 ? ' was' : ' were') + ' already in the box.', 6000);
  }

  function pruneAbsent() {
    var letters = unique(state.quick.absent);
    if (!letters.length) return;
    var known = knownLetters();
    var keep = [], dropped = [];
    for (var i = 0; i < letters.length; i++) {
      if (known[letters[i]]) dropped.push(letters[i]);
      else keep.push(letters[i]);
    }
    if (!dropped.length) return;
    state.quick.absent = keep.join('');
    noteAbsent(dropped);
  }

  /* ----------------------------------------------------------- suggestion */

  var buckets = new Int32Array(243);

  /* A guess that contradicts what you have entered cannot help: a letter you have ruled
     out, a green somewhere else, a yellow left out of the word. Those slots would come
     back grey whatever the answer is. So the suggestions are drawn from the words that
     fit — the very same test the list below uses — and "best next guess" can never
     disagree with it the way "abaca" did with E and R known to be in the word. */
  function fittingOnly(pool) {
    var fits = knowledge(), out = [];
    for (var i = 0; i < pool.length; i++) if (fits(pool[i])) out.push(pool[i]);
    return out;
  }

  function scoreGuess(guess, cands) {
    buckets.fill(0);
    var n = cands.length, i;
    for (i = 0; i < n; i++) buckets[patternIndex(guess, cands[i])]++;
    var h = 0, exp = 0;
    for (i = 0; i < 243; i++) {
      var c = buckets[i];
      if (c) {
        var p = c / n;
        h -= p * Math.log2(p);      // bits of information this word is expected to reveal
        exp += c * p;               // average number of words still alive afterwards
      }
    }
    return { h: h, exp: exp };
  }

  var sugToken = 0;
  var sugTimer = null;

  function scheduleSuggest(cands) {
    if (sugTimer) clearTimeout(sugTimer);
    sugTimer = setTimeout(function () { runSuggest(cands); }, 120);
  }

  function runSuggest(cands) {
    var token = ++sugToken;
    var n = cands.length;

    if (n <= 1) { renderSuggest(null, cands, false, null); return; }

    // Small candidate sets are cheap to test against every legal word, which finds
    // discriminating guesses that are not themselves possible answers. With a big
    // candidate set, the candidates alone are the sensible pool. Either way the pool
    // holds only words that fit everything you have entered.
    var pool = fittingOnly((forceAllPool || n <= 300) ? ALL : cands);
    var out = new Array(pool.length);
    var i = 0;

    // Which of the words being scored could also be the answer.
    var isAnswer = Object.create(null);
    for (i = 0; i < n; i++) isAnswer[cands[i]] = true;
    i = 0;

    renderSuggest(null, cands, true, pool);

    function chunk() {
      if (token !== sugToken) return;                  // superseded by newer input
      var end = Math.min(i + 400, pool.length);
      for (; i < end; i++) {
        var s = scoreGuess(pool[i], cands);
        out[i] = { w: pool[i], h: s.h, exp: s.exp, answer: !!isAnswer[pool[i]] };
      }
      if (i < pool.length) {
        setTimeout(chunk, 0);
      } else {
        /* Most information first; then, when two words would tell you exactly as much,
           the one that could be the answer itself, because guessing it wins outright
           where a probe only narrows things down; then alphabetically, so the order is
           stable rather than whatever the sort happened to do. */
        out.sort(function (a, b) {
          if (b.h !== a.h) return b.h - a.h;
          if (a.answer !== b.answer) return a.answer ? -1 : 1;
          return a.w < b.w ? -1 : 1;
        });
        if (token === sugToken) renderSuggest(out.slice(0, 8), cands, false, pool);
      }
    }
    setTimeout(chunk, 0);
  }

  /* ------------------------------------------------------------- elements */

  var $ = function (id) { return document.getElementById(id); };

  var boardEl = $('board');
  var boardMsg = $('board-msg');
  var keyboardEl = $('keyboard');
  var qCorrectEl = $('q-correct');
  var qPresent = $('q-present');
  var qAbsent = $('q-absent');
  var poolSel = $('pool');
  var suggEl = $('suggest');
  var sugSub = $('sug-sub');
  var wordsEl = $('words');
  var countEl = $('count');
  var wordsTitle = $('words-title');
  var listNote = $('list-note');
  var moreBtn = $('btn-more');
  var clearBtn = $('btn-clear');
  var snack = $('snack');
  var snackText = $('snack-text');
  var snackUndo = $('snack-undo');
  var storageNote = $('storage-note');
  var absentNote = $('absent-note');
  var presentNote = $('present-note');
  var mascot = $('mascot');
  var footMascot = $('foot-mascot');

  var laneEls = [];
  var qBoxes = [];
  var keyEls = [];

  /* ------------------------------------------------------------ build DOM */

  function buildBoard() {
    for (var i = 0; i < LANES; i++) {
      var lane = document.createElement('div');
      lane.className = 'lane is-empty';
      var tiles = [];
      for (var j = 0; j < 5; j++) {
        var t = document.createElement('button');
        t.type = 'button';
        t.className = 'tile';
        t.dataset.lane = String(i);
        t.dataset.pos = String(j);
        t.tabIndex = -1;
        tiles.push(t);
        lane.appendChild(t);
      }
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'lane-del';
      del.textContent = '\u2715';
      del.dataset.del = String(i);
      del.title = 'Remove this guess';
      del.setAttribute('aria-label', 'Remove guess on row ' + (i + 1));
      lane.appendChild(del);
      boardEl.appendChild(lane);
      laneEls.push({ root: lane, tiles: tiles, del: del });
    }
  }

  function buildKeyboard() {
    keyEls = window.Keyboard.build(keyboardEl);
  }

  function buildQuick() {
    for (var i = 0; i < 5; i++) {
      var box = document.createElement('input');
      box.type = 'text';
      box.className = 'qbox';
      box.maxLength = 5;
      box.autocomplete = 'off';
      box.autocapitalize = 'off';
      box.spellcheck = false;
      box.dataset.idx = String(i);
      box.setAttribute('aria-label', 'Correct letter, position ' + (i + 1));
      qCorrectEl.appendChild(box);
      qBoxes.push(box);
    }
  }

  /* --------------------------------------------------------------- render */

  function renderBoard() {
    var idx = activeIndex();
    for (var i = 0; i < LANES; i++) {
      var lane = laneEls[i];
      var row = state.rows[i];
      var full = !!row && row.letters.length === 5;
      lane.root.classList.toggle('is-active', i === idx && idx < LANES);
      lane.root.classList.toggle('is-empty', !row);
      lane.del.hidden = !row;
      for (var j = 0; j < 5; j++) {
        var t = lane.tiles[j];
        var ch = row ? row.letters.charAt(j) : '';
        t.textContent = ch;
        t.className = 'tile';
        // Marks only show once a row is locked in, so a half-typed guess never
        // looks like a row of misses.
        if (row && row.applied && ch) {
          var m = row.marks[j];
          if (m === CORRECT) t.classList.add('t-correct');
          else if (m === PRESENT) t.classList.add('t-present');
          else t.classList.add('t-absent');
        }
        t.tabIndex = full ? 0 : -1;
        var stateName = !row || !row.applied || !ch ? 'empty'
          : (row.marks[j] === CORRECT ? 'correct' : row.marks[j] === PRESENT ? 'present' : 'absent');
        t.setAttribute('aria-label',
          'Row ' + (i + 1) + ', letter ' + (j + 1) + ': ' + (ch || 'empty') + ' (' + stateName + ')');
      }
    }
    renderBoardMsg(idx);
  }

  function renderBoardMsg(idx) {
    var bad = null;
    for (var i = 0; i < state.rows.length; i++) {
      var r = state.rows[i];
      if (r.applied && r.letters.length === 5 && !IS_VALID[r.letters]) { bad = r.letters.toUpperCase(); break; }
    }
    if (bad) {
      boardMsg.textContent = '\u201c' + bad + '\u201d is not a word Wordle accepts \u2014 check your spelling. It is still being used as a clue.';
      boardMsg.className = 'board-msg warn';
    } else if (idx >= LANES && state.rows.length >= LANES) {
      boardMsg.textContent = 'All six rows are used. Remove one with \u2715 to keep going.';
      boardMsg.className = 'board-msg';
    } else if (state.rows[idx] && state.rows[idx].letters.length === 5 && !state.rows[idx].applied) {
      boardMsg.textContent = 'Press Enter to lock this guess in.';
      boardMsg.className = 'board-msg';
    } else {
      boardMsg.textContent = '';
      boardMsg.className = 'board-msg';
    }
  }

  function renderKeyboard() {
    var st = letterStates();
    for (var i = 0; i < keyEls.length; i++) {
      var b = keyEls[i];
      var k = b.dataset.k;
      b.classList.remove('k-correct', 'k-present', 'k-absent');
      var v = st[k];
      if (v === CORRECT) b.classList.add('k-correct');
      else if (v === PRESENT) b.classList.add('k-present');
      else if (v === ABSENT) b.classList.add('k-absent');
    }
  }

  function renderQuick() {
    // Write only when the field actually differs, so typing never gets its caret
    // moved — but a programmatic change (Clear, Undo, Backspace stepping back)
    // still reaches a field that happens to have focus.
    var i, v;
    for (i = 0; i < 5; i++) {
      v = state.quick.correct[i] || '';
      if (qBoxes[i].value !== v) qBoxes[i].value = v;
    }
    if (qPresent.value !== state.quick.present) qPresent.value = state.quick.present;
    if (qAbsent.value !== state.quick.absent) qAbsent.value = state.quick.absent;
    if (poolSel.value !== state.pool) poolSel.value = state.pool;
  }

  function renderResults(cands) {
    var n = cands.length;
    var widened = state.pool === 'all';

    countEl.textContent = n + (n === 1 ? ' word' : ' words');
    wordsTitle.textContent = widened ? 'Words that fit' : 'Possible answers';

    wordsEl.textContent = '';
    listNote.hidden = true;
    listNote.textContent = '';

    if (!ALL.length) {
      var err = document.createElement('p');
      err.className = 'empty';
      err.textContent = 'words.js did not load, so there is nothing to search.';
      wordsEl.appendChild(err);
      moreBtn.hidden = true;
      return;
    }
    if (n === 0) {
      var none = document.createElement('p');
      none.className = 'empty';
      none.textContent = 'Nothing matches everything you have entered. The usual cause is a ' +
        'colour that is one step off: a letter the game showed green, left as yellow, says ' +
        '"in the word but not here" and rules out the word you are after. Right-click a tile ' +
        'to step a colour back, or start a fresh row.';
      wordsEl.appendChild(none);
      moreBtn.hidden = true;
      return;
    }

    var answerCount = 0, i;
    for (i = 0; i < n; i++) if (IS_ANSWER[cands[i]]) answerCount++;

    // With the search widened, say which of the noise can actually be today's answer —
    // they come first because the answer list is searched before the guess list.
    if (widened) {
      var text;
      if (answerCount === n) {
        text = 'Every one of these is an official answer.';
      } else if (!answerCount) {
        text = 'None of these can be today\u2019s answer \u2014 they are all words Wordle ' +
          'only accepts as guesses. A colour on the board is probably one step off.';
      } else {
        text = answerCount + (answerCount === 1 ? ' of these is an official answer' :
          ' of these are official answers') + ', listed first with a green edge.';
      }
      listNote.appendChild(document.createTextNode(text));
      if (answerCount && answerCount < n) {
        var only = document.createElement('button');
        only.type = 'button';
        only.id = 'only-answers';
        only.textContent = answerCount === 1 ? 'Show just that one'
          : 'Show just those ' + answerCount;
        listNote.appendChild(only);
      }
      listNote.hidden = false;
    }

    var known = knownLetters();
    var limit = expanded ? n : Math.min(n, FIRST_SHOWN);
    var frag = document.createDocumentFragment();
    for (i = 0; i < limit; i++) {
      frag.appendChild(wordNode(cands[i], known, n === 1, widened && !!IS_ANSWER[cands[i]]));
    }
    wordsEl.appendChild(frag);

    if (n > FIRST_SHOWN) {
      moreBtn.hidden = false;
      moreBtn.textContent = expanded
        ? 'Show fewer'
        : 'Show all ' + n.toLocaleString() + ' words';
    } else {
      moreBtn.hidden = true;
    }
  }

  function wordNode(word, known, one, isAnswer) {
    var el = document.createElement('span');
    el.className = 'word' + (one ? ' is-one' : '') + (isAnswer ? ' is-answer' : '');
    if (isAnswer) el.title = 'In the official answer list';
    for (var i = 0; i < 5; i++) {
      var ch = word.charAt(i);
      if (known[ch]) {
        var b = document.createElement('b');
        b.textContent = ch;
        el.appendChild(b);
      } else {
        el.appendChild(document.createTextNode(ch));
      }
    }
    return el;
  }

  function renderSuggest(items, cands, computing, pool) {
    suggEl.textContent = '';
    var n = cands.length;

    if (!ALL.length) return;

    if (n === 0) {
      var e0 = document.createElement('p');
      e0.className = 'sug-note';
      e0.textContent = 'No words left to rank.';
      suggEl.appendChild(e0);
      return;
    }
    if (n === 1) {
      var e1 = document.createElement('p');
      e1.className = 'sug-note';
      e1.textContent = 'Only one word fits everything you have entered \u2014 that is your answer.';
      suggEl.appendChild(e1);
      return;
    }

    if (computing || !items) {
      var w = document.createElement('p');
      w.className = 'sug-note';
      w.textContent = 'Working out the best next guess\u2026';
      suggEl.appendChild(w);
      return;
    }

    var maxH = items[0].h || 1;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var row = document.createElement('div');
      row.className = 'sug' + (i === 0 ? ' sug-top' : '');

      var wd = document.createElement('span');
      wd.className = 'sug-word';
      wd.textContent = it.w;
      row.appendChild(wd);

      var bar = document.createElement('span');
      bar.className = 'sug-bar';
      var fill = document.createElement('i');
      fill.style.width = Math.max(6, Math.round((it.h / maxH) * 100)) + '%';
      bar.appendChild(fill);
      row.appendChild(bar);

      var meta = document.createElement('span');
      meta.className = 'sug-meta';
      meta.textContent = it.h.toFixed(2) + ' bits \u00b7 leaves \u2248' + (it.exp < 10 ? it.exp.toFixed(1) : Math.round(it.exp));
      row.appendChild(meta);

      frag.appendChild(row);
    }
    suggEl.appendChild(frag);

    // The offer to widen only makes sense while the ranking is still confined to the
    // words that fit, so it goes by the flag rather than by which array was scored.
    if (pool && !forceAllPool && n > 300) {
      var note = document.createElement('p');
      note.className = 'sug-note';
      note.appendChild(document.createTextNode('Ranked among the ' + n.toLocaleString() +
        ' words that still fit. '));
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'widen';
      btn.textContent = 'Also test all 12,972 words';
      note.appendChild(btn);
      suggEl.appendChild(note);
    }
  }

  /* --------------------------------------------------------------- mascot */

  // The newest row that has actually been locked in, colours and all.
  function newestRow() {
    for (var i = state.rows.length - 1; i >= 0; i--) {
      var row = state.rows[i];
      if (row && row.applied && row.letters.length === 5) return row;
    }
    return null;
  }

  /* The reaction comes from everything the page has been told, not only from the last
     guess: the quick-entry boxes count too, so filling them in changes the mood exactly
     as playing a row does. a letter typed into Correct is a green and one in Present is a
     yellow, which is the same currency the table is written in.

     Greens are counted by position and yellows by letter, so the same fact told twice — a
     green on the board and the same letter typed into Correct, say — still counts once. */
  function moodCounts() {
    var i, row = newestRow();
    var greenPos = [false, false, false, false, false];
    var yellowSeen = Object.create(null), yellow = 0;

    function addYellow(ch) {
      if (!ch || yellowSeen[ch]) return;
      yellowSeen[ch] = true;
      yellow++;
    }

    if (row) {
      for (i = 0; i < 5; i++) {
        if (row.marks[i] === CORRECT) greenPos[i] = true;
        else if (row.marks[i] === PRESENT) addYellow(row.letters.charAt(i));
      }
    }
    var qc = state.quick.correct;
    for (i = 0; i < 5; i++) if (qc[i]) greenPos[i] = true;
    var qp = state.quick.present;
    for (i = 0; i < qp.length; i++) addYellow(qp[i]);

    var green = 0;
    for (i = 0; i < 5; i++) if (greenPos[i]) green++;
    return { green: green, yellow: Math.min(5, yellow) };
  }

  function renderMascot() {
    var c = moodCounts();
    var mood = MASCOT_API.react([mascot, footMascot], c.green, c.yellow);
    // the keyboard wears the same mood as an outline: moods.js owns the table, the
    // stylesheet owns the colours, and this only has to pass the name along
    window.Keyboard.mood(keyboardEl, mood);
  }

  function beginMascots() {
    MASCOT_API.begin([mascot, footMascot]);
  }

  /* --------------------------------------------------------------- update */

  function update() {
    normalizeRows();
    pruneAbsent();                 // a green or yellow letter can never also be absent
    var cands = currentCandidates();
    renderBoard();
    renderKeyboard();
    renderQuick();
    renderResults(cands);
    renderMascot();
    scheduleSuggest(cands);
    save();
  }

  /* -------------------------------------------------------------- actions */

  function typeLetter(ch) {
    var idx = activeIndex();
    if (idx >= LANES) return;
    var row = state.rows[idx];
    if (!row) {
      row = { letters: '', marks: [0, 0, 0, 0, 0], applied: false };
      state.rows[idx] = row;
    }
    if (row.letters.length >= 5) return;
    row.letters += ch;
    expanded = false;
    update();
  }

  function backspace() {
    var idx = activeIndex();
    if (idx >= LANES) return;
    var row = state.rows[idx];
    if (!row || !row.letters.length) return;
    row.letters = row.letters.slice(0, -1);
    if (!row.letters && !row.applied) state.rows.pop();
    expanded = false;
    update();
  }

  function commitRow() {
    var idx = activeIndex();
    if (idx >= LANES) return;
    var row = state.rows[idx];
    if (!row || row.letters.length < 5) return;
    row.applied = true;
    expanded = false;
    update();
  }

  function cycleMark(laneIdx, pos) {
    var row = state.rows[laneIdx];
    if (!row || row.letters.length < 5) return;
    if (!row.applied && row.letters.length === 5) row.applied = true;   // tapping a colour locks the row in
    row.marks[pos] = (row.marks[pos] + 1) % 3;
    expanded = false;
    update();
  }

  function removeRow(laneIdx) {
    if (laneIdx < 0 || laneIdx >= state.rows.length) return;
    state.rows.splice(laneIdx, 1);
    expanded = false;
    update();
  }

  var lastCleared = null;
  var snackTimer = null;

  function clearAll() {
    lastCleared = {
      rows: state.rows.map(function (r) {
        return { letters: r.letters, marks: r.marks.slice(), applied: r.applied };
      }),
      quick: {
        correct: state.quick.correct.slice(),
        present: state.quick.present,
        absent: state.quick.absent
      }
    };
    state.rows = [];
    state.quick = { correct: ['', '', '', '', ''], present: '', absent: '' };
    forceAllPool = false;
    expanded = false;
    update();
    showSnack('Cleared.', true);
  }

  function undoClear() {
    if (!lastCleared) return;
    state.rows = lastCleared.rows.map(function (r) {
      return { letters: r.letters, marks: r.marks.slice(), applied: r.applied };
    });
    state.quick = {
      correct: lastCleared.quick.correct.slice(),
      present: lastCleared.quick.present,
      absent: lastCleared.quick.absent
    };
    lastCleared = null;
    hideSnack();
    update();
  }

  function showSnack(text, undoable) {
    snackText.textContent = text;
    snackUndo.hidden = !undoable;
    snack.hidden = false;
    if (snackTimer) clearTimeout(snackTimer);
    snackTimer = setTimeout(hideSnack, 9000);
  }

  function hideSnack() {
    snack.hidden = true;
    if (snackTimer) { clearTimeout(snackTimer); snackTimer = null; }
  }

  function showStorageNote() {
    storageNote.hidden = false;
    storageNote.className = 'warn';
    storageNote.textContent = '\u26a0 This browser is refusing local storage, so your ' +
      'guesses cannot survive a refresh here. Use the file over http:// or a hosted copy.';
  }

  /* --------------------------------------------------------------- events */

  function isTextField(el) {
    if (!el) return false;
    var tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function wire() {
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target;
      if (isTextField(t)) return;
      // let a focused button do its own thing on Enter/Space
      if (t && t.tagName === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return;

      if (e.key === 'Enter') { commitRow(); e.preventDefault(); }
      else if (e.key === 'Backspace') { backspace(); e.preventDefault(); }
      else if (e.key === 'Escape') {
        var idx = activeIndex();
        if (idx < LANES && state.rows[idx] && !state.rows[idx].applied) { state.rows.pop(); update(); }
        e.preventDefault();
      } else if (e.key.length === 1 && /^[a-zA-Z]$/.test(e.key)) {
        typeLetter(e.key.toLowerCase());
        e.preventDefault();
      }
    });

    boardEl.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || t.tagName !== 'BUTTON') return;
      if (t.dataset.del !== undefined) { removeRow(Number(t.dataset.del)); return; }
      if (t.dataset.lane !== undefined) cycleMark(Number(t.dataset.lane), Number(t.dataset.pos));
    });

    boardEl.addEventListener('contextmenu', function (e) {
      var t = e.target;
      if (!t || t.dataset === undefined || t.dataset.lane === undefined) return;
      e.preventDefault();
      var laneIdx = Number(t.dataset.lane), pos = Number(t.dataset.pos);
      var row = state.rows[laneIdx];
      if (!row || row.letters.length < 5) return;
      if (!row.applied) row.applied = true;
      row.marks[pos] = (row.marks[pos] + 2) % 3;    // right-click goes backwards
      update();
    });

    keyboardEl.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || t.tagName !== 'BUTTON') return;
      var k = t.dataset.k;
      if (k === 'enter') commitRow();
      else if (k === 'back') backspace();
      else if (k && k.length === 1) typeLetter(k);
    });

    qBoxes.forEach(function (box, i) {
      box.addEventListener('input', function () {
        var clean = sanitize(box.value, 5);
        if (clean.length > 1) {
          // pasted or fast-typed several letters: spread them across the boxes
          for (var k = 0; k < clean.length && i + k < 5; k++) state.quick.correct[i + k] = clean.charAt(k);
          var focus = Math.min(i + clean.length, 4);
          update();
          qBoxes[focus].focus();
          return;
        }
        state.quick.correct[i] = clean;
        if (clean && i < 4) qBoxes[i + 1].focus();
        expanded = false;
        update();
      });
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !box.value && i > 0) {
          state.quick.correct[i - 1] = '';
          qBoxes[i - 1].focus();
          expanded = false;
          update();
          e.preventDefault();
        } else if (e.key === 'ArrowLeft' && i > 0) {
          qBoxes[i - 1].focus();
          e.preventDefault();
        } else if (e.key === 'ArrowRight' && i < 4) {
          qBoxes[i + 1].focus();
          e.preventDefault();
        }
      });
    });

    function fieldHandler(el, key, note) {
      return function () {
        var clean = dedupe(sanitize(el.value, 26));
        if (el.value !== clean.text) el.value = clean.text;
        if (clean.dropped.length) noteRepeat(note, clean.dropped);
        state.quick[key] = clean.text;
        expanded = false;
        update();
      };
    }
    qPresent.addEventListener('input', fieldHandler(qPresent, 'present', presentNote));
    qAbsent.addEventListener('input', fieldHandler(qAbsent, 'absent', absentNote));

    poolSel.addEventListener('change', function () {
      state.pool = poolSel.value === 'all' ? 'all' : 'answers';
      forceAllPool = false;
      expanded = false;
      update();
    });

    moreBtn.addEventListener('click', function () {
      expanded = !expanded;
      renderResults(currentCandidates());
    });

    suggEl.addEventListener('click', function (e) {
      if (e.target && e.target.id === 'widen') {
        forceAllPool = true;
        scheduleSuggest(currentCandidates());
      }
    });

    clearBtn.addEventListener('click', clearAll);
    snackUndo.addEventListener('click', undoClear);

    listNote.addEventListener('click', function (e) {
      if (e.target && e.target.id === 'only-answers') {
        state.pool = 'answers';
        forceAllPool = false;
        expanded = false;
        update();
      }
    });

    // Ctrl/Cmd+Z undoes a clear too
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        if (!lastCleared) return;
        if (isTextField(e.target)) return;
        e.preventDefault();
        undoClear();
      }
    });
  }

  /* ----------------------------------------------------------------- init */

  function init() {
    buildBoard();
    buildKeyboard();
    buildQuick();
    load();
    renderQuick();
    wire();
    if (!storageOK) showStorageNote();
    beginMascots();
    update();
    if (!ALL.length) {
      suggEl.textContent = '';
      var p = document.createElement('p');
      p.className = 'sug-note';
      p.textContent = 'word data missing';
      suggEl.appendChild(p);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
