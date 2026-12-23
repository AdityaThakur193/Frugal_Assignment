# Q2: Replay testing, stateful nonces and HMAC chaining

## Run

```
npm run q2      # about 1 s; starts and stops its own server
```

## How it works

| File | Job |
|---|---|
| `crypto.js` | The HMAC-SHA512 chain and the microsecond clock |
| `server.js` | Express mock API that issues challenges, checks `X-Frugal-Mac` and rejects replays |
| `run.js` | The test: create, update, replay, assert |

1. **POST** creates a transaction. The response headers carry `X-Transaction-Id`, `X-Challenge-Token` and `X-Server-Timestamp`.
2. **Sign:**
   - `sessionKey = HMAC-SHA512(sharedSecret, challengeToken + serverTimestamp)`
   - `X-Frugal-Mac = HMAC-SHA512(sessionKey, rawBody + microTimestamp + salt)`
   - Parts are separated by newlines. The key comes from the previous response, which is the chaining.
3. **PUT** updates the transaction. The server accepts the MAC once, remembers it, and issues a new challenge.
4. **Replay** sends the same frozen packet again: same body, timestamp, salt and MAC.

| Server check | Response |
|---|---|
| MAC was already used | 409 |
| Timestamp more than 5 s off, or challenge unknown or already used | 422 |
| MAC does not match | 401 |
| Security headers missing or malformed, or body is not a JSON object | 400 |

"Within exactly 150 ms" is read as: the replay must be sent and answered no later than 150 ms after the PUT response. The test asserts this.

## What the output proves

| Log line | Proves |
|---|---|
| `[REPLAY] 409 {"error":"REPLAY_DETECTED"}` | The identical packet was rejected. The test also checks that the data did not change |
| `answered +..ms after the PUT (limit 150ms)` | The replay finished inside the window |
| `[ALERT] HIGH-RISK DATA-MUTATION VULNERABILITY` | The second run turns the replay checks **off on purpose** (signatures are still checked). The replay returns 200 and changes data, so the alert fires |

Saved run: `evidence/run.log`.

## Video checklist

- [ ] Run `npm run q2`
- [ ] Point out the ID, challenge and server timestamp read from the POST headers
- [ ] Point out the 409 and the time after the PUT
- [ ] Explain that the alert comes from the control run with protection off
- [ ] Show the final `PASS`
- [ ] Scroll through all source: `run.js`, `crypto.js`, `server.js`
- [ ] Show the AI prompt history
