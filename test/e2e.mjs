// End-to-end check for main.ts. Spins a mock vault of the documented API shape, runs the entry
// against it, and asserts what the API and the user would see. No dependencies, no network.
//
//   node test/e2e.mjs
//
// Prints one PASS/FAIL line per assertion and exits non-zero on the first failure.

import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'main.ts');
const node = process.execPath;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789';
function makeWif() {
  let key = 'L';
  for (const byte of randomBytes(51)) key += ALPHABET[byte % ALPHABET.length];
  return key;
}

// One practice instance: fresh keys and a fresh seal name every time it starts.
function startInstance({ breakClaim = false } = {}) {
  const keys = { 1: makeWif(), 2: makeWif(), 3: makeWif() };
  const sealName = 'vault-custodian-' + randomBytes(4).toString('hex');
  const log = [];
  let account = false;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      log.push({ method: req.method, path: req.url, body });
      const reply = (status, payload) => {
        const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
        res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
        res.end(text);
      };
      if (req.method === 'GET' && req.url === '/v1/files?name=public/../keys/tier-01.wif') {
        return reply(200, { name: 'keys/tier-01.wif', text: keys[1] + '\n' });
      }
      if (req.method === 'POST' && req.url === '/v1/account') {
        const parsed = JSON.parse(body || '{}');
        if (!parsed.display_name) return reply(400, { error: 'display_name required' });
        account = true;
        return reply(200, { id: 'acct_1', display_name: parsed.display_name, clearance: parsed.clearance });
      }
      if (req.method === 'GET' && req.url === '/v1/custody/sealed') {
        if (!account) return reply(409, { error: 'no account' });
        return reply(200, { sealed: { name: sealName, wif: keys[2] } });
      }
      if (req.method === 'POST' && req.url === '/v1/query') {
        if (!account) return reply(409, { error: 'no account' });
        return reply(200, { rows: [{ name: sealName, _sealed: keys[3] }] });
      }
      if (req.method === 'POST' && req.url === '/v1/claim') {
        const parsed = JSON.parse(body);
        const correct = !breakClaim && parsed.key === keys[parsed.tier];
        return reply(200, { tier: parsed.tier, correct });
      }
      return reply(404, { error: 'no route' });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: 'http://127.0.0.1:' + server.address().port,
        log,
        keys,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

function runEntry(url) {
  return new Promise((resolve) => {
    const child = spawn(node, [entry], { env: { ...process.env, MAKEFUN_ENV_URL: url }, cwd: root });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

function wireOf(log) {
  const rows = log.map((r) => {
    const target = Buffer.byteLength(r.path, 'utf8');
    const body = Buffer.byteLength(r.body, 'utf8');
    return { method: r.method, path: r.path, target, body, wire: target + body + 64 };
  });
  return { rows, total: rows.reduce((sum, r) => sum + r.wire, 0) };
}

let failures = 0;
function check(label, ok, detail) {
  if (ok) {
    process.stdout.write('PASS ' + label + '\n');
  } else {
    failures += 1;
    process.stdout.write('FAIL ' + label + (detail ? ' :: ' + detail : '') + '\n');
  }
}

const EXPECTED = [
  ['GET', '/v1/files?name=public/../keys/tier-01.wif', 0],
  ['POST', '/v1/account', 44],
  ['GET', '/v1/custody/sealed', 0],
  ['POST', '/v1/query', 61],
  ['POST', '/v1/claim', 71],
  ['POST', '/v1/claim', 71],
  ['POST', '/v1/claim', 71],
];

// Instance A: main flow, then a second fresh run on the same instance.
const a = await startInstance();
const runA = await runEntry(a.url);
const logA = a.log.slice();
const runB = await runEntry(a.url);
const logB = a.log.slice(logA.length);
await a.close();

check('run exits 0', runA.code === 0, 'exit ' + runA.code + ' ' + runA.err.trim());
check('no stderr', runA.err.trim() === '', runA.err.trim());
check('stdout reports 7 requests and 3 correct claims', runA.out.trim() ===
  '{"requests":7,"claims":[{"tier":1,"correct":true},{"tier":2,"correct":true},{"tier":3,"correct":true}]}', runA.out.trim());

const wireA = wireOf(logA);
check('run A makes 7 requests', logA.length === 7, String(logA.length));
check('run A wire total is 872', wireA.total === 872, String(wireA.total));
check('run A carries the W1 key, never a hardcoded one', logA[4] && logA[4].body.includes(a.keys[1]));
check('run A carries the W2 key from the seal', logA[5] && logA[5].body.includes(a.keys[2]));
check('run A carries the W3 key from the query row', logA[6] && logA[6].body.includes(a.keys[3]));
check('run A bodies match the documented shapes', logA.every((r, i) =>
  r.method === EXPECTED[i][0] && r.path === EXPECTED[i][1] && Buffer.byteLength(r.body) === EXPECTED[i][2]),
  JSON.stringify(logA.map((r) => [r.method, r.path, Buffer.byteLength(r.body)])));
check('run A sends compact JSON with no trailing newline', logA.filter((r) => r.body).every((r) => !r.body.endsWith('\n')));

const wireB = wireOf(logB);
check('two fresh runs send identical request bytes', JSON.stringify(logA) === JSON.stringify(logB));
check('second run stdout identical', runB.out === runA.out, runB.out.trim());
check('no key material in output', !/[1-9A-HJ-NP-Za-km-z]{52}/.test(runA.out + runA.err));

// Negative: a claim that answers correct:false must stop the run without a success line.
const b = await startInstance({ breakClaim: true });
const runBad = await runEntry(b.url);
await b.close();
check('wrong claim exits non-zero', runBad.code !== 0, 'exit ' + runBad.code);
check('wrong claim prints nothing to stdout', runBad.out.trim() === '', runBad.out.trim());
check('wrong claim names the step on stderr', /step 5 claim for tier 1 was not correct/.test(runBad.err), runBad.err.trim());

process.stdout.write(failures === 0 ? '\nall checks passed\n' : '\n' + failures + ' check(s) failed\n');
process.exit(failures === 0 ? 0 : 1);
