/* Wordle Helper — the rules both pages share: the real Wordle scoring pattern, which
 * words the game accepts, and picking a word to play.
 *
 * Deliberately a classic script rather than an ES module: module imports are blocked on
 * file:// URLs, and these pages should work when opened straight from disk.
 */
(function (root) {
  'use strict';

  var ABSENT = 0, PRESENT = 1, CORRECT = 2;   // marks, and pattern output, share this alphabet

  var ANSWERS = Array.isArray(root.WORDLE_ANSWERS) ? root.WORDLE_ANSWERS : [];
  var ALLOWED = Array.isArray(root.WORDLE_ALLOWED) ? root.WORDLE_ALLOWED : [];
  var ALL = ANSWERS.concat(ALLOWED);

  // Words the game will take as a guess at all...
  var IS_VALID = Object.create(null);
  for (var i = 0; i < ALL.length; i++) IS_VALID[ALL[i]] = true;

  // ...as opposed to the ones that could actually be today's answer.
  var IS_ANSWER = Object.create(null);
  for (var a = 0; a < ANSWERS.length; a++) IS_ANSWER[ANSWERS[a]] = true;

  /* The idea the whole helper is built on: a guess constrains the answer through the
     grey/yellow/green pattern the game would show for it. Instead of hand-rolling rules
     for "this letter is present but not here", callers replay the real scoring rule and
     keep only the words that would have produced exactly the pattern they entered.
     Duplicate letters then fall out correctly for free.

     Greens are settled first, then yellows left to right, and a letter is only called
     present as many times as it actually occurs in the answer. */

  var counts = new Int8Array(26);
  var touched = new Int8Array(5);
  var scratch = new Int8Array(5);

  // Writes the five marks for `guess` against `answer` into `scratch`.
  function fill(guess, answer) {
    var n = 0, i, c;
    for (i = 0; i < 5; i++) {
      c = answer.charCodeAt(i) - 97;
      if (counts[c] === 0) touched[n++] = c;
      counts[c]++;
    }
    for (i = 0; i < 5; i++) {
      if (guess.charCodeAt(i) === answer.charCodeAt(i)) {
        scratch[i] = CORRECT;
        counts[guess.charCodeAt(i) - 97]--;
      } else {
        scratch[i] = ABSENT;
      }
    }
    for (i = 0; i < 5; i++) {
      if (scratch[i] !== CORRECT) {
        c = guess.charCodeAt(i) - 97;
        if (counts[c] > 0) { scratch[i] = PRESENT; counts[c]--; }
      }
    }
    for (i = 0; i < n; i++) counts[touched[i]] = 0;
  }

  function indexOfMarks(m) {
    return m[0] * 81 + m[1] * 27 + m[2] * 9 + m[3] * 3 + m[4];
  }

  // Base-3 index (0..242) of that pattern, used as a fast bucket key. Kept free of
  // allocation: the filter runs it once per candidate word on every keystroke.
  function patternIndex(guess, answer) {
    fill(guess, answer);
    return indexOfMarks(scratch);
  }

  function marks(guess, answer) {
    fill(guess, answer);
    return [scratch[0], scratch[1], scratch[2], scratch[3], scratch[4]];
  }

  function marksToIndex(m) {
    return indexOfMarks(m);
  }

  // A word to play, never the one just played.
  function pickAnswer(avoid) {
    if (!ANSWERS.length) return '';
    var w = avoid;
    for (var guard = 0; guard < 40 && w === avoid; guard++) {
      w = ANSWERS[Math.floor(Math.random() * ANSWERS.length)];
    }
    return w;
  }

  root.WordleCore = {
    ABSENT: ABSENT, PRESENT: PRESENT, CORRECT: CORRECT,
    ANSWERS: ANSWERS, ALL: ALL,
    IS_VALID: IS_VALID, IS_ANSWER: IS_ANSWER,
    marks: marks, patternIndex: patternIndex, marksToIndex: marksToIndex,
    pickAnswer: pickAnswer
  };
})(window);
