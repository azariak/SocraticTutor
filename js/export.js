/* export.js: builds the spreadsheet that Settings > Export downloads, and reads one back for Import.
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

  // ---------- Import ----------
  // Reads a spreadsheet laid out like the export (Conversations and/or Decks sheets, same headers)
  // into plain chats and decks. Info is ignored. Rows that do not fit are skipped, not guessed at.

  // A cell as text. Dates (if the file was edited in Excel) become ISO strings.
  function cellText(v) {
    if (v instanceof Date) return isNaN(v) ? '' : v.toISOString();
    return v == null ? '' : String(v).trim();
  }

  function isoOr(v, fallback) {
    var t = cellText(v);
    var d = t ? new Date(t) : null;
    return d && !isNaN(d) ? d.toISOString() : fallback;
  }

  function num(v, fallback) {
    var n = Number(v);
    return isFinite(n) && String(v).trim() !== '' ? n : fallback;
  }

  // The sheet's rows as objects keyed by header, or null if the sheet is missing or lacks a needed column.
  function sheetObjects(XLSX, wb, name, needed) {
    var ws = wb.Sheets[name];
    if (!ws) return null;
    var rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    if (!rows.length) return null;
    var head = rows[0].map(cellText);
    if (needed.some(function (h) { return head.indexOf(h) < 0; })) return null;
    return rows.slice(1).map(function (r) {
      var o = {};
      head.forEach(function (h, i) { o[h] = r[i]; });
      return o;
    });
  }

  // Conversations sheet -> [{ topic, createdAt, messages: [{ role, content, at }] }], grouped by
  // Conversation number and ordered by Message #.
  function readChats(XLSX, wb, now) {
    var rows = sheetObjects(XLSX, wb, 'Conversations', ['Conversation', 'Topic', 'Role', 'Message']);
    if (!rows) return [];
    var groups = {};
    var order = [];
    rows.forEach(function (r, i) {
      var key = cellText(r.Conversation);
      var role = cellText(r.Role).toLowerCase();
      var content = cellText(r.Message);
      if (!key || (role !== 'user' && role !== 'assistant') || !content) return;
      if (!groups[key]) {
        groups[key] = { topic: cellText(r.Topic).slice(0, 200) || 'Imported chat', createdAt: isoOr(r.Started, now), messages: [] };
        order.push(key);
      }
      groups[key].messages.push({ role: role, content: content, at: isoOr(r.Time, ''), n: num(r['Message #'], i) });
    });
    return order.map(function (k) {
      var g = groups[k];
      g.messages.sort(function (a, b) { return a.n - b.n; });
      g.messages.forEach(function (m) { delete m.n; if (!m.at) delete m.at; });
      return g;
    });
  }

  // Decks sheet -> [{ name, cards: [{ front, back, review }] }], grouped by Deck name. review holds
  // the exported review state, or null for a card that should start as new.
  function readDecks(XLSX, wb) {
    var rows = sheetObjects(XLSX, wb, 'Decks', ['Deck', 'Front', 'Back']);
    if (!rows) return [];
    var groups = {};
    var order = [];
    rows.forEach(function (r) {
      var name = cellText(r.Deck).slice(0, 200);
      var front = cellText(r.Front);
      var back = cellText(r.Back);
      if (!name || !front || !back) return;
      if (!groups[name]) {
        groups[name] = { name: name, cards: [] };
        order.push(name);
      }
      var state = STATES.indexOf(cellText(r.State));
      groups[name].cards.push({
        front: front,
        back: back,
        review: state < 0 ? null : {
          state: state,
          reps: num(r.Reviews, 0),
          lapses: num(r.Lapses, 0),
          due: isoOr(r.Due, ''),
          last_review: isoOr(r['Last review'], ''),
          stability: num(r['Stability (days)'], 0),
          difficulty: num(r.Difficulty, 0)
        }
      });
    });
    return order.map(function (k) { return groups[k]; });
  }

  // Reads a File (.xlsx, .xls, .csv). Resolves to { chats, decks }; rejects if neither sheet is usable.
  function readFile(file) {
    return loadXlsx().then(function (XLSX) {
      return file.arrayBuffer().then(function (buf) {
        var wb;
        try {
          wb = XLSX.read(buf, { type: 'array', cellDates: true });
        } catch (err) {
          throw new Error('That file could not be read as a spreadsheet.');
        }
        // A single-sheet file (such as a CSV) is read as whichever layout its headers match.
        if (wb.SheetNames.length === 1 && !wb.Sheets.Conversations && !wb.Sheets.Decks) {
          var only = wb.Sheets[wb.SheetNames[0]];
          wb.Sheets = { Conversations: only, Decks: only };
        }
        var now = new Date().toISOString();
        var out = { chats: readChats(XLSX, wb, now), decks: readDecks(XLSX, wb) };
        if (!out.chats.length && !out.decks.length) {
          throw new Error('No conversations or decks found. Use a file laid out like the export (Conversations and Decks sheets).');
        }
        return out;
      });
    });
  }

  global.Export = {
    download: download,
    buildWorkbook: buildWorkbook,
    loadXlsx: loadXlsx,
    readFile: readFile
  };
})(window);
