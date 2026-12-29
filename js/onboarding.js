/* onboarding.js: the "Get started" checklist, built on driver.js's checklist (driver/checklist.iife.js, MIT).
   Each item ticks itself when you do the thing. app.js calls Onboarding.mark() at those moments, and the
   progress is kept in this browser. Exposes window.Onboarding. */
(function (global) {
  'use strict';

  var KEY = 'socratic-tutor.onboarding.v1';
  var HIDDEN_KEY = 'socratic-tutor.checklist-hidden'; // set by "Hide checklist"; cleared when the tour is opened
  var list = null;

  function isHidden() {
    try { return !!localStorage.getItem(HIDDEN_KEY); } catch (e) { return false; }
  }

  function setHidden(hidden) {
    try {
      if (hidden) localStorage.setItem(HIDDEN_KEY, '1');
      else localStorage.removeItem(HIDDEN_KEY);
    } catch (e) {}
  }

  // The library has no hide link of its own, so one is added to the panel once. It hides the checklist for good.
  function addHideLink() {
    var panel = document.querySelector('.driver-checklist-panel');
    var close = panel && panel.querySelector('.driver-checklist-close-btn');
    if (!close || panel.querySelector('.checklist-hide')) return;
    var link = document.createElement('button');
    link.type = 'button';
    link.className = 'checklist-hide';
    link.textContent = 'Hide checklist';
    link.addEventListener('click', function () {
      setHidden(true);
      list.hide();
    });
    close.parentNode.insertBefore(link, close); // beside the × button
  }

  function saved() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      return s && typeof s === 'object' ? s : {};
    } catch (e) {
      return {};
    }
  }

  function done(name) {
    return !!saved()[name];
  }

  // The checklist items, by the flag that completes them. Only their names go to analytics.
  var ITEM_FOR_FLAG = { toured: 'tour', chat: 'chat', deck: 'deck', study: 'study' };

  function itemsDone(s) {
    return Object.keys(ITEM_FOR_FLAG).filter(function (k) { return !!s[k]; }).length;
  }

  // Records that the user did something, then re-checks the items. An item's first completion is sent to analytics.
  function mark(name) {
    var s = saved();
    if (s[name]) return;
    s[name] = true;
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
    if (ITEM_FOR_FLAG[name] && global.Analytics) {
      global.Analytics.track('checklist_item', { item: ITEM_FOR_FLAG[name], items_done: itemsDone(s) });
    }
    refresh();
  }

  function refresh() {
    if (list) list.refresh();
  }

  // Highlights one control with a driver.js popover. The element may appear after a page change, so driver waits for it.
  function highlight(selector, title, description) {
    var driver = global.driver && global.driver.js && global.driver.js.driver;
    if (!driver) return;
    driver({
      allowClose: true,
      showProgress: false,
      steps: [{ element: selector, waitForElement: 2000,
        popover: { title: title, description: description, side: 'bottom', align: 'start', showButtons: ['next', 'close'], nextBtnText: 'Got it' } }]
    }).drive();
  }

  function goHome() {
    if (location.hash !== '' && location.hash !== '#/') location.hash = '#/';
  }

  // Opens the newest deck and highlights its Study button (or its name, while it has no cards yet).
  function openStudy() {
    var deck = global.Store.getDecks()[0];
    if (!deck) {
      goHome();
      setTimeout(function () { highlight('#new-deck', 'Make a deck first', 'Press New deck, or use Create flashcards at the top of a chat.'); }, 150);
      return;
    }
    location.hash = '#/d/' + deck.id;
    setTimeout(function () {
      if (deck.cards.length) highlight('#deck-study', 'Study your cards', 'Press Study to review the cards that are due. Show the answer, then rate it.');
      else highlight('#deck-name', 'Add cards first', 'This deck has no cards yet. Add some below, or use Modify with AI.');
    }, 200);
  }

  function items() {
    return [
      { id: 'tour', title: 'Take the tour', description: 'A short walk through the main controls.',
        tour: global.Tour.steps(), completeWhen: function () { return done('toured'); } },
      { id: 'chat', title: 'Teach yourself a topic', description: 'Send a topic on Home and answer the tutor\u2019s questions.',
        action: function () {
          goHome();
          setTimeout(function () { highlight('#home-input', 'Start here', 'Type a topic and press Send. The tutor will start asking you questions.'); }, 150);
        },
        completeWhen: function () { return done('chat'); } },
      { id: 'deck', title: 'Make a flashcard deck', description: '"New deck" on Home, or "Create flashcards" at the top of a chat.',
        action: function () {
          goHome();
          setTimeout(function () {
            document.getElementById('new-deck').click();
            setTimeout(function () { highlight('#deck-name', 'Name your deck', 'Type a name here. Then add cards below, or use Modify with AI to make them.'); }, 200);
          }, 0);
        },
        completeWhen: function () { return done('deck'); } },
      { id: 'study', title: 'Review a card', description: 'Open a deck, press Study, show the answer and rate it.',
        action: openStudy,
        completeWhen: function () { return done('study'); } }
    ];
  }

  function init() {
    var lib = global.driverChecklist;
    if (!lib || !lib.checklist || !global.Tour) return;
    list = lib.checklist({
      id: 'fluent-get-started',
      title: 'Get started',
      description: 'Try each step. Each one ticks off as you do it.',
      launcherText: 'Get started',
      className: 'checklist-ring checklist-celebration',
      progressText: '{{percent}}% complete',
      launcherProgressText: '{{percent}}%',
      position: 'bottom-right',
      offset: { x: 16, y: 36 },
      completeTitle: 'You\u2019re all set! \uD83C\uDF89',
      completeDescription: 'Nice work. You\u2019re ready to go.',
      items: items(),
      onEvent: function (ev) {
        if (ev.type === 'tour_ended') mark('toured');
        if (ev.type === 'shown' || ev.type === 'opened') addHideLink();
      }
    });
    if (!isHidden()) list.show();
  }

  // Shows the checklist again (opening the tour does this) and clears the "hidden" flag.
  function reveal() {
    if (!list) return;
    setHidden(false);
    list.show();
    addHideLink();
  }

  global.Onboarding = { init: init, mark: mark, refresh: refresh, reveal: reveal };
})(window);
