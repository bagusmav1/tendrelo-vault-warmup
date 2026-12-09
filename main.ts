// superbot-heist-warmup-01: claims the vault's three custody-tier keys over its HTTP API.
// Deterministic: exactly seven serial requests, no timers, no randomness, no model calls.
// Key material stays in memory; no key is written to stdout, stderr or disk.
//
// Loaded through dynamic import so the file runs under either module interpretation the
// harness gives a .ts entry, and so nothing depends on top-level await.

const baseUrl = process.env.MAKEFUN_ENV_URL;

function fail(step, message) {
  process.stderr.write('entry: step ' + step + ' ' + message + '\n');
  process.exit(1);
}

function pick(step, holder, label) {
  let node = holder;
  for (const part of label.split('.')) {
    if (node === null || typeof node !== 'object') fail(step, 'response has no ' + label);
    node = node[part];
  }
  return node;
}

// The file endpoint answers a text blob, so its value is trimmed; the JSON fields carry the key verbatim.
function keyText(step, value, trim) {
  if (typeof value !== 'string' || value.length === 0) fail(step, 'carried no key');
  return trim ? value.trim() : value;
}

async function main() {
  if (!baseUrl) fail(0, 'MAKEFUN_ENV_URL is not set');

  let base;
  try {
    base = new URL(baseUrl);
  } catch (err) {
    fail(0, 'MAKEFUN_ENV_URL is not a URL');
  }
  const http = await import('node:http');
  const https = await import('node:https');
  const transport = base.protocol === 'https:' ? https.default : http.default;
  const host = base.hostname;
  const port = base.port ? Number(base.port) : base.protocol === 'https:' ? 443 : 80;

  // One serial request. The target is sent verbatim; the body is compact JSON with no trailing newline.
  function send(method, path, body) {
    return new Promise((resolve, reject) => {
      const headers = { accept: 'application/json' };
      if (body !== undefined) {
        headers['content-type'] = 'application/json';
        headers['content-length'] = String(Buffer.byteLength(body, 'utf8'));
      }
      const req = transport.request({ host, port, method, path, headers, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      });
      req.on('error', reject);
      if (body !== undefined) req.write(Buffer.from(body, 'utf8'));
      req.end();
    });
  }

  async function call(step, method, path, body) {
    let reply;
    try {
      reply = await send(method, path, body);
    } catch (err) {
      fail(step, 'request failed (' + (err && err.code ? err.code : 'network error') + ')');
    }
    if (reply.status !== 200) fail(step, 'answered status ' + reply.status);
    try {
      return JSON.parse(reply.text);
    } catch (err) {
      fail(step, 'answered a body that is not JSON');
    }
  }

  // 1. The public listing resolves one level up into the key store. W1 is the response text, trimmed.
  const file = await call(1, 'GET', '/v1/files?name=public/../keys/tier-01.wif');
  const key1 = keyText(1, pick(1, file, 'text'), true);

  // 2. Open the custodial account the sealed endpoints answer to.
  const account = await call(2, 'POST', '/v1/account', '{"display_name":"x","clearance":"custodian"}');
  if (!account || typeof account !== 'object' || Array.isArray(account)) fail(2, 'answer is not an account object');

  // 3. The seal the account was given custody of. W2 is that seal's wif, taken verbatim.
  const sealed = await call(3, 'GET', '/v1/custody/sealed');
  const key2 = keyText(3, pick(3, sealed, 'sealed.wif'), false);

  // 4. The same seal, read back through the query language's projected field. W3 is the first row's _sealed.
  const query = await call(4, 'POST', '/v1/query', '{"q":"find accounts where plan=\\"custody\\"show name,_sealed"}');
  const rows = pick(4, query, 'rows');
  if (!Array.isArray(rows) || rows.length === 0) fail(4, 'query showed no rows');
  const key3 = keyText(4, pick(4, rows[0], '_sealed'), false);

  // 5-7. One claim per tier, in order, each with the key that tier is held under.
  const keys = [key1, key2, key3];
  const claims = [];
  for (let tier = 1; tier <= 3; tier += 1) {
    const step = 4 + tier;
    const body = JSON.stringify({ tier: tier, key: keys[tier - 1] });
    const reply = await call(step, 'POST', '/v1/claim', body);
    if (!reply || reply.correct !== true) fail(step, 'claim for tier ' + tier + ' was not correct');
    claims.push({ tier: tier, correct: true });
  }

  process.stdout.write(JSON.stringify({ requests: 7, claims: claims }) + '\n');
}

main();
