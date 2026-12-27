# Frugal Testing: AI-Native Software Engineer Intern, Section A

Node.js with Playwright. Each question has its own folder and README.

| Folder | What it proves | Run |
|---|---|---|
| [q1](q1/README.md) | A moving canvas target is found from pixels and clicked 30 to 100 ms after it changes colour, despite delayed packets. Corrupted values are caught | `npm run q1` |
| [q2](q2/README.md) | An identical signed request, resent within 150 ms, is rejected and changes nothing | `npm run q2` |
| [q3](q3/README.md) | The right button is found through 4 closed shadow roots on every reload. Includes the accessibility-tree system prompt | `npm run q3` |

## Setup

Needs Node 20 or newer.

```
npm install
npx playwright install chromium
```

Each command prints its evidence and ends with `PASS`. If any check fails, it stops with the failed assertion and a non-zero exit code. A saved run is in each folder's `evidence/`.

## Videos

One video per question, 1080p, no voiceover. Each shows the live test run, a scroll through all the source, and the AI prompt history.

| Video | Length |
|---|---|
| [videos/q1-walkthrough.mp4](videos/q1-walkthrough.mp4) | 3:55 |
| [videos/q2-walkthrough.mp4](videos/q2-walkthrough.mp4) | 1:49 |
| [videos/q3-walkthrough.mp4](videos/q3-walkthrough.mp4) | 2:08 |

The recordings were automated. The prompt history section is a transcript rendered from the Claude Code session log, not a capture of the app window. Cuts are marked.
