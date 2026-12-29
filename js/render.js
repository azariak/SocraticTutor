/* render.js: turns model output into DOM nodes.
   No innerHTML anywhere. Every piece of text enters through textContent or
   createTextNode, so model output can never inject markup.
   Classic script (no modules) so the app also works from file://.
   Exposes window.Render. */
(function (global) {
  'use strict';

  var LIST_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
  var FENCE_RE = /^\s*```/;
  var HEADING_RE = /^#{1,6}\s+/;
  var BAR_LINE_RE = /\[[#█░.]{6,}\]\s+\d\/5/;
  var OVERALL_RE = /overall\s*:/i;

  // `code`, **bold** and [links](https://...). Links must be http or https, so a reply cannot
  // make a javascript: or data: link; they open in a new tab.
  function renderInline(text, parent) {
    var re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;
    var last = 0;
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) {
        parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      }
      var tok = m[0];
      var first = tok.charAt(0);
      var node;
      if (first === '[') {
        var split = tok.indexOf('](');
        node = document.createElement('a');
        node.href = tok.slice(split + 2, -1);
        node.target = '_blank';
        node.rel = 'noopener noreferrer';
        node.textContent = tok.slice(1, split);
      } else {
        var isCode = first === '`';
        node = document.createElement(isCode ? 'code' : 'strong');
        node.textContent = isCode ? tok.slice(1, -1) : tok.slice(2, -2);
      }
      parent.appendChild(node);
      last = m.index + tok.length;
    }
    if (last < text.length) {
      parent.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  // ---------- Code colouring ----------
  // A small tokenizer for the languages the tutor usually writes. Each token becomes a <span>
  // with a tok-* class (coloured in styles.css); the text itself still goes in through textContent.
  // Fences with no language, or one not listed here, stay plain.
  var LANG_ALIAS = {
    js: 'js', javascript: 'js', jsx: 'js', mjs: 'js', ts: 'js', typescript: 'js', tsx: 'js',
    py: 'py', python: 'py',
    sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh',
    json: 'json',
    html: 'html', htm: 'html', xml: 'html', svg: 'html',
    css: 'css'
  };
  var LANG_DEFS = {
    js: {
      block: true, line: '//', tpl: true,
      kw: 'async await break case catch class const continue debugger default delete do else export ' +
          'extends finally for from function if import in instanceof interface let new of return static ' +
          'super switch this throw try type typeof var void while with yield enum implements readonly as',
      lit: 'true false null undefined NaN Infinity'
    },
    py: {
      line: '#',
      kw: 'and as assert async await break class continue def del elif else except finally for from ' +
          'global if import in is lambda nonlocal not or pass raise return try while with yield',
      lit: 'True False None self'
    },
    sh: {
      line: '#',
      kw: 'if then else elif fi case esac for while until do done in function select return exit ' +
          'local export readonly declare cd echo',
      lit: ''
    },
    json: { lit: 'true false null' },
    // Markup: comments, tags and attribute names. Text content gets no digit or quote colouring.
    html: {
      sq: false, num: false,
      extra: [
        [/<!--[\s\S]*?(?:-->|$)/, 'tok-com'],
        [/<\/?[a-zA-Z][\w:-]*/, 'tok-tag'],
        [/[a-zA-Z_:][-\w:.]*(?=\s*=)/, 'tok-attr']
      ]
    },
    // Selectors are left plain; properties, values, units, colours and at-rules are coloured.
    css: {
      block: true, num: false,
      extra: [
        [/@[a-zA-Z-]+/, 'tok-kw'],
        [/(?<=[{;\n]\s*)[a-zA-Z-]+(?=\s*:)/, 'tok-attr'],
        [/#[0-9a-fA-F]{3,8}\b/, 'tok-num'],
        [/\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|ms|deg|fr|%|s)?/, 'tok-num']
      ],
      lit: 'none auto inherit initial unset transparent'
    }
  };
  var TOKEN_RE_CACHE = {};

  function tokenRe(key, def) {
    if (TOKEN_RE_CACHE[key]) return TOKEN_RE_CACHE[key];
    var rules = [];
    if (def.block) rules.push([/\/\*[\s\S]*?(?:\*\/|$)/, 'tok-com']);
    if (def.line) rules.push([new RegExp(def.line + '[^\\n]*'), 'tok-com']);
    (def.extra || []).forEach(function (r) { rules.push(r); });
    rules.push([/"(?:\\[\s\S]|[^"\\\n])*"?/, 'tok-str']);
    if (def.sq !== false) rules.push([/'(?:\\[\s\S]|[^'\\\n])*'?/, 'tok-str']);
    if (def.tpl) rules.push([/`(?:\\[\s\S]|[^`\\])*`?/, 'tok-str']);
    if (def.num !== false) rules.push([/\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b/, 'tok-num']);
    if (def.kw) rules.push([new RegExp('\\b(?:' + def.kw.split(' ').join('|') + ')\\b'), 'tok-kw']);
    if (def.lit) rules.push([new RegExp('\\b(?:' + def.lit.split(' ').join('|') + ')\\b'), 'tok-lit']);
    // None of the rule sources has a capturing group, so group k+1 is rule k.
    var re = new RegExp(rules.map(function (r) { return '(' + r[0].source + ')'; }).join('|'), 'g');
    TOKEN_RE_CACHE[key] = { re: re, rules: rules };
    return TOKEN_RE_CACHE[key];
  }

  function fillCode(el, code, fenceLang) {
    var alias = LANG_ALIAS[fenceLang];
    var def = alias && LANG_DEFS[alias];
    if (!def) {
      el.textContent = code;
      return;
    }
    var tr = tokenRe(alias, def);
    var re = tr.re;
    var last = 0;
    var m;
    re.lastIndex = 0;
    while ((m = re.exec(code)) !== null) {
      if (m[0] === '') { re.lastIndex++; continue; }
      if (m.index > last) el.appendChild(document.createTextNode(code.slice(last, m.index)));
      var k = 1;
      while (k < m.length && m[k] === undefined) k++;
      var span = document.createElement('span');
      span.className = tr.rules[k - 1][1];
      span.textContent = m[0];
      el.appendChild(span);
      last = m.index + m[0].length;
    }
    if (last < code.length) el.appendChild(document.createTextNode(code.slice(last)));
  }

  // Renders the subset of Markdown the tutor uses: paragraphs, **bold**,
  // `inline code`, fenced code blocks, bullet/numbered lists, and headings.
  function renderMarkdown(src) {
    var root = document.createElement('div');
    root.className = 'md';
    var lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      if (FENCE_RE.test(line)) {
        var fenceLang = line.replace(/^\s*```/, '').trim().split(/\s+/)[0].toLowerCase();
        var code = [];
        i++;
        while (i < lines.length && !FENCE_RE.test(lines[i])) {
          code.push(lines[i]);
          i++;
        }
        i++; // skip the closing fence (or step past the end)
        var pre = document.createElement('pre');
        var codeEl = document.createElement('code');
        fillCode(codeEl, code.join('\n'), fenceLang);
        pre.appendChild(codeEl);
        root.appendChild(pre);
        continue;
      }

      if (/^\s*$/.test(line)) {
        i++;
        continue;
      }

      if (HEADING_RE.test(line)) {
        var h = document.createElement('p');
        h.className = 'md-h';
        renderInline(line.replace(HEADING_RE, ''), h);
        root.appendChild(h);
        i++;
        continue;
      }

      if (LIST_RE.test(line)) {
        var ordered = /^\s*\d+[.)]\s/.test(line);
        var list = document.createElement(ordered ? 'ol' : 'ul');
        while (i < lines.length && LIST_RE.test(lines[i])) {
          var li = document.createElement('li');
          renderInline(lines[i].replace(LIST_RE, ''), li);
          list.appendChild(li);
          i++;
        }
        root.appendChild(list);
        continue;
      }

      // Paragraph: consecutive lines until a blank line or another block starts.
      var para = [];
      while (
        i < lines.length &&
        !/^\s*$/.test(lines[i]) &&
        !FENCE_RE.test(lines[i]) &&
        !HEADING_RE.test(lines[i]) &&
        !LIST_RE.test(lines[i])
      ) {
        para.push(lines[i]);
        i++;
      }
      var p = document.createElement('p');
      para.forEach(function (t, k) {
        if (k > 0) p.appendChild(document.createElement('br'));
        renderInline(t, p);
      });
      root.appendChild(p);
    }
    return renderMath(root);
  }

  // ---------- Math ----------
  // KaTeX (loaded in index.html) draws the formulas. It recognises $$...$$ and \[...\] as display
  // math, and $...$ and \(...\) as inline. A $ must hug its formula, so "costs $5 and $10" stays
  // plain text. Text nodes are walked, never innerHTML; trust:false stops TeX from running \href etc.
  // If KaTeX did not load, the TeX stays as plain text.
  function renderMath(root) {
    if (!global.katex) return root;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);

    texts.forEach(function (node) {
      if (node.parentNode.closest('code, pre')) return;
      var text = node.nodeValue;
      var re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g;
      if (!re.test(text)) return;
      re.lastIndex = 0;

      var frag = document.createDocumentFragment();
      var last = 0;
      var m;
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        var display = m[1] !== undefined || m[2] !== undefined;
        var tex = [m[1], m[2], m[3], m[4]].find(function (g) { return g !== undefined; });
        var el = document.createElement('span');
        el.className = display ? 'math math-display' : 'math';
        try {
          katex.render(tex, el, { displayMode: display, throwOnError: false, trust: false });
        } catch (err) {
          el.textContent = m[0];
        }
        frag.appendChild(el);
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
    return root;
  }

  // Sets an element's text (safely) and renders its math. Use this for model and user text.
  function setText(el, text) {
    el.textContent = text;
    return renderMath(el);
  }

  function clamp(n) {
    return Math.max(0, Math.min(100, n));
  }

  // Overall percent from an "overall: ######.... 58%" line, or the average of
  // the "[####......]  3/5" subskill rows when no overall line exists.
  function parseProgress(block) {
    var m = /overall\s*:[^\n%]*?(\d{1,3})\s*%/i.exec(block);
    if (m) return clamp(parseInt(m[1], 10));
    var rows = block.match(/\]\s+\d\/5/g);
    if (!rows || rows.length === 0) return null;
    var sum = 0;
    rows.forEach(function (r) {
      sum += parseInt(r.match(/\d/)[0], 10);
    });
    return Math.round((sum / (5 * rows.length)) * 100);
  }

  // Finds the ASCII skill map in a model reply, if the model rendered one.
  // Returns { text, percent } or null.
  function extractSkillMap(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var idx = -1;
    for (var i = 0; i < lines.length; i++) {
      if (OVERALL_RE.test(lines[i]) || BAR_LINE_RE.test(lines[i])) {
        idx = i;
        break;
      }
    }
    if (idx < 0) return null;

    var start = idx;
    if (idx > 0 && /topic\s*:/i.test(lines[idx - 1])) start = idx - 1;

    var end = idx;
    while (
      end + 1 < lines.length &&
      end - start < 30 &&
      lines[end + 1].trim() !== '' &&
      !FENCE_RE.test(lines[end + 1])
    ) {
      end++;
    }

    var block = lines.slice(start, end + 1).join('\n').trim();
    if (!BAR_LINE_RE.test(block) && !OVERALL_RE.test(block)) return null;
    return { text: block, percent: parseProgress(block) };
  }

  // The most recent skill map shown in a list of messages, or null.
  function latestMap(messages) {
    for (var i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== 'assistant') continue;
      var map = extractSkillMap(messages[i].content);
      if (map) return map;
    }
    return null;
  }

  global.Render = {
    renderMarkdown: renderMarkdown,
    renderMath: renderMath,
    setText: setText,
    extractSkillMap: extractSkillMap,
    latestMap: latestMap,
    parseProgress: parseProgress
  };
})(window);
