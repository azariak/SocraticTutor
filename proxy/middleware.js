/* proxy/middleware.js: the Vercel project behind fluent.azariak.com (socratictutor.azariak.com redirects there).
   azariak.com's DNS lives on Vercel, and a Cloudflare Worker can only take a custom domain whose DNS is on
   Cloudflare. So this Vercel project forwards requests to the Worker and returns its replies.

   Rate limits: the Worker limits each visitor's model requests by IP. Behind this proxy every request would
   come from Vercel's IPs, so for /api/llm the proxy passes the visitor's IP on, signed (ECDSA P-256) with a
   private key that only Vercel holds (env PROXY_SIGNING_KEY, a JWK). The Worker checks the signature with
   the matching public key and trusts that IP only when it verifies, so nobody can fake one.

   Only /api/llm runs this code. Every other path (the app's files) is forwarded by a plain rewrite in
   vercel.json, which runs no code and so stays within the free plan's function allowance. */

export const config = { matcher: '/api/llm' };

const UPSTREAM = 'https://socratictutor.askelman5.workers.dev';

let signingKey = null; // imported once per instance

async function getSigningKey() {
  if (!signingKey && process.env.PROXY_SIGNING_KEY) {
    signingKey = await crypto.subtle.importKey(
      'jwk', JSON.parse(process.env.PROXY_SIGNING_KEY),
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
    );
  }
  return signingKey;
}

function base64url(buffer) {
  let s = '';
  new Uint8Array(buffer).forEach(function (b) { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Adds x-visitor-ip, x-visitor-ts and x-visitor-sig (a signature over "ip\nts").
async function signVisitor(headers, request) {
  const key = await getSigningKey();
  // Vercel sets x-forwarded-for itself (a client cannot spoof it); its first entry is the visitor.
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (!key || !ip) return;
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(ip + '\n' + ts)
  );
  headers.set('x-visitor-ip', ip);
  headers.set('x-visitor-ts', ts);
  headers.set('x-visitor-sig', base64url(sig));
}

export default async function middleware(request) {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  ['host', 'x-visitor-ip', 'x-visitor-ts', 'x-visitor-sig'].forEach(function (h) { headers.delete(h); });
  // Uncompressed from the Worker: fetch would decode a compressed body but keep its content-encoding header.
  headers.set('accept-encoding', 'identity');
  if (url.pathname === '/api/llm') await signVisitor(headers, request);

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const res = await fetch(UPSTREAM + url.pathname + url.search, {
    method: request.method,
    headers: headers,
    body: hasBody ? request.body : undefined,
    duplex: hasBody ? 'half' : undefined,
    redirect: 'manual'
  });
  // Streamed straight through, so the tutor's reply still appears as it is written.
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
