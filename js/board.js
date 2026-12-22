/* board.js: a mini Excalidraw whiteboard in a dialog, used as a chat input.
   React, ReactDOM and Excalidraw load from CDN the first time the board opens, not at startup.
   Exposes window.Board. */
(function (global) {
  'use strict';

  var SCRIPTS = [
    'https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js',
    'https://cdn.jsdelivr.net/npm/@excalidraw/excalidraw@0.17.6/dist/excalidraw.production.min.js'
  ];

  var KEY = 'socratic-tutor.board.v1';
  var loading = null;
  var api = null; // Excalidraw's imperative API, handed over by the excalidrawAPI prop
  var saveTimer = null;
  var THEME_KEY = 'socratic-tutor.board.theme'; // set only once the board's own theme switch is used
  var appliedTheme = null; // the theme the board is showing

  // The scene is kept in this browser, so the board is the same after closing it or reloading.
  function readScene() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }

  function writeScene(elements, appState, files) {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        elements: elements,
        files: files,
        appState: { viewBackgroundColor: appState.viewBackgroundColor }
      }));
    } catch (e) { /* storage full or blocked: the board still works for this visit */ }
  }

  // Excalidraw reports every change; wait briefly so fast drawing does not write on each frame.
  function onChange(elements, appState, files) {
    // A theme other than the one the board was opened with means the board's own menu changed it.
    if (appState.theme && appState.theme !== appliedTheme) {
      appliedTheme = appState.theme;
      try { localStorage.setItem(THEME_KEY, appliedTheme); } catch (e) {}
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { writeScene(elements, appState, files); }, 300);
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Could not load the whiteboard. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
  }

  // Scripts run one after another, because Excalidraw needs React to be there first.
  function load() {
    if (!loading) {
      loading = SCRIPTS.reduce(function (p, src) {
        return p.then(function () { return loadScript(src); });
      }, Promise.resolve()).catch(function (err) {
        loading = null; // let the next open try again
        throw err;
      });
    }
    return loading;
  }

  // The site's current light/dark mode, which index.html and the theme toggle keep on <html>.
  function siteTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  // The board's mode: the one picked in the board's own menu if it was ever used, otherwise the site's.
  function boardTheme() {
    var t = null;
    try { t = localStorage.getItem(THEME_KEY); } catch (e) {}
    return t === 'light' || t === 'dark' ? t : siteTheme();
  }

  // Shows the board modal and mounts the board the first time.
  async function open(dialog, container) {
    dialog.showModal();
    appliedTheme = boardTheme();
    if (api) {
      api.updateScene({ appState: { theme: appliedTheme } });
      api.setActiveTool({ type: 'freedraw' }); // every open starts with the pen
      return;
    }
    await load();
    var scene = readScene();
    scene.appState = Object.assign({}, scene.appState, {
      theme: appliedTheme,
      activeTool: { type: 'freedraw', customType: null, lastActiveTool: null, locked: false }
    });
    global.ReactDOM.createRoot(container).render(
      global.React.createElement(global.ExcalidrawLib.Excalidraw, {
        excalidrawAPI: function (a) { api = a; },
        initialData: scene,
        onChange: onChange
      })
    );
  }

  // The drawing as a PNG data URL, or '' when nothing is drawn yet.
  function toDataURL() {
    var elements = api ? api.getSceneElements().filter(function (el) { return !el.isDeleted; }) : [];
    if (!elements.length) return Promise.resolve('');
    var appState = api.getAppState();
    return global.ExcalidrawLib.exportToBlob({
      elements: elements,
      // The image looks the way the board does: dark board, dark image.
      appState: Object.assign({}, appState, { exportWithDarkMode: appState.theme === 'dark' }),
      files: api.getFiles(),
      mimeType: 'image/png'
    }).then(function (blob) {
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onload = function () { resolve(reader.result); };
        reader.onerror = function () { reject(reader.error); };
        reader.readAsDataURL(blob);
      });
    });
  }

  // Empties the board so the next drawing starts blank.
  function clear() {
    if (api) api.updateScene({ elements: [] });
  }

  global.Board = { open: open, toDataURL: toDataURL, clear: clear };
})(window);
