/* analytics.js: product analytics through Google Tag Manager (container loaded in index.html).
   track(name, params) pushes one event to the dataLayer; GTM forwards it (to GA4, for example).
   The events and their parameters are listed in ANALYTICS.md.

   Rule: never send what people write or anything that identifies them. No chat text, topics, card
   text, deck names, API keys or URLs: only counts, choices and outcomes.

   Parameters go in an event_params object, cleared before each event, so a value from one event
   never carries over into the next (GTM keeps dataLayer values until they are overwritten).
   Exposes window.Analytics. */
(function (global) {
  'use strict';

  function track(name, params) {
    try {
      var dl = global.dataLayer = global.dataLayer || [];
      dl.push({ event_params: null });
      dl.push({ event: name, event_params: params || {} });
    } catch (err) { /* analytics must never break the app */ }
  }

  // A short, stable label for a failed model call, from its error message.
  function errorType(err) {
    var m = String((err && err.message) || '');
    var http = /HTTP (\d{3})/.exec(m);
    if (http) return 'http_' + http[1];
    if (/timed out/i.test(m)) return 'timeout';
    if (/network error/i.test(m)) return 'network';
    if (/empty reply/i.test(m)) return 'empty_reply';
    if (/fill in|pick a provider/i.test(m)) return 'not_configured';
    if (/storage/i.test(m)) return 'storage';
    return 'other';
  }

  global.Analytics = { track: track, errorType: errorType };
})(window);
