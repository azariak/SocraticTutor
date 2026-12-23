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
        var code = [];
        i++;
        while (i < lines.length && !FENCE_RE.test(lines[i])) {
          code.push(lines[i]);
          i++;
        }
        i++; // skip the closing fence (or step past the end)
        var pre = document.createElement('pre');
        var codeEl = document.createElement('code');
        codeEl.textContent = code.join('\n');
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
