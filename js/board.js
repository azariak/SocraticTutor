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

  // Shows the board modal and mounts the board the first time.
  async function open(dialog, container) {
    dialog.showModal();
    if (api) return;
    await load();
    global.ReactDOM.createRoot(container).render(
      global.React.createElement(global.ExcalidrawLib.Excalidraw, {
        excalidrawAPI: function (a) { api = a; },
        initialData: readScene(),
        onChange: onChange
      })
    );
  }

  // The drawing as a PNG data URL, or '' when nothing is drawn yet.
  function toDataURL() {
    var elements = api ? api.getSceneElements().filter(function (el) { return !el.isDeleted; }) : [];
    if (!elements.length) return Promise.resolve('');
    return global.ExcalidrawLib.exportToBlob({
      elements: elements,
      appState: api.getAppState(),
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
