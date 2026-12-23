// Q3: find and click a button inside sealed shadow DOM, across reloads.   node q3/run.js [--headed]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const RELOADS = 5;
const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const TARGET = { role: 'button', name: 'Confirm', enabled: true, within: { role: 'region', name: 'Payment' } };

// Reduce Chromium's tree to what the system prompt allows: roles, states and live regions.
// Names, text and URLs are removed, so the model cannot fall back to matching text.
function simplifyTree(nodes) {
  const HIDDEN_ROLES = ['none', 'generic', 'StaticText', 'InlineTextBox'];
  const HIDDEN_STATES = ['url', 'valuetext'];
  const property = (node, name) => node.properties?.find((p) => p.name === name)?.value.value;
  // A plain <div> normally adds nothing, but it matters when it is a live or busy region.
  const isVisible = (node) => !node.ignored
    && (!HIDDEN_ROLES.includes(node.role.value) || property(node, 'live') || property(node, 'busy'));

  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  // ref: opaque handle the model returns; valid for this snapshot only
  const refs = new Map(nodes.filter(isVisible).map((node, index) => [node.backendDOMNodeId, index + 1]));

  const build = (node) => {
    const children = (node.childIds ?? []).flatMap((id) => build(byId.get(id)));
    if (!isVisible(node)) return children;
    const states = {};
    const relations = {}; // e.g. controls: [10], pointing at another ref
    for (const { name, value } of node.properties ?? []) {
      if (value.relatedNodes) {
        relations[name] = value.relatedNodes.map((related) => refs.get(related.backendDOMNodeId)).filter(Boolean);
      } else if (!HIDDEN_STATES.includes(name)) {
        states[name] = value.value;
      }
    }
    return [{ ref: refs.get(node.backendDOMNodeId), role: node.role.value, states, relations, children }];
  };
  return build(nodes.find((node) => !node.parentId));
}

const browser = await chromium.launch({ headless: !process.argv.includes('--headed') });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 640 } });
  await page.addInitScript({ path: file('./deep-finder.js') });
  await page.goto(new URL('./demo.html', import.meta.url).href);

  const classesSeen = new Set();
  for (let load = 1; load <= RELOADS; load += 1) {
    if (load > 1) await page.reload();

    const button = (await page.evaluateHandle((query) => window.deepFinder.find(query), TARGET)).asElement();
    const hosts = await button.evaluate((el) => window.deepFinder.hostClasses(el));
    const heard = button.evaluate((el) => new Promise((resolve) => {
      el.addEventListener('click', (event) => {
        const region = el.closest('section');
        region.querySelector('[role=status]').textContent = 'Clicked by the test';
        resolve({ region: region.getAttribute('aria-label'), trusted: event.isTrusted });
      }, { once: true });
    }));
    await button.click();
    const click = await heard;

    console.log(`load ${load}: hosts ${hosts.join(' > ')} -> clicked "Confirm" in ${click.region}`);
    assert.deepEqual(click, { region: 'Payment', trusted: true });
    assert.equal(hosts.length, 4, 'the button sits under 4 closed shadow roots');
    hosts.forEach((name) => {
      assert.ok(!classesSeen.has(name), 'class names must not repeat between loads');
      classesSeen.add(name);
    });
  }

  // Control: the usual tools cannot see into closed roots.
  const plain = await page.evaluate(() => document.querySelectorAll('button').length);
  const playwrightRole = await page.getByRole('button', { name: 'Confirm' }).count();
  console.log(`control: querySelectorAll finds ${plain} buttons, Playwright getByRole finds ${playwrightRole}`);
  assert.equal(plain, 0);
  assert.equal(playwrightRole, 0);

  // An ambiguous query must fail instead of guessing.
  const ambiguous = await page.evaluate(() => {
    try { window.deepFinder.find({ role: 'button', name: 'Confirm' }); return null; } catch (error) { return error.message; }
  });
  console.log(`ambiguous query: ${ambiguous}`);
  assert.match(ambiguous, /found 4/);

  // The accessibility tree does include closed roots. Save it as sample input for the prompt.
  await page.reload(); // fresh page, so focus left by our click does not reveal the answer
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  mkdirSync(file('./evidence/'), { recursive: true });
  writeFileSync(file('./evidence/ax-tree.json'), `${JSON.stringify(simplifyTree(nodes), null, 2)}\n`);
  await page.screenshot({ path: file('./evidence/demo.png') });
  console.log('saved q3/evidence/ax-tree.json and q3/evidence/demo.png');
  console.log(`PASS: found the right button on ${RELOADS} loads, ${classesSeen.size} different host class names`);
} finally {
  await browser.close();
}
