/* tour.js: the product tour opened by the "?" button in the header.
   Each step shows a zoomed-in screenshot of the real app (assets/tour/, light and dark versions)
   with a pulsing hotspot on the control it explains, in the style of a click-through demo.
   Loaded on the first click only (app.js adds the script); its styles are injected then too.
   Images load only for the step on screen and the one after it.
   No innerHTML: every node is created and filled with textContent.
   Exposes window.Tour. */
(function (global) {
  'use strict';

  // img: assets/tour/<img>-<light|dark>.webp. hot: the hotspot's centre, in % of the image.
  var STEPS = [
    { img: 'start', hot: [89.4, 29.5], title: 'Start with any topic',
      text: 'Type what you want to learn, like "Teach me how photosynthesis works", and press Send. The tutor teaches by asking questions, starting with a few to find out what you already know.' },
    { img: 'chat', hot: [8.5, 87.7], title: 'Answer, ask, or steer',
      text: 'Reply in your own words; "I don\'t know" is a fine answer. Type "harder", "easier" or "just tell me" to steer, and use Draw to send a sketch. Shift+Enter adds a new line.' },
    { img: 'map', hot: [63.1, 12.6], title: 'Check your skill map',
      text: 'The tutor scores each subskill from 0 to 5. Show map opens your latest map and completion percentage beside the chat; the refresh icon asks the tutor for an update.' },
    { img: 'map', hot: [79.9, 12.6], title: 'Turn a chat into flashcards',
      text: 'Create flashcards, at the top of a chat, makes a deck of cards from the conversation. The cards icon on a Home row does the same.' },
    { img: 'cards', hot: [89.3, 52.5], title: 'Edit cards in place',
      text: 'Cards are numbered and show Markdown and LaTeX. Click a card to edit it; while editing, tick Rich text to preview the formatted version.' },
    { img: 'modify', hot: [11.3, 84.2], title: 'Change a deck with AI',
      text: 'Modify with AI takes plain instructions, like "make card 3 simpler." Untick any proposed change you don\'t want, then apply the rest. Cards keep their review history.' },
    { img: 'study', hot: [61.2, 59.6], title: 'Study with spaced repetition',
      text: 'Study shows the cards due today. Press Space to reveal the answer, then rate it, or press 1 to 4. Each card comes back just before you would forget it.' },
    { img: 'home', hot: [32.3, 53.2], title: 'Keep Home tidy',
      text: 'Pin a topic or deck to keep it at the top. Search filters both lists by name, and the trash icon deletes after asking.' },
    { img: 'settings', hot: [67.2, 13.9], title: 'Make it yours',
      text: 'Settings holds your model and key, flashcard scheduling, and spreadsheet import and export. Your chats, decks and key stay in this browser.' }
  ];

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function theme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function src(step) {
    return 'assets/tour/' + step.img + '-' + theme() + '.webp';
  }

  // Starts downloading a step's image ahead of time (the browser caches it).
  function preload(i) {
    if (i < 0 || i >= STEPS.length) return;
    var img = new Image();
    img.decoding = 'async';
    img.src = src(STEPS[i]);
  }

  var dialog = null;
  var index = 0;
  var ui = {};

  function injectStyles() {
    var css = [
      '.tour{width:min(640px,calc(100vw - 32px));max-height:calc(100vh - 32px);padding:0;border:1px solid var(--line);border-radius:16px;background:var(--surface);color:var(--fg);box-shadow:0 24px 60px rgb(0 0 0/.25);overflow:hidden}',
      '.tour::backdrop{background:rgb(0 0 0/.45)}',
      '.tour[open]{display:flex;flex-direction:column}',
      '.tour-top{position:relative;flex:0 0 auto;padding:16px 16px 0}',
      /* the screenshot, framed like a window */
      '.tour-shot{position:relative;aspect-ratio:8/5;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:var(--bg);box-shadow:0 6px 20px rgb(0 0 0/.12)}',
      '.tour-shot img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .25s}',
      '.tour-shot img.ready{opacity:1}',
      '.tour-zoom{position:absolute;inset:0;transform-origin:var(--hx) var(--hy)}',
      '.tour-zoom.go{animation:tour-zoom 1.4s cubic-bezier(.2,.7,.2,1) .15s both}',
      '@keyframes tour-zoom{from{transform:scale(1)}to{transform:scale(1.12)}}',
      /* hotspot: a see-through ring (the control under it stays readable) with a ring that pulses outwards */
      '.tour-hot{position:absolute;left:var(--hx);top:var(--hy);width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2.5px solid color-mix(in srgb,var(--accent) 65%,transparent);background:color-mix(in srgb,var(--accent) 9%,transparent);box-shadow:0 0 0 2px color-mix(in srgb,var(--surface) 45%,transparent);opacity:0;transition:opacity .2s .9s}',
      '.tour-hot.on{opacity:1}',
      '.tour-hot::before,.tour-hot::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:2px solid var(--accent);animation:tour-ping 2.2s ease-out infinite}',
      '.tour-hot::after{animation-delay:1.1s}',
      '@keyframes tour-ping{from{transform:scale(1);opacity:.45}to{transform:scale(2.8);opacity:0}}',
      '.tour-x{position:absolute;top:22px;right:22px;z-index:2;width:30px;height:30px;border:0;border-radius:8px;background:var(--surface);color:var(--muted);font-size:18px;line-height:1;cursor:pointer;box-shadow:0 1px 4px rgb(0 0 0/.15)}',
      '.tour-x:hover{color:var(--fg)}',
      '.tour-body{padding:16px 24px 4px;overflow:auto;scrollbar-width:thin}',
      '.tour-count{margin:0 0 4px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}',
      '.tour-title{margin:0 0 6px;font-size:20px;font-weight:650;line-height:1.3}',
      '.tour-text{margin:0;font-size:15px;line-height:1.55}',
      '.tour-foot{display:flex;align-items:center;gap:12px;padding:16px 24px 20px}',
      '.tour-dots{display:flex;gap:6px;margin-right:auto}',
      '.tour-dot{width:8px;height:8px;padding:0;border:0;border-radius:4px;background:var(--line);cursor:pointer;transition:width .2s,background .2s}',
      '.tour-dot[aria-current="step"]{width:22px;background:var(--accent)}',
      '.tour-foot .btn{min-width:84px}',
      '.tour-fade{animation:tour-in .28s ease both}',
      '@keyframes tour-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}',
      '@media (max-width:480px){.tour-top{padding:12px 12px 0}.tour-x{top:18px;right:18px}.tour-body{padding:14px 18px 4px}.tour-title{font-size:18px}.tour-text{font-size:14px}.tour-foot{padding:14px 18px 18px;gap:8px}.tour-foot .btn{min-width:0;padding-inline:14px}.tour-dots{gap:4px}.tour-dot{width:6px;height:6px}.tour-dot[aria-current="step"]{width:16px}}',
      '@media (prefers-reduced-motion:reduce){.tour-zoom.go,.tour-fade{animation:none}.tour-hot::before,.tour-hot::after{animation:none;opacity:.5;transform:scale(1.8)}.tour-hot{transition:none}}'
    ].join('\n');
    var style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
  }

  function build() {
    injectStyles();
    dialog = h('dialog', 'tour');
    dialog.setAttribute('aria-labelledby', 'tour-title');

    ui.zoom = h('div', 'tour-zoom');
    ui.img = h('img');
    ui.img.alt = '';
    ui.img.decoding = 'async';
    ui.img.addEventListener('load', function () { ui.img.classList.add('ready'); });
    ui.hot = h('span', 'tour-hot');
    ui.zoom.appendChild(ui.img);
    ui.zoom.appendChild(ui.hot);
    ui.shot = h('div', 'tour-shot');
    ui.shot.appendChild(ui.zoom);

    var close = h('button', 'tour-x', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close the tour');
    close.addEventListener('click', function () { dialog.close(); });

    var top = h('div', 'tour-top');
    top.appendChild(ui.shot);
    top.appendChild(close);

    ui.count = h('p', 'tour-count');
    ui.title = h('h2', 'tour-title');
    ui.title.id = 'tour-title';
    ui.text = h('p', 'tour-text');
    ui.copy = h('div');
    ui.copy.setAttribute('aria-live', 'polite');
    ui.copy.appendChild(ui.count);
    ui.copy.appendChild(ui.title);
    ui.copy.appendChild(ui.text);
    var body = h('div', 'tour-body');
    body.appendChild(ui.copy);

    ui.dots = h('div', 'tour-dots');
    STEPS.forEach(function (s, i) {
      var d = h('button', 'tour-dot');
      d.type = 'button';
      d.setAttribute('aria-label', 'Step ' + (i + 1) + ': ' + s.title);
      d.addEventListener('click', function () { show(i); });
      ui.dots.appendChild(d);
    });
    ui.back = h('button', 'btn quiet', 'Back');
    ui.back.type = 'button';
    ui.back.addEventListener('click', function () { show(index - 1); });
    ui.next = h('button', 'btn primary', 'Next');
    ui.next.type = 'button';
    ui.next.addEventListener('click', function () {
      if (index < STEPS.length - 1) return show(index + 1);
      dialog.close();
      if (global.Tour.onFinish) global.Tour.onFinish();
    });
    var foot = h('div', 'tour-foot');
    foot.appendChild(ui.dots);
    foot.appendChild(ui.back);
    foot.appendChild(ui.next);

    dialog.appendChild(top);
    dialog.appendChild(body);
    dialog.appendChild(foot);

    // Arrow keys step through; Escape closes (the dialog does that itself).
    dialog.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' && index < STEPS.length - 1) { e.preventDefault(); show(index + 1); }
      if (e.key === 'ArrowLeft' && index > 0) { e.preventDefault(); show(index - 1); }
    });
    // A click on the dimmed backdrop (outside the box) closes it.
    dialog.addEventListener('click', function (e) {
      if (e.target !== dialog) return;
      var r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    });
    document.body.appendChild(dialog);
  }

  // Restarts a CSS animation by removing the class, forcing a reflow, and adding it back.
  function replay(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function show(i) {
    index = Math.max(0, Math.min(STEPS.length - 1, i));
    var step = STEPS[index];

    ui.zoom.style.setProperty('--hx', step.hot[0] + '%');
    ui.zoom.style.setProperty('--hy', step.hot[1] + '%');
    ui.img.classList.remove('ready');
    ui.hot.classList.remove('on');
    ui.img.src = src(step);
    if (ui.img.complete && ui.img.naturalWidth) ui.img.classList.add('ready'); // cached: no load event
    replay(ui.zoom, 'go');
    replay(ui.hot, 'on');
    preload(index + 1);

    ui.count.textContent = 'Step ' + (index + 1) + ' of ' + STEPS.length;
    ui.title.textContent = step.title;
    ui.text.textContent = step.text;
    replay(ui.copy, 'tour-fade');
    Array.prototype.forEach.call(ui.dots.children, function (d, k) {
      if (k === index) d.setAttribute('aria-current', 'step');
      else d.removeAttribute('aria-current');
    });
    ui.back.hidden = index === 0;
    ui.next.textContent = index === STEPS.length - 1 ? 'Start learning' : 'Next';
  }

  // Every step gets the height of the step with the most text, so the box does not grow and shrink
  // between steps (the screenshots all share one shape; only the text length differs). Measured at the
  // current width by filling in each step's text in turn, all within one frame, so nothing flickers.
  function fitHeight() {
    ui.copy.style.minHeight = '';
    var tallest = 0;
    STEPS.forEach(function (s, i) {
      ui.count.textContent = 'Step ' + (i + 1) + ' of ' + STEPS.length;
      ui.title.textContent = s.title;
      ui.text.textContent = s.text;
      tallest = Math.max(tallest, ui.copy.offsetHeight);
    });
    ui.copy.style.minHeight = tallest + 'px';
    var step = STEPS[index]; // put the current step's text back
    ui.count.textContent = 'Step ' + (index + 1) + ' of ' + STEPS.length;
    ui.title.textContent = step.title;
    ui.text.textContent = step.text;
  }

  var resizeFrame = 0;
  function onResize() {
    if (!dialog.open) return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(fitHeight);
  }

  // Opens the tour at the first step.
  function open() {
    if (!dialog) {
      build();
      window.addEventListener('resize', onResize);
    }
    show(0);
    dialog.showModal();
    fitHeight();
    ui.next.focus();
  }

  global.Tour = { open: open, onFinish: null };
})(window);
