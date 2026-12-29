/* storage.js: settings (including the API key) and sessions, in localStorage only. */
(function (global) {
  'use strict';

  var SETTINGS_KEY = 'socratic-tutor.settings.v1';
  var SESSIONS_KEY = 'socratic-tutor.sessions.v1';
  var FLASHCARDS_KEY = 'socratic-tutor.flashcards.v1'; // flashcard decks, each with its cards and FSRS state
  var FLASHCARD_SETTINGS_KEY = 'socratic-tutor.flashcard-settings.v1'; // FSRS settings; empty means all defaults

  var DEFAULT_SETTINGS = {
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    baseUrl: 'https://api.anthropic.com',
    apiKey: '',
    customPrompt: '' // extra instructions added to the tutor's system prompt; empty means none
  };

  // Storage can be blocked, full or corrupt, so every access is wrapped.
  function read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) || fallback;
    } catch (err) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  function allSessions() {
    var list = read(SESSIONS_KEY, []);
    return Array.isArray(list) ? list.filter(function (s) { return s && s.id && Array.isArray(s.messages); }) : [];
  }

  function allDecks() {
    var list = read(FLASHCARDS_KEY, []);
    return Array.isArray(list) ? list.filter(function (d) { return d && d.id && Array.isArray(d.cards); }) : [];
  }

  global.Store = {
    getSettings: function () {
      return Object.assign({}, DEFAULT_SETTINGS, read(SETTINGS_KEY, {}));
    },
    saveSettings: function (s) {
      return write(SETTINGS_KEY, s);
    },
    // Raw saved flashcard settings ({} if none). Flashcards.resolveSettings() checks and fills in defaults.
    getFlashcardSettings: function () {
      var s = read(FLASHCARD_SETTINGS_KEY, {});
      return s && typeof s === 'object' ? s : {};
    },
    saveFlashcardSettings: function (s) {
      return write(FLASHCARD_SETTINGS_KEY, s);
    },
    // Most recently updated first.
    getSessions: function () {
      return allSessions().sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
    },
    getSession: function (id) {
      return allSessions().find(function (s) { return s.id === id; }) || null;
    },
    putSession: function (session) {
      var list = allSessions().filter(function (s) { return s.id !== session.id; });
      list.push(session);
      return write(SESSIONS_KEY, list);
    },
    deleteSession: function (id) {
      return write(SESSIONS_KEY, allSessions().filter(function (s) { return s.id !== id; }));
    },
    // Decks, most recently updated first.
    getDecks: function () {
      return allDecks().sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
    },
    getDeck: function (id) {
      return allDecks().find(function (d) { return d.id === id; }) || null;
    },
    putDeck: function (deck) {
      var list = allDecks().filter(function (d) { return d.id !== deck.id; });
      list.push(deck);
      return write(FLASHCARDS_KEY, list);
    },
    deleteDeck: function (id) {
      return write(FLASHCARDS_KEY, allDecks().filter(function (d) { return d.id !== id; }));
    },
    uid: function () {
      return crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }
  };
})(window);
