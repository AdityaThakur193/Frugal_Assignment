// Sits between the page and the real WebSocket server using Playwright's routeWebSocket
// (page.route only covers HTTP). It delays every packet and can corrupt chosen ones.
import { decodePacket, encodePacket } from './packet.js';

const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 8000;

export function fibonacci(step) {
  let [current, next] = [1, 1];
  for (let i = 0; i < step; i += 1) [current, next] = [next, current + next];
  return current;
}

export const delayFor = (step) => Math.min(BASE_DELAY_MS * fibonacci(step), MAX_DELAY_MS);

// corruptions: { [seq]: { price: 1e7 } } - fields to overwrite in that packet
export async function interceptStream(page, corruptions, log) {
  const deliveries = [];
  const pending = new Set();
  page.once('close', () => pending.forEach(clearTimeout));

  await page.routeWebSocket('**/stream', (pageSocket) => {
    const serverSocket = pageSocket.connectToServer();

    serverSocket.onMessage((raw) => {
      const receivedAt = performance.now();
      const packet = decodePacket(raw);
      const targetMs = delayFor(packet.seq);
      const corruption = corruptions[packet.seq];
      const outgoing = corruption ? encodePacket({ ...packet, ...corruption }) : raw;

      // This timer IS the injected network latency. The test itself never sleeps.
      const timer = setTimeout(() => {
        pending.delete(timer);
        const actualMs = performance.now() - receivedAt;
        deliveries.push({ seq: packet.seq, targetMs, actualMs });
        log(`[proxy]   packet ${packet.seq}: fib=${fibonacci(packet.seq)} target=${targetMs}ms actual=${actualMs.toFixed(0)}ms`
          + (corruption ? `  CORRUPTED ${JSON.stringify(corruption)}` : ''));
        pageSocket.send(outgoing);
      }, targetMs);
      pending.add(timer);
    });
  });

  return deliveries;
}
