// Tiny DOM helpers. Keeps view code readable without pulling in a framework.

export type Child = Node | string | number | false | null | undefined;
export type Attrs = Record<string, unknown> & {
  on?: Record<string, EventListenerOrEventListenerObject>;
  dataset?: Record<string, string>;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, raw] of Object.entries(attrs)) {
    if (raw == null || raw === false) continue;
    if (key === 'on' && typeof raw === 'object') {
      for (const [evt, fn] of Object.entries(raw as Record<string, EventListenerOrEventListenerObject>)) {
        el.addEventListener(evt, fn);
      }
      continue;
    }
    if (key === 'dataset' && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw as Record<string, string>)) {
        (el.dataset as DOMStringMap)[k] = v;
      }
      continue;
    }
    if (key === 'class' || key === 'className') {
      el.className = String(raw);
      continue;
    }
    if (key === 'style' && typeof raw === 'object') {
      Object.assign((el as HTMLElement).style, raw as Partial<CSSStyleDeclaration>);
      continue;
    }
    if (key in el) {
      try { (el as unknown as Record<string, unknown>)[key] = raw; continue; } catch { /* fall through */ }
    }
    el.setAttribute(key, String(raw));
  }
  for (const child of children.flat(2)) {
    if (child == null || child === false) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function $<T extends HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`missing element: ${sel}`);
  return el;
}

export function maybe$<T extends HTMLElement>(sel: string, root: ParentNode = document): T | null {
  return root.querySelector<T>(sel);
}
