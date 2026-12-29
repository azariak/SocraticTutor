/* tour.js: the guided tour of the Home page, built on driver.js (driver/driver.js.iife.js, MIT).
   It highlights real controls one at a time, moving between Home and the latest chat as needed.
   A step with no element is a centred card.
   Opened from the header button, from the first visit, and from the "Take the tour" checklist item.
   Exposes window.Tour. */
(function (global) {
  'use strict';

  var SEEN_KEY = 'socratic-tutor.tour-seen';

  // Moves the app to a page (a hash such as '#/' or '#/d/<id>') when a step needs it. driver waits for the element.
  function goTo(hash) {
    if (location.hash !== hash) location.hash = hash;
  }

  // The map icon on the newest topic's row, on Home. Hovering shows its popup on desktop; a tap does on touch screens.
  function mapIcon() {
    return document.querySelector('#history-list .map-link');
  }

  function showMapPreview() {
    setTimeout(function () {
      var icon = mapIcon();
      if (!icon) return;
      if (matchMedia('(hover: hover)').matches) icon.dispatchEvent(new MouseEvent('mouseenter'));
      else icon.click();
    }, 400);
  }

  // Opens the deck's "Modify with AI" panel once the deck page has drawn.
  function openAmendPanel() {
    setTimeout(function () {
      var toggle = document.getElementById('amend-toggle');
      var panel = document.getElementById('amend-panel');
      if (toggle && panel && panel.hidden) toggle.click();
    }, 400);
  }

  function hideMapPreview() {
    var icon = mapIcon();
    if (icon && matchMedia('(hover: hover)').matches) icon.dispatchEvent(new MouseEvent('mouseleave'));
    // A press anywhere else closes the popup (its touch-screen rule), so this covers both kinds of screen.
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  }

  // Adds the page a step lives on: the step moves the app there before it is highlighted.
  function on(hash, step, extra) {
    step.onHighlightStarted = function () {
      goTo(hash);
      if (extra) extra();
    };
    step.waitForElement = 2000;
    return step;
  }

  // The skill map step shows the newest topic's map from Home. With no topic yet, the step is left out.
  function steps() {
    var latest = global.Store && global.Store.getSessions()[0];
    var topDeck = global.Store && global.Store.getDecks()[0];
    var list = [
      { popover: {
        showButtons: ['next', 'close'], // no Back on the first step
        title: 'Welcome to Fluent',
        description: 'Fluent teaches any topic by asking questions, then helps you retain it with flashcards that schedule their own reviews. Here is a quick look around.'
      } },
      on('#/', { element: '#home-input', popover: {
        title: 'Start with any topic',
        description: 'Ask for a topic, like "Teach me how photosynthesis works", and press Send. The tutor teaches by asking questions. "I don\'t know" is a fine answer.',
        side: 'top', align: 'start'
      } })
    ];
    list.push(
      on('#/', { element: '#home-form .draw-btn', popover: {
        title: 'Draw',
        description: 'Attach an image, or sketch a problem on the whiteboard, and send it to the tutor with your message.',
        side: 'top'
      } }),
    );
    if (latest) {
      list.push(on('#/', { element: '#history-list .map-link', popover: {
        title: 'Check your skill map',
        description: 'The tutor scores each subskill from 0 to 5. Hover a topic\'s map icon (tap it on a phone) to see its skill map and completion percentage. Click it on desktop to open the topic.',
        side: 'bottom', align: 'end'
      } }, showMapPreview));
    }
    list.push(
      on('#/', { element: '#new-deck', popover: {
        title: 'Flashcard decks',
        description: 'New deck starts a deck from scratch. "Create flashcards" at the top of a chat turns that conversation into one.',
        side: 'top'
      } }, hideMapPreview)
    );
    if (topDeck) {
      list.push(on('#/d/' + topDeck.id, { element: '#amend-toggle', popover: {
        title: 'Modify with AI',
        description: 'Describe a change in plain words, like "make card 3 simpler" or "add 4 cards on set theory". The AI proposes edits, and you tick the ones to apply.',
        side: 'bottom', align: 'start'
      } }, openAmendPanel));
    }
    list.push(
      on('#/', { element: '#settings-open', popover: {
        title: 'Settings',
        description: 'Your model and key, the default flashcard settings for new decks, and spreadsheet import and export.',
        side: 'bottom', align: 'end'
      } })
    );
    return list;
  }

  function markSeen() {
    try { localStorage.setItem(SEEN_KEY, new Date().toISOString()); } catch (e) {}
  }

  // Starts the tour on the Home page. Returns false if driver.js did not load.
  // opts.onDone runs when the tour ends, however it ends.
  function open(opts) {
    var driver = global.driver && global.driver.js && global.driver.js.driver;
    if (!driver) return false;
    opts = opts || {};
    markSeen(); // counted as seen when it starts, so closing the page mid-tour does not bring it back
    var tour = driver({
      showProgress: true,
      animate: true,
      allowClose: true,
      nextBtnText: 'Next',
      prevBtnText: 'Back',
      doneBtnText: 'Done',
      steps: steps(),
      onDestroyed: function () { if (opts.onDone) opts.onDone(); }
    });
    var onHome = location.hash === '' || location.hash === '#/';
    if (!onHome) location.hash = '#/';
    // The Home page is drawn by the hash change, so the first highlight waits a moment for it.
    setTimeout(function () { tour.drive(); }, onHome ? 0 : 60);
    return true;
  }

  global.Tour = { open: open, steps: steps };
})(window);
