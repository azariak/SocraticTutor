/* flashcards.js: the flashcard rules, with no DOM work.
   - the prompt that turns a chat into cards, and the parser for the reply
   - scheduling with FSRS, the open-source spaced repetition algorithm
     (ts-fsrs/ts-fsrs.umd.js, MIT, exposes the global FSRS)
   Card text is plain text. The app shows it with textContent, never as HTML.
   Exposes window.Flashcards. */
(function (global) {
  'use strict';

  var MAX_CARDS = 40;
  var MAX_SIDE = 1000; // characters per side of a card
  var RATINGS = ['Again', 'Hard', 'Good', 'Easy'];

  var PROMPT = 'Based on this conversation generate relevant HTML5 flashcards on the topic. ' +
    'Make 8 to 15 cards that test the ideas the learner worked on, especially any they got wrong or needed help with. ' +
    'Each card has a front (a question or prompt) and a back (a short, correct answer of a sentence or two). ' +
    'Reply with only a JSON array and no other text, in this form: [{"front": "...", "back": "..."}]. ' +
    'Keep the text plain: no HTML tags and no Markdown, because the app shows each side as plain text.';

  var SYSTEM = 'You write study flashcards from a tutoring conversation. Reply with only the JSON array you are asked for.';

  // Trims user or model text and caps its length.
  function cleanText(value) {
    return String(value == null ? '' : value).trim().slice(0, MAX_SIDE);
  }

  // The chat so far, then the flashcard request as the last user turn.
  function buildMessages(sessionMessages) {
    return sessionMessages
      .map(function (m) { return { role: m.role, content: m.content, image: m.image }; })
      .concat({ role: 'user', content: PROMPT });
  }

  // Pulls the card list out of the reply, even if the model wrapped it in prose or a code fence.
  function parseCards(reply) {
    var text = String(reply || '');
    var start = text.indexOf('[');
    var end = text.lastIndexOf(']');
    if (start < 0 || end < start) throw new Error('The reply had no flashcard list. Try again.');

    var list;
    try {
      list = JSON.parse(text.slice(start, end + 1));
    } catch (err) {
      throw new Error('The reply was not valid JSON. Try again.');
    }
    if (!Array.isArray(list)) throw new Error('The reply had no flashcard list. Try again.');

    var cards = [];
    list.forEach(function (item) {
      if (!item || typeof item !== 'object' || cards.length >= MAX_CARDS) return;
      var front = cleanText(item.front);
      var back = cleanText(item.back);
      if (front && back) cards.push({ front: front, back: back });
    });
    if (!cards.length) throw new Error('The reply had no usable flashcards. Try again.');
    return cards;
  }

  // ---------- Modifying a deck with AI ----------

  var AMEND_SYSTEM = 'You edit a flashcard deck. Reply with only the JSON array of changes you are asked for.';

  var AMEND_RULES = 'Reply with only a JSON array of changes and no other text. Each change is one of: ' +
    '{"op": "update", "id": "<existing id>", "front": "...", "back": "..."} to change a card; ' +
    '{"op": "delete", "id": "<existing id>"} to remove a card; ' +
    '{"op": "add", "front": "...", "back": "..."} to add a card. ' +
    'Only use ids that appear in the deck. Each card also has a "number", the position the user sees it at; ' +
    'when the request says "card 3", it means the card whose number is 3, but changes always name cards by id. ' +
    'Leave out cards the request does not affect. ' +
    'Keep the text plain: no HTML tags and no Markdown.';

  // The deck (numbers as shown on the deck page, ids, fronts, backs) and the user's instructions, as one request.
  function buildAmendMessages(cards, instructions) {
    var deck = cards.map(function (c, i) { return { number: i + 1, id: c.id, front: c.front, back: c.back }; });
    return [{
      role: 'user',
      content: 'Here is my flashcard deck as JSON:\n' + JSON.stringify(deck, null, 1) +
        '\n\nChange it as follows: ' + String(instructions || '').trim() +
        '\n\n' + AMEND_RULES
    }];
  }

  // Turns the reply into a clean list of changes. Each update and delete must name a card that exists.
  // An update with a missing side keeps that side's current text.
  function parseOps(reply, cards) {
    var text = String(reply || '');
    var start = text.indexOf('[');
    var end = text.lastIndexOf(']');
    if (start < 0 || end < start) throw new Error('The reply had no list of changes. Try again.');

    var list;
    try {
      list = JSON.parse(text.slice(start, end + 1));
    } catch (err) {
      throw new Error('The reply was not valid JSON. Try again.');
    }
    if (!Array.isArray(list)) throw new Error('The reply had no list of changes. Try again.');

    var byId = {};
    cards.forEach(function (c) { byId[c.id] = c; });
    var ops = [];
    list.forEach(function (item) {
      if (!item || typeof item !== 'object' || ops.length >= MAX_CARDS * 5) return;
      var card = byId[item.id];
      if (item.op === 'add') {
        var front = cleanText(item.front);
        var back = cleanText(item.back);
        if (front && back) ops.push({ op: 'add', front: front, back: back });
      } else if (item.op === 'update' && card) {
        var f = cleanText(item.front) || card.front;
        var b = cleanText(item.back) || card.back;
        ops.push({ op: 'update', id: card.id, front: f, back: b });
      } else if (item.op === 'delete' && card) {
        ops.push({ op: 'delete', id: card.id });
      }
    });
    return ops;
  }

  // ---------- FSRS settings ----------

  // The defaults are ts-fsrs's own defaults (checked against the vendored build), shown in the Settings panel.
  // Desired retention is a percentage here and is converted to the 0-1 value FSRS expects.
  var DEFAULTS = {
    desiredRetention: 90,
    learningSteps: '1m 10m',
    relearningSteps: '10m',
    maximumInterval: 36500,
    fuzz: false,
    shortTerm: true
  };

  // "1m 10m 2h 1d" -> ['1m', '10m', '2h', '1d']. Empty is allowed.
  function parseSteps(text) {
    var parts = String(text || '').split(/[\s,]+/).filter(Boolean);
    parts.forEach(function (p) {
      if (!/^\d+[mhd]$/.test(p)) throw new Error('Steps look like "1m 10m 2h 1d" (m = minutes, h = hours, d = days).');
    });
    return parts;
  }

  // Checks a settings object and fills in defaults for anything missing. Throws a readable error if invalid.
  function resolveSettings(raw) {
    var s = Object.assign({}, DEFAULTS, raw || {});
    var retention = Number(s.desiredRetention);
    if (!(retention >= 70 && retention <= 99)) throw new Error('Desired retention must be between 70% and 99%.');
    var maxInterval = Number(s.maximumInterval);
    if (!(Number.isInteger(maxInterval) && maxInterval >= 1 && maxInterval <= 36500)) {
      throw new Error('Maximum interval must be a whole number of days from 1 to 36500.');
    }
    var learning = parseSteps(s.learningSteps).join(' ');
    var relearning = parseSteps(s.relearningSteps).join(' ');
    return {
      desiredRetention: retention,
      learningSteps: learning,
      relearningSteps: relearning,
      maximumInterval: maxInterval,
      fuzz: !!s.fuzz,
      shortTerm: !!s.shortTerm
    };
  }

  // ---------- FSRS ----------

  // Cards are stored as JSON, so FSRS's Date fields are kept as ISO strings
  // and turned back into Dates for each scheduling call.
  var cachedScheduler = { key: '', scheduler: null };

  // One scheduler per settings combination, rebuilt only when the settings change.
  function scheduler(settings) {
    if (!global.FSRS) throw new Error('The FSRS library did not load. Check that ts-fsrs/ts-fsrs.umd.js is present.');
    var s = resolveSettings(settings);
    var params = global.FSRS.generatorParameters({
      request_retention: s.desiredRetention / 100,
      maximum_interval: s.maximumInterval,
      enable_fuzz: s.fuzz,
      enable_short_term: s.shortTerm,
      learning_steps: parseSteps(s.learningSteps),
      relearning_steps: parseSteps(s.relearningSteps)
    });
    var key = JSON.stringify(params);
    if (cachedScheduler.key !== key) {
      cachedScheduler = { key: key, scheduler: global.FSRS.fsrs(params) };
    }
    return cachedScheduler.scheduler;
  }

  function fromStored(stored) {
    var card = Object.assign({}, stored, { due: new Date(stored.due) });
    if (stored.last_review) card.last_review = new Date(stored.last_review);
    return card;
  }

  function toStored(card) {
    return JSON.parse(JSON.stringify(card)); // Dates become ISO strings
  }

  // Schedules for all four ratings at once: { Again: card, Hard: card, ... }.
  function schedules(stored, now, settings) {
    var all = scheduler(settings).repeat(fromStored(stored), now);
    var out = {};
    RATINGS.forEach(function (name) {
      out[name] = all[global.FSRS.Rating[name]].card;
    });
    return out;
  }

  // A brand-new card, due now.
  function newCard(now) {
    if (!global.FSRS) throw new Error('The FSRS library did not load. Check that ts-fsrs/ts-fsrs.umd.js is present.');
    return toStored(global.FSRS.createEmptyCard(now));
  }

  // Applies a rating ('Again' | 'Hard' | 'Good' | 'Easy') and returns the updated stored card.
  function review(stored, ratingName, now, settings) {
    return toStored(schedules(stored, now, settings)[ratingName]);
  }

  // Milliseconds until each rating's next due time, for the button labels.
  function previews(stored, now, settings) {
    var all = schedules(stored, now, settings);
    var out = {};
    RATINGS.forEach(function (name) {
      out[name] = new Date(all[name].due).getTime() - now.getTime();
    });
    return out;
  }

  function isDue(stored, now) {
    return new Date(stored.due).getTime() <= now.getTime();
  }

  global.Flashcards = {
    PROMPT: PROMPT,
    SYSTEM: SYSTEM,
    RATINGS: RATINGS,
    DEFAULTS: DEFAULTS,
    resolveSettings: resolveSettings,
    cleanText: cleanText,
    AMEND_SYSTEM: AMEND_SYSTEM,
    buildMessages: buildMessages,
    parseCards: parseCards,
    buildAmendMessages: buildAmendMessages,
    parseOps: parseOps,
    newCard: newCard,
    review: review,
    previews: previews,
    isDue: isDue
  };
})(window);
