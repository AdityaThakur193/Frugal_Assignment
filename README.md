# Frugal Testing: AI-Native Software Engineer Intern, Section A

Node.js with Playwright. Each question has its own folder and README.

| Folder | Question | Run |
|---|---|---|
| [q1](q1/README.md) | Canvas drift, async race interception, circuit breaker, corrupted data | `npm run q1` |
| [q2](q2/README.md) | HMAC chaining, stateful nonces, replay rejection | `npm run q2` |
| [q3](q3/README.md) | Sealed shadow DOM finder, accessibility-tree system prompt | `npm run q3` |

## Setup

Needs Node 20 or newer.

```
npm install
npx playwright install chromium
```

Each command prints its evidence and ends with `PASS`. If any check fails, it stops with the failed assertion and a non-zero exit code. A saved run is in each folder's `evidence/`.
