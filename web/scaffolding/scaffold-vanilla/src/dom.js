// @ts-check
/**
 * Tiny DOM helpers. No framework, no virtual DOM — just the 5 utilities
 * that remove 80% of the ceremony when writing a static page by hand.
 *
 * This file is plain JS that runs directly in the browser. The `@ts-check`
 * pragma above + the repo `tsconfig.json` give it full TypeScript safety
 * through JSDoc — no build step, no transpile.
 */

/**
 * querySelector shorthand. Returns null when nothing matches.
 * @template {Element} T
 * @param {string} selector
 * @param {ParentNode} [root]
 * @returns {T | null}
 */
export const $ = (selector, root = document) => /** @type {T | null} */ (root.querySelector(selector));

/**
 * querySelectorAll shorthand returning a real array.
 * @template {Element} T
 * @param {string} selector
 * @param {ParentNode} [root]
 * @returns {T[]}
 */
export const $$ = (selector, root = document) =>
  /** @type {T[]} */ (Array.from(root.querySelectorAll(selector)));

/**
 * @typedef {() => void} Disposer
 */

/**
 * addEventListener shorthand with optional delegation via a selector.
 * Returns a disposer so callers can cleanly remove the listener.
 *
 *   on(button, 'click', () => {...})
 *   on(document, 'click', '.btn', (e, target) => {...})
 *
 * @overload
 * @param {EventTarget} target
 * @param {string} type
 * @param {(event: Event) => void} handler
 * @returns {Disposer}
 *
 * @overload
 * @param {EventTarget} target
 * @param {string} type
 * @param {string} selector
 * @param {(event: Event, match: Element) => void} handler
 * @returns {Disposer}
 *
 * @param {EventTarget} target
 * @param {string} type
 * @param {string | ((event: Event) => void)} selectorOrHandler
 * @param {((event: Event, match: Element) => void)=} maybeHandler
 * @returns {Disposer}
 */
export function on(target, type, selectorOrHandler, maybeHandler) {
  if (typeof selectorOrHandler === 'function') {
    const handler = selectorOrHandler;
    target.addEventListener(type, handler);
    return () => target.removeEventListener(type, handler);
  }
  const selector = selectorOrHandler;
  const handler = /** @type {(event: Event, match: Element) => void} */ (maybeHandler);
  /** @param {Event} event */
  const delegated = (event) => {
    const eventTarget = /** @type {Element | null} */ (event.target);
    const match = eventTarget?.closest?.(selector) ?? null;
    if (match && target instanceof Node && target.contains(match)) handler(event, match);
  };
  target.addEventListener(type, delegated);
  return () => target.removeEventListener(type, delegated);
}

/**
 * @typedef {Record<string, unknown>} ElProps
 *   Keys interpreted specially: `class`/`className` (string | string[]),
 *   `style` (CSSStyleDeclaration partial), `dataset` (object),
 *   `onClick` / `onInput` / … (event handlers), `html` (innerHTML).
 *   Everything else is set as a property (if it exists on the element)
 *   or an attribute.
 *
 * Arrays are validated recursively at runtime so nested groups remain strict.
 * @typedef {Node | string | number | null | false | unknown[]} ElChild
 */

/**
 * Normalize a renderable child and reject accidental disposer callbacks.
 * Silently stringifying a function produces a superficially valid page with
 * missing sections, which is much harder for preview QA to diagnose.
 *
 * @param {unknown} child
 * @param {string} helper
 * @returns {Node | string | null}
 */
function renderableChild(child, helper) {
  if (child == null || child === false) return null;
  if (child instanceof Node) return child;
  if (typeof child === 'string' || typeof child === 'number') return String(child);

  const kind = typeof child === 'function' ? 'a function' : `an invalid ${typeof child}`;
  throw new TypeError(
    `${helper} received ${kind} child. Component and section builders must return a DOM Node; `
    + 'keep event cleanup callbacks separate.',
  );
}

/**
 * Flatten conditional child groups while preserving strict rejection of
 * callbacks and arbitrary objects. Nested arrays are a natural result of
 * expressions such as `condition ? [icon, label] : null`.
 *
 * @param {unknown} child
 * @param {string} helper
 * @param {(Node | string)[]} [result]
 * @param {WeakSet<object>} [activeArrays]
 * @returns {(Node | string)[]}
 */
function collectRenderableChildren(child, helper, result = [], activeArrays = new WeakSet()) {
  if (Array.isArray(child)) {
    if (activeArrays.has(child)) {
      throw new TypeError(`${helper} received a cyclic child array.`);
    }
    activeArrays.add(child);
    for (const nested of child) {
      collectRenderableChildren(nested, helper, result, activeArrays);
    }
    activeArrays.delete(child);
    return result;
  }
  const renderable = renderableChild(child, helper);
  if (renderable != null) result.push(renderable);
  return result;
}

/**
 * Create an element declaratively.
 *
 *   el('button', { class: 'btn', onClick: () => {} }, 'Click me')
 *   el('div', { class: 'card' }, [el('h2', null, 'Title'), el('p', null, 'Body')])
 *
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {ElProps | null} [props]
 * @param {ElChild | ElChild[]} [children]
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, props = null, children = null) {
  const isSvg = String(tag) === 'svg';
  const node = isSvg
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);
  let deferredSelectValue;
  let hasDeferredSelectValue = false;

  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (!isSvg && String(tag) === 'select' && key === 'value') {
        // A select discards a value that does not match an option yet. Apply
        // controlled state after its option children have been appended.
        deferredSelectValue = value;
        hasDeferredSelectValue = true;
      } else if (key === 'class' || key === 'className') {
        const className = Array.isArray(value) ? value.filter(Boolean).join(' ') : /** @type {string} */ (value);
        if (isSvg) node.setAttribute('class', className);
        else /** @type {HTMLElement} */ (node).className = className;
      } else if (key === 'style' && typeof value === 'object' && value !== null) {
        Object.assign(node.style, value);
      } else if (key === 'dataset' && typeof value === 'object' && value !== null) {
        Object.assign(node.dataset, value);
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), /** @type {EventListener} */ (value));
      } else if (key === 'html') {
        node.innerHTML = /** @type {string} */ (value);
      } else if (isSvg) {
        node.setAttribute(key, String(value));
      } else if (key in node && typeof value !== 'object') {
        try {
          /** @type {any} */ (node)[key] = value;
        } catch {
          // Some reflected HTML properties are read-only (for example
          // HTMLInputElement.list). Their corresponding attributes are valid.
          node.setAttribute(key, String(value));
        }
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }

  if (children != null) {
    for (const child of collectRenderableChildren(children, 'el()')) node.append(child);
  }
  if (hasDeferredSelectValue) {
    /** @type {HTMLSelectElement} */ (node).value = String(deferredSelectValue);
  }

  return /** @type {HTMLElementTagNameMap[K]} */ (/** @type {unknown} */ (node));
}

/**
 * Replace a container's contents with one or more nodes.
 * @param {Element} container
 * @param {ElChild | ElChild[]} content
 * @returns {void}
 */
export function mount(container, content) {
  const renderable = collectRenderableChildren(content, 'mount()');
  container.replaceChildren(...renderable);
}
