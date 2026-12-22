/* export.js: builds the spreadsheet that Settings > Export downloads.
   Three sheets: Conversations (one row per message), Decks (one row per card), Info (counts and settings).
   SheetJS (xlsx) is loaded from cdnjs on first use, so the page does not pay for it at startup.
   Cells are plain values; text from the chat or the cards is never evaluated as a formula.
   Exposes window.Export. */
(function (global) {
  'use strict';

  var XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  var STATES = ['New', 'Learning', 'Review', 'Relearning']; // FSRS state numbers 0-3

  function loadXlsx() {
    if (global.XLSX) return Promise.resolve(global.XLSX);
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = XLSX_URL;
      script.onload = function () {
        if (global.XLSX) resolve(global.XLSX);
        else reject(new Error('The spreadsheet library did not load.'));
      };
      script.onerror = function () {
        reject(new Error('Could not load the spreadsheet library. Check your connection and try again.'));
      };
      document.head.appendChild(script);
    });
  }

  function conversationRows(sessions) {
    var rows = [['Topic', 'Role', 'Message', 'Time']];
    sessions.forEach(function (s) {
      s.messages.forEach(function (m) {
        rows.push([s.topic, m.role, m.content, m.at || '']);
      });
    });
    return rows;
  }

  function deckRows(decks) {
    var rows = [['Deck', 'Front', 'Back', 'State', 'Reviews', 'Lapses', 'Due', 'Last review', 'Stability (days)', 'Difficulty']];
    decks.forEach(function (d) {
      d.cards.forEach(function (c) {
        var f = c.fsrs;
        rows.push([
          d.name,
          c.front,
          c.back,
          STATES[f.state] || '',
          f.reps,
          f.lapses,
          f.due || '',
          f.last_review || '',
          Math.round(f.stability * 100) / 100,
          Math.round(f.difficulty * 100) / 100
        ]);
      });
    });
    return rows;
  }

  // Counts and settings, all taken from what the app already stores.
  function infoRows(sessions, decks, settings, now) {
    var cards = decks.reduce(function (n, d) { return n + d.cards.length; }, 0);
    var due = decks.reduce(function (n, d) {
      return n + d.cards.filter(function (c) { return new Date(c.fsrs.due) <= now; }).length;
    }, 0);
    var messages = sessions.reduce(function (n, s) { return n + s.messages.length; }, 0);
    return [
      ['Item', 'Value'],
      ['Exported', now.toISOString()],
      ['Past topics', sessions.length],
      ['Messages', messages],
      ['Flashcard decks', decks.length],
      ['Cards', cards],
      ['Cards due now', due],
      ['Desired retention (%)', settings.desiredRetention],
      ['Learning steps', settings.learningSteps || '(none)'],
      ['Relearning steps', settings.relearningSteps || '(none)'],
      ['Maximum interval (days)', settings.maximumInterval],
      ['Randomise intervals', settings.fuzz ? 'on' : 'off'],
      ['Short-term steps', settings.shortTerm ? 'on' : 'off']
    ];
  }

  function buildWorkbook(XLSX, sessions, decks, settings, now) {
    var wb = XLSX.utils.book_new();
    var sheets = [
      ['Conversations', conversationRows(sessions), [24, 10, 80, 24]],
      ['Decks', deckRows(decks), [24, 40, 40, 12, 10, 10, 24, 24, 16, 12]],
      ['Info', infoRows(sessions, decks, settings, now), [28, 40]]
    ];
    sheets.forEach(function (s) {
      var ws = XLSX.utils.aoa_to_sheet(s[1]);
      ws['!cols'] = s[2].map(function (w) { return { wch: w }; });
      XLSX.utils.book_append_sheet(wb, ws, s[0]);
    });
    return wb;
  }

  // Builds the workbook and starts the download. Resolves once the file is handed to the browser.
  function download(sessions, decks, settings) {
    var now = new Date();
    return loadXlsx().then(function (XLSX) {
      var wb = buildWorkbook(XLSX, sessions, decks, settings, now);
      var stamp = now.toISOString().slice(0, 10);
      XLSX.writeFile(wb, 'socratic-tutor-' + stamp + '.xlsx');
    });
  }

  global.Export = {
    download: download,
    buildWorkbook: buildWorkbook,
    loadXlsx: loadXlsx
  };
})(window);
