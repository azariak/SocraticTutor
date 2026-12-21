/* app.js: hash routing between home and session, rendering, events, settings drawer. */
(function (global) {
  'use strict';

  var Store = global.Store;
  var LLM = global.LLM;
  var Render = global.Render;

  var pending = {}; // sessionId -> user text waiting for a reply
  var errors = {};  // sessionId -> { message, draft }
  var skillText = '';
  var showAllHistory = false;
  var HISTORY_PREVIEW = 3;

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

  function setStatus(el, message, isError) {
    el.className = 'status' + (isError ? ' err' : '');
    el.textContent = message;
  }

  // ---------- Rendering ----------

  function messageNode(role, content) {
    var wrap = document.createElement('div');
    if (role === 'user') {
      wrap.className = 'msg user';
      wrap.textContent = content;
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

  function sessionIdFromHash() {
    var m = /^#\/s\/([\w-]{1,80})$/.exec(location.hash || '');
    return m ? m[1] : null;
  }

  function renderHome() {
    var list = $('history-list');
    list.replaceChildren();
    var sessions = Store.getSessions().filter(function (s) { return s.messages.length > 0; });
    $('history-empty').hidden = sessions.length > 0;

    // Only the latest few, with a toggle once there are more.
    var more = $('history-more');
    more.hidden = sessions.length <= HISTORY_PREVIEW;
    more.textContent = showAllHistory ? 'Show fewer' : 'Show all ' + sessions.length;
    if (!showAllHistory) sessions = sessions.slice(0, HISTORY_PREVIEW);

    sessions.forEach(function (s) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.className = 'history-item';
      a.href = '#/s/' + s.id;

      var topic = document.createElement('div');
      topic.className = 'h-topic';
      topic.textContent = s.topic;

      var map = Render.latestMap(s.messages);
      var progress = 'not mapped yet';
      if (map) progress = map.percent !== null ? 'progress ' + map.percent + '%' : 'map shown';

      var meta = document.createElement('div');
      meta.className = 'h-meta';
      meta.textContent = 'Last studied ' + fmtDate(s.updatedAt) + ' · ' + progress;

      a.appendChild(topic);
      a.appendChild(meta);
      li.appendChild(a);
      list.appendChild(li);
    });
  }

  // Stick-to-bottom: follow new messages only if the reader is already at the
  // bottom, so a reply never yanks them away from something they scrolled up to read.
  function nearBottom() {
    return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
  }

  function renderSession(id, forceBottom) {
    var sess = Store.getSession(id);
    if (!sess) {
      location.hash = '#/';
      return;
    }
    var stick = forceBottom || nearBottom();
    var busy = !!pending[id];
    var err = errors[id] || null;
    var input = $('session-input');

    $('session-title').textContent = sess.topic;

    var log = $('session-log');
    log.replaceChildren();
    sess.messages.forEach(function (m) {
      log.appendChild(messageNode(m.role, m.content));
    });
    if (busy) {
      log.appendChild(messageNode('user', pending[id]));
      log.appendChild(thinkingNode());
    }

    var banner = $('session-error');
    banner.hidden = !err;
    banner.textContent = err ? err.message : '';
    if (err && err.draft && !input.value) {
      input.value = err.draft;
      autosize(input);
      err.draft = null; // restore the draft once
    }

    var map = Render.latestMap(sess.messages);
    $('skill-map').hidden = !map;
    if (map) {
      $('skill-map-text').textContent = map.text;
      $('skill-map-summary').textContent = 'Skill map' + (map.percent !== null ? ' · ' + map.percent + '%' : '');
    }

    $('save-state').disabled = busy;
    $('session-send').disabled = busy;
    $('copy-state').disabled = !sess.savedState;
    if (sess.savedState) {
      setStatus($('state-status'), 'State saved ' + fmtDate(sess.savedState.at) + ' at ' + fmtTime(sess.savedState.at) + '.', false);
    } else {
      setStatus($('state-status'), '', false);
    }

    if (stick) window.scrollTo(0, document.documentElement.scrollHeight);
  }

  function renderIfCurrent(id, forceBottom) {
    if (sessionIdFromHash() === id) renderSession(id, forceBottom);
  }

  function route() {
    var id = sessionIdFromHash();
    var home = $('view-home');
    var session = $('view-session');

    if (id && !Store.getSession(id)) {
      location.hash = '#/'; // unknown id: fall back to home (fires hashchange again)
      return;
    }
    home.hidden = !!id;
    session.hidden = !id;
    $('session-head').hidden = !id;
    if (id) renderSession(id, true); // opening a session: start at the latest message
    else renderHome();
  }

  // ---------- Tutor turns ----------

  // Sends one user turn to the LLM with the skill as the system prompt.
  // The user message is saved only after a reply arrives. On failure, the
  // draft goes back into the composer and the error shows in the chat.
  async function sendTurn(id, text, opts) {
    opts = opts || {};
    var clean = String(text || '').trim();
    if (!clean || pending[id]) return;
    var sess = Store.getSession(id);
    if (!sess) return;

    if (!skillText) {
      errors[id] = {
        message: 'The tutoring skill did not load. Check that skill/SKILL.md sits next to index.html.',
        draft: opts.saveState ? null : text
      };
      renderIfCurrent(id);
      return;
    }

    pending[id] = clean;
    delete errors[id];
    renderIfCurrent(id, true); // the user just sent: always show their message

    var history = sess.messages.map(function (m) {
      return { role: m.role, content: m.content };
    });
    history.push({ role: 'user', content: clean });

    try {
      var reply = await LLM.callLLM(history, skillText, Store.getSettings());
      var fresh = Store.getSession(id) || sess;
      var t = nowISO();
      fresh.messages.push({ role: 'user', content: clean, at: t }, { role: 'assistant', content: reply, at: t });
      if (opts.saveState) fresh.savedState = { text: reply, at: t };
      fresh.updatedAt = t;
      if (!Store.putSession(fresh)) {
        errors[id] = {
          message: 'The reply arrived, but browser storage is full or blocked, so this session was not saved.',
          draft: null
        };
      }
    } catch (err) {
      errors[id] = {
        message: err && err.message ? err.message : 'Something went wrong.',
        draft: opts.saveState ? null : clean
      };
    } finally {
      delete pending[id];
      renderIfCurrent(id);
    }
  }

  function copyState() {
    var id = sessionIdFromHash();
    var sess = id ? Store.getSession(id) : null;
    if (!sess || !sess.savedState) return;
    var status = $('state-status');
    if (!navigator.clipboard) return setStatus(status, 'Clipboard is unavailable here. Copy the state from the chat by hand.', true);
    navigator.clipboard.writeText(sess.savedState.text).then(function () {
      setStatus(status, 'Copied. Paste it after "resume from:" when you start a new session.', false);
    }, function () {
      setStatus(status, 'The browser blocked clipboard access.', true);
    });
  }

  // ---------- Home actions ----------

  function topicFromResume(text) {
    var m = /topic\W{0,3}\s*([^\n]{2,80})/i.exec(text);
    return m ? m[1].replace(/[*#`]/g, '').trim() : 'Resumed session';
  }

  function startSession(text) {
    var resume = /^resume from:/i.test(text);
    var t = nowISO();
    var sess = {
      id: Store.uid(),
      topic: resume ? topicFromResume(text) : text.replace(/\s+/g, ' ').slice(0, 70),
      createdAt: t,
      updatedAt: t,
      messages: [],
      savedState: null
    };
    if (!Store.putSession(sess)) {
      setStatus($('home-status'), 'Could not start a session: browser storage is full or blocked.', true);
      return;
    }
    $('home-input').value = '';
    autosize($('home-input'));
    location.hash = '#/s/' + sess.id; // route() renders the session
    sendTurn(sess.id, text);
  }

  // ---------- Settings drawer ----------

  function readSettingsForm() {
    return {
      provider: $('set-provider').value,
      model: $('set-model').value.trim(),
      baseUrl: $('set-baseurl').value.trim(),
      apiKey: $('set-apikey').value.trim()
    };
  }

  function fillSettingsForm() {
    var s = Store.getSettings();
    $('set-provider').value = s.provider;
    $('set-model').value = s.model;
    $('set-baseurl').value = s.baseUrl;
    $('set-apikey').value = s.apiKey;
  }

  function persistSettings() {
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

  // Right-hand sidebars (Settings, About). One is open at a time.
  var DRAWER_OPENERS = { settings: 'settings-open', about: 'about-open' };

  function setDrawer(id, open) {
    var drawer = $(id);
    drawer.classList.toggle('open', open);
    drawer.toggleAttribute('inert', !open);
    drawer.setAttribute('aria-hidden', String(!open));
    $(DRAWER_OPENERS[id]).setAttribute('aria-expanded', String(open));
  }

  function openDrawer(id) {
    Object.keys(DRAWER_OPENERS).forEach(function (k) { if (k !== id) setDrawer(k, false); });
    if (id === 'settings') fillSettingsForm();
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
      setStatus(status, 'Connected. The model replied: ' + reply.trim().slice(0, 40), false);
    } catch (err) {
      setStatus(status, err.message || 'Connection failed.', true);
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Startup ----------

  async function loadSkill() {
    // Prefer the real file. Browsers block fetch() on file://, so fall back to
    // the copy in skill/skill-text.js, which holds the same text.
    try {
      var res = await fetch('skill/SKILL.md', { cache: 'no-cache' });
      if (res.ok) {
        var text = await res.text();
        if (text.trim()) return text;
      }
    } catch (err) {
      // file:// or offline: use the fallback below
    }
    return typeof global.SOCRATIC_SKILL_TEXT === 'string' ? global.SOCRATIC_SKILL_TEXT : '';
  }

  function init() {
    bindComposer($('home-form'), $('home-input'));
    bindComposer($('session-form'), $('session-input'));

    $('home-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var text = $('home-input').value.trim();
      if (text) startSession(text);
    });

    $('session-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var id = sessionIdFromHash();
      var input = $('session-input');
      var text = input.value;
      if (!id || !text.trim() || pending[id]) return;
      input.value = '';
      autosize(input);
      sendTurn(id, text);
    });

    $('save-state').addEventListener('click', function () {
      var id = sessionIdFromHash();
      if (id) sendTurn(id, 'save state', { saveState: true });
    });
    $('copy-state').addEventListener('click', copyState);

    Object.keys(DRAWER_OPENERS).forEach(function (id) {
      $(DRAWER_OPENERS[id]).addEventListener('click', function () { toggleDrawer(id); });
      $(id).querySelector('[data-close]').addEventListener('click', function () { closeDrawer(id); });
    });

    $('history-more').addEventListener('click', function () {
      showAllHistory = !showAllHistory;
      renderHome();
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

    $('set-provider').addEventListener('change', onProviderChange);
    $('settings-form').addEventListener('input', persistSettings);
    $('set-show-key').addEventListener('change', function (e) {
      $('set-apikey').type = e.target.checked ? 'text' : 'password';
    });
    $('test-conn').addEventListener('click', testConnection);

    window.addEventListener('hashchange', route);
    route();
    loadSkill().then(function (text) {
      skillText = text;
    });
  }

  init();
})(window);
