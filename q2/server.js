// Mock transaction API. vulnerable: true skips only the two replay checks (signatures are
// still verified), to prove the test can catch an accepted replay.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { computeMac, nowMicros } from './crypto.js';

const MAX_CLOCK_SKEW_MICROS = 5_000_000; // 5 s
const HEX_SHA512 = /^[0-9a-f]{128}$/;

function parseObject(body) {
  try {
    const value = JSON.parse(body);
    return typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export async function startServer({ secret, vulnerable = false }) {
  const transactions = new Map(); // id -> { data, version, challenges }
  const acceptedMacs = new Set(); // every MAC that has already changed data

  // Single-use nonce. Every successful response hands out the one needed for the next request.
  function issueChallenge(transaction, res) {
    const token = randomBytes(32).toString('hex');
    const serverTimestamp = nowMicros();
    transaction.challenges.set(token, { serverTimestamp, used: false });
    res.set('X-Challenge-Token', token);
    res.set('X-Server-Timestamp', serverTimestamp);
  }

  const app = express();
  app.use(express.raw({ type: 'application/json' })); // keep the raw bytes for the MAC

  app.post('/transactions', (req, res) => {
    const data = parseObject(req.body);
    if (!data) return res.status(400).json({ error: 'INVALID_JSON' });

    const id = randomUUID();
    const transaction = { data, version: 1, challenges: new Map() };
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

    // Replay check 1: this exact MAC has already changed data.
    if (!vulnerable && acceptedMacs.has(mac)) return res.status(409).json({ error: 'REPLAY_DETECTED' });

    // Always on: the request must be fresh and correctly signed.
    if (Math.abs(Number(nowMicros()) - Number(microTimestamp)) > MAX_CLOCK_SKEW_MICROS) {
      return res.status(422).json({ error: 'STALE_TIMESTAMP' });
    }
    const challenge = transaction.challenges.get(challengeToken);
    if (!challenge) return res.status(422).json({ error: 'UNKNOWN_CHALLENGE' });
    const expected = computeMac({
      secret, challengeToken, serverTimestamp: challenge.serverTimestamp,
      rawBody: req.body, microTimestamp, salt,
    });
    if (!timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(expected, 'hex'))) {
      return res.status(401).json({ error: 'BAD_MAC' });
    }

    // Replay check 2: a new signature cannot reuse an old challenge.
    if (!vulnerable && challenge.used) return res.status(422).json({ error: 'CHALLENGE_ALREADY_USED' });

    const changes = parseObject(req.body);
    if (!changes) return res.status(400).json({ error: 'INVALID_JSON' });

    // There is no await in this handler, so two parallel replays cannot both pass the checks.
    acceptedMacs.add(mac);
    challenge.used = true;
    transaction.data = { ...transaction.data, ...changes };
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
