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
 * @typedef {Node | string | number | null | false} ElChild
 */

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
  const node = document.createElement(tag);

  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'class' || key === 'className') {
        node.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : /** @type {string} */ (value);
      } else if (key === 'style' && typeof value === 'object' && value !== null) {
        Object.assign(node.style, value);
      } else if (key === 'dataset' && typeof value === 'object' && value !== null) {
        Object.assign(node.dataset, value);
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), /** @type {EventListener} */ (value));
      } else if (key === 'html') {
        const fragment = document.createRange().createContextualFragment(/** @type {string} */ (value));
        node.replaceChildren(fragment);
      } else if (key in node && typeof value !== 'object') {
        /** @type {any} */ (node)[key] = value;
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }

  if (children != null) {
    const list = Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child == null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }

  return node;
}

/**
 * Replace a container's contents with one or more nodes.
 * @param {Element} container
 * @param {Node | Node[]} content
 * @returns {void}
 */
export function mount(container, content) {
  const list = Array.isArray(content) ? content : [content];
  container.replaceChildren(...list.filter(Boolean));
}
