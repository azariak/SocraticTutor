/* worker.js: the Cloudflare Worker for the hosted site. It serves the app's files and, at /api/llm,
   calls the model with the site owner's key, so visitors do not need a key of their own.

   Set these in the Cloudflare dashboard (Worker > Settings > Variables and Secrets):
     LLM_PROVIDER  text    anthropic, google or openai
     LLM_MODEL     text    e.g. claude-sonnet-5-5
     LLM_API_KEY   secret  the provider's API key (never sent to the browser)
     LLM_BASE_URL  text    optional; only for another OpenAI-compatible host

   /api/config tells the app which provider and model are set up (never the key). The app sends
   /api/llm the request body in that provider's format; this Worker sets the model and token cap,
   adds the key, and streams the provider's reply straight back. */

const BASE_URLS = {
  anthropic: 'https://api.anthropic.com',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1'
};
const MAX_TOKENS = 4096; // the same cap the app uses

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/api/config') return Response.json(publicConfig(env));
    if (path === '/api/llm' && request.method === 'POST') return callModel(request, env);
    if (path.startsWith('/api/')) return error(404, 'Not found.');
    return env.ASSETS.fetch(request);
  }
};

function publicConfig(env) {
  if (!BASE_URLS[env.LLM_PROVIDER] || !env.LLM_MODEL || !env.LLM_API_KEY) return { available: false };
  return { available: true, provider: env.LLM_PROVIDER, model: env.LLM_MODEL };
}

async function callModel(request, env) {
  if (!publicConfig(env).available) return error(503, 'The hosted model is not set up.');

  // Limits each visitor's requests (see "ratelimits" in wrangler.jsonc), so one person cannot run up the bill.
  if (env.LLM_LIMIT) {
    const { success } = await env.LLM_LIMIT.limit({ key: request.headers.get('cf-connecting-ip') || 'unknown' });
    if (!success) return error(429, 'Too many requests to the hosted model. Wait a minute and try again.');
  }

  let body;
  try {
    body = await request.json();
  } catch (err) {
    return error(400, 'The request was not valid JSON.');
  }

  // The Worker, not the browser, decides the URL, the model and the token cap.
  const key = env.LLM_API_KEY;
  const model = env.LLM_MODEL;
  const base = (env.LLM_BASE_URL || BASE_URLS[env.LLM_PROVIDER]).replace(/\/+$/, '');
  let url;
  let headers;
  if (env.LLM_PROVIDER === 'anthropic') {
    url = base + '/v1/messages';
    headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
    body.model = model;
    body.max_tokens = Math.min(Number(body.max_tokens) || MAX_TOKENS, MAX_TOKENS);
  } else if (env.LLM_PROVIDER === 'google') {
    url = base + '/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse';
    headers = { 'x-goog-api-key': key };
    body.generationConfig = Object.assign({}, body.generationConfig, { maxOutputTokens: MAX_TOKENS });
  } else {
    url = base + '/chat/completions';
    headers = { authorization: 'Bearer ' + key };
    body.model = model;
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, headers),
      body: JSON.stringify(body)
    });
  } catch (err) {
    return error(502, 'Could not reach the model provider.');
  }
  // The provider's reply (a stream of events, or an error) goes straight back to the app.
  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json' }
  });
}

function error(status, message) {
  return Response.json({ error: { message: message } }, { status: status });
}
