// HMAC chaining, shared by the client and the server:
//   step 1  sessionKey = HMAC-SHA512(sharedSecret, challengeToken \n serverTimestamp)
//   step 2  mac        = HMAC-SHA512(sessionKey, rawBody \n microTimestamp \n salt)
// The key comes from the previous response, so each request is chained to the one before it.
import { createHmac } from 'node:crypto';

export function computeMac({ secret, challengeToken, serverTimestamp, rawBody, microTimestamp, salt }) {
  const sessionKey = createHmac('sha512', secret).update(`${challengeToken}\n${serverTimestamp}`).digest();
  return createHmac('sha512', sessionKey)
    .update(rawBody) // exact bytes on the wire, never re-serialised JSON
    .update(`\n${microTimestamp}\n${salt}`)
    .digest('hex');
}

// Unix time in whole microseconds, as a string.
export const nowMicros = () => String(Math.round((performance.timeOrigin + performance.now()) * 1000));
