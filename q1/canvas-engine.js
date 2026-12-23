// Coordinate engine, injected into the page before the app loads.
// It knows the tile size and spacing, but NOT where the grid is: that is read from pixels.
// Everything runs on requestAnimationFrame. No timers, no DOM or bounding-box checks.
window.canvasEngine = (() => {
  const GRID = { columns: 3, tileWidth: 150, tileHeight: 90, gap: 20 };
  // One pixel read as a 32-bit number is 0xAABBGGRR. Comparing numbers keeps a full-canvas
  // scan far below one frame; comparing r, g and b separately cost a whole 16 ms frame.
  const STATE_BY_COLOUR = new Map([
    [0xff808080, 'loading'], // rgb(128,128,128)
    [0xff78c800, 'active'],  // rgb(0,200,120)
    [0xff3232dc, 'error'],   // rgb(220,50,50)
  ]);

  const FIRE_AFTER_MS = 30;   // earliest moment we may act after the colour change
  const FIRE_BEFORE_MS = 65;  // later than this, the action chain could overrun 100 ms

  const GIVE_UP_AFTER_MS = 20_000; // longest wait for a packet, so a dead stream cannot hang the test

  let offset = null; // last known grid origin {x, y}, in canvas pixels

  // Resolves just after a frame's callbacks have run, so we read what the app drew in THIS
  // frame. Reading inside our own callback could run before the app's and lag by a frame.
  const nextFrame = () => new Promise((resolve) => {
    requestAnimationFrame(() => scheduler.postTask(resolve, { priority: 'user-blocking' }));
  });

  // Returns a function that throws once the wait has gone on too long.
  function startDeadline(what) {
    const startedAt = performance.now();
    return () => {
      if (performance.now() - startedAt > GIVE_UP_AFTER_MS) throw new Error(`canvasEngine: timed out waiting for ${what}`);
    };
  }

  function readCanvas() {
    const canvas = document.querySelector('canvas');
    const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return { pixels: new Uint32Array(data.buffer), width, height };
  }

  // Grid origin = the left-most and top-most pixel painted in any tile colour.
  function findOffset({ pixels, width, height }) {
    let left = width;
    let top = null;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < left; x += 1) { // only columns further left can improve the result
        if (STATE_BY_COLOUR.has(pixels[y * width + x])) {
          left = x;
          top ??= y;
        }
      }
    }
    return top === null ? null : { x: left, y: top };
  }

  function tileOrigin(tile) {
    const column = tile % GRID.columns;
    const row = Math.floor(tile / GRID.columns);
    return {
      x: offset.x + column * (GRID.tileWidth + GRID.gap),
      y: offset.y + row * (GRID.tileHeight + GRID.gap),
    };
  }

  // The state of a tile is the colour that fills an 8x8 patch in its top-right corner.
  function tileState(image, tile) {
    const origin = tileOrigin(tile);
    const seen = new Set();
    for (let dy = 6; dy < 14; dy += 1) {
      for (let dx = 14; dx > 6; dx -= 1) {
        const x = origin.x + GRID.tileWidth - dx;
        seen.add(STATE_BY_COLOUR.get(image.pixels[(origin.y + dy) * image.width + x]));
      }
    }
    return seen.size === 1 ? [...seen][0] : undefined; // mixed colours: not on the tile
  }

  // The app animates a bar along the top edge every frame. If these pixels stop changing,
  // the canvas has stopped repainting and its coordinates cannot be trusted.
  const heartbeat = (image) => image.pixels.subarray(0, image.width).join();

  // One frame: read the pixels and refresh the grid offset.
  function observe() {
    const image = readCanvas();
    const found = findOffset(image);
    const driftPx = found && offset ? Math.hypot(found.x - offset.x, found.y - offset.y) : 0;
    if (found) offset = found;
    return { image, driftPx, gridVisible: found !== null };
  }

  // Resolves once a tile has gone loading -> active and stayed healthy for 30 ms.
  async function waitForFlip(tile) {
    let sawLoading = false;
    let state;
    let frame;

    const checkDeadline = startDeadline(`tile ${tile} to become active`);

    // Phase 1: watch the patch until it changes colour.
    while (state !== 'active') {
      await nextFrame();
      checkDeadline();
      frame = observe();
      state = tileState(frame.image, tile);
      if (state === 'error') return { fault: 'TILE_IN_ERROR_STATE' };
      if (state === 'loading') sawLoading = true;
      if (state === 'active' && !sawLoading) return { fault: 'MISSED_TRANSITION' };
    }
    const flippedAt = performance.now();
    const driftAtFlip = frame.driftPx;

    // Phase 2: use the 30 ms before firing to prove the frame is live and still in place.
    let previousHeartbeat = heartbeat(frame.image);
    let repainted = false; // did the latest frame repaint? an earlier one proves nothing now
    let driftWhileArming = 0;
    let elapsed = 0;
    while (elapsed < FIRE_AFTER_MS) {
      await nextFrame();
      elapsed = performance.now() - flippedAt;
      frame = observe();
      driftWhileArming += frame.driftPx;
      const currentHeartbeat = heartbeat(frame.image);
      repainted = currentHeartbeat !== previousHeartbeat;
      previousHeartbeat = currentHeartbeat;
    }

    const report = { flippedAt, elapsed, driftAtFlip, driftWhileArming, offset: { ...offset } };
    if (elapsed > FIRE_BEFORE_MS) return { ...report, fault: 'REPAINT_LAG' };
    if (!repainted) return { ...report, fault: 'STALE_FRAME' };
    if (tileState(frame.image, tile) !== 'active') return { ...report, fault: 'COORDINATE_DRIFT' };

    const origin = tileOrigin(tile);
    return {
      ...report,
      fault: null,
      x: origin.x + GRID.tileWidth / 2,
      y: origin.y + GRID.tileHeight / 2,
    };
  }

  // Resolves with the grid offset after 10 consecutive frames that repaint and do not move.
  async function recalibrate() {
    const checkDeadline = startDeadline('a steady grid');
    let healthyFrames = 0;
    let previousHeartbeat = '';
    while (healthyFrames < 10) {
      await nextFrame();
      checkDeadline();
      const { image, driftPx, gridVisible } = observe();
      const currentHeartbeat = heartbeat(image);
      const healthy = gridVisible && currentHeartbeat !== previousHeartbeat && driftPx === 0;
      healthyFrames = healthy ? healthyFrames + 1 : 0;
      previousHeartbeat = currentHeartbeat;
    }
    return { ...offset };
  }

  // Resolves with 'active' or 'error' as soon as the tile stops being grey.
  async function waitForOutcome(tile) {
    const checkDeadline = startDeadline(`tile ${tile} to stop loading`);
    for (;;) {
      await nextFrame();
      checkDeadline();
      const state = tileState(observe().image, tile);
      if (state === 'active' || state === 'error') return state;
    }
  }

  return { waitForFlip, recalibrate, waitForOutcome };
})();
