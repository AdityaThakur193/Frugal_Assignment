// Finds elements by meaning (role, accessible name, state, surrounding landmark) through any
// depth of shadow DOM. It never looks at classes, ids, tag paths or positions.
// Must be injected before the page's own scripts, so that it can see closed roots.
window.deepFinder = (() => {
  // A closed root is hidden from element.shadowRoot, but attachShadow() still returns it once.
  // Remember it privately; the page still gets the closed root it asked for.
  const roots = new WeakMap();
  const originalAttachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function attachShadow(options) {
    const root = originalAttachShadow.call(this, options);
    roots.set(this, root);
    return root;
  };

  const INPUT_ROLES = { number: 'spinbutton', checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button' };
  const TAG_ROLES = { button: 'button', select: 'combobox', textarea: 'textbox', nav: 'navigation', main: 'main', dialog: 'dialog' };

  function roleOf(element) {
    const explicit = element.getAttribute('role');
    if (explicit) return explicit.trim().split(/\s+/)[0];
    const tag = element.localName;
    if (tag === 'input') return INPUT_ROLES[element.type] ?? 'textbox';
    if (tag === 'a') return element.hasAttribute('href') ? 'link' : null;
    if (tag === 'section') return nameOf(element) ? 'region' : null; // per ARIA, only when named
    return TAG_ROLES[tag] ?? null;
  }

  const NAMED_BY_CONTENT = ['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'option'];

  // A short version of the accessible-name algorithm: labelledby, aria-label, <label>, own text.
  function nameOf(element) {
    const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      const scope = element.getRootNode(); // references never cross a shadow boundary
      return clean(labelledBy.split(/\s+/).map((ref) => scope.getElementById(ref)?.textContent).join(' '));
    }
    if (element.hasAttribute('aria-label')) return clean(element.getAttribute('aria-label'));
    if (element.labels?.length) return clean([...element.labels].map((label) => label.textContent).join(' '));
    if (element.localName === 'input') return ['button', 'submit'].includes(element.type) ? clean(element.value) : '';
    if (element.localName === 'section') return ''; // roleOf() asks for this name, so stop here
    return NAMED_BY_CONTENT.includes(roleOf(element)) ? clean(element.textContent) : '';
  }

  const isDisabled = (element) => element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true';

  // Assistive technology cannot reach these elements, so they must never match.
  const isHidden = (element, ancestors) =>
    !element.checkVisibility({ visibilityProperty: true })
    || [element, ...ancestors].some((node) => node.getAttribute('aria-hidden') === 'true');

  // Depth-first walk that yields each element with its ancestors, stepping through shadow roots.
  function* walk(node, ancestors = []) {
    for (const element of node.children) {
      yield { element, ancestors };
      const path = [...ancestors, element];
      const root = element.shadowRoot ?? roots.get(element);
      if (root) yield* walk(root, path);
      yield* walk(element, path);
    }
  }

  const matches = (element, { role, name }) =>
    (!role || roleOf(element) === role) && (!name || nameOf(element) === name);

  // query: { role, name, enabled, within: { role, name } }
  // Returns exactly one element. Guessing between several would click the wrong thing.
  function find(query) {
    const found = [...walk(document)].filter(({ element, ancestors }) =>
      matches(element, query)
      && !isHidden(element, ancestors)
      && (query.enabled === undefined || isDisabled(element) !== query.enabled)
      && (!query.within || ancestors.some((ancestor) => matches(ancestor, query.within))));
    if (found.length !== 1) {
      throw new Error(`deepFinder: expected 1 match for ${JSON.stringify(query)}, found ${found.length}`);
    }
    return found[0].element;
  }

  // Class names of the shadow hosts above an element, outermost first. For logging only.
  function hostClasses(target) {
    const { ancestors } = [...walk(document)].find(({ element }) => element === target);
    return ancestors.filter((ancestor) => roots.has(ancestor)).map((host) => host.className);
  }

  return { find, hostClasses };
})();
