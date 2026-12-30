/* apkg.js: exports flashcard decks as Anki packages (.apkg), one per deck, or all decks in one zip.
   An .apkg is a zip holding collection.anki2 (a SQLite database in Anki's legacy schema) and a media
   list. sql.js (SQLite) and JSZip load from cdnjs on first use, like the spreadsheet export.
   Each card becomes a new card on a "Front / Back" note type. Anki's scheduling does not map onto
   FSRS, so review history stays in Fluent. Card text is written as HTML (escaped; line breaks kept).
   Exposes window.Apkg. */
(function (global) {
  'use strict';

  var SQL_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/';
  var JSZIP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  var SQL_SCRIPT = SQL_BASE + 'sql-wasm.js';
  var GUID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/';

  // Anki's legacy (schema 11) tables, the ones every Anki version reads from collection.anki2.
  var SCHEMA = [
    'CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ' +
      'ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, ' +
      'models text not null, decks text not null, dconf text not null, tags text not null)',
    'CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, ' +
      'usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, ' +
      'flags integer not null, data text not null)',
    'CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, ' +
      'mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ' +
      'ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, ' +
      'odue integer not null, odid integer not null, flags integer not null, data text not null)',
    'CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ' +
      'ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null)',
    'CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null)'
  ];

  // Loads a classic script once; resolves when ready() reports the global it sets.
  function loadScript(src, ready, label) {
    if (ready()) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = src;
      script.onload = function () {
        if (ready()) resolve();
        else reject(new Error(label + ' did not load.'));
      };
      script.onerror = function () {
        reject(new Error('Could not load ' + label + '. Check your connection and try again.'));
      };
      document.head.appendChild(script);
    });
  }

  // Both libraries, ready to use: { SQL, JSZip }.
  function loadLibs() {
    return loadScript(JSZIP_URL, function () { return !!global.JSZip; }, 'the zip library')
      .then(function () {
        return loadScript(SQL_SCRIPT, function () { return !!global.initSqlJs; }, 'the database library');
      })
      .then(function () {
        return global.initSqlJs({ locateFile: function (file) { return SQL_BASE + file; } });
      })
      .then(function (SQL) {
        return { SQL: SQL, JSZip: global.JSZip };
      });
  }

  // Card text is Markdown and maths; Anki shows it as HTML, so escape it and keep line breaks.
  function toHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\r\n?|\n/g, '<br>');
  }

  // Anki's duplicate check: first 8 hex digits of the SHA-1 of the field with its HTML tags removed.
  function checksum(html) {
    var plain = html.replace(/<[^>]*>/g, '');
    return crypto.subtle.digest('SHA-1', new TextEncoder().encode(plain)).then(function (buf) {
      var hex = Array.from(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      return parseInt(hex.slice(0, 8), 16);
    });
  }

  function newGuid() {
    var bytes = crypto.getRandomValues(new Uint8Array(10));
    return Array.from(bytes, function (b) { return GUID_CHARS[b % GUID_CHARS.length]; }).join('');
  }

  function deckConfig() {
    return {
      id: 1, name: 'Default', mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
      new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
      rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
      lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 }
    };
  }

  function deckRecord(id, name, t) {
    return {
      id: id, name: name, mod: t, usn: 0, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0],
      collapsed: false, browserCollapsed: false, desc: '', dyn: 0, conf: 1, extendNew: 0, extendRev: 0
    };
  }

  // One deck as the bytes of a collection.anki2 database.
  function collectionBytes(SQL, deck, now) {
    var db = new SQL.Database();
    var ms = now.getTime();
    var t = Math.floor(ms / 1000);
    var modelId = ms;
    var ankiDeckId = ms + 1;
    var css = '.card { font-family: arial; font-size: 20px; text-align: center; color: black; background-color: white; }';
    var models = {};
    models[modelId] = {
      id: modelId, name: 'Fluent card', type: 0, mod: t, usn: 0, sortf: 0, did: ankiDeckId, css: css,
      latexPre: '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n' +
        '\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n',
      latexPost: '\\end{document}', latexsvg: false, req: [[0, 'any', [0]]], tags: [], vers: [],
      flds: [
        { name: 'Front', ord: 0, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
        { name: 'Back', ord: 1, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] }
      ],
      tmpls: [{
        name: 'Card 1', ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}',
        bqfmt: '', bafmt: '', did: null, bfont: '', bsize: 0
      }]
    };
    var decks = {};
    decks[1] = deckRecord(1, 'Default', t);
    decks[ankiDeckId] = deckRecord(ankiDeckId, deck.name, t);
    var dconf = {};
    dconf[1] = deckConfig();
    var conf = {
      nextPos: deck.cards.length + 1, estTimes: true, activeDecks: [ankiDeckId], sortType: 'noteFld',
      timeLim: 0, sortBackwards: false, addToCur: true, curDeck: ankiDeckId, newBury: true, newSpread: 0,
      dueCounts: true, curModel: String(modelId), collapseTime: 1200
    };

    SCHEMA.forEach(function (sql) { db.run(sql); });
    db.run('INSERT INTO col (id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags) ' +
      'VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)',
      [t, ms, ms, JSON.stringify(conf), JSON.stringify(models), JSON.stringify(decks), JSON.stringify(dconf), '{}']);

    // Each card gets a note (its fields) and one card in this deck. Ids step by 2 so they never clash.
    var prepared = deck.cards.map(function (card) {
      var front = toHtml(card.front);
      var back = toHtml(card.back);
      return checksum(front).then(function (csum) { return { front: front, back: back, csum: csum }; });
    });
    return Promise.all(prepared).then(function (rows) {
      rows.forEach(function (row, i) {
        var noteId = ms + 2 * (i + 1);
        db.run('INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) ' +
          "VALUES (?, ?, ?, ?, 0, '', ?, ?, ?, 0, '')",
          [noteId, newGuid(), modelId, ms, row.front + '\x1f' + row.back, row.front, row.csum]);
        db.run('INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data) ' +
          "VALUES (?, ?, ?, 0, ?, 0, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')",
          [noteId + 1, noteId, ankiDeckId, ms, i + 1]);
      });
      var bytes = db.export();
      db.close();
      return bytes;
    }, function (err) {
      db.close();
      throw err;
    });
  }

  // The .apkg file (a zip) for one deck, as bytes.
  function apkgBytes(libs, deck, now) {
    return collectionBytes(libs.SQL, deck, now).then(function (bytes) {
      var zip = new libs.JSZip();
      zip.file('collection.anki2', bytes);
      zip.file('media', '{}');
      return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    });
  }

  // A deck name as a file name: no characters Windows, macOS or Android refuse.
  function fileBase(name) {
    var clean = String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/\s+/g, ' ').trim();
    return clean.slice(0, 80) || 'deck';
  }

  function stamp(now) {
    return now.toISOString().slice(0, 10);
  }

  function save(bytes, mime, name) {
    var blob = new Blob([bytes], { type: mime });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // Downloads one deck as its own .apkg. Resolves with the file name.
  function exportDeck(deck) {
    var now = new Date();
    var name = fileBase(deck.name) + '.apkg';
    return loadLibs()
      .then(function (libs) { return apkgBytes(libs, deck, now); })
      .then(function (bytes) {
        save(bytes, 'application/apkg', name);
        return name;
      });
  }

  // Downloads every deck as an .apkg inside one zip. Resolves with the number of decks.
  function exportAll(decks) {
    var now = new Date();
    return loadLibs().then(function (libs) {
      var zip = new libs.JSZip();
      var folder = zip.folder('flashcards-' + stamp(now));
      var used = {};
      // Sequential, so only one deck's database is in memory at a time.
      return decks.reduce(function (chain, deck) {
        return chain.then(function () {
          var base = fileBase(deck.name);
          used[base] = (used[base] || 0) + 1;
          var file = (used[base] > 1 ? base + ' (' + used[base] + ')' : base) + '.apkg';
          return apkgBytes(libs, deck, now).then(function (bytes) { folder.file(file, bytes); });
        });
      }, Promise.resolve()).then(function () {
        return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
      }).then(function (bytes) {
        save(bytes, 'application/zip', 'flashcards-' + stamp(now) + '.zip');
        return decks.length;
      });
    });
  }

  global.Apkg = {
    exportDeck: exportDeck,
    exportAll: exportAll,
    // For tests: the same builder without the download step.
    _apkgBytes: function (deck, now) { return loadLibs().then(function (libs) { return apkgBytes(libs, deck, now || new Date()); }); }
  };
})(window);
