# Q1: Canvas state drift and async race interception

## Run

```
npm run q1                  # headless, about 20 s
npm run q1 -- --headed      # visible browser, best for the video
```

The target is a local canvas page (`board.html`) fed by a binary WebSocket stream, which the assignment allows.

## How it works

| File | Job |
|---|---|
| `server.js`, `packet.js` | Serve the page and stream one 24-byte packet per second |
| `board.html` | App under test: a 3x3 grid of tiles drawn on a canvas |
| `stream-proxy.js` | Intercepts the stream, adds the Fibonacci delay, corrupts chosen packets |
| `canvas-engine.js` | Runs in the page; finds the grid and the colour change from pixels, on `requestAnimationFrame` |
| `circuit-breaker.js` | Stops interactions after repeated faults until the grid is measured again |
| `run.js` | The test: fires the actions, checks results, prints evidence |

- **Interception:** Playwright's `page.routeWebSocket`. `page.route` handles HTTP only, so it cannot see WebSocket frames.
- **Delay:** 1000 ms x Fibonacci step, capped: 1, 1, 2, 3, 5, 8, 8, 8, 8 seconds. The proxy timer is the injected latency; the test never sleeps.
- **Finding the target:** the engine knows tile size and spacing but not the grid position. Each frame it finds the top-left tile-coloured pixel and updates the offsets. The grid moves on every packet, so fixed coordinates would miss.
- **Timing:** measured from the app's first paint of the active colour to the arrival of each input event. The 30 ms before firing is used to check that the canvas is live and in place.
- **Actions:** sent as real mouse input through a CDP session, back to back, to stay inside 100 ms. They can share a millisecond in the log because the browser delivers them together in one frame.

## What the output proves

| Log line | Proves |
|---|---|
| `[proxy] ... target=... actual=...` | Every packet was held for the required delay |
| `[action] tile 0: ... hover@..ms drag@..ms click@..ms` | All three actions landed on the right tile within 30 to 100 ms |
| `tile 2: grid drifted 134px while arming, offsets updated` | Drift during the interaction was corrected before clicking |
| `tile 3: REPAINT_LAG, refused to click` | A 150 ms main-thread freeze was caught |
| `tile 4: STALE_FRAME, refused to click` | A canvas that stopped repainting was caught |
| `[breaker] CLOSED -> OPEN -> HALF_OPEN -> CLOSED` | Two faults in a row opened the breaker; the next good interaction closed it |
| `verdict=ERROR_BOUNDARY` | `1e7` and a fractional balance each raised a structured error, and other tiles kept working |
| `verdict=SILENT_ACCEPTANCE` | With validation off, the same values were shown as normal. This control shows the check can detect both outcomes |

Drift, lag and stale frames are triggered on purpose by `CHAOS` in `board.html`, so every run shows them.

Saved run: `evidence/run.log`, `evidence/validation-on.png`, `evidence/validation-off.png`.

**If it fails with `WINDOW_MISSED`:** the machine was too busy to act within 100 ms. Close heavy apps and run it again.

## Video checklist

- [ ] Run `npm run q1 -- --headed` with the browser and terminal both visible
- [ ] Point out the growing `[proxy]` delays
- [ ] Point out one `[action]` line and its 30 to 100 ms timings
- [ ] Point out tile 2 (drift fixed), tiles 3 and 4 (refused), and the breaker opening and closing
- [ ] Compare `ERROR_BOUNDARY` in part 1 with `SILENT_ACCEPTANCE` in part 2
- [ ] Show the final `PASS`
- [ ] Scroll through all source: `run.js`, `canvas-engine.js`, `circuit-breaker.js`, `stream-proxy.js`, `board.html`, `server.js`, `packet.js`
- [ ] Show the AI prompt history
