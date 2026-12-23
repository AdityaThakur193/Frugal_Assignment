// Mock transaction API. vulnerable: true skips the replay checks, to prove the test can catch it.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { computeMac, nowMicros } from './crypto.js';

const MAX_CLOCK_SKEW_MICROS = 5_000_000; // 5 s
const HEX_SHA512 = /^[0-9a-f]{128}$/;

export async function startServer({ secret, vulnerable = false }) {
  const transactions = new Map(); // id -> { data, version, challenge }
  const acceptedMacs = new Set(); // every MAC that has already changed data

  // Single-use nonce. Every successful response hands out the one needed for the next request.
  function issueChallenge(transaction, res) {
    transaction.challenge = { token: randomBytes(32).toString('hex'), serverTimestamp: nowMicros() };
    res.set('X-Challenge-Token', transaction.challenge.token);
    res.set('X-Server-Timestamp', transaction.challenge.serverTimestamp);
  }

  const app = express();
  app.use(express.raw({ type: 'application/json' })); // keep the raw bytes for the MAC

  app.post('/transactions', (req, res) => {
    const id = randomUUID();
    const transaction = { data: JSON.parse(req.body), version: 1 };
    transactions.set(id, transaction);
    issueChallenge(transaction, res);
    res.set('X-Transaction-Id', id).status(201).json({ version: transaction.version });
  });

  app.put('/transactions/:id', (req, res) => {
    const transaction = transactions.get(req.params.id);
    if (!transaction) return res.status(404).json({ error: 'UNKNOWN_TRANSACTION' });

    const mac = req.get('X-Frugal-Mac') ?? '';
    const microTimestamp = req.get('X-Micro-Timestamp') ?? '';
    const salt = req.get('X-Salt') ?? '';
    const challengeToken = req.get('X-Challenge-Token') ?? '';
    if (!HEX_SHA512.test(mac) || !/^\d{16}$/.test(microTimestamp) || !salt || !challengeToken) {
      return res.status(400).json({ error: 'MALFORMED_SECURITY_HEADERS' });
    }

    if (!vulnerable) {
      if (acceptedMacs.has(mac)) return res.status(409).json({ error: 'REPLAY_DETECTED' });

      if (Math.abs(Number(nowMicros()) - Number(microTimestamp)) > MAX_CLOCK_SKEW_MICROS) {
        return res.status(422).json({ error: 'STALE_TIMESTAMP' });
      }
      if (challengeToken !== transaction.challenge.token) {
        return res.status(422).json({ error: 'CHALLENGE_ALREADY_USED_OR_UNKNOWN' });
      }
      const expected = computeMac({
        secret, challengeToken, serverTimestamp: transaction.challenge.serverTimestamp,
        rawBody: req.body, microTimestamp, salt,
      });
      if (!timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(expected, 'hex'))) {
        return res.status(401).json({ error: 'BAD_MAC' });
      }
      // No await between the check above and this line, so two parallel replays cannot both pass.
      acceptedMacs.add(mac);
    }

    transaction.data = { ...transaction.data, ...JSON.parse(req.body) };
    transaction.version += 1;
    issueChallenge(transaction, res);
    res.status(200).json({ version: transaction.version });
  });

  const http = await new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
  return {
    url: `http://127.0.0.1:${http.address().port}`,
    versionOf: (id) => transactions.get(id).version, // lets the test check state, not just status codes
    close: () => { http.closeAllConnections(); http.close(); },
  };
}
