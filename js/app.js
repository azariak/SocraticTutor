/* app.js: routing, rendering, events, side panels.

   All state lives in these places, and the screen is re-rendered from them:
   - location.hash   which page: '#/' is Home, '#/s/<id>' is a chat,
                     '#/d/<id>' is a flashcard deck, '#/d/<id>/study' is studying it
   - Store           saved data in localStorage: settings, sessions (messages, savedState), flashcard decks
   - study           the review queue for the deck being studied (FSRS scheduling in flashcards.js)
   - turns[id]       per-chat UI state: status 'idle' | 'sending' | 'error'
   - skillReady      promise of the SKILL.md text ('' if it could not load)
   - the theme and side panels keep their state on DOM attributes (data-theme, setDrawer) */
(function (global) {
  'use strict';

  var Store = global.Store;
  var LLM = global.LLM;
  var Render = global.Render;

  var turns = {};
  var skillReady = null; // promise of SKILL.md, started on the first message sent
  var showAllHistory = false;
  var HISTORY_PREVIEW = 3;
  var showAllDecks = false;
  var DECK_PREVIEW = 3;

  function $(id) {
    return document.getElementById(id);
  }

  function nowISO() {
    return new Date().toISOString();
  }

  function fmtDate(iso) {
    return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function fmtTime(iso) {
    return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  function autosize(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 240) + 'px';
  }

  function bindComposer(form, input) {
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    input.addEventListener('input', function () { autosize(input); });
  }

  // On phones the text boxes show a shorter example (data-short-placeholder), so it fits beside the buttons.
  function fitPlaceholders(narrow) {
    document.querySelectorAll('[data-short-placeholder]').forEach(function (el) {
      el.dataset.longPlaceholder = el.dataset.longPlaceholder || el.placeholder;
      el.placeholder = narrow ? el.dataset.shortPlaceholder : el.dataset.longPlaceholder;
    });
  }

  function setStatus(el, message, isError) {
    el.className = 'status' + (isError ? ' err' : '');
    el.textContent = message;
  }

  // ---------- Rendering ----------

  // onDelete (saved messages from you only): shows a faint trash icon beside the bubble.
  function messageNode(role, content, image, onDelete) {
    var wrap = document.createElement('div');
    if (role === 'user') {
      wrap.className = 'msg user';
      if (onDelete) {
        var del = $('trash-btn').content.firstElementChild.cloneNode(true);
        del.className = 'icon-btn msg-delete';
        del.setAttribute('aria-label', 'Delete this message and the reply');
        del.title = 'Delete this message and the reply';
        del.addEventListener('click', function () {
          askConfirm(del, 'Delete this message and the tutor\'s reply?', 'Delete', onDelete);
        });
        wrap.appendChild(del);
      }
      if (image) {
        var img = document.createElement('img');
        img.src = image;
        img.alt = 'Your drawing';
        img.className = 'msg-image';
        wrap.appendChild(img);
      }
      if (content) {
        var body = Render.setText(document.createElement('div'), content);
        wrap.appendChild(body);
        if (content.length > 280) { // long message: start collapsed, with an arrow to expand
          body.classList.add('clamped');
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'msg-expand';
          btn.textContent = '▼';
          btn.setAttribute('aria-label', 'Expand message');
          btn.addEventListener('click', function () {
            var collapsed = body.classList.toggle('clamped');
            btn.textContent = collapsed ? '▼' : '▲';
            btn.setAttribute('aria-label', collapsed ? 'Expand message' : 'Collapse message');
          });
          wrap.appendChild(btn);
        }
      }
      return wrap;
    }
    wrap.className = 'msg assistant';
    var who = document.createElement('div');
    who.className = 'who';
    who.textContent = 'Tutor';
    wrap.appendChild(who);
    wrap.appendChild(Render.renderMarkdown(content));
    return wrap;
  }

  function thinkingNode() {
    var wrap = document.createElement('div');
    wrap.className = 'msg assistant thinking';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-label', 'Tutor is thinking');
    for (var i = 0; i < 3; i++) {
      wrap.appendChild(document.createElement('span'));
    }
    return wrap;
  }

  // Per-chat UI state, a machine per chat (js/machine.js):
  //   idle -> sending -> idle | error. Sending again clears an error.
  //   While sending, data.partial holds the reply as it streams in (it is a part of sending, not a state).
  //   data.sending: the message waiting for a reply. data.error: the message to show.
  //   data.retry: text from a failed send, put back into the (shared) input box once (TAKE_RETRY).
  //   STORAGE_ERROR: a failed save outside a send (deleting a message), shown in the same banner.
  var TURN_STATES = {
    idle: { on: {
      SEND: { to: 'sending', run: startSend },
      STORAGE_ERROR: { to: 'error', run: setTurnError }
    } },
    sending: { on: {
      PARTIAL: { to: 'sending', run: function (d, p) { d.partial = p; } },
      REPLY: { to: 'idle', run: clearSending },
      FAIL: { to: 'error', run: function (d, p) { clearSending(d); d.error = p.message; d.retry = p.retry || ''; } }
    } },
    error: { on: {
      SEND: { to: 'sending', run: startSend },
      STORAGE_ERROR: { to: 'error', run: setTurnError },
      TAKE_RETRY: { to: 'error', run: function (d) { d.retry = ''; } }
    } }
  };

  function startSend(d, p) {
    d.sending = p.text;
    d.sendingImage = p.image || '';
    d.partial = '';
    d.error = '';
  }

  function setTurnError(d, p) { d.error = p.message; }

  function clearSending(d) {
    d.sending = '';
    d.sendingImage = '';
    d.partial = '';
  }

  function turn(id) {
    return turns[id] || (turns[id] = Machine.create({
      initial: 'idle',
      data: function () { return { sending: '', sendingImage: '', partial: '', error: '', retry: '' }; },
      states: TURN_STATES
    }));
  }

  function sessionIdFromHash() {
    var m = /^#\/s\/([\w-]{1,80})$/.exec(location.hash || '');
    return m ? m[1] : null;
  }

  // '#/d/<id>' is a deck, '#/d/<id>/study' is studying it. Returns { id, study } or null.
  function deckRouteFromHash() {
    var m = /^#\/d\/([\w-]{1,80})(\/study)?$/.exec(location.hash || '');
    return m ? { id: m[1], study: !!m[2] } : null;
  }

  // ---------- Flashcards: making a deck from a chat ----------

  // One machine per chat that has made cards or tried to: idle -> generating -> idle | error.
  // A chat with no entry is idle. The error text lives in the machine, so it is still there when
  // you come back to that chat (it clears when you try again).
  var flashJobs = {};

  function flashState(sessionId) {
    return flashJobs[sessionId] ? flashJobs[sessionId].state : 'idle';
  }

  function flashJob(sessionId) {
    if (!flashJobs[sessionId]) {
      flashJobs[sessionId] = Machine.create({
        initial: 'idle',
        data: function () { return { error: '' }; },
        states: {
          idle: { on: { START: { to: 'generating', run: function (d) { d.error = ''; } } } },
          generating: { on: {
            DONE: { to: 'idle' },
            FAIL: { to: 'error', run: function (d, p) { d.error = p.message; } }
          } },
          error: { on: { START: { to: 'generating', run: function (d) { d.error = ''; } } } }
        },
        onChange: function () { renderFlashStatus(); showFlashcardsBusy(); }
      });
    }
    return flashJobs[sessionId];
  }

  // The status line for flashcards: under the chat's button when you are in that chat, otherwise on
  // Home. It is drawn from the machines on every render, so it is never kept as a stale element.
  // flashStatusShown is the element this code last wrote, so it only clears its own message.
  var flashStatusShown = null;

  function renderFlashStatus() {
    var id = sessionIdFromHash();
    var el = $(id ? 'session-flash-status' : 'home-flash-status');
    var text = '';
    var bad = false;
    if (id) {
      if (flashState(id) === 'error') { text = flashJobs[id].data.error; bad = true; }
    } else {
      var ids = Object.keys(flashJobs);
      var busy = ids.find(function (k) { return flashState(k) === 'generating'; });
      var failed = ids.find(function (k) { return flashState(k) === 'error'; });
      if (busy) text = 'Making flashcards from this conversation…';
      else if (failed) { text = flashJobs[failed].data.error; bad = true; }
    }
    if (text) {
      setStatus(el, text, bad);
      flashStatusShown = el;
    } else if (flashStatusShown) {
      setStatus(flashStatusShown, '', false);
      flashStatusShown = null;
    }
  }

  // Asks the LLM for cards based on the whole conversation, then saves them as a new deck.
  async function createFlashcards(sessionId) {
    if (!sessionId || flashState(sessionId) === 'generating') return;
    var sess = Store.getSession(sessionId);
    if (!sess) return;
    if (!sess.messages.length) {
      setStatus($(sessionIdFromHash() ? 'session-flash-status' : 'home-flash-status'), 'Chat about the topic first, then make flashcards from it.', true);
      return;
    }

    var startHash = location.hash;
    var job = flashJob(sessionId);
    job.send('START'); // redraws the button (and the Home status line) from here on
    try {
      var reply = await LLM.callLLM(Flashcards.buildMessages(sess.messages), Flashcards.SYSTEM, Store.getSettings());
      var cards = Flashcards.parseCards(reply);
      var now = nowISO();
      var deck = {
        id: Store.uid(),
        name: sess.topic,
        sourceSessionId: sess.id, // the chat it came from, for the deck page's "Back to chat"
        createdAt: now,
        updatedAt: now,
        fsrsSettings: fcSettings(), // a copy of the site settings, which this deck keeps
        cards: cards.map(function (c) {
          return { id: Store.uid(), front: c.front, back: c.back, createdAt: now, fsrs: Flashcards.newCard(new Date(now)) };
        })
      };
      if (!Store.putDeck(deck)) {
        throw new Error('The flashcards were made, but browser storage is full or blocked, so they were not saved.');
      }
      markStep('deck');
      Analytics.track('deck_create', { source: 'from_chat', card_count: deck.cards.length, llm_mode: LLM.lastMode() });
      job.send('DONE'); // the button now shows "Go to flashcards"
      if (location.hash === startHash) location.hash = '#/d/' + deck.id; // still on the same page: open the new deck
      else if (!sessionIdFromHash() && !deckRouteFromHash()) renderHome(); // back on Home: show it in the list
    } catch (err) {
      Analytics.track('llm_error', { feature: 'flashcards', error_type: Analytics.errorType(err) });
      job.send('FAIL', { message: (err && err.message) || 'Could not make flashcards.' });
      showNotice(err);
    }
  }

  // A small modal for the two failures the user can fix: no connection, or no API key yet.
  // Other errors only show in the status line.
  var noticeOpensSettings = false;

  function showNotice(err) {
    var type = Analytics.errorType(err);
    var title, text;
    if (type === 'network') {
      title = 'No connection';
      text = 'Fluent could not reach the model. Check your Wi-Fi or internet connection, then try again.';
      noticeOpensSettings = false;
    } else if (type === 'not_configured') {
      title = 'No API key yet';
      text = 'Add a provider and an API key in Settings, then try again.';
      noticeOpensSettings = true;
    } else {
      return;
    }
    $('notice-title').textContent = title;
    $('notice-text').textContent = text;
    $('notice-ok').textContent = noticeOpensSettings ? 'Open Settings' : 'OK';
    $('notice').showModal();
    $('notice-ok').focus();
  }

  $('notice-close').addEventListener('click', function () { $('notice').close(); });
  $('notice-ok').addEventListener('click', function () {
    $('notice').close();
    if (noticeOpensSettings) openDrawer('settings');
  });

  // The chat's Create flashcards button: a spinner and "Creating flashcards…" while this chat's
  // cards are being made (also after leaving and coming back), back to normal once they are done.
  function showFlashcardsBusy() {
    var id = sessionIdFromHash();
    var state = id ? flashState(id) : 'idle';
    var busy = state === 'generating';
    var linked = !busy && id ? linkedDeck(id) : null; // a deck already made from this chat
    var btn = $('session-flashcards');
    btn.classList.toggle('busy', busy);
    btn.disabled = busy;
    btn.setAttribute('aria-busy', String(busy));
    btn.dataset.state = state;
    $('session-flashcards-label').textContent = busy ? 'Creating flashcards…' : linked ? 'Go to flashcards' : 'Create flashcards';
  }

  // The most recent deck made from this chat, or null.
  function linkedDeck(sessionId) {
    var decks = Store.getDecks().filter(function (d) { return d.sourceSessionId === sessionId; });
    decks.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
    return decks[0] || null;
  }

  // The chat's top-right button: opens the linked deck if there is one, otherwise makes cards.
  function onSessionFlashcardsClick() {
    var id = sessionIdFromHash();
    var linked = id && flashState(id) !== 'generating' ? linkedDeck(id) : null;
    if (linked) location.hash = '#/d/' + linked.id;
    else createFlashcards(id);
  }

  // A deck from scratch, opened ready to name. Until it has a card or a name of its own, it is only a
  // draft in memory: it is not saved, so it never shows on Home. Leaving the page drops it.
  var draftDeck = null;

  function isUntitledEmpty(deck) {
    return deck.name === 'Untitled deck' && deck.cards.length === 0;
  }

  // The deck with this id: a saved deck, or the draft.
  function getDeck(id) {
    var saved = Store.getDeck(id);
    if (saved) return saved;
    return draftDeck && draftDeck.id === id ? draftDeck : null;
  }

  // Saves a deck. A draft is saved only once it is no longer untitled and empty.
  function saveDeck(deck) {
    if (draftDeck && draftDeck.id === deck.id) {
      if (isUntitledEmpty(deck)) return true; // stays a draft
      draftDeck = null;
      if (!Store.putDeck(deck)) return false;
      markStep('deck');
      Analytics.track('deck_create', { source: 'from_scratch', card_count: deck.cards.length });
      return true;
    }
    return Store.putDeck(deck);
  }

  function newDeck() {
    var now = nowISO();
    draftDeck = { id: Store.uid(), name: 'Untitled deck', createdAt: now, updatedAt: now, cards: [], fsrsSettings: fcSettings() };
    location.hash = '#/d/' + draftDeck.id;
  }

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function dueCount(deck, now) {
    return deck.cards.filter(function (c) { return Flashcards.isDue(c.fsrs, now); }).length;
  }

  function findCard(deck, cardId) {
    return deck.cards.find(function (c) { return c.id === cardId; }) || null;
  }

  // A wait as a short label, for the rating buttons and "next card due": <1m, 10m, 3h, 12d.
  function fmtInterval(ms) {
    if (ms < 60000) return '<1m';
    var m = Math.round(ms / 60000);
    if (m < 60) return m + 'm';
    var h = Math.round(m / 60);
    if (h < 24) return h + 'h';
    return Math.round(h / 24) + 'd';
  }

  function renderDecks() {
    var list = $('deck-list');
    var all = pinnedFirst(Store.getDecks()).filter(function (d) { return matchesSearch(d.name); });
    var now = new Date();
    list.replaceChildren();
    $('decks-empty').hidden = all.length > 0 || !!searchQuery;
    $('decks-none').hidden = !searchQuery || all.length > 0;

    // Only the latest few, with a toggle once there are more (same as Past topics). Searching shows every match.
    var more = $('decks-more');
    more.hidden = !!searchQuery || all.length <= DECK_PREVIEW;
    more.textContent = showAllDecks ? 'Show fewer' : 'Show all ' + all.length;
    var decks = showAllDecks || searchQuery ? all : all.slice(0, DECK_PREVIEW);

    decks.forEach(function (d) { list.appendChild(deckRow(d, now)); });
    fitHomeLists();
  }

  // One row of the Flashcards list (on Home or its own page).
  function deckRow(d, now) {
    var li = document.createElement('li');
    var a = document.createElement('a');
    a.className = 'history-item';
    a.href = '#/d/' + d.id;

    var name = document.createElement('div');
    name.className = 'h-topic';
    name.textContent = d.name;
    name.title = d.name; // the full name on hover; the row shows one line

    var meta = document.createElement('div');
    meta.className = 'h-meta';
    meta.textContent = plural(d.cards.length, 'card') + ' · ' + dueCount(d, now) + ' due';

    a.appendChild(name);
    a.appendChild(meta);
    li.appendChild(a);
    li.appendChild(reminderButton(d));
    li.appendChild(pinButton(d, Store.putDeck));
    li.appendChild(trashButton('Delete deck', DELETE_DECK_QUESTION, function () {
      removeDeck(d.id, $('home-flash-status'));
      renderLists();
    }));
    return li;
  }

  // On wide screens (lists side by side), a list longer than the screen ("Show all") scrolls inside its
  // own box instead of making the page scroll: its height is capped so the list, its Show fewer button
  // and the footer fit on screen. Phones stack the lists, so there the page scrolls as usual.
  function fitHomeLists() {
    var lists = [$('history-list'), $('deck-list')];
    lists.forEach(function (list) { list.style.maxHeight = ''; });
    if ($('view-home').hidden || !window.matchMedia('(min-width: 760px)').matches) return;
    var docH = document.documentElement.scrollHeight;
    var below = docH - (document.querySelector('.home-lists').getBoundingClientRect().bottom + window.scrollY);
    lists.forEach(function (list) {
      var more = list.parentElement.querySelector('.more');
      var moreH = more && !more.hidden ? more.offsetHeight + 6 : 0; // 6px: its top margin
      var room = window.innerHeight - (list.getBoundingClientRect().top + window.scrollY) - moreH - below;
      if (list.scrollHeight > room) list.style.maxHeight = Math.max(room, 160) + 'px';
    });
  }

  // ---------- Flashcards: one deck ----------

  var study = null;          // a study machine (see startStudy): state front | revealed | done; data: deckId, ids, total, done
  var amend = null;          // { deckId, ops }: changes the AI proposed, waiting for Apply or Discard

  function currentDeckId() {
    var r = deckRouteFromHash();
    return r ? r.id : null;
  }

  // Saves a change to one deck. mutate() edits the deck object in place.
  function updateDeck(id, mutate) {
    var deck = getDeck(id);
    if (!deck) return false;
    mutate(deck);
    deck.updatedAt = nowISO();
    if (!saveDeck(deck)) {
      setStatus($('deck-status'), 'Could not save: browser storage is full or blocked.', true);
      return false;
    }
    return true;
  }

  function renameDeck(id, name) {
    var clean = Flashcards.cleanText(name) || 'Untitled deck';
    updateDeck(id, function (d) { d.name = clean; });
    renderDeck(id);
  }

  // Deleting a deck, from the deck page or its row on Home: the same question and the same removal.
  var DELETE_DECK_QUESTION = 'Delete this deck and its cards?';

  function removeDeck(id, statusEl) {
    if (draftDeck && draftDeck.id === id) { draftDeck = null; return true; } // a draft was never saved
    var snapshot = getDeck(id);
    if (Store.deleteDeck(id)) {
      Analytics.track('item_delete', { item_type: 'deck' });
      if (snapshot) offerUndo('Deck deleted', function () { return Store.putDeck(snapshot); });
      return true;
    }
    setStatus(statusEl, 'Could not delete: browser storage is blocked.', true);
    return false;
  }

  function onDeleteDeck(id) {
    askConfirm($('deck-delete'), DELETE_DECK_QUESTION, 'Delete', function () {
      if (removeDeck(id, $('deck-status'))) location.hash = '#/';
    });
  }

  function addCard(id, front, back) {
    if (!updateDeck(id, function (d) {
      d.cards.push({ id: Store.uid(), front: front, back: back, createdAt: nowISO(), fsrs: Flashcards.newCard(new Date()) });
    })) return;
    Analytics.track('card_change', { action: 'add' });
    $('card-front').value = '';
    $('card-back').value = '';
    setStatus($('deck-status'), 'Card added.', false);
    renderDeck(id);
  }

  function deleteCard(id, cardId) {
    if (updateDeck(id, function (d) {
      d.cards = d.cards.filter(function (c) { return c.id !== cardId; });
    })) Analytics.track('card_change', { action: 'delete' });
    renderDeck(id);
  }

  // A small text button on a card row. icon: a <template> id whose SVG goes before the label.
  function actionButton(label, act, icon) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn quiet' + (icon ? ' with-icon' : '');
    b.dataset.act = act;
    if (icon) {
      var svg = $(icon).content.querySelector('svg').cloneNode(true);
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      b.appendChild(svg);
    }
    b.appendChild(document.createTextNode(label));
    return b;
  }

  // A card's front and back show rendered Markdown and math, and turn into a text box when clicked.
  // While editing, a small toggle in the box's bottom-right corner switches between the raw text
  // and a rendered preview. Changes save when focus leaves the field. Enter saves; Shift+Enter adds a line.
  // data-mode on the wrapper: 'view' (not editing), 'text' (editing raw text), 'rich' (editing, preview shown).
  function cardField(card, side, cls) {
    var label = side === 'front' ? 'Card front' : 'Card back';
    var wrap = document.createElement('div');
    wrap.className = 'card-field ' + cls;
    wrap.dataset.mode = 'view';

    var view = document.createElement('div');
    view.className = 'card-view';
    view.tabIndex = 0;
    view.setAttribute('role', 'button');
    view.setAttribute('aria-label', label + ', click to edit');

    var ta = document.createElement('textarea');
    ta.className = 'card-input ' + cls;
    ta.rows = 1;
    ta.maxLength = 1000;
    ta.value = card[side];
    ta.setAttribute('aria-label', label);

    var toggle = document.createElement('label');
    toggle.className = 'card-mode';
    toggle.title = 'Show rendered Markdown and math';
    var check = document.createElement('input');
    check.type = 'checkbox';
    toggle.appendChild(check);
    toggle.appendChild(document.createTextNode('Rich text'));

    function draw(text) {
      view.textContent = '';
      view.appendChild(Render.renderMarkdown(text));
    }

    // Moves focus before hiding anything, so focus never leaves the field while switching views.
    function setMode(mode) {
      wrap.dataset.mode = mode;
      check.checked = mode === 'rich';
      if (mode === 'text') {
        ta.hidden = false;
        ta.focus();
        view.hidden = true;
        autosize(ta);
      } else {
        draw(mode === 'rich' ? ta.value : Flashcards.cleanText(ta.value) || card[side]);
        view.hidden = false;
        if (mode === 'rich') view.focus();
        ta.hidden = true;
      }
    }

    function finish() {
      if (wrap.dataset.mode === 'view') return;
      setMode('view');
      saveCardText(card.id, side, ta.value);
    }

    view.addEventListener('click', function () { if (wrap.dataset.mode !== 'text') setMode('text'); });
    view.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setMode('text');
      }
    });
    ta.addEventListener('input', function () { autosize(ta); });
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        finish();
      }
    });
    toggle.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep focus in the field
    check.addEventListener('change', function () { setMode(check.checked ? 'rich' : 'text'); });
    wrap.addEventListener('focusout', function (e) {
      if (!wrap.contains(e.relatedTarget)) finish();
    });

    wrap.appendChild(view);
    wrap.appendChild(ta);
    wrap.appendChild(toggle);
    setMode('view');
    return wrap;
  }

  // number: the card's position in the deck, also sent to the AI so "card 3" means the same card to both.
  function cardItem(card, number) {
    var li = document.createElement('li');
    li.className = 'card-item';
    li.dataset.card = card.id;
    var num = document.createElement('span');
    num.className = 'card-num';
    num.textContent = number;
    num.setAttribute('aria-hidden', 'true'); // the list is an <ol>, so screen readers already count
    var body = document.createElement('div');
    body.className = 'card-body';
    body.appendChild(cardField(card, 'front', 'front'));
    body.appendChild(cardField(card, 'back', 'back'));
    var row = document.createElement('div');
    row.className = 'card-row-actions';
    row.appendChild(actionButton('Delete', 'delete', 'trash-btn'));
    body.appendChild(row);
    li.appendChild(num);
    li.appendChild(body);
    return li;
  }

  // Saves one side of a card. An empty side is refused and the old text comes back.
  function saveCardText(cardId, side, value) {
    var id = currentDeckId();
    var deck = id ? getDeck(id) : null;
    var card = deck && findCard(deck, cardId);
    if (!card) return;
    var clean = Flashcards.cleanText(value);
    if (!clean) {
      setStatus($('deck-status'), 'A card needs text on both sides.', true);
      renderDeck(id);
      return;
    }
    if (clean === card[side]) return;
    if (updateDeck(id, function (d) { findCard(d, cardId)[side] = clean; })) {
      Analytics.track('card_change', { action: 'edit', side: side });
    }
    setStatus($('deck-status'), '', false);
  }

  // ---------- Flashcards: review reminders ----------
  // A browser notification to review a deck, on a schedule set on its deck page. Browsers show these only
  // while the app is open in a tab, so the schedule is checked here every 30 seconds. A reminder that came
  // due while the app was closed shows once, when the app next opens; any other missed times are skipped.
  var REMINDER_CHECK_MS = 30000;
  var REMINDER_DEFAULT_TIME = '09:00';
  var reminderDeckId = null; // set by the Home bell: the deck page opens its reminder panel

  function notificationsSupported() {
    return typeof window.Notification === 'function';
  }

  function formatWhen(date) {
    return date.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  // Shows one reminder if the browser allows notifications. Clicking it opens the deck's study page.
  function showReminder(deck, due) {
    if (!notificationsSupported() || Notification.permission !== 'granted') return;
    try {
      var n = new Notification('Time to review: ' + deck.name, {
        body: plural(due, 'card') + ' due now.',
        tag: 'reminder-' + deck.id,
        icon: 'assets/favicon.svg'
      });
      n.onclick = function () {
        window.focus();
        location.hash = '#/d/' + deck.id + '/study';
        n.close();
      };
    } catch (err) { /* some browsers show notifications only through a service worker */ }
  }

  // Runs on a timer. A reminder that is due moves to its next time whether or not it could be shown, so
  // turning notifications on later does not replay old reminders. A deck with nothing due gets no notice.
  function checkReminders() {
    var now = new Date();
    Store.getDecks().forEach(function (deck) {
      var r = deck.reminder;
      var when = r && new Date(r.nextAt);
      if (!r || isNaN(when) || when > now) return;
      var due = dueCount(deck, now);
      if (due) showReminder(deck, due);
      deck.reminder = Object.assign({}, r, { nextAt: Reminders.nextAfter(r, when, now).toISOString() });
      Store.putDeck(deck);
    });
  }

  // The Home bell for a deck: it opens the deck page with the reminder panel open.
  function reminderButton(deck) {
    var btn = $('bell-btn').content.firstElementChild.cloneNode(true);
    var label = deck.reminder ? 'Review reminder: ' + Reminders.describe(deck.reminder) : 'Review reminder: off';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', deck.reminder ? 'true' : 'false');
    btn.title = label;
    btn.addEventListener('click', function () {
      reminderDeckId = deck.id;
      location.hash = '#/d/' + deck.id;
    });
    return btn;
  }

  // The deck page's Reminders button (filled while a reminder is set) and the note under the panel's form.
  function renderReminder(deck) {
    var toggle = $('reminder-toggle');
    toggle.setAttribute('aria-pressed', deck.reminder ? 'true' : 'false');
    $('reminder-note').textContent = deck.reminder
      ? Reminders.describe(deck.reminder) + '. Next: ' + formatWhen(new Date(deck.reminder.nextAt)) + '.'
      : 'No reminder set.';
  }

  function setReminderPanel(open, deck) {
    $('reminder-panel').hidden = !open;
    $('reminder-toggle').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      fillReminderForm(deck);
      setStatus($('reminder-status'), '', false);
    }
  }

  // Puts the deck's saved reminder into the form, or the defaults when it has none.
  function fillReminderForm(deck) {
    var r = deck.reminder || {};
    $('reminder-every').value = r.every || 'off';
    $('reminder-time').value = r.time || REMINDER_DEFAULT_TIME;
    $('reminder-weekday').value = String(r.weekday != null ? r.weekday : 1);
    $('reminder-monthday').value = String(r.monthDay || 1);
    $('reminder-days').value = String(r.days || 3);
    showReminderFields();
  }

  // Shows only the inputs the chosen kind needs.
  function showReminderFields() {
    var every = $('reminder-every').value;
    $('reminder-time-field').hidden = every === 'off';
    $('reminder-weekday-field').hidden = every !== 'weekly';
    $('reminder-monthday-field').hidden = every !== 'monthly';
    $('reminder-custom-field').hidden = every !== 'custom';
    $('reminder-save').textContent = every === 'off' ? 'Turn off reminder' : 'Save reminder';
  }

  // Saves the panel's choice to the deck. The deck's updatedAt is left alone, so Home order does not change.
  function saveReminder(id) {
    var deck = getDeck(id);
    if (!deck) return;
    var status = $('reminder-status');
    var every = $('reminder-every').value;
    if (every === 'off') {
      delete deck.reminder;
      if (!saveDeck(deck)) {
        setStatus(status, 'Could not save: browser storage is full or blocked.', true);
        return;
      }
      Analytics.track('deck_reminder', { frequency: 'off' });
      renderReminder(deck);
      setStatus(status, 'Reminder turned off.', false);
      return;
    }
    var rule = Reminders.normalize({
      every: every,
      time: $('reminder-time').value,
      weekday: $('reminder-weekday').value,
      monthDay: $('reminder-monthday').value,
      days: $('reminder-days').value
    });
    if (!rule) return;
    rule.nextAt = Reminders.firstAt(rule, new Date()).toISOString();
    deck.reminder = rule;
    if (!saveDeck(deck)) {
      setStatus(status, 'Could not save: browser storage is full or blocked.', true);
      return;
    }
    Analytics.track('deck_reminder', { frequency: rule.every });
    renderReminder(deck);
    setStatus(status, 'Saved. Next reminder: ' + formatWhen(new Date(rule.nextAt)) + '.', false);
    askNotificationPermission(status);
  }

  // Browsers ask for notification permission only from a click, which saving is. A refusal is said plainly.
  function askNotificationPermission(statusEl) {
    if (!notificationsSupported()) {
      setStatus(statusEl, 'Saved, but this browser cannot show notifications.', true);
      return;
    }
    var blocked = function (permission) {
      if (permission !== 'granted') setStatus(statusEl, 'Saved, but notifications are blocked for this site. Allow them in your browser\u2019s site settings.', true);
    };
    if (Notification.permission === 'default') Notification.requestPermission().then(blocked, function () {});
    else blocked(Notification.permission);
  }

  function renderDeck(id) {
    var deck = getDeck(id);
    if (!deck) return;

    $('deck-name').value = deck.name;
    showPinState($('deck-pin'), deck);
    renderReminder(deck);
    // The reminder panel belongs to one deck: going to another deck closes it. The Home bell opens it here.
    var panel = $('reminder-panel');
    if (panel.dataset.deckId !== id) {
      panel.dataset.deckId = id;
      setReminderPanel(false, deck);
    }
    if (reminderDeckId === id) {
      reminderDeckId = null;
      setReminderPanel(true, deck);
    }
    // "Back to chat" for a deck made from a chat that still exists. Decks made before the chat was
    // recorded are matched by name, since such a deck starts with its chat's topic as its name.
    var source = (deck.sourceSessionId && Store.getSession(deck.sourceSessionId)) ||
      Store.getSessions().find(function (s) { return s.topic === deck.name; });
    var due = dueCount(deck, new Date());
    var meta = $('deck-meta');
    meta.textContent = plural(deck.cards.length, 'card') + ' · ' + due + ' due now';
    if (source) {
      // "Made from <chat>": the chat's name links back to it.
      var chatLink = document.createElement('a');
      chatLink.href = '#/s/' + source.id;
      chatLink.textContent = source.topic || deck.name;
      meta.appendChild(document.createTextNode(' · Made from '));
      meta.appendChild(chatLink);
    }

    var studyLink = $('deck-study');
    studyLink.hidden = !deck.cards.length;
    studyLink.href = '#/d/' + id + '/study';
    studyLink.textContent = due ? 'Study · ' + due + ' due' : 'Study';

    $('deck-empty').hidden = deck.cards.length > 0;
    // With no cards yet, the AI button makes cards rather than modifying them.
    $('amend-toggle').textContent = deck.cards.length ? 'Modify with AI' : 'Create with AI';

    var list = $('card-list');
    list.replaceChildren();
    deck.cards.forEach(function (card, i) { list.appendChild(cardItem(card, i + 1)); });
    list.querySelectorAll('.card-input').forEach(autosize);

    renderAmend(id);
  }

  // ---------- Flashcards: modify with AI ----------

  // Applies the changes to a copy of the cards. Edited cards keep their FSRS state, so their
  // review history carries over; deleted cards are dropped; added cards start as new.
  function applyChanges(cards, ops) {
    var now = new Date();
    var deleted = {};
    var updated = {};
    ops.forEach(function (op) {
      if (op.op === 'delete') deleted[op.id] = true;
      if (op.op === 'update') updated[op.id] = op;
    });
    var out = cards
      .filter(function (c) { return !deleted[c.id]; })
      .map(function (c) {
        var u = updated[c.id];
        return u ? Object.assign({}, c, { front: u.front, back: u.back }) : c;
      });
    ops.forEach(function (op) {
      if (op.op === 'add') {
        out.push({ id: Store.uid(), front: op.front, back: op.back, createdAt: now.toISOString(), fsrs: Flashcards.newCard(now) });
      }
    });
    return out;
  }

  // One line per proposed change, for the preview. Existing cards show their number from the deck page.
  // Returns [kind, details], e.g. ['Edit #3', 'old front → new front']; the kind is shown in bold.
  function describeOp(op, cards) {
    if (op.op === 'add') return ['Add', op.front];
    var i = cards.findIndex(function (c) { return c.id === op.id; });
    var old = cards[i];
    var front = old ? old.front : '';
    if (op.op === 'delete') return ['Delete #' + (i + 1), front];
    return ['Edit #' + (i + 1), front + ' → ' + op.front];
  }

  // The proposed changes, each with a checkbox (all ticked to start) and one on top for all of them.
  // Only ticked changes are applied.
  function renderAmend(id) {
    var show = !!amend && amend.deckId === id;
    $('amend-preview').hidden = !show;
    if (!show) return;
    var deck = getDeck(id);
    var list = $('amend-list');
    list.replaceChildren();
    amend.ops.forEach(function (op, i) {
      var li = document.createElement('li');
      var label = document.createElement('label');
      label.className = 'amend-item';
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = amend.picked[i];
      box.addEventListener('change', function () {
        amend.picked[i] = box.checked;
        updateAmendPicks();
      });
      var parts = describeOp(op, deck.cards);
      var text = document.createElement('span');
      var kind = document.createElement('strong');
      kind.textContent = parts[0];
      text.appendChild(kind);
      text.appendChild(document.createTextNode(' · ' + parts[1]));
      label.appendChild(box);
      label.appendChild(text);
      li.appendChild(label);
      list.appendChild(li);
    });
    var none = !amend.ops.length;
    $('amend-none').hidden = !none;
    $('amend-all-row').hidden = amend.ops.length < 2;
    $('amend-apply').hidden = none;
    updateAmendPicks();
  }

  // Keeps the "all" checkbox and the Apply button in step with the ticked changes.
  function updateAmendPicks() {
    var n = amend.picked.filter(Boolean).length;
    var all = $('amend-all');
    all.checked = n === amend.ops.length;
    all.indeterminate = n > 0 && n < amend.ops.length;
    $('amend-apply').disabled = n === 0;
    $('amend-apply').textContent = n === amend.ops.length ? 'Apply changes' : 'Apply ' + plural(n, 'change');
  }

  function pickedOps() {
    return amend.ops.filter(function (op, i) { return amend.picked[i]; });
  }

  // How many cards a set of AI changes updates, adds and deletes (for analytics).
  function opCounts(ops) {
    var n = { cards_updated: 0, cards_added: 0, cards_deleted: 0 };
    ops.forEach(function (op) {
      if (op.op === 'update') n.cards_updated++;
      if (op.op === 'add') n.cards_added++;
      if (op.op === 'delete') n.cards_deleted++;
    });
    return n;
  }

  async function askAI(id) {
    var deck = getDeck(id);
    var text = $('amend-instructions').value.trim();
    var statusEl = $('amend-status');
    if (!deck) return;
    if (!text) {
      setStatus(statusEl, 'Say what to change first.', true);
      return;
    }
    amend = null;
    renderAmend(id);
    var sendBtn = $('amend-send');
    sendBtn.disabled = true;
    sendBtn.textContent = 'Asking the AI…'; // the button itself shows the wait
    setStatus(statusEl, '', false);
    try {
      var reply = await LLM.callLLM(Flashcards.buildAmendMessages(deck.cards, text), Flashcards.AMEND_SYSTEM, Store.getSettings());
      var ops = Flashcards.parseOps(reply, deck.cards);
      amend = { deckId: id, ops: ops, picked: ops.map(function () { return true; }) };
      Analytics.track('deck_ai_edit', Object.assign({ outcome: 'proposed', llm_mode: LLM.lastMode() }, opCounts(amend.ops)));
      setStatus(statusEl, '', false);
      renderAmend(id);
    } catch (err) {
      Analytics.track('llm_error', { feature: 'deck_ai_edit', error_type: Analytics.errorType(err) });
      setStatus(statusEl, (err && err.message) || 'The AI request failed.', true);
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Ask AI';
    }
  }

  function applyAmend() {
    if (!amend) return;
    var id = amend.deckId;
    var ops = pickedOps();
    var count = ops.length;
    if (!count) return;
    var ok = updateDeck(id, function (d) { d.cards = applyChanges(d.cards, ops); });
    if (!ok) return;
    Analytics.track('deck_ai_edit', Object.assign({ outcome: 'applied' }, opCounts(ops)));
    amend = null;
    $('amend-instructions').value = '';
    setStatus($('amend-status'), 'Applied ' + plural(count, 'change') + '.', false);
    renderDeck(id);
  }

  function discardAmend(id) {
    if (amend) Analytics.track('deck_ai_edit', Object.assign({ outcome: 'discarded' }, opCounts(amend.ops)));
    amend = null;
    setStatus($('amend-status'), '', false);
    renderAmend(id);
  }

  function onCardListClick(e) {
    var btn = e.target.closest('button[data-act]');
    var id = currentDeckId();
    if (!btn || !id) return;
    var li = btn.closest('li.card-item');
    var cardId = li ? li.dataset.card : null;
    if (btn.dataset.act === 'delete') deleteCard(id, cardId);
  }

  function onAddCard(e) {
    e.preventDefault();
    var id = currentDeckId();
    if (!id) return;
    var front = Flashcards.cleanText($('card-front').value);
    var back = Flashcards.cleanText($('card-back').value);
    if (!front || !back) {
      setStatus($('deck-status'), 'A card needs text on both sides.', true);
      return;
    }
    addCard(id, front, back);
  }

  // ---------- Flashcards: study ----------

  // Builds the day's queue: every card that is due now, earliest due first, as a study machine.
  //   front:    the question is showing (no cards left means done from the start)
  //   revealed: the answer is showing, and the card can be graded
  //   done:     the queue is empty
  function startStudy(deckId) {
    var deck = getDeck(deckId);
    var now = new Date();
    var due = deck.cards
      .filter(function (c) { return Flashcards.isDue(c.fsrs, now); })
      .sort(function (a, b) { return new Date(a.fsrs.due) - new Date(b.fsrs.due); });
    var ids = due.map(function (c) { return c.id; });
    // The queue shrinks when a card is graded (or was deleted, see CARD_GONE); the state follows it.
    var nextOrDone = function (d) { return d.ids.length ? 'front' : 'done'; };
    study = Machine.create({
      initial: ids.length ? 'front' : 'done',
      data: function () { return { deckId: deckId, ids: ids, total: ids.length, done: 0 }; },
      states: {
        front: { on: {
          REVEAL: { to: 'revealed' },
          CARD_GONE: { to: nextOrDone, run: function (d) { d.ids.shift(); } }
        } },
        revealed: { on: {
          GRADE: { to: nextOrDone, run: function (d) { d.ids.shift(); d.done++; } },
          CARD_GONE: { to: nextOrDone, run: function (d) { d.ids.shift(); } }
        } },
        done: { on: {} }
      }
    });
  }

  // The soonest time a card in this deck comes due again, as a label like "in 3h".
  function nextDueLabel(deck, now) {
    var later = deck.cards
      .map(function (c) { return new Date(c.fsrs.due).getTime(); })
      .filter(function (t) { return t > now.getTime(); });
    if (!later.length) return '';
    return 'The next card is due in ' + fmtInterval(Math.min.apply(null, later) - now.getTime()) + '.';
  }

  function renderStudy(id) {
    var deck = getDeck(id);
    if (!deck) return;
    if (!study || study.data.deckId !== id) {
      startStudy(id);
      Analytics.track('study_start', { due_count: study.data.total });
    }
    $('study-back').href = '#/d/' + id;
    $('study-done-back').href = '#/d/' + id;

    // Skip any queued card that was deleted since the queue was built.
    var card = null;
    while (study.data.ids.length && !card) {
      card = findCard(deck, study.data.ids[0]);
      if (!card) study.send('CARD_GONE');
    }

    // Which parts show (question, answer, grades, done panel) is set by CSS from this attribute.
    $('view-study').dataset.state = study.state;
    var now = new Date();
    $('study-progress').textContent = card ? study.data.done + ' of ' + study.data.total + ' reviewed' : '';
    if (!card) {
      var text = study.data.total ? 'Done for now. ' + study.data.done + ' reviewed.' : 'Nothing is due right now.';
      $('study-done-text').textContent = [text, nextDueLabel(deck, now)].filter(Boolean).join(' ');
      return;
    }

    Render.setText($('study-front'), card.front);
    // The answer is written into the page only after it is revealed, so it cannot be seen early.
    Render.setText($('study-back-text'), study.is('revealed') ? card.back : '');
    if (study.is('revealed')) {
      var pv = Flashcards.previews(card.fsrs, now, deckSettings(deck));
      $('study-grades').querySelectorAll('[data-rating]').forEach(function (b) {
        b.querySelector('small').textContent = fmtInterval(pv[b.dataset.rating]);
      });
    }
  }

  function revealAnswer() {
    if (!study || !study.is('front')) return;
    study.send('REVEAL');
    renderStudy(study.data.deckId);
  }

  var CARD_STATES = ['new', 'learning', 'review', 'relearning']; // FSRS state numbers 0-3

  // Records a rating with FSRS, saves the deck, and moves to the next card.
  function gradeCard(ratingName) {
    if (!study || !study.is('revealed')) return;
    var deck = getDeck(study.data.deckId);
    var card = deck && study.data.ids.length ? findCard(deck, study.data.ids[0]) : null;
    if (!card) { renderStudy(study.data.deckId); return; }

    var stateBefore = CARD_STATES[card.fsrs.state] || 'unknown';
    var now = new Date();
    card.fsrs = Flashcards.review(card.fsrs, ratingName, now, deckSettings(deck));
    deck.updatedAt = nowISO();
    if (!Store.putDeck(deck)) {
      setStatus($('study-status'), 'Could not save this rating: browser storage is full or blocked.', true);
      return;
    }
    study.send('GRADE');
    markStep('study');
    Analytics.track('card_review', {
      rating: String(ratingName).toLowerCase(),
      card_state: stateBefore,
      interval_days: Math.round((new Date(card.fsrs.due) - now) / 864e5 * 10) / 10
    });
    if (study.is('done')) Analytics.track('study_complete', { cards_reviewed: study.data.done });
    setStatus($('study-status'), '', false);
    renderStudy(study.data.deckId);
  }

  // Space shows the answer; 1 to 4 rate it (Again, Hard, Good, Easy). Not while typing.
  function onStudyKey(e) {
    if (!study || $('view-study').hidden || e.altKey || e.ctrlKey || e.metaKey) return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === ' ' && study.is('front')) {
      e.preventDefault();
      revealAnswer();
    } else if (study.is('revealed') && /^[1-4]$/.test(e.key)) {
      gradeCard(Flashcards.RATINGS[Number(e.key) - 1]);
    }
  }

  // ---------- Deleting a past topic ----------

  // The map icon on a past-topic row. The percentage sits small under the icon ("–" if there is no map yet).
  // Desktop: hovering shows the skill map in a popup, and a click opens the topic.
  // Touch screens: a tap shows the popup, which has a link to open the topic.
  function mapButton(sessionId, progress, percent, map) {
    var a = $('map-btn').content.firstElementChild.cloneNode(true);
    a.href = '#/s/' + sessionId;
    a.setAttribute('aria-label', 'Skill map, ' + progress);
    a.querySelector('.map-num').textContent = percent || '–';
    var show = function () { showMapPop(a, sessionId, progress, map); };
    a.addEventListener('mouseenter', function () { if (hoverMQ.matches) { cancelMapHide(); show(); } });
    a.addEventListener('mouseleave', function () { if (hoverMQ.matches) scheduleMapHide(); });
    a.addEventListener('focus', function () { if (hoverMQ.matches) show(); });
    a.addEventListener('blur', function () { if (hoverMQ.matches) hideMapPop(); });
    a.addEventListener('click', function (e) {
      if (hoverMQ.matches) { hideMapPop(); return; }
      e.preventDefault();
      if (mapPop && !mapPop.hidden && mapPop.owner === a) hideMapPop();
      else show();
    });
    return a;
  }

  // ---------- Map popup on Home ----------
  // One shared popup, placed beside the icon (see showMapPop) and kept on screen.
  var hoverMQ = matchMedia('(hover: hover)');
  var mapPop = null;

  function buildMapPop() {
    mapPop = document.createElement('div');
    mapPop.className = 'map-panel map-pop';
    mapPop.setAttribute('role', 'tooltip');
    mapPop.hidden = true;
    mapPop.addEventListener('mouseenter', function () { if (hoverMQ.matches) cancelMapHide(); });
    mapPop.addEventListener('mouseleave', function () { if (hoverMQ.matches) scheduleMapHide(); });
    var head = document.createElement('div');
    head.className = 'map-panel-head';
    var title = document.createElement('span');
    var open = document.createElement('a');
    open.className = 'map-pop-open';
    open.textContent = 'Open topic';
    head.appendChild(title);
    head.appendChild(open);
    var pre = document.createElement('pre');
    var empty = document.createElement('p');
    empty.className = 'muted map-empty';
    mapPop.appendChild(head);
    mapPop.appendChild(pre);
    mapPop.appendChild(empty);
    mapPop.parts = { title: title, open: open, pre: pre, empty: empty };
    document.body.appendChild(mapPop);
    // Touch screens: a tap anywhere else closes it.
    document.addEventListener('pointerdown', function (e) {
      if (mapPop.hidden || mapPop.contains(e.target) || (mapPop.owner && mapPop.owner.contains(e.target))) return;
      hideMapPop();
    });
    window.addEventListener('scroll', hideMapPop, { passive: true });
    window.addEventListener('hashchange', hideMapPop);
  }

  function showMapPop(anchor, sessionId, progress, map) {
    if (!mapPop) buildMapPop();
    var p = mapPop.parts;
    p.title.textContent = 'Skill map' + (map && map.percent !== null ? ' · ' + map.percent + '%' : '');
    p.open.href = '#/s/' + sessionId;
    p.open.hidden = hoverMQ.matches; // desktop: clicking the icon itself opens the topic
    p.pre.hidden = !map;
    p.pre.textContent = map ? map.text : '';
    p.empty.hidden = !!map;
    p.empty.textContent = progress === 'not started' ? 'Not started yet.' : 'No map yet. It appears once the tutor has placed you.';
    mapPop.owner = anchor;
    mapPop.hidden = false;

    var r = anchor.getBoundingClientRect();
    var w = mapPop.offsetWidth;
    var h = mapPop.offsetHeight;
    var left = Math.max(16, Math.min(r.right - w, innerWidth - 16 - w));
    // Desktop: above the icon, so it stays clear of the pointer. Touch: below the finger.
    // Either way it flips to the other side when there is no room.
    var above = r.top - 6 - h;
    var below = r.bottom + 6;
    var fitsAbove = above >= 8;
    var fitsBelow = below + h <= innerHeight - 8;
    var top = hoverMQ.matches
      ? (fitsAbove || !fitsBelow ? Math.max(8, above) : below)
      : (fitsBelow || !fitsAbove ? below : above);
    mapPop.style.left = left + 'px';
    mapPop.style.top = top + 'px';
  }

  function hideMapPop() {
    cancelMapHide();
    if (mapPop) { mapPop.hidden = true; mapPop.owner = null; }
  }

  // Leaving the icon (or the popup) hides it after a short pause, so the pointer can cross the gap to the popup.
  var mapHideTimer = 0;
  function cancelMapHide() {
    clearTimeout(mapHideTimer);
  }
  function scheduleMapHide() {
    cancelMapHide();
    mapHideTimer = setTimeout(hideMapPop, 250);
  }

  // Home order: pinned items first, in the order they were pinned (the latest at the bottom of the pins),
  // then the rest in the order given (newest first).
  function pinnedFirst(items) {
    var pinned = items.filter(function (x) { return x.pinnedAt; })
      .sort(function (a, b) { return String(a.pinnedAt).localeCompare(String(b.pinnedAt)); });
    return pinned.concat(items.filter(function (x) { return !x.pinnedAt; }));
  }

  // The pin icon on a home row (a topic or a deck). It toggles pinnedAt and saves the item with save().
  // updatedAt is left alone, so an unpinned item goes back to its usual place.
  function pinButton(item, save) {
    var btn = $('pin-btn').content.firstElementChild.cloneNode(true);
    showPinState(btn, item);
    btn.addEventListener('click', function () {
      togglePin(item, save, $('home-flash-status'));
      renderLists();
    });
    return btn;
  }

  // A pin button's look and label: filled and "Unpin" when pinned, outlined and "Pin to top" when not.
  function showPinState(btn, item) {
    var label = item.pinnedAt ? 'Unpin' : 'Pin to top';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', item.pinnedAt ? 'true' : 'false');
    btn.title = label;
    var text = btn.querySelector('.pin-label'); // the chat and deck page buttons also say it in words
    if (text) text.textContent = item.pinnedAt ? 'Unpin' : 'Pin';
  }

  // Pins or unpins a topic or deck (pinned items sit at the top of Home) and saves it.
  function togglePin(item, save, statusEl) {
    item.pinnedAt = item.pinnedAt ? null : nowISO();
    if (save(item)) Analytics.track('item_pin', { item_type: item.cards ? 'deck' : 'chat', pinned: !!item.pinnedAt });
    else setStatus(statusEl, 'Could not save: browser storage is full or blocked.', true);
  }

  // The trash icon on a home row (a topic or a deck). Clicking it asks to confirm, then runs onDelete.
  function trashButton(label, question, onDelete) {
    var btn = $('trash-btn').content.firstElementChild.cloneNode(true);
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.addEventListener('click', function () {
      askConfirm(btn, question, 'Delete', onDelete);
    });
    return btn;
  }

  // A small popover next to the icon (anchor) that asked. onOk runs only if the user confirms.
  // Clicking elsewhere or pressing Escape closes it (light dismiss), which cancels.
  var pendingConfirm = null;

  function askConfirm(anchor, text, okLabel, onOk) {
    var pop = $('confirm-pop');
    $('confirm-text').textContent = text;
    $('confirm-ok').textContent = okLabel;
    pendingConfirm = onOk;
    pop.showPopover();
    var r = anchor.getBoundingClientRect();
    var w = pop.offsetWidth;
    pop.style.top = (r.bottom + 6) + 'px';
    pop.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
    $('confirm-cancel').focus();
  }

  // Removes the topic from the list. Its flashcard decks are kept.
  function deleteTopic(sessionId) {
    var snapshot = Store.getSession(sessionId);
    if (Store.deleteSession(sessionId)) {
      Analytics.track('item_delete', { item_type: 'chat' });
      if (snapshot) offerUndo('Topic deleted', function () { return Store.putSession(snapshot); });
    } else {
      setStatus($('home-flash-status'), 'Could not delete: browser storage is blocked.', true);
    }
    renderLists();
  }

  // ---------- Undo ----------
  // After a deletion, a small notice in the bottom-left corner offers Undo for 10 seconds.
  // × closes it early. Only the latest deletion can be undone; a new one replaces the notice.
  // restore() puts the saved copy back and returns false if storage refused it.
  var UNDO_MS = 10000;
  var undo = null; // { el, text, timer, restore }

  function buildUndo() {
    var el = document.createElement('div');
    el.className = 'undo-toast';
    el.setAttribute('role', 'status');
    el.hidden = true;
    var text = document.createElement('span');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'undo-btn';
    btn.textContent = 'Undo';
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'undo-close';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Dismiss');
    var bar = document.createElement('span');
    bar.className = 'undo-bar';
    el.appendChild(text);
    el.appendChild(btn);
    el.appendChild(close);
    el.appendChild(bar);
    document.body.appendChild(el);
    btn.addEventListener('click', function () {
      var restore = undo.restore;
      hideUndo();
      if (restore && restore()) {
        Analytics.track('item_restore');
        route(); // redraw whichever page is open
      }
    });
    close.addEventListener('click', hideUndo);
    undo = { el: el, text: text, bar: bar, timer: 0, restore: null };
  }

  function offerUndo(message, restore) {
    if (!undo) buildUndo();
    clearTimeout(undo.timer);
    undo.restore = restore;
    undo.text.textContent = message;
    undo.el.hidden = false;
    undo.bar.classList.remove('run');
    void undo.bar.offsetWidth; // restart the countdown bar
    undo.bar.classList.add('run');
    undo.timer = setTimeout(hideUndo, UNDO_MS);
  }

  function hideUndo() {
    if (!undo) return;
    clearTimeout(undo.timer);
    undo.el.hidden = true;
    undo.restore = null;
  }

  function flashcardButton(sessionId) {
    var btn = $('flashcard-btn').content.firstElementChild.cloneNode(true);
    btn.addEventListener('click', function () { createFlashcards(sessionId); });
    return btn;
  }

  function renderHome() {
    renderFlashStatus();
    var list = $('history-list');
    list.replaceChildren();
    // Filtered by name first, so only matching rows pay for their skill map below.
    var sessions = pinnedFirst(Store.getSessions()).filter(function (s) { return matchesSearch(s.topic); });
    $('history-empty').hidden = sessions.length > 0 || !!searchQuery;

    // Only the latest few, with a toggle once there are more. Searching shows every match.
    var more = $('history-more');
    more.hidden = !!searchQuery || sessions.length <= HISTORY_PREVIEW;
    more.textContent = showAllHistory ? 'Show fewer' : 'Show all ' + sessions.length;
    if (!showAllHistory && !searchQuery) sessions = sessions.slice(0, HISTORY_PREVIEW);

    sessions.forEach(function (s) { list.appendChild(sessionRow(s)); });
    $('history-none').hidden = !searchQuery || sessions.length > 0;
    renderDecks();
  }

  // One row of the Past topics list (on Home or its own page).
  function sessionRow(s) {
    var li = document.createElement('li');
    var a = document.createElement('a');
    a.className = 'history-item';
    a.href = '#/s/' + s.id;

    var topic = document.createElement('div');
    topic.className = 'h-topic';
    topic.textContent = s.topic;
    topic.title = s.topic; // the full name on hover; the row shows one line

    var map = Render.latestMap(s.messages);
    var progress = !s.messages.length ? 'not started'
      : !map ? 'not mapped yet'
      : map.percent !== null ? 'progress ' + map.percent + '%' : 'map shown';

    var meta = document.createElement('div');
    meta.className = 'h-meta';
    meta.textContent = 'Last studied ' + fmtDate(s.updatedAt);

    a.appendChild(topic);
    a.appendChild(meta);
    li.appendChild(a);
    li.appendChild(pinButton(s, Store.putSession));
    li.appendChild(mapButton(s.id, progress, map && map.percent !== null ? map.percent + '%' : '', map));
    li.appendChild(flashcardButton(s.id));
    li.appendChild(trashButton('Delete topic', 'Delete this topic? Its flashcard decks are kept.', function () {
      deleteTopic(s.id);
    }));
    return li;
  }

  // ---------- Own pages: #/history and #/flashcards ----------
  // Each shows its full list with its own search. listPage is the page shown, or null for Home.
  var listPage = null;

  // Redraws whichever list is on screen.
  function renderLists() {
    if (listPage === 'history') renderHistoryPage();
    else if (listPage === 'flashcards') renderFlashcardsPage();
    else renderHome();
  }

  function renderHistoryPage() {
    var all = Store.getSessions();
    var list = $('history-page-list');
    list.replaceChildren();
    pinnedFirst(all).filter(function (s) { return matchesSearch(s.topic); }).forEach(function (s) {
      list.appendChild(sessionRow(s));
    });
    $('history-page-empty').hidden = all.length > 0;
    $('history-page-none').hidden = !searchQuery || list.children.length > 0;
  }

  function renderFlashcardsPage() {
    var all = Store.getDecks();
    var list = $('flashcards-page-list');
    list.replaceChildren();
    var now = new Date();
    pinnedFirst(all).filter(function (d) { return matchesSearch(d.name); }).forEach(function (d) {
      list.appendChild(deckRow(d, now));
    });
    $('flashcards-page-empty').hidden = all.length > 0;
    $('flashcards-page-none').hidden = !searchQuery || list.children.length > 0;
  }

  // Typing on either page's search box filters that page's list.
  function onPageSearchInput(e) {
    searchQuery = e.target.value.trim().toLowerCase();
    cancelAnimationFrame(searchFrame);
    searchFrame = requestAnimationFrame(renderLists);
  }

  // ---------- Home search ----------

  // Rows whose name contains the typed text, ignoring case. An empty search shows everything.
  var searchQuery = '';
  var searchFrame = 0;

  function matchesSearch(name) {
    return !searchQuery || String(name).toLowerCase().indexOf(searchQuery) !== -1;
  }

  function setSearchOpen(open) {
    $('home-search').hidden = !open;
    document.querySelectorAll('.search-btn').forEach(function (b) { b.setAttribute('aria-expanded', String(open)); });
    if (!open && searchQuery) {
      searchQuery = '';
      $('search-input').value = '';
      renderHome();
    }
  }

  function openSearch() {
    setSearchOpen(true);
    $('search-input').focus();
  }

  // Typing redraws at most once per frame, however fast the keys come.
  function onSearchInput() {
    searchQuery = $('search-input').value.trim().toLowerCase();
    cancelAnimationFrame(searchFrame);
    searchFrame = requestAnimationFrame(renderHome);
  }

  // Stick-to-bottom: follow new messages only if the reader is already at the
  // bottom, so a reply never yanks them away from something they scrolled up to read.
  function nearBottom() {
    return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
  }

  // Page position of your latest message (Infinity if there is none).
  function lastUserTop() {
    var users = document.querySelectorAll('#session-log .msg.user');
    var last = users[users.length - 1];
    return last ? last.getBoundingClientRect().top + window.scrollY : Infinity;
  }

  // Height of the sticky top bar and session bar, plus a little room.
  function coveredHeight() {
    var head = document.querySelector('.session-head');
    return document.querySelector('.topbar').offsetHeight + (head ? head.offsetHeight : 0) + 12;
  }

  // Whether the view should follow the newest text: when asked to, when the reader is near the
  // bottom, or while a reply streams and the reader has not scrolled above their message.
  function shouldFollow(forceBottom, busy) {
    return !!(forceBottom || nearBottom() || (busy && window.scrollY >= lastUserTop() - coveredHeight() - 40));
  }

  function glideToReply(instant) {
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: reduce || instant ? 'auto' : 'smooth' });
  }


  function renderSession(id, forceBottom) {
    var sess = Store.getSession(id);
    if (!sess) {
      location.hash = '#/';
      return;
    }
    var t = turn(id);
    var busy = t.is('sending');
    // Follow the reply while it is in progress and you have not scrolled up above your message.
    var stick = shouldFollow(forceBottom, busy);
    var input = $('session-input');

    $('session-title').textContent = sess.topic;
    $('session-title').title = sess.topic;
    showPinState($('session-pin'), sess);

    var log = $('session-log');
    log.replaceChildren();
    sess.messages.forEach(function (m, i) {
      // No deleting while a reply is on its way, so the list does not shift under it.
      var onDelete = m.role === 'user' && !busy ? function () { deleteExchange(id, m.at, i); } : null;
      log.appendChild(messageNode(m.role, m.content, m.image, onDelete));
    });
    if (busy) {
      log.appendChild(messageNode('user', t.data.sending, t.data.sendingImage));
      // The reply shows as it streams in; the dots show until the first piece arrives.
      if (t.data.partial) {
        var streamed = messageNode('assistant', t.data.partial);
        streamed.classList.add('streaming'); // paintStream() updates this bubble in place
        log.appendChild(streamed);
      } else {
        log.appendChild(thinkingNode());
      }
    }

    var banner = $('session-error');
    banner.hidden = !t.is('error');
    banner.textContent = t.data.error;
    $('view-session').dataset.turn = t.state; // for CSS and for anyone reading the page state

    if (t.data.retry) {
      if (!input.value) {
        input.value = t.data.retry;
        autosize(input);
      }
      t.send('TAKE_RETRY');
    }

    renderMapPanel(sess, busy);
    showFlashcardsBusy();
    renderFlashStatus();
    $('session-send').disabled = busy;
    // The thumbs wait while a reply is coming in, and appear once the tutor has said something.
    $('session-suggest').hidden = !sess.messages.length && !busy;
    $('session-suggest').querySelectorAll('button').forEach(function (b) { b.disabled = busy; });
    // The thumbs rate the tutor's latest reply; they show that reply's saved vote.
    var lastReply = lastReplyIndex(sess);
    ['up', 'down'].forEach(function (v) {
      var b = $('vote-' + v);
      var chosen = lastReply >= 0 && sess.messages[lastReply].vote === v;
      var label = v === 'up' ? 'Good reply' : 'Bad reply';
      b.setAttribute('aria-pressed', String(chosen));
      b.title = chosen ? 'You rated this reply ' + (v === 'up' ? 'good' : 'bad') + ' (click to undo)' : label;
      b.setAttribute('aria-label', b.title);
      if (lastReply < 0) b.disabled = true;
    });

    // Follow the reply only while the reader is already near the bottom, and glide rather than jump.
    if (stick) glideToReply(false);
  }

  // Removes one of your messages and the tutor's reply right after it. The tutor no longer sees
  // them either, since every turn sends the saved messages. index is where it was drawn; at
  // (its timestamp) checks it is still the same message.
  function deleteExchange(id, at, index) {
    var sess = Store.getSession(id);
    var m = sess && sess.messages[index];
    if (!m || m.role !== 'user' || m.at !== at || turn(id).is('sending')) return;
    var count = sess.messages[index + 1] && sess.messages[index + 1].role === 'assistant' ? 2 : 1;
    var removed = sess.messages.splice(index, count);
    if (!Store.putSession(sess)) {
      turn(id).send('STORAGE_ERROR', { message: 'Could not delete: browser storage is full or blocked.' });
    } else {
      Analytics.track('message_delete');
      offerUndo('Message deleted', function () {
        // Put the pair back where it was (or at the end, if the chat has since got shorter).
        var s = Store.getSession(id);
        if (!s || turn(id).is('sending')) return false;
        var at = Math.min(index, s.messages.length);
        Array.prototype.splice.apply(s.messages, [at, 0].concat(removed));
        return Store.putSession(s);
      });
    }
    renderIfCurrent(id);
  }

  // ---------- Votes on the tutor's latest reply ----------
  // The vote is saved on that message, so it shows again when the chat is reopened. Clicking the
  // chosen thumb again removes the vote. Each choice is sent to analytics as message_vote
  // (vote: up, down or removed), which gives the up/down counts and ratio in Google Analytics.

  function lastReplyIndex(sess) {
    for (var i = sess.messages.length - 1; i >= 0; i--) {
      if (sess.messages[i].role === 'assistant') return i;
    }
    return -1;
  }

  function voteOnLastReply(id, vote) {
    var sess = Store.getSession(id);
    if (!sess || turn(id).is('sending')) return;
    var i = lastReplyIndex(sess);
    if (i < 0) return;
    var m = sess.messages[i];
    m.vote = m.vote === vote ? null : vote;
    if (!Store.putSession(sess)) return;
    var number = sess.messages.slice(0, i + 1).filter(function (x) { return x.role === 'assistant'; }).length;
    Analytics.track('message_vote', { vote: m.vote || 'removed', message_number: number });
    renderIfCurrent(id);
  }

  function renderIfCurrent(id, forceBottom) {
    if (sessionIdFromHash() === id) renderSession(id, forceBottom);
  }

  // While a reply streams, only its text changes: one repaint per animation frame, with the
  // Markdown swapped inside the existing bubble. The rest of the chat is not rebuilt.
  var streamId = null;
  var streamFrame = 0;

  function queueStreamPaint(id) {
    streamId = id;
    if (!streamFrame) streamFrame = requestAnimationFrame(paintStream);
  }

  function paintStream() {
    streamFrame = 0;
    var id = streamId;
    if (!id || sessionIdFromHash() !== id) return;
    var t = turn(id);
    if (!t.is('sending')) return; // the final reply is drawn by renderSession
    var bubble = $('session-log').querySelector('.msg.assistant.streaming');
    var old = bubble && bubble.querySelector('.md');
    if (!old) {
      renderIfCurrent(id);
      return;
    }
    var stick = shouldFollow(false, true);
    var next;
    try {
      next = Render.renderMarkdown(t.data.partial);
    } catch (err) {
      // A half-written reply should never stop the stream: show it as plain text instead.
      next = document.createElement('div');
      next.className = 'md';
      next.textContent = t.data.partial;
    }
    old.replaceWith(next);
    if (stick) glideToReply(true);
  }

  var lastViewHash = null; // the page last reported to analytics

  function route() {
    var id = sessionIdFromHash();
    var deck = deckRouteFromHash();

    if (id && !Store.getSession(id)) {
      location.hash = '#/'; // unknown id: fall back to home (fires hashchange again)
      return;
    }
    if (deck && !getDeck(deck.id)) {
      location.hash = '#/';
      return;
    }
    if (!deck || !deck.study) study = null; // leaving study: the next visit starts a fresh queue
    // The deck settings drawer belongs to one deck: leaving it, or going to another deck, closes it.
    var dkDrawer = $('deck-settings');
    if (dkDrawer.classList.contains('open') && (!deck || deck.study || dkDrawer.dataset.deckId !== deck.id)) {
      setDrawer('deck-settings', false);
    }

    var page = location.hash === '#/history' ? 'history' : location.hash === '#/flashcards' ? 'flashcards' : null;
    if (page !== listPage) {
      // Entering or leaving a list page: each search starts empty, so no filter carries over.
      listPage = page;
      searchQuery = '';
      ['search-input', 'history-page-search', 'flashcards-page-search'].forEach(function (k) { $(k).value = ''; });
    }
    $('main').classList.toggle('wide', !!page);

    var show = {
      'view-home': !id && !deck && !page,
      'view-session': !!id,
      'view-deck': !!deck && !deck.study,
      'view-study': !!deck && deck.study,
      'view-history': page === 'history',
      'view-flashcards': page === 'flashcards'
    };
    Object.keys(show).forEach(function (v) { $(v).hidden = !show[v]; });
    $('session-head').hidden = !id;
    // The app changes pages without reloading, so each page change is reported (the type only, no ids).
    // Re-renders of the same page (for example when KaTeX finishes loading) are not page views.
    var newPage = location.hash !== lastViewHash;
    if (newPage) {
      lastViewHash = location.hash;
      Analytics.track('virtual_page_view', { page_type: id ? 'chat' : deck ? (deck.study ? 'study' : 'deck') : page || 'home' });
    }

    if (id) renderSession(id, true); // opening a session: start at the latest message
    else if (deck && deck.study) renderStudy(deck.id);
    else if (deck) renderDeck(deck.id);
    else if (page) renderLists();
    else renderHome();
    // Opening a deck (for example right after its cards were made from a long chat) starts at the top.
    if (deck && newPage) window.scrollTo(0, 0);

    // Ready to type right away. Skipped on touch screens, where it would pop up the keyboard.
    if (!matchMedia('(hover: hover)').matches) return;
    if (deck && !deck.study) {
      // A deck with no cards yet is new: name it first.
      var d = getDeck(deck.id);
      if (d && !d.cards.length) { $('deck-name').focus(); $('deck-name').select(); }
    } else if (page) {
      $(page + '-page-search').focus({ preventScroll: true });
    } else if (!deck) {
      $(id ? 'session-input' : $('home-search').hidden ? 'home-input' : 'search-input').focus({ preventScroll: true });
    }
  }

  // ---------- Tutor turns ----------

  // Which tutor command a message is, if any (the skill's commands), as a stable analytics label.
  function tutorCommand(text) {
    var t = text.toLowerCase();
    if (/^resume from:/.test(t)) return 'resume_from';
    var m = /^(show progress|save state|harder|easier|just tell me)\.?$/.exec(t);
    return m ? m[1].replace(/ /g, '_') : 'none';
  }

  // Sends one user turn to the LLM with the skill as the system prompt.
  // The user message is saved only after a reply arrives. On failure, the
  // text goes back into the input box and the error shows in the chat.
  async function sendTurn(id, text, opts) {
    opts = opts || {};
    var clean = String(text || '').trim();
    var t = turn(id);
    if ((!clean && !opts.image) || t.is('sending') || !Store.getSession(id)) return;

    t.send('SEND', { text: clean, image: opts.image || '' });
    renderIfCurrent(id, true); // the user just sent: always show their message

    var sess = Store.getSession(id);
    var messageNumber = sess.messages.filter(function (m) { return m.role === 'user'; }).length + 1;
    var mapBefore = Render.latestMap(sess.messages);
    var sentAt = Date.now();
    markStep('chat');
    Analytics.track('message_send', { message_number: messageNumber, has_drawing: !!opts.image, command: tutorCommand(clean) });

    try {
      var system = await (skillReady || (skillReady = loadSkill())); // loads SKILL.md on first use
      if (!system) throw new Error('The tutoring skill did not load. Check that skill/SKILL.md sits next to index.html.');
      var history = sess.messages
        .map(function (m) { return { role: m.role, content: m.content, image: m.image }; })
        .concat({ role: 'user', content: clean, image: opts.image });

      var reply = await LLM.callLLM(history, withCustomPrompt(system), Store.getSettings(), function (text) {
        t.send('PARTIAL', text);
        queueStreamPaint(id);
      });
      var at = nowISO();
      sess = Store.getSession(id) || sess;
      sess.messages.push({ role: 'user', content: clean, image: opts.image, at: at }, { role: 'assistant', content: reply, at: at });
      sess.updatedAt = at;
      if (!Store.putSession(sess)) {
        throw new Error('The reply arrived, but browser storage is full or blocked, so this session was not saved.');
      }
      t.send('REPLY');
      Analytics.track('tutor_reply', { message_number: messageNumber, latency_ms: Date.now() - sentAt, llm_mode: LLM.lastMode() });
      // Learning progress: the tutor's skill map changed (its first appearance ends the diagnostic).
      var mapAfter = Render.latestMap(sess.messages);
      var before = mapBefore && mapBefore.percent !== null ? mapBefore.percent : null;
      var after = mapAfter && mapAfter.percent !== null ? mapAfter.percent : null;
      if (after !== null && after !== before) {
        Analytics.track('skill_progress', { progress_percent: after, previous_percent: before === null ? 0 : before, first_map: before === null });
      }
    } catch (err) {
      Analytics.track('llm_error', { feature: 'chat', error_type: Analytics.errorType(err) });
      // The text goes back to retry (a drawing is not kept).
      t.send('FAIL', { message: (err && err.message) || 'Something went wrong.', retry: opts.image ? '' : clean });
    } finally {
      renderIfCurrent(id);
    }
  }

  // The drawing waiting above the box, sent with the next Send.
  var pendingImage = '';

  function renderAttach() {
    document.querySelectorAll('.attach').forEach(function (box) {
      box.hidden = !pendingImage;
      box.querySelector('img').src = pendingImage;
    });
  }

  function takePendingImage() {
    var image = pendingImage;
    pendingImage = '';
    renderAttach();
    return image;
  }

  // ---------- Skill map panel ----------
  // Shows the latest skill map the tutor wrote in this chat, with its completion percentage.
  // Refresh sends "show progress", so the tutor's reply (and its new map) lands in the chat as usual.

  function renderMapPanel(sess, busy) {
    var map = Render.latestMap(sess.messages);
    var hasMap = !!map;
    $('map-panel-title').textContent = 'Skill map' + (map && map.percent !== null ? ' · ' + map.percent + '%' : '');
    $('map-panel-text').hidden = !hasMap;
    $('map-panel-text').textContent = hasMap ? map.text : '';
    $('map-panel-empty').hidden = hasMap;
    $('map-copy').disabled = !hasMap;
    $('map-refresh').disabled = busy;
    $('map-refresh').classList.toggle('spinning', busy);
  }

  function setMapOpen(open) {
    $('map-panel').hidden = !open;
    $('map-toggle').setAttribute('aria-expanded', String(open));
    $('map-toggle-label').textContent = open ? 'Hide map' : 'Show map';
  }

  // Phones: the panel is a dropdown, so a tap outside it or Escape closes it.
  var phoneMQ = matchMedia('(max-width: 759px)');

  // ---------- Home actions ----------

  function topicFromResume(text) {
    var m = /topic\W{0,3}\s*([^\n]{2,80})/i.exec(text);
    return m ? m[1].replace(/[*#`]/g, '').trim() : 'Resumed session';
  }

  function startSession(text, image) {
    var resume = /^resume from:/i.test(text);
    var t = nowISO();
    var sess = {
      id: Store.uid(),
      topic: resume ? topicFromResume(text) : (text.replace(/\s+/g, ' ').slice(0, 70) || 'Drawing'),
      createdAt: t,
      updatedAt: t,
      messages: [],
      savedState: null
    };
    if (!Store.putSession(sess)) {
      setStatus($('home-status'), 'Could not start a session: browser storage is full or blocked.', true);
      return;
    }
    Analytics.track('chat_start', { source: resume ? 'resume_state' : 'new_topic', has_drawing: !!image });
    $('home-input').value = '';
    autosize($('home-input'));
    location.hash = '#/s/' + sess.id; // route() renders the session
    sendTurn(sess.id, text, { image: image });
  }

  // ---------- Settings drawer ----------

  function readSettingsForm() {
    return {
      provider: $('set-provider').value,
      model: $('set-model').value.trim(),
      baseUrl: $('set-baseurl').value.trim(),
      apiKey: $('set-apikey').value.trim(),
      customPrompt: $('set-custom-prompt').value.trim()
    };
  }

  function fillSettingsForm() {
    var s = Store.getSettings();
    $('set-provider').value = s.provider;
    $('set-model').value = s.model;
    $('set-baseurl').value = s.baseUrl;
    $('set-apikey').value = s.apiKey;
    $('set-custom-prompt').value = s.customPrompt || '';
  }

  // The tutor's instructions plus the learner's custom addition from Settings, if any.
  function withCustomPrompt(system) {
    var extra = String(Store.getSettings().customPrompt || '').trim();
    if (!extra) return system;
    return system + '\n\n## Learner\'s custom instructions\n\nThe learner added these in Settings. Follow them as well as the instructions above:\n\n' + extra;
  }

  function persistSettings() {
    setStatus($('test-status'), '', false); // an old test result no longer applies
    var ok = Store.saveSettings(readSettingsForm());
    setStatus($('settings-saved'), ok ? 'Saved in this browser.' : 'Could not save: browser storage is blocked or full.', !ok);
  }

  function onProviderChange() {
    var cfg = LLM.PROVIDERS[$('set-provider').value];
    var baseEl = $('set-baseurl');
    var modelEl = $('set-model');
    var knownBases = Object.keys(LLM.PROVIDERS).map(function (k) { return LLM.PROVIDERS[k].baseUrl; });
    var knownModels = Object.keys(LLM.PROVIDERS).map(function (k) { return LLM.PROVIDERS[k].defaultModel; });
    // Swap in the new provider's defaults only when the fields still hold a default or are empty.
    if (!baseEl.value.trim() || knownBases.indexOf(baseEl.value.trim()) >= 0) baseEl.value = cfg.baseUrl;
    if (!modelEl.value.trim() || knownModels.indexOf(modelEl.value.trim()) >= 0) modelEl.value = cfg.defaultModel;
    persistSettings();
  }

  // ---------- Settings: flashcards ----------

  // The site's flashcard settings: the saved ones, or the defaults if none are saved or they no longer check out.
  // They are the defaults for new decks only. Each deck keeps its own copy (see deckSettings).
  function fcSettings() {
    try {
      return Flashcards.resolveSettings(Store.getFlashcardSettings());
    } catch (err) {
      return Flashcards.resolveSettings({});
    }
  }

  // The FSRS fields are in two forms with the same layout: the site drawer (ids start with "fc-")
  // and a deck's drawer (ids start with "dk-").
  function readFsrsForm(p) {
    return {
      desiredRetention: $(p + 'retention').value,
      learningSteps: $(p + 'learning').value,
      relearningSteps: $(p + 'relearning').value,
      maximumInterval: $(p + 'max-interval').value,
      fuzz: $(p + 'fuzz').checked,
      shortTerm: $(p + 'short-term').checked
    };
  }

  function fillFsrsForm(p, s) {
    $(p + 'retention').value = s.desiredRetention;
    $(p + 'learning').value = s.learningSteps;
    $(p + 'relearning').value = s.relearningSteps;
    $(p + 'max-interval').value = s.maximumInterval;
    $(p + 'fuzz').checked = s.fuzz;
    $(p + 'short-term').checked = s.shortTerm;
  }

  // Says plainly whether the site settings are the defaults, and enables Reset only when they are not.
  function showDefaultNote(s) {
    var defaults = Flashcards.DEFAULTS;
    var isDefault = Object.keys(defaults).every(function (k) { return s[k] === defaults[k]; });
    $('fc-default-note').textContent = isDefault
      ? 'These are the built-in defaults. They apply to new decks only.'
      : 'Custom defaults for new decks. Reset to built-in defaults to go back.';
    $('fc-reset').disabled = isDefault;
  }

  function fillFlashcardForm() {
    var s = fcSettings();
    fillFsrsForm('fc-', s);
    setStatus($('fc-status'), '', false);
    showDefaultNote(s);
  }

  // Runs on each change. Invalid values are refused with a message, and the last valid settings stay saved.
  function persistFlashcardSettings() {
    var status = $('fc-status');
    var s;
    try {
      s = Flashcards.resolveSettings(readFsrsForm('fc-'));
    } catch (err) {
      setStatus(status, err.message, true);
      return;
    }
    var ok = Store.saveFlashcardSettings(s);
    setStatus(status, ok ? 'Saved. New decks will use these settings; existing decks keep theirs.' : 'Could not save: browser storage is blocked or full.', !ok);
    showDefaultNote(s);
  }

  function resetFlashcardSettings() {
    Store.saveFlashcardSettings({});
    fillFlashcardForm();
    setStatus($('fc-status'), 'Reset to the built-in defaults.', false);
  }

  // ---------- Deck settings ----------

  // A deck's own FSRS settings. Each deck gets a copy of the site settings when it is made (or, for decks
  // saved before this existed, at startup: see adoptDeckSettings), so later site changes do not reach it.
  function deckSettings(deck) {
    try {
      return Flashcards.resolveSettings(deck && deck.fsrsSettings ? deck.fsrsSettings : fcSettings());
    } catch (err) {
      return fcSettings();
    }
  }

  // Gives every saved deck that has no settings the site settings in effect now. Run once at startup,
  // before any site setting can change, so existing decks keep the settings they were studied with.
  function adoptDeckSettings() {
    var s = fcSettings();
    Store.getDecks().forEach(function (d) {
      if (!d.fsrsSettings) {
        d.fsrsSettings = s;
        Store.putDeck(d);
      }
    });
  }

  function fillDeckForm(deck) {
    fillFsrsForm('dk-', deckSettings(deck));
    $('deck-settings').dataset.deckId = deck.id;
    setStatus($('dk-status'), '', false);
  }

  // Runs on each change. Saves through saveDeck, so an untitled draft stays a draft.
  function persistDeckSettings() {
    var deck = getDeck(currentDeckId());
    if (!deck) return;
    var status = $('dk-status');
    var s;
    try {
      s = Flashcards.resolveSettings(readFsrsForm('dk-'));
    } catch (err) {
      setStatus(status, err.message, true);
      return;
    }
    deck.fsrsSettings = s;
    var ok = saveDeck(deck);
    setStatus(status, ok ? 'Saved. Only this deck uses these settings.' : 'Could not save: browser storage is blocked or full.', !ok);
  }

  function resetDeckSettings() {
    var deck = getDeck(currentDeckId());
    if (!deck) return;
    deck.fsrsSettings = fcSettings();
    if (!saveDeck(deck)) {
      setStatus($('dk-status'), 'Could not save: browser storage is blocked or full.', true);
      return;
    }
    fillDeckForm(deck);
    setStatus($('dk-status'), 'This deck now uses the site settings.', false);
  }

  // ---------- Settings: export ----------

  function exportSpreadsheet() {
    var btn = $('export-btn');
    var status = $('export-status');
    btn.disabled = true;
    setStatus(status, 'Preparing the spreadsheet…', false);
    Export.download(Store.getSessions(), Store.getDecks(), fcSettings())
      .then(function () {
        Analytics.track('data_export');
        setStatus(status, 'Downloaded.', false);
      })
      .catch(function (err) {
        setStatus(status, (err && err.message) || 'Export failed.', true);
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  // Anki packages: every deck in one zip (Settings), or one deck (its page).
  function exportApkgZip() {
    var btn = $('apkg-export-btn');
    var status = $('apkg-export-status');
    var decks = Store.getDecks();
    if (!decks.length) {
      setStatus(status, 'There are no decks to export yet.', true);
      return;
    }
    btn.disabled = true;
    setStatus(status, 'Preparing ' + decks.length + (decks.length === 1 ? ' deck' : ' decks') + '…', false);
    Apkg.exportAll(decks)
      .then(function (count) {
        Analytics.track('data_export', { format: 'apkg', decks: count });
        setStatus(status, 'Downloaded ' + count + (count === 1 ? ' deck' : ' decks') + '.', false);
      })
      .catch(function (err) {
        setStatus(status, (err && err.message) || 'Export failed.', true);
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  function exportDeckApkg() {
    var id = currentDeckId();
    var deck = id && getDeck(id);
    if (!deck) return;
    var btn = $('deck-apkg');
    if (!deck.cards.length) {
      setStatus($('deck-status'), 'This deck has no cards to export yet.', true);
      return;
    }
    btn.disabled = true;
    setStatus($('deck-status'), 'Preparing the Anki package…', false);
    Apkg.exportDeck(deck)
      .then(function (name) {
        Analytics.track('data_export', { format: 'apkg', decks: 1 });
        setStatus($('deck-status'), 'Downloaded ' + name + '.', false);
      })
      .catch(function (err) {
        setStatus($('deck-status'), (err && err.message) || 'Export failed.', true);
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  // ---------- Product tour and checklist ----------
  // The guided tour (js/tour.js, on driver.js) starts from the header button and on the first visit.
  // The checklist (js/onboarding.js) ticks its items as the user does them; markStep records each one.
  function openTour() {
    if (global.Onboarding) global.Onboarding.reveal(); // the checklist comes back when the tour is opened
    if (global.Tour && global.Tour.open({ onDone: function () { markStep('toured'); } })) {
      Analytics.track('tour_open');
    }
  }

  function markStep(name) {
    if (global.Onboarding) global.Onboarding.mark(name);
  }

  // ---------- Settings: formatting instructions ----------
  // A prompt for any AI chat: it turns the user's material into a CSV that Import reads (see readFile in
  // export.js). Keep the column names here in step with that code.
  var FORMAT_PROMPT = [
    'Turn the material I give you into a CSV file that the Socratic Tutor app can import as flashcards.',
    '',
    'Format:',
    '- The first row is exactly this header: Deck,Front,Back',
    '- Every other row is one flashcard.',
    '  - Deck: the deck name. Rows with the same Deck name go into the same deck. Use one short, clear name per topic.',
    '  - Front: the question or prompt. One idea per card; make it answerable on its own, without the other cards.',
    '  - Back: the answer. Keep it short, usually one or two sentences.',
    '- Card text may use Markdown (**bold**, `code`, lists) and LaTeX math between $...$ (inline) or $$...$$ (display).',
    '- Standard CSV quoting: wrap a field in double quotes if it contains a comma, a double quote or a line break, and write a double quote inside a field as two double quotes ("").',
    '- No blank rows, no extra columns, no row numbers.',
    '',
    'Optional, only if I give you existing review history for a card: add these columns after Back, in this order:',
    'State,Reviews,Lapses,Due,Last review,Stability (days),Difficulty',
    'State is one of New, Learning, Review or Relearning; Due and Last review are ISO dates (for example 2026-01-31T09:00:00Z). Leave them out for new cards.',
    '',
    'If I instead give you chat transcripts to import as conversations, make a separate CSV whose header is exactly:',
    'Conversation,Topic,Started,Message #,Role,Message,Time',
    'Conversation is a number shared by every message of one chat; Topic is the chat\'s title; Role is user or assistant; Message # is the order within the chat; Started and Time are ISO dates or empty.',
    '',
    'Reply with only the CSV in a single code block, so I can save it as a .csv file and import it in Settings > Import/Export.',
    '',
    'Here is the material:'
  ].join('\n');

  // On success the button's clipboard icon turns into a tick for a moment; only problems get a message.
  var formatCopiedTimer = 0;
  function copyFormatPrompt() {
    var status = $('format-status');
    var btn = $('format-copy');
    if (!navigator.clipboard) return setStatus(status, 'Clipboard is unavailable here.', true);
    navigator.clipboard.writeText(FORMAT_PROMPT).then(function () {
      setStatus(status, '', false);
      btn.classList.add('copied');
      clearTimeout(formatCopiedTimer);
      formatCopiedTimer = setTimeout(function () { btn.classList.remove('copied'); }, 1500);
    }, function () {
      setStatus(status, 'The browser blocked clipboard access.', true);
    });
  }

  // ---------- Settings: import ----------
  // Adds the chats and decks from a spreadsheet laid out like the export. Nothing already here is
  // deleted or changed. A chat or deck that exactly matches one already here (same name and the same
  // messages, or the same cards) is skipped, so importing the same file twice adds nothing.

  function chatKey(topic, messages) {
    return JSON.stringify([topic, messages.map(function (m) {
      return [m.role, m.content || (m.image ? '[drawing]' : '')]; // drawings export as "[drawing]"
    })]);
  }

  function deckKey(name, cards) {
    return JSON.stringify([name, cards.map(function (c) { return [c.front, c.back]; })]);
  }

  // A stored FSRS card from the exported review columns; a card with no state starts as new.
  function importedFsrs(review, now) {
    var card = Flashcards.newCard(now);
    if (!review || review.state === 0) return card;
    card.state = review.state;
    card.reps = review.reps;
    card.lapses = review.lapses;
    card.stability = review.stability;
    card.difficulty = review.difficulty;
    if (review.due) card.due = review.due;
    if (review.last_review) {
      card.last_review = review.last_review;
      card.scheduled_days = Math.max(0, Math.round((new Date(card.due) - new Date(review.last_review)) / 86400000));
    }
    return card;
  }

  function importSpreadsheet(file) {
    var status = $('import-status');
    var btn = $('import-btn');
    btn.disabled = true;
    setStatus(status, 'Reading the spreadsheet…', false);
    Export.readFile(file)
      .then(function (data) {
        var now = new Date();
        var nowIso = now.toISOString();
        var haveChats = {};
        Store.getSessions().forEach(function (s) { haveChats[chatKey(s.topic, s.messages)] = true; });
        var haveDecks = {};
        Store.getDecks().forEach(function (d) { haveDecks[deckKey(d.name, d.cards)] = true; });
        var n = { chats: 0, decks: 0, skipped: 0, failed: 0 };

        data.chats.forEach(function (c) {
          var key = chatKey(c.topic, c.messages);
          if (haveChats[key]) { n.skipped++; return; }
          haveChats[key] = true;
          var last = c.messages[c.messages.length - 1];
          var ok = Store.putSession({
            id: Store.uid(),
            topic: c.topic,
            createdAt: c.createdAt,
            updatedAt: (last && last.at) || c.createdAt,
            messages: c.messages,
            savedState: null
          });
          if (ok) n.chats++; else n.failed++;
        });

        data.decks.forEach(function (d) {
          var cards = d.cards
            .map(function (c) { return { front: Flashcards.cleanText(c.front), back: Flashcards.cleanText(c.back), review: c.review }; })
            .filter(function (c) { return c.front && c.back; });
          if (!cards.length) return;
          var key = deckKey(d.name, cards);
          if (haveDecks[key]) { n.skipped++; return; }
          haveDecks[key] = true;
          var ok = Store.putDeck({
            id: Store.uid(),
            name: d.name,
            createdAt: nowIso,
            updatedAt: nowIso,
            fsrsSettings: fcSettings(),
            cards: cards.map(function (c) {
              return { id: Store.uid(), front: c.front, back: c.back, createdAt: nowIso, fsrs: importedFsrs(c.review, now) };
            })
          });
          if (ok) n.decks++; else n.failed++;
        });

        Analytics.track('data_import');
        var parts = [];
        if (n.chats) parts.push(plural(n.chats, 'chat'));
        if (n.decks) parts.push(plural(n.decks, 'deck'));
        var msg = parts.length ? 'Added ' + parts.join(' and ') + '.' : 'Nothing new to add.';
        if (n.skipped) msg += ' Skipped ' + n.skipped + ' already here.';
        if (n.failed) msg += ' ' + n.failed + ' could not be saved: browser storage is full or blocked.';
        setStatus(status, msg, n.failed > 0);
        route(); // show the new items if Home is open
      })
      .catch(function (err) {
        setStatus(status, (err && err.message) || 'Import failed.', true);
      })
      .finally(function () {
        btn.disabled = false;
        $('import-file').value = ''; // choosing the same file again still fires change
      });
  }

  // Right-hand sidebars (Settings, Deck settings, About). One is open at a time.
  var DRAWER_OPENERS = { settings: 'settings-open', 'deck-settings': 'deck-settings-open', about: 'about-open' };

  function setDrawer(id, open) {
    var drawer = $(id);
    drawer.classList.toggle('open', open);
    drawer.toggleAttribute('inert', !open);
    drawer.setAttribute('aria-hidden', String(!open));
    $(DRAWER_OPENERS[id]).setAttribute('aria-expanded', String(open));
  }

  function openDrawer(id) {
    Object.keys(DRAWER_OPENERS).forEach(function (k) { if (k !== id) setDrawer(k, false); });
    if (id === 'settings') {
      fillSettingsForm();
      fillFlashcardForm();
    }
    if (id === 'deck-settings') {
      var deck = getDeck(currentDeckId());
      if (!deck) return;
      fillDeckForm(deck);
    }
    setDrawer(id, true);
    $(id).querySelector('[data-close]').focus();
  }

  function closeDrawer(id) {
    if (!$(id).classList.contains('open')) return;
    $(DRAWER_OPENERS[id]).focus();
    setDrawer(id, false);
  }

  function toggleDrawer(id) {
    if ($(id).classList.contains('open')) closeDrawer(id);
    else openDrawer(id);
  }

  async function testConnection() {
    var btn = $('test-conn');
    var status = $('test-status');
    btn.disabled = true;
    setStatus(status, 'Testing…', false);
    try {
      var reply = await LLM.testConnection(readSettingsForm());
      Analytics.track('connection_test', { result: 'success', llm_provider: readSettingsForm().provider });
      setStatus(status, 'Connected. The model replied: ' + reply.trim().slice(0, 40), false);
    } catch (err) {
      Analytics.track('connection_test', { result: 'error', llm_provider: readSettingsForm().provider, error_type: Analytics.errorType(err) });
      setStatus(status, err.message || 'Connection failed.', true);
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Startup ----------

  // Put before the skill so the tutor knows where it is running and who made the app.
  var ABOUT_APP = '## About this app\n\n' +
    'You are running inside Socratic Tutor, a browser app built by Azaria Kelman (azariak.com). ' +
    'It uses the open-source socratic-tutor skill by Jane Street (MIT license), below, as your instructions. ' +
    'If the learner asks what you are or who made this, mention Azaria briefly, written as the Markdown link ' +
    '[Azaria Kelman](https://azariak.com), then return to the lesson.\n\n' +
    'In this app the learner can send drawings from a whiteboard, open their skill map with the Show map button, ' +
    'and turn the chat into flashcards with Create flashcards. Mention these only when they would help.\n\n';

  async function loadSkill() {
    // Prefer the real file. Browsers block fetch() on file://, so fall back to
    // the copy in skill/skill-text.js, which holds the same text.
    var text = '';
    try {
      var res = await fetch('skill/SKILL.md', { cache: 'no-cache' });
      if (res.ok) text = await res.text();
    } catch (err) {
      // file:// or offline: use the fallback below
    }
    if (!text.trim()) text = typeof global.SOCRATIC_SKILL_TEXT === 'string' ? global.SOCRATIC_SKILL_TEXT : '';
    return text.trim() ? ABOUT_APP + text : '';
  }

  // The About panel's feedback address: copy it to the clipboard.
  function copyFeedbackEmail() {
    var status = $('copy-status');
    var email = $('feedback-email').textContent.trim();
    if (!navigator.clipboard) {
      setStatus(status, 'Clipboard is unavailable here. The address is ' + email + '.', true);
      return;
    }
    navigator.clipboard.writeText(email).then(function () {
      setStatus(status, 'Copied. Please reach out :)', false);
    }, function () {
      setStatus(status, 'The browser blocked clipboard access. Copy the address by hand.', true);
    });
  }

  function init() {
    Examples.seed(); // when there are no chats or decks: an example chat and deck
    adoptDeckSettings(); // decks saved before per-deck settings get the site settings they were using
    window.addEventListener('resize', fitHomeLists);
    checkReminders(); // review reminders: check now, then every 30 seconds while the app is open
    setInterval(checkReminders, REMINDER_CHECK_MS);
    // A magnifier (beside Past topics on phones, beside New deck otherwise) opens search; clicked
    // again, it closes and clears it. While it is open, pressing it must not blur the box first
    // (that would close it, and the click would then reopen it).
    document.querySelectorAll('.search-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if ($('home-search').hidden) openSearch();
        else setSearchOpen(false);
      });
      btn.addEventListener('mousedown', function (e) {
        if (!$('home-search').hidden) e.preventDefault();
      });
    });
    $('search-input').addEventListener('input', onSearchInput);
    // Leaving an empty search box closes it.
    $('search-input').addEventListener('blur', function () {
      if (!$('search-input').value.trim()) setSearchOpen(false);
    });
    $('search-input').addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); setSearchOpen(false); }
    });
    var phone = window.matchMedia('(max-width: 480px)');
    fitPlaceholders(phone.matches);
    phone.addEventListener('change', function (e) { fitPlaceholders(e.matches); });
    // On the hosted site, say that no key is needed and when your own key is used.
    LLM.hostedConfig().then(function (c) {
      if (!c) return;
      $('hosted-note').textContent = 'This site provides a model (' + c.model + '), so you do not need a key. ' +
        'A key you add here is used only if the site\'s model fails.';
      $('hosted-note').hidden = false;
    });
    bindComposer($('home-form'), $('home-input'));
    bindComposer($('session-form'), $('session-input'));

    $('home-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var text = $('home-input').value.trim();
      if (text || pendingImage) startSession(text, takePendingImage());
    });

    $('session-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var id = sessionIdFromHash();
      var input = $('session-input');
      var text = input.value;
      if (!id || (!text.trim() && !pendingImage) || turn(id).is('sending')) return;
      input.value = '';
      autosize(input);
      sendTurn(id, text, { image: takePendingImage() });
    });

    // Thumbs above the chat box: rate the tutor's latest reply.
    $('session-suggest').addEventListener('click', function (e) {
      var id = sessionIdFromHash();
      var voteBtn = e.target.closest('button[data-vote]');
      if (voteBtn && id) voteOnLastReply(id, voteBtn.dataset.vote);
    });
    $('map-toggle').addEventListener('click', function () {
      var open = $('map-panel').hidden;
      setMapOpen(open);
      var id = sessionIdFromHash();
      if (open && id) renderIfCurrent(id); // fresh numbers from the latest map
    });
    // Copy: the map as plain text, for pasting elsewhere. A tick shows for a moment when it worked.
    var copiedTimer = 0;
    $('map-copy').addEventListener('click', function () {
      var btn = $('map-copy');
      var text = $('map-panel-text').textContent;
      if (!text || !navigator.clipboard) return;
      navigator.clipboard.writeText(text).then(function () {
        btn.classList.add('copied');
        btn.title = 'Copied';
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(function () {
          btn.classList.remove('copied');
          btn.title = 'Copy the skill map';
        }, 1500);
      }, function () { /* clipboard blocked: nothing to show */ });
    });
    $('map-refresh').addEventListener('click', function () {
      var id = sessionIdFromHash();
      if (!id) return;
      Analytics.track('map_refresh');
      sendTurn(id, 'show progress');
    });
    document.addEventListener('pointerdown', function (e) {
      if (!phoneMQ.matches || $('map-panel').hidden) return;
      if (!$('map-panel').contains(e.target) && !$('map-toggle').contains(e.target)) setMapOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && phoneMQ.matches && !$('map-panel').hidden) {
        setMapOpen(false);
        $('map-toggle').focus();
      }
    });

    // Draw: the board modal. "Add to chat" puts the drawing above the box; Send sends it with any text.
    document.querySelectorAll('.draw-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var status = $('board-status');
        setStatus(status, '', false);
        Board.open($('board'), $('board-canvas')).catch(function (err) {
          setStatus(status, (err && err.message) || 'The whiteboard did not load.', true);
        });
      });
    });
    $('board-cancel').addEventListener('click', function () { $('board').close(); });
    // A click that starts and ends on the dimmed backdrop closes the board. A resize drag that ends
    // outside the box does not, because it started on the board's corner.
    var board = $('board');
    function outsideBoard(e) {
      var r = board.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    }
    var pressedOutside = false;
    board.addEventListener('pointerdown', function (e) { pressedOutside = outsideBoard(e); });
    board.addEventListener('click', function (e) {
      if (pressedOutside && outsideBoard(e)) board.close();
    });
    $('board-add').addEventListener('click', function () {
      var status = $('board-status');
      Board.toDataURL().then(function (image) {
        if (!image) return setStatus(status, 'Draw something first.', true);
        pendingImage = image;
        Board.clear();
        $('board').close();
        renderAttach();
        (sessionIdFromHash() ? $('session-input') : $('home-input')).focus();
      }, function () {
        setStatus(status, 'Could not export the drawing. Try again.', true);
      });
    });
    document.querySelectorAll('.attach button').forEach(function (btn) {
      btn.addEventListener('click', function () { pendingImage = ''; renderAttach(); });
    });
    $('session-flashcards').addEventListener('click', onSessionFlashcardsClick);
    // Pin buttons on the chat and deck pages: the same pin as on Home.
    $('session-pin').addEventListener('click', function () {
      var sess = Store.getSession(sessionIdFromHash());
      if (!sess) return;
      togglePin(sess, Store.putSession, $('session-flash-status'));
      showPinState($('session-pin'), sess);
    });
    $('deck-pin').addEventListener('click', function () {
      var deck = getDeck(currentDeckId());
      if (!deck) return;
      togglePin(deck, saveDeck, $('deck-status'));
      showPinState($('deck-pin'), deck);
    });

    $('reminder-toggle').addEventListener('click', function () {
      var deck = getDeck(currentDeckId());
      if (deck) setReminderPanel($('reminder-panel').hidden, deck);
    });
    $('reminder-every').addEventListener('change', showReminderFields);
    $('reminder-save').addEventListener('click', function () {
      var id = currentDeckId();
      if (id) saveReminder(id);
    });

    $('new-deck').addEventListener('click', newDeck);
    $('new-deck-page').addEventListener('click', newDeck);
    $('history-page-search').addEventListener('input', onPageSearchInput);
    $('flashcards-page-search').addEventListener('input', onPageSearchInput);
    $('deck-name').addEventListener('change', function (e) {
      var id = currentDeckId();
      if (id) renameDeck(id, e.target.value);
    });
    $('deck-delete').addEventListener('click', function () {
      var id = currentDeckId();
      if (id) onDeleteDeck(id);
    });
    $('amend-toggle').addEventListener('click', function () {
      var panel = $('amend-panel');
      panel.hidden = !panel.hidden;
      this.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) $('amend-instructions').focus();
    });
    $('amend-send').addEventListener('click', function () {
      var id = currentDeckId();
      if (id) askAI(id);
    });
    $('amend-apply').addEventListener('click', applyAmend);
    $('amend-all').addEventListener('change', function (e) {
      if (!amend) return;
      amend.picked = amend.ops.map(function () { return e.target.checked; });
      renderAmend(amend.deckId);
    });
    $('amend-discard').addEventListener('click', function () {
      var id = currentDeckId();
      if (id) discardAmend(id);
    });
    $('card-form').addEventListener('submit', onAddCard);
    $('card-list').addEventListener('click', onCardListClick);
    $('study-show').addEventListener('click', revealAnswer);
    $('study-grades').addEventListener('click', function (e) {
      var b = e.target.closest('[data-rating]');
      if (b) gradeCard(b.dataset.rating);
    });
    document.addEventListener('keydown', onStudyKey);

    Object.keys(DRAWER_OPENERS).forEach(function (id) {
      $(DRAWER_OPENERS[id]).addEventListener('click', function () { toggleDrawer(id); });
      $(id).querySelector('[data-close]').addEventListener('click', function () { closeDrawer(id); });
    });

    $('history-more').addEventListener('click', function () {
      showAllHistory = !showAllHistory;
      renderHome();
    });
    $('decks-more').addEventListener('click', function () {
      showAllDecks = !showAllDecks;
      renderDecks();
    });

    $('theme-toggle').addEventListener('click', function () {
      var root = document.documentElement;
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('socratic-tutor.theme', next); } catch (e) {}
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') Object.keys(DRAWER_OPENERS).forEach(closeDrawer);
    });
    // A click outside an open sidebar closes it. Its opener button is left alone, since that button toggles it.
    // Uses setDrawer, not closeDrawer, so the click does not move focus to the opener button.
    document.addEventListener('pointerdown', function (e) {
      Object.keys(DRAWER_OPENERS).forEach(function (id) {
        if (!$(id).classList.contains('open')) return;
        if ($(id).contains(e.target) || $(DRAWER_OPENERS[id]).contains(e.target)) return;
        setDrawer(id, false);
      });
    });

    $('fc-settings-form').addEventListener('submit', function (e) { e.preventDefault(); });
    $('fc-settings-form').addEventListener('change', persistFlashcardSettings);
    $('fc-reset').addEventListener('click', resetFlashcardSettings);
    $('dk-settings-form').addEventListener('submit', function (e) { e.preventDefault(); });
    $('dk-settings-form').addEventListener('change', persistDeckSettings);
    $('dk-reset').addEventListener('click', resetDeckSettings);
    $('tour-open').addEventListener('click', openTour);
    $('export-btn').addEventListener('click', exportSpreadsheet);
    $('apkg-export-btn').addEventListener('click', exportApkgZip);
    $('deck-apkg').addEventListener('click', exportDeckApkg);
    $('import-btn').addEventListener('click', function () { $('import-file').click(); });
    $('format-copy').addEventListener('click', copyFormatPrompt);
    $('import-file').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (file) importSpreadsheet(file);
    });

    $('set-provider').addEventListener('change', onProviderChange);
    $('settings-form').addEventListener('input', persistSettings);
    $('set-show-key').addEventListener('change', function (e) {
      $('set-apikey').type = e.target.checked ? 'text' : 'password';
    });
    $('test-conn').addEventListener('click', testConnection);
    $('copy-email').addEventListener('click', copyFeedbackEmail);

    $('confirm-cancel').addEventListener('click', function () {
      pendingConfirm = null;
      $('confirm-pop').hidePopover();
    });
    $('confirm-ok').addEventListener('click', function () {
      var run = pendingConfirm;
      pendingConfirm = null;
      $('confirm-pop').hidePopover();
      if (run) run();
    });
    // However it closes (Cancel, Escape, a click outside), a closed bubble must not delete later.
    $('confirm-pop').addEventListener('toggle', function (e) {
      if (e.newState === 'closed') pendingConfirm = null;
    });

    // SKILL.md loads on the first message sent (see sendMessage), not at page load.
    // KaTeX loads with defer, so the first draw may show raw TeX. Redraw the current page once it arrives.
    var katexScript = document.querySelector('script[src*="katex"]');
    if (katexScript) katexScript.addEventListener('load', route);
    window.addEventListener('hashchange', route);
    route();
    if (global.Onboarding) global.Onboarding.init();
    autoOpenTour();
  }

  // On the first visit on this device, start the tour. The flag is set by Tour.open; if storage is
  // blocked, the tour is not forced on every visit.
  function autoOpenTour() {
    var KEY = 'socratic-tutor.tour-seen';
    try {
      if (localStorage.getItem(KEY)) return;
    } catch (e) {
      return;
    }
    openTour();
  }

  init();
})(window);
