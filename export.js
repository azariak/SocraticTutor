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

  // One row per message. Each conversation has a number, and every row repeats its topic and start
  // time, so the sheet can be filtered or sorted by conversation without losing context.
  function conversationRows(sessions) {
    var rows = [['Conversation', 'Topic', 'Started', 'Message #', 'Role', 'Message', 'Time']];
    sessions.forEach(function (s, i) {
      s.messages.forEach(function (m, j) {
        rows.push([i + 1, s.topic, s.createdAt || '', j + 1, m.role, m.content || (m.image ? '[drawing]' : ''), m.at || '']);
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
    // Each sheet: name, rows, column widths in characters, and whether its header row gets filter buttons.
    var sheets = [
      { name: 'Conversations', rows: conversationRows(sessions), widths: [14, 24, 22, 11, 10, 80, 24], filter: true },
      { name: 'Decks', rows: deckRows(decks), widths: [24, 40, 40, 12, 10, 10, 24, 24, 16, 12], filter: true },
      { name: 'Info', rows: infoRows(sessions, decks, settings, now), widths: [28, 40], filter: false }
    ];
    sheets.forEach(function (s) {
      var ws = XLSX.utils.aoa_to_sheet(s.rows);
      ws['!cols'] = s.widths.map(function (w) { return { wch: w }; });
      if (s.filter) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: s.rows.length - 1, c: s.widths.length - 1 } }) };
      XLSX.utils.book_append_sheet(wb, ws, s.name);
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
