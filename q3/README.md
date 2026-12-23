# Q3: Sealed shadow DOM and the accessibility tree

## Run

```
npm run q3                  # a few seconds
npm run q3 -- --headed      # visible browser
```

## Part 1: the finding strategy

| File | Job |
|---|---|
| `demo.html` | Two panels, each under 4 nested **closed** shadow roots. Class names and panel order change on reload |
| `deep-finder.js` | The strategy |
| `run.js` | Reloads 5 times and clicks the right button each time |

1. **Open the seal.** A closed root is hidden from `element.shadowRoot`, but `attachShadow()` returns it once. The script is injected before the page loads, wraps `attachShadow()` and remembers each root. The page still gets a closed root.
2. **Walk everything.** Go depth first through normal children and shadow roots, keeping each element's ancestors.
3. **Match on meaning.** Use role, accessible name, enabled state and the surrounding landmark. Never classes, ids, tag paths or position.
4. **Refuse to guess.** Anything other than exactly one match is an error.

Limits:
- It must be injected before the page's scripts run.
- Closed roots written directly in HTML (`<template shadowrootmode="closed">`) never call `attachShadow()`, so it cannot see them. The browser's accessibility tree still can.
- Hidden elements are skipped. Role and name rules cover common elements, not the full ARIA specification.

## Part 2: the system prompt

[`system-prompt.md`](system-prompt.md) makes an LLM find elements from the accessibility tree alone. It forbids IDs, XPaths, text matching and CSS selectors, and sets a 10-step reasoning procedure with a required self-check.

`run.js` saves a matching input, `evidence/ax-tree.json`, with names and text removed so the model cannot match on them. To try it, use the goal "Submit the numeric amount". The right answer is the button that is not disabled in the region containing the `spinbutton`.

## What the output proves

| Log line | Proves |
|---|---|
| `load 1..5: hosts c... > c... -> clicked "Confirm" in Payment` | The right button was found every time, with new class names on each load |
| `querySelectorAll finds 0 buttons, Playwright getByRole finds 0` | Standard tools cannot see into these closed roots |
| `expected 1 match ... found 4` | An unclear query fails instead of clicking something random |

Saved run: `evidence/run.log`, `evidence/demo.png`, `evidence/ax-tree.json`.

## Video checklist

- [ ] Run `npm run q3`
- [ ] Point out the class names changing on every load
- [ ] Point out the control line where standard tools find 0 buttons
- [ ] Show the final `PASS`
- [ ] Scroll through all source: `run.js`, `deep-finder.js`, `demo.html`, `system-prompt.md`
- [ ] Optional: paste the system prompt and `ax-tree.json` into an LLM and show its answer
- [ ] Show the AI prompt history
