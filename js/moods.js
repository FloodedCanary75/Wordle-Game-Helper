/* Wordle Helper — Om Nom, the decoration both pages share: which sprite a result calls
 * for, and the bookkeeping for a file the browser will not load.
 *
 * Deliberately a classic script rather than an ES module: module imports are blocked on
 * file:// URLs, and these pages should work when opened straight from disk.
 */
(function (root) {
  'use strict';

  // Art per mood, best first. Each list may hold more than one file and the script steps
  // down it as the browser refuses them, so a spare is possible; one sprite per mood is
  // what the Mascots folder holds today. Nothing here is required: a missing file steps
  // down the list, and the picture hides only if every entry in that mood's list is gone.
  var MASCOTS = {
    waiting: ['Mascots/waiting_mood.gif'],   // an ordinary row: mostly grey
    happy:   ['Mascots/happy_mood.gif'],     // 2-3 yellow
    yum:     ['Mascots/yum_mood.gif'],       // 4-5 yellow, or 2 green
    shock:   ['Mascots/shock_mood.gif']      // 3 or more green
  };

  var MOODS = ['waiting', 'happy', 'yum', 'shock'];
  var badSrc = Object.create(null);

  /* What a row came back as decides the reaction:
       3 or more green         -> shock
       2 green, or 4-5 yellow  -> yum
       2-3 yellow              -> happy
       0-1 yellow, rest grey   -> waiting
     Read from the top down: a row with three greens is excited no matter how much
     yellow came with it, and two greens already counts as a near miss. */
  function moodFor(green, yellow) {
    if (green >= 3) return 'shock';
    if (green === 2 || yellow >= 4) return 'yum';
    if (yellow >= 2) return 'happy';
    return 'waiting';
  }

  // Best entry of this mood's list that has not failed yet, or '' when every one has.
  function srcFor(mood) {
    var list = MASCOTS[mood] || MASCOTS.waiting;
    for (var i = 0; i < list.length; i++) {
      if (!badSrc[list[i]]) return list[i];
    }
    return '';
  }

  function paint(img, mood) {
    if (!img) return;
    var src = srcFor(mood);
    if (!src) { img.hidden = true; return; }
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    img.hidden = false;
    // Bailing out on an unchanged mood matters: swapping the class off and straight back
    // on would restart the animation on every keystroke.
    if (img.getAttribute('data-mood') === mood) return;
    img.setAttribute('data-mood', mood);
    for (var i = 0; i < MOODS.length; i++) img.classList.remove('mood-' + MOODS[i]);
    img.classList.add('mood-' + mood);
  }

  // The reaction to one row's colours, painted on every picture handed in.
  function react(imgs, green, yellow) {
    var mood = moodFor(green, yellow);
    for (var i = 0; i < imgs.length; i++) paint(imgs[i], mood);
    return mood;
  }

  // Start every picture on "waiting" and remember any file it turns out not to have.
  function begin(imgs) {
    for (var i = 0; i < imgs.length; i++) {
      if (!imgs[i]) continue;
      (function (img) {
        img.addEventListener('error', function () {
          var at = img.getAttribute('src');
          if (at) badSrc[at] = true;
          var mood = img.getAttribute('data-mood') || 'waiting';
          if (srcFor(mood)) paint(img, mood);
          else img.hidden = true;
        });
      })(imgs[i]);
      paint(imgs[i], 'waiting');
    }
  }

  root.Mascots = {
    MOODS: MOODS, MASCOTS: MASCOTS,
    moodFor: moodFor, paint: paint, react: react, begin: begin
  };
})(window);
