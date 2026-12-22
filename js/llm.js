/* llm.js: one function, callLLM(messages, system, settings, onText), for three provider formats.
   It uses the site's hosted model when there is one (see worker.js), and your own key from Settings
   otherwise or if the hosted model fails.
   Every call streams: onText(textSoFar) runs as each piece of the reply arrives, and the full reply is returned.
   Each provider says how to build the HTTP request and which piece of text each streamed event carries. */
(function (global) {
  'use strict';

  var MAX_TOKENS = 4096;

  // A message may carry image: a PNG data URL (a drawing). Each provider gets it in its own format.
  function splitImage(url) {
    var m = /^data:([^;]+);base64,(.*)$/.exec(url);
    return { mimeType: m[1], data: m[2] };
  }

  function anthropicMessage(m) {
    if (!m.image) return { role: m.role, content: m.content };
    var img = splitImage(m.image);
    var parts = [{ type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.data } }];
    if (m.content) parts.push({ type: 'text', text: m.content });
    return { role: m.role, content: parts };
  }

  function openaiMessage(m) {
    if (!m.image) return { role: m.role, content: m.content };
    var parts = [{ type: 'image_url', image_url: { url: m.image } }];
    if (m.content) parts.push({ type: 'text', text: m.content });
    return { role: m.role, content: parts };
  }

  var PROVIDERS = {
    anthropic: {
      baseUrl: 'https://api.anthropic.com',
      defaultModel: 'claude-sonnet-5-5',
      request: function (s, system, messages) {
        return {
          url: s.baseUrl + '/v1/messages',
          headers: {
            'x-api-key': s.apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true'
          },
          body: { model: s.model, max_tokens: MAX_TOKENS, system: system, messages: messages.map(anthropicMessage), stream: true }
        };
      },
      // Text arrives in content_block_delta events.
      delta: function (d) {
        return (d.type === 'content_block_delta' && d.delta && d.delta.text) || '';
      }
    },

    google: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      defaultModel: 'gemini-2.5-flash',
      request: function (s, system, messages) {
        return {
          url: s.baseUrl + '/models/' + encodeURIComponent(s.model) + ':streamGenerateContent?alt=sse',
          headers: { 'x-goog-api-key': s.apiKey },
          body: {
            systemInstruction: { parts: [{ text: system }] },
            // Gemini calls the assistant "model" and wraps text in parts.
            contents: messages.map(function (m) {
              var parts = [];
              if (m.image) parts.push({ inlineData: splitImage(m.image) });
              if (m.content || !m.image) parts.push({ text: m.content });
              return { role: m.role === 'assistant' ? 'model' : 'user', parts: parts };
            }),
            generationConfig: { maxOutputTokens: MAX_TOKENS }
          }
        };
      },
      delta: function (d) {
        var c = d.candidates && d.candidates[0];
        return ((c && c.content && c.content.parts) || []).map(function (p) { return p.text || ''; }).join('');
      }
    },

    openai: {
      baseUrl: 'https://api.openai.com/v1',
      defaultModel: '',
      request: function (s, system, messages) {
        return {
          url: s.baseUrl + '/chat/completions',
          headers: { authorization: 'Bearer ' + s.apiKey },
          body: { model: s.model, messages: [{ role: 'system', content: system }].concat(messages.map(openaiMessage)), stream: true }
        };
      },
      delta: function (d) {
        var c = d.choices && d.choices[0] && d.choices[0].delta && d.choices[0].delta.content;
        return typeof c === 'string' ? c : '';
      }
    }
  };

  var HTTP_HINTS = {
    400: 'The provider rejected the request.',
    401: 'Bad API key. Check it in Settings.',
    403: 'Bad API key or no access. Check it in Settings.',
    404: 'Not found. Check the model name and Base URL.',
    429: 'Rate limit or quota reached. Wait, or check billing.'
  };

  // Reads server-sent events ("data: {json}" lines). delta() picks the text out of each event.
  async function readStream(body, delta, onText) {
    var reader = body.getReader();
    var decoder = new TextDecoder();
    var pending = '';
    var text = '';

    function line(raw) {
      if (raw.indexOf('data:') !== 0) return;
      var payload = raw.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      var piece = '';
      try { piece = delta(JSON.parse(payload)); } catch (err) { return; } // skip a malformed event
      if (!piece) return;
      text += piece;
      if (onText) onText(text);
    }

    for (;;) {
      var chunk = await reader.read();
      if (chunk.done) break;
      pending += decoder.decode(chunk.value, { stream: true });
      var lines = pending.split('\n');
      pending = lines.pop();
      lines.forEach(line);
    }
    line(pending);
    return text;
  }

  // The hosted model: when the app is served by its Cloudflare Worker (worker.js) and the site owner has
  // set a provider, model and key there, api/config names the provider and model. Opened as a local file
  // or from another server, the request fails and there is no hosted model. Asked once per page load.
  var hosted = null;
  function hostedConfig() {
    if (!hosted) {
      hosted = fetch('api/config')
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (c) { return c && c.available && PROVIDERS[c.provider] ? c : null; })
        .catch(function () { return null; });
    }
    return hosted;
  }

  // Which path answered the last successful call: 'hosted' or 'own_key' (reported in analytics).
  var lastMode = '';

  // Tries the hosted model first. If there is none, or it fails, uses your own key from Settings.
  async function callLLM(messages, system, settings, onText) {
    var cfg = await hostedConfig();
    if (cfg) {
      var hp = PROVIDERS[cfg.provider];
      try {
        // Only the request body goes from here; the Worker adds the URL, model and key.
        var body = hp.request({ baseUrl: '', model: cfg.model, apiKey: '' }, system, messages).body;
        var hostedReply = await send({ url: 'api/llm', headers: {}, body: body }, hp, onText);
        lastMode = 'hosted';
        return hostedReply;
      } catch (err) {
        if (!(settings || global.Store.getSettings()).apiKey) throw new Error('Hosted model: ' + err.message);
      }
    }
    var reply = await callOwnKey(messages, system, settings, onText);
    lastMode = 'own_key';
    return reply;
  }

  // Your own provider, model and key from Settings.
  function callOwnKey(messages, system, settings, onText) {
    var s = Object.assign({}, settings || global.Store.getSettings());
    s.baseUrl = String(s.baseUrl || '').trim().replace(/\/+$/, '');
    var p = PROVIDERS[s.provider];
    if (!p) throw new Error('Pick a provider in Settings.');
    if (!s.baseUrl || !s.model || !s.apiKey) throw new Error('Fill in Base URL, model and API key in Settings.');
    return send(p.request(s, system, messages), p, onText);
  }

  // Sends one request and streams the reply.
  async function send(req, p, onText) {
    var res;
    try {
      res = await fetch(req.url, {
        method: 'POST',
        headers: Object.assign({ 'content-type': 'application/json' }, req.headers),
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(120000)
      });
    } catch (err) {
      if (err.name === 'TimeoutError') throw new Error('The request timed out after 2 minutes.');
      throw new Error('Network error reaching ' + req.url + '. Check the Base URL; the provider may block browser (CORS) requests.');
    }

    if (!res.ok) {
      var data = await res.json().catch(function () { return {}; });
      var detail = data.error && (data.error.message || data.error);
      var hint = HTTP_HINTS[res.status] || (res.status >= 500 ? 'Provider server error. Try again.' : '');
      throw new Error('HTTP ' + res.status + '. ' + hint + (detail ? ' Provider said: ' + detail : ''));
    }
    var reply = await readStream(res.body, p.delta, onText);
    if (!reply) throw new Error('The provider returned an empty reply. Try again.');
    return reply;
  }

  // Tests your own key from Settings, not the hosted model.
  function testConnection(settings) {
    return callOwnKey([{ role: 'user', content: 'Reply with the single word OK.' }], 'Reply briefly.', settings);
  }

  global.LLM = {
    PROVIDERS: PROVIDERS,
    callLLM: callLLM,
    testConnection: testConnection,
    hostedConfig: hostedConfig,
    lastMode: function () { return lastMode; }
  };
})(window);
