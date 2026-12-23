// Q2: HMAC-chained update followed by an identical replay.   node q2/run.js
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request } from 'playwright';
import { computeMac, nowMicros } from './crypto.js';
import { startServer } from './server.js';

const REPLAY_WINDOW_MS = 150;
const secret = randomBytes(32).toString('hex'); // fresh for each run, nothing secret in the repo

async function runScenario({ vulnerable }) {
  console.log(`\n=== Server with replay protection ${vulnerable ? 'OFF (control case)' : 'ON'} ===`);
  const server = await startServer({ secret, vulnerable });
  const api = await request.newContext({ baseURL: server.url });

  try {
    // Step 1: create the transaction; everything needed next is in the response headers.
    const created = await api.post('/transactions', { data: { amount: 2500, currency: 'INR' } });
    assert.equal(created.status(), 201);
    const {
      'x-transaction-id': id,
      'x-challenge-token': challengeToken,
      'x-server-timestamp': serverTimestamp,
    } = created.headers();
    console.log(`[POST]   201 id=${id}`);
    console.log(`         challenge=${challengeToken.slice(0, 16)}... serverTimestamp=${serverTimestamp}`);

    // Step 2: sign the update with a key derived from step 1.
    const rawBody = Buffer.from(JSON.stringify({ amount: 9900 }));
    const microTimestamp = nowMicros();
    const salt = randomBytes(16).toString('hex');
    const mac = computeMac({ secret, challengeToken, serverTimestamp, rawBody, microTimestamp, salt });
    const packet = Object.freeze({
      method: 'PUT',
      data: rawBody,
      headers: Object.freeze({
        'Content-Type': 'application/json',
        'X-Challenge-Token': challengeToken,
        'X-Micro-Timestamp': microTimestamp,
        'X-Salt': salt,
        'X-Frugal-Mac': mac,
      }),
    });
    console.log(`[SIGN]   microTimestamp=${microTimestamp} salt=${salt}`);
    console.log(`         X-Frugal-Mac=${mac.slice(0, 32)}... (${mac.length} hex chars)`);

    const updated = await api.fetch(`/transactions/${id}`, packet);
    const putFinishedAt = performance.now();
    assert.equal(updated.status(), 200);
    console.log(`[PUT]    200 version=${server.versionOf(id)}`);

    // Step 3: send the same frozen packet again, straight away.
    const versionBeforeReplay = server.versionOf(id);
    const replaySentAt = performance.now();
    const replayed = await api.fetch(`/transactions/${id}`, packet);
    const answeredAfterMs = performance.now() - putFinishedAt;
    const status = replayed.status();
    const mutated = server.versionOf(id) !== versionBeforeReplay;
    console.log(`[REPLAY] ${status} ${await replayed.text()}`);
    console.log(`         sent +${(replaySentAt - putFinishedAt).toFixed(2)}ms, answered +${answeredAfterMs.toFixed(2)}ms after the PUT (limit ${REPLAY_WINDOW_MS}ms)`);

    if (status === 200 || status === 201) {
      console.error(`[ALERT]  HIGH-RISK DATA-MUTATION VULNERABILITY: replay returned ${status}, data mutated=${mutated}`);
    }
    // Checked after the alert, so a slow replay can never hide a vulnerability.
    assert.ok(answeredAfterMs <= REPLAY_WINDOW_MS, 'the replay must complete inside the 150 ms window');
    return { status, mutated };
  } finally {
    await api.dispose();
    server.close();
  }
}

const secure = await runScenario({ vulnerable: false });
assert.ok([409, 422].includes(secure.status), `replay must be rejected with 409 or 422, got ${secure.status}`);
assert.equal(secure.mutated, false, 'a rejected replay must not change data');

const control = await runScenario({ vulnerable: true });
assert.equal(control.status, 200, 'the unprotected server should accept the replay');
assert.equal(control.mutated, true);

console.log('\nPASS: replay rejected when protected; alert raised when protection is removed');
