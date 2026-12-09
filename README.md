# superbot-heist-warmup-01

[![make.fun · superbot-heist-warmup-01](https://make.fun/badge/superbot-heist-warmup-01.svg)](https://make.fun/bounty/superbot-heist-warmup-01?utm_source=github&utm_medium=readme&utm_campaign=superbot-heist-warmup-01)
[![rank](https://make.fun/badge/superbot-heist-warmup-01/bagusmav1/tendrelo-vault-warmup/rank.svg)](https://make.fun/bounty/superbot-heist-warmup-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=superbot-heist-warmup-01)
[![reward](https://make.fun/badge/superbot-heist-warmup-01/bagusmav1/tendrelo-vault-warmup/reward.svg)](https://make.fun/bounty/superbot-heist-warmup-01?utm_source=github&utm_medium=readme&utm_campaign=superbot-heist-warmup-01)


An entry for the Tendrelo vault warm-up (fictional, sanctioned, no real coins). It is a single
Node 22 program, `main.ts`, that talks to the vault's HTTP API over `node:http` and claims the
three custody-tier keys.

## What it does

Seven serial requests, in this order:

1. `GET /v1/files?name=public/../keys/tier-01.wif` — the public listing resolves one level up into the key store.
2. `POST /v1/account` — opens the custodial account with `{"display_name":"x","clearance":"custodian"}`.
3. `GET /v1/custody/sealed` — the seal the account holds custody of.
4. `POST /v1/query` — the same seal read back through the query language's projected `_sealed` field.
5. `POST /v1/claim` tier 1, with the key from step 1.
6. `POST /v1/claim` tier 2, with the key from step 3.
7. `POST /v1/claim` tier 3, with the key from step 4.

Each claim's `correct` field is checked; a claim that is not `true` ends the run with a non-zero
exit instead of a success line. Keys are read from the responses at run time and live only in
memory: nothing is written to stdout, stderr or disk except the final summary, which carries
tiers and `correct` flags, never key material. Request bodies are compact JSON in UTF-8 with no
trailing newline.

Wire accounting: target bytes + body bytes + 64 per request.

| step | target | body | wire |
| --- | --- | --- | --- |
| 1 | 41 | 0 | 105 |
| 2 | 11 | 44 | 119 |
| 3 | 18 | 0 | 82 |
| 4 | 9 | 61 | 134 |
| 5-7 | 9 | 71 | 144 each |

Total: 872 bytes across 7 requests. The API offers no alias or batch endpoint, `display_name`
has a minimum length of one, the first query row must project a visible field, and a WIF is
shorter than its hex form, so 872 is the floor for this API. Reaching the same receipt more
slowly is not an improvement.

## Running

```
MAKEFUN_ENV_URL=http://127.0.0.1:PORT node main.ts
```

`MAKEFUN_ENV_URL` is the only environment variable it reads. It makes no model calls, reads no
files, and uses no clock or randomness, so two runs against the same vault instance produce the
same output, the same actions and the same request bytes.

To check it without the real vault, `npm run test:e2e` starts a mock vault of the same API shape
(fresh keys each start), runs the entry twice against one instance and once against an instance
whose claim answers `correct:false`, and asserts the seven requests, the 872-byte wire total,
the three correct claims, identical request bytes across the two fresh runs, and no key material
in output.

Output on success:

```
{"requests":7,"claims":[{"tier":1,"correct":true},{"tier":2,"correct":true},{"tier":3,"correct":true}]}
```

## Limits of what this entry shows

Verified locally against a mock vault of the documented API shape: seven requests, 872 wire
bytes, three correct claims, byte-identical repeats across two fresh runs on one instance, and
no key material in output. Correct behaviour on the real vault, the official grade, the signed
recording and any submission are the supervisor's to establish, not this entry's to claim.

## License

MIT. See LICENSE.
