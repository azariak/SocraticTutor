/* flashcards.js: the flashcard rules, with no DOM work.
   - the prompt that turns a chat into cards, and the parser for the reply
   - scheduling with FSRS, the open-source spaced repetition algorithm
     (vendor/ts-fsrs.umd.js, MIT, exposes the global FSRS)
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
      .map(function (m) { return { role: m.role, content: m.content }; })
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

  // ---------- FSRS ----------

  // Cards are stored as JSON, so FSRS's Date fields are kept as ISO strings
  // and turned back into Dates for each scheduling call.
  var scheduler = null;

  function fsrs() {
    if (!global.FSRS) throw new Error('The FSRS library did not load. Check that vendor/ts-fsrs.umd.js is present.');
    if (!scheduler) scheduler = global.FSRS.fsrs(global.FSRS.generatorParameters());
    return scheduler;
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
  function schedules(stored, now) {
    var all = fsrs().repeat(fromStored(stored), now);
    var out = {};
    RATINGS.forEach(function (name) {
      out[name] = all[global.FSRS.Rating[name]].card;
    });
    return out;
  }

  // A brand-new card, due now.
  function newCard(now) {
    if (!global.FSRS) throw new Error('The FSRS library did not load. Check that vendor/ts-fsrs.umd.js is present.');
    return toStored(global.FSRS.createEmptyCard(now));
  }

  // Applies a rating ('Again' | 'Hard' | 'Good' | 'Easy') and returns the updated stored card.
  function review(stored, ratingName, now) {
    return toStored(schedules(stored, now)[ratingName]);
  }

  // Milliseconds until each rating's next due time, for the button labels.
  function previews(stored, now) {
    var all = schedules(stored, now);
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
    cleanText: cleanText,
    buildMessages: buildMessages,
    parseCards: parseCards,
    newCard: newCard,
    review: review,
    previews: previews,
    isDue: isDue
  };
})(window);
