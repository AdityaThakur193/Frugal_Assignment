// Q1: canvas drift + async race interception.   node q1/run.js [--headed]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { CircuitBreaker } from './circuit-breaker.js';
import { startServer } from './server.js';
import { delayFor, interceptStream } from './stream-proxy.js';

const DRAG_PX = 15;
const WINDOW_MS = { min: 30, max: 100 };
const EVIDENCE_DIR = fileURLToPath(new URL('./evidence/', import.meta.url));

const startedAt = performance.now();
const log = (message) => console.log(`${((performance.now() - startedAt) / 1000).toFixed(2).padStart(6)}s ${message}`);

async function openBoard(browser, url, corruptions) {
  const page = await browser.newPage({ viewport: { width: 800, height: 640 } });
  await page.addInitScript({ path: fileURLToPath(new URL('./canvas-engine.js', import.meta.url)) });
  const deliveries = await interceptStream(page, corruptions, log);
  await page.goto(url);
  return { page, deliveries };
}

// hover -> drag 15 px on x -> click, as real browser input. The commands are sent back to back
// (CDP keeps their order) because awaiting each one would waste the 100 ms budget.
async function fireChain(cdp, { x, y }) {
  const mouse = (type, mouseX, pressed = false) =>
    cdp.send('Input.dispatchMouseEvent', {
      type, x: mouseX, y,
      button: pressed ? 'left' : 'none',
      buttons: pressed && type !== 'mouseReleased' ? 1 : 0,
      clickCount: pressed && type !== 'mouseMoved' ? 1 : 0,
    });
  const endX = x + DRAG_PX;
  await Promise.all([
    mouse('mouseMoved', x),
    mouse('mousePressed', x, true),
    mouse('mouseMoved', endX, true),
    mouse('mouseReleased', endX, true),
    mouse('mousePressed', endX, true),
    mouse('mouseReleased', endX, true),
  ]);
}

// One guarded interaction: wait for the colour flip, fire, then check what the app received.
async function interactWithTile(page, cdp, tile) {
  const target = await page.evaluate((index) => window.canvasEngine.waitForFlip(index), tile);
  if (target.fault) {
    log(`[engine]  tile ${tile}: ${target.fault}, refused to click`);
    return target;
  }
  if (target.driftWhileArming > 0) {
    log(`[engine]  tile ${tile}: grid drifted ${target.driftWhileArming.toFixed(0)}px while arming, offsets updated`);
  }
  await fireChain(cdp, target);

  const audit = await page.evaluate(() => window.board.audit);
  const paintedAt = audit.find((entry) => entry.type === 'painted' && entry.tile === tile).at;
  const chain = audit
    .filter((entry) => entry.type !== 'painted' && entry.at > paintedAt)
    // In a headed run your own mouse can cross the canvas; keep only the hover we sent.
    .filter((entry) => entry.type !== 'hover' || (entry.x === target.x && entry.y === target.y))
    .map((entry) => ({ ...entry, reactionMs: entry.at - paintedAt }));

  const timings = chain.map((e) => `${e.type}@${e.reactionMs.toFixed(0)}ms`).join(' ');
  log(`[action]  tile ${tile}: grid offset (${target.offset.x},${target.offset.y}) ${timings}`);

  const landed = chain.map((e) => e.type).join() === 'hover,drag,click'
    && chain.every((e) => e.tile === tile && e.trusted)
    && chain[1].dx === DRAG_PX;
  if (!landed) return { ...target, chain, fault: 'COORDINATE_DRIFT' };

  const inWindow = chain.every((e) => e.reactionMs >= WINDOW_MS.min && e.reactionMs <= WINDOW_MS.max);
  return { ...target, chain, fault: inWindow ? null : 'WINDOW_MISSED' };
}

// Pixels say which way the UI went; the alert holds the structured details.
async function classifyCorruption(page, tile) {
  const colour = await page.evaluate((index) => window.canvasEngine.waitForOutcome(index), tile);
  const { errors, model } = await page.evaluate((index) => ({
    errors: [...document.querySelectorAll('[role=alert] pre')].map((el) => JSON.parse(el.textContent)),
    model: window.board.tiles[index],
  }), tile);
  const error = errors.find((entry) => entry.tile === tile);
  const verdict = colour === 'error' && error ? 'ERROR_BOUNDARY' : 'SILENT_ACCEPTANCE';
  log(`[corrupt] tile ${tile}: pixels=${colour} verdict=${verdict} ${JSON.stringify(error ?? { price: model.price, balance: model.balance })}`);
  return { verdict, error, model };
}

async function partOne(browser, url) {
  log('--- Part 1: drift, delays, breaker and corruption, with UI validation ON ---');
  const { page, deliveries } = await openBoard(browser, url, { 7: { price: 1e7 }, 8: { balance: 58_000.4567 } });
  const cdp = await page.context().newCDPSession(page);

  const breaker = new CircuitBreaker({
    threshold: 2,
    log,
    heal: async () => {
      const offset = await page.evaluate(() => window.canvasEngine.recalibrate());
      log(`[engine]  recalibrated from pixels, grid offset is now (${offset.x},${offset.y})`);
    },
  });

  const results = [];
  for (let tile = 0; tile <= 6; tile += 1) {
    results.push(await breaker.run(() => interactWithTile(page, cdp, tile)));
  }
  const badPrice = await classifyCorruption(page, 7);
  const badBalance = await classifyCorruption(page, 8);
  await page.screenshot({ path: `${EVIDENCE_DIR}validation-on.png` });

  assert.deepEqual(
    results.map((r) => r.fault),
    [null, null, null, 'REPAINT_LAG', 'STALE_FRAME', null, null],
    'tiles 3 and 4 must be refused, every other tile must be hit inside 30-100 ms',
  );
  assert.ok(results[2].driftWhileArming > 0, 'tile 2 must have drifted mid-interaction');
  assert.deepEqual(breaker.history, ['CLOSED', 'OPEN', 'HALF_OPEN', 'CLOSED']);
  assert.deepEqual(deliveries.map((d) => d.targetMs), [1000, 1000, 2000, 3000, 5000, 8000, 8000, 8000, 8000]);
  // Node timers may fire up to 1 ms early
  assert.ok(deliveries.every((d) => d.actualMs >= delayFor(d.seq) - 1), 'no packet may arrive early');
  assert.equal(badPrice.verdict, 'ERROR_BOUNDARY');
  assert.equal(badPrice.error.code, 'PRICE_OUT_OF_RANGE');
  assert.equal(badBalance.verdict, 'ERROR_BOUNDARY');
  assert.equal(badBalance.error.code, 'BALANCE_NOT_WHOLE_PAISE');
  await page.close();
}

async function partTwo(browser, url) {
  log('--- Part 2: same corruption with UI validation OFF (control case) ---');
  const { page } = await openBoard(browser, `${url}?guard=off`, { 0: { price: 1e7 }, 1: { balance: 51_000.4567 } });
  const badPrice = await classifyCorruption(page, 0);
  const badBalance = await classifyCorruption(page, 1);
  await page.screenshot({ path: `${EVIDENCE_DIR}validation-off.png` });

  assert.equal(badPrice.verdict, 'SILENT_ACCEPTANCE');
  assert.equal(badPrice.model.price, 1e7);
  assert.equal(badBalance.verdict, 'SILENT_ACCEPTANCE');
  assert.equal(badBalance.model.balance, 51_000.4567);
  await page.close();
}

mkdirSync(EVIDENCE_DIR, { recursive: true });
const server = await startServer();
const browser = await chromium.launch({ headless: !process.argv.includes('--headed') });
try {
  await partOne(browser, server.url);
  await partTwo(browser, server.url);
  log('PASS: all Q1 assertions held');
} finally {
  await browser.close();
  server.close();
}
