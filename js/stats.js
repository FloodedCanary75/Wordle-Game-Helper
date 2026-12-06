/* Wordle Helper — the progress the practice game keeps and both pages show: streak,
 * best streak and points, plus the rank those points add up to.
 *
 * Deliberately a classic script rather than an ES module: module imports are blocked on
 * file:// URLs, and these pages should work when opened straight from disk.
 *
 * The tally lives under its own key, so the helper only ever reads it: play on one page
 * and the other already knows the score.
 */
(function (root) {
  'use strict';

  var KEY = 'wordle-stats-v1';

  /* Points are the score; the rank is what they add up to. Deliberately named after the
     snack rather than the player, so "Candy Scout" reads as a title and not a boast. */
  var RANKS = [
    { at: 0,   name: 'Snack' },
    { at: 25,  name: 'Candy Scout' },
    { at: 75,  name: 'Sweet Tooth' },
    { at: 150, name: 'Om Nom\u2019s Apprentice' },
    { at: 300, name: 'Candy Connoisseur' },
    { at: 600, name: 'Om Nom\u2019s Equal' }
  ];

  // Nothing in here is trusted when it comes back out of storage.
  function read() {
    var out = { streak: 0, best: 0, points: 0, plays: 0, wins: 0 };
    var raw;
    try { raw = localStorage.getItem(KEY); } catch (e) { return out; }
    if (!raw) return out;
    var o;
    try { o = JSON.parse(raw); } catch (e) { return out; }
    if (!o || typeof o !== 'object') return out;

    var keys = ['streak', 'best', 'points', 'plays', 'wins'];
    for (var i = 0; i < keys.length; i++) {
      var v = o[keys[i]];
      out[keys[i]] = (typeof v === 'number' && isFinite(v) && v > 0) ? Math.floor(v) : 0;
    }
    if (out.best < out.streak) out.best = out.streak;
    return out;
  }

  var data = read();

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* private mode */ }
  }

  function rank(points) {
    var name = RANKS[0].name;
    for (var i = 0; i < RANKS.length; i++) if (points >= RANKS[i].at) name = RANKS[i].name;
    return name;
  }

  // The rank after this one, or null at the top.
  function nextRank(points) {
    for (var i = 0; i < RANKS.length; i++) if (points < RANKS[i].at) return RANKS[i];
    return null;
  }

  // Solving it in one row is worth six, in six rows worth one.
  function pointsFor(rows) {
    return Math.max(1, 7 - rows);
  }

  // Fill in the tally in the dashboard, and the record panel where the page has one.
  function render() {
    var shown = {
      't-streak': data.streak, 't-best': data.best, 't-points': data.points,
      'r-played': data.plays, 'r-won': data.wins, 'r-best': data.best
    };
    for (var id in shown) {
      if (!Object.prototype.hasOwnProperty.call(shown, id)) continue;
      var el = document.getElementById(id);
      if (el) el.textContent = String(shown[id]);
    }

    var rate = document.getElementById('r-rate');
    if (rate) rate.textContent = data.plays ? Math.round(data.wins / data.plays * 100) + '%' : '\u2014';

    var rankEl = document.getElementById('t-rank');
    if (rankEl) rankEl.textContent = rank(data.points);

    var next = nextRank(data.points);
    var nextEl = document.getElementById('r-next');
    if (nextEl) {
      nextEl.textContent = next
        ? data.points + ' / ' + next.at + ' to ' + next.name
        : 'Top rank reached \u2014 ' + data.points + ' points';
    }
    var bar = document.getElementById('r-bar');
    if (bar) {
      var floor = RANKS[0].at;
      for (var i = 0; i < RANKS.length; i++) if (data.points >= RANKS[i].at) floor = RANKS[i].at;
      var pct = next ? Math.round((data.points - floor) / (next.at - floor) * 100) : 100;
      bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
    }
  }

  function won(rows) {
    var pts = pointsFor(rows);
    data.streak++;
    if (data.streak > data.best) data.best = data.streak;
    data.points += pts;
    data.plays++;
    data.wins++;
    save();
    render();
    return pts;
  }

  function lost() {
    data.streak = 0;
    data.plays++;
    save();
    render();
  }

  // Walking away from a word that was already under way. The streak goes the same way it
  // would on a loss — that is what the dialog offers — but the record is left alone: the
  // game was never finished, so it is neither a play nor a win, and counting it as one
  // would only ever drag the win rate down.
  function abandon() {
    if (!data.streak) return;
    data.streak = 0;
    save();
    render();
  }

  // Take `n` points off the total, and say whether there were enough to take.
  function spend(n) {
    if (!(n > 0) || data.points < n) return false;
    data.points -= n;
    save();
    render();
    return true;
  }

  root.Stats = {
    get: function () { return data; },
    render: render, won: won, lost: lost, abandon: abandon, spend: spend,
    rank: rank, pointsFor: pointsFor, RANKS: RANKS
  };

  // Both pages show the tally in the dashboard, and this script is loaded at the end of
  // the body, so fill it in straight away rather than making the page ask twice.
  render();
})(window);
