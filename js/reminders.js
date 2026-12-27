/* reminders.js: when a deck's review reminder is due next, with no DOM work.
   A rule is { every: 'daily' | 'weekly' | 'monthly' | 'custom', time: 'HH:MM', weekday: 0-6 (weekly),
   monthDay: 1-28 (monthly), days: 1-365 (custom) }. Times are local to the browser.
   Exposes window.Reminders. */
(function (global) {
  'use strict';

  var EVERY = ['daily', 'weekly', 'monthly', 'custom'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function intIn(value, min, max, fallback) {
    var n = parseInt(value, 10);
    if (isNaN(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  // "HH:MM" to hours and minutes; anything malformed becomes 09:00.
  function parseTime(time) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(time || ''));
    var h = m ? Number(m[1]) : 9;
    var min = m ? Number(m[2]) : 0;
    if (h > 23 || min > 59) { h = 9; min = 0; }
    return { h: h, m: min };
  }

  // Cleans a rule from the form or from storage. Returns null if it is not a known kind.
  function normalize(raw) {
    if (!raw || EVERY.indexOf(raw.every) < 0) return null;
    var t = parseTime(raw.time);
    var rule = { every: raw.every, time: pad(t.h) + ':' + pad(t.m) };
    if (rule.every === 'weekly') rule.weekday = intIn(raw.weekday, 0, 6, 1);
    if (rule.every === 'monthly') rule.monthDay = intIn(raw.monthDay, 1, 28, 1); // 28 keeps every month valid
    if (rule.every === 'custom') rule.days = intIn(raw.days, 1, 365, 3);
    return rule;
  }

  // Moves one period on from t, keeping the local time of day.
  function advance(rule, t) {
    var d = new Date(t.getTime());
    if (rule.every === 'weekly') d.setDate(d.getDate() + 7);
    else if (rule.every === 'monthly') d.setMonth(d.getMonth() + 1);
    else if (rule.every === 'custom') d.setDate(d.getDate() + (rule.days || 1));
    else d.setDate(d.getDate() + 1);
    return d;
  }

  // The first time at or after now that the rule fires.
  function firstAt(rule, now) {
    var t = parseTime(rule.time);
    var d = new Date(now.getTime());
    d.setHours(t.h, t.m, 0, 0);
    if (rule.every === 'weekly') d.setDate(d.getDate() + ((rule.weekday - d.getDay() + 7) % 7));
    else if (rule.every === 'monthly') d.setDate(rule.monthDay);
    while (d <= now) d = advance(rule, d);
    return d;
  }

  // The next time after now, given that the reminder was due at t. Times missed while the app was
  // closed are skipped, so the user gets one notification, not one for each missed time.
  function nextAfter(rule, t, now) {
    var d = advance(rule, t);
    while (d <= now) d = advance(rule, d);
    return d;
  }

  // A short description for the panel and the Home bell, for example "Weekly on Monday at 09:00".
  function describe(rule) {
    if (rule.every === 'daily') return 'Daily at ' + rule.time;
    if (rule.every === 'weekly') return 'Weekly on ' + DAYS[rule.weekday] + ' at ' + rule.time;
    if (rule.every === 'monthly') return 'Monthly on day ' + rule.monthDay + ' at ' + rule.time;
    return 'Every ' + rule.days + (rule.days === 1 ? ' day' : ' days') + ' at ' + rule.time;
  }

  global.Reminders = {
    DAYS: DAYS,
    normalize: normalize,
    firstAt: firstAt,
    nextAfter: nextAfter,
    describe: describe
  };
})(window);
