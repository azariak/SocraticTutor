/* llm.js: one function, callLLM(messages, system), for three provider formats.
   Each provider says how to build the HTTP request and where the reply text is. */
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
          body: { model: s.model, max_tokens: MAX_TOKENS, system: system, messages: messages.map(anthropicMessage) }
        };
      },
      text: function (d) {
        return (d.content || []).map(function (b) { return b.text || ''; }).join('');
      }
    },

    google: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      defaultModel: 'gemini-2.5-flash',
      request: function (s, system, messages) {
        return {
          url: s.baseUrl + '/models/' + encodeURIComponent(s.model) + ':generateContent',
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
      text: function (d) {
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
          body: { model: s.model, messages: [{ role: 'system', content: system }].concat(messages.map(openaiMessage)) }
        };
      },
      text: function (d) {
        var c = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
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

  async function callLLM(messages, system, settings) {
    var s = Object.assign({}, settings || global.Store.getSettings());
    s.baseUrl = String(s.baseUrl || '').trim().replace(/\/+$/, '');
    var p = PROVIDERS[s.provider];
    if (!p) throw new Error('Pick a provider in Settings.');
    if (!s.baseUrl || !s.model || !s.apiKey) throw new Error('Fill in Base URL, model and API key in Settings.');

    var req = p.request(s, system, messages);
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

    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      var detail = data.error && (data.error.message || data.error);
      var hint = HTTP_HINTS[res.status] || (res.status >= 500 ? 'Provider server error. Try again.' : '');
      throw new Error('HTTP ' + res.status + '. ' + hint + (detail ? ' Provider said: ' + detail : ''));
    }
    var reply = p.text(data);
    if (!reply) throw new Error('The provider returned an empty reply. Try again.');
    return reply;
  }

  function testConnection(settings) {
    return callLLM([{ role: 'user', content: 'Reply with the single word OK.' }], 'Reply briefly.', settings);
  }

  global.LLM = { PROVIDERS: PROVIDERS, callLLM: callLLM, testConnection: testConnection };
})(window);
