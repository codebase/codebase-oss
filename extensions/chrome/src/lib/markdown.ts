// Minimal safe markdown renderer — emits a DocumentFragment so the caller
// can drop it into any container without re-parsing HTML strings. The
// supported syntax is intentionally small:
//   `code`, **bold**, *italic*, ~strike~, [text](https://url),
//   ```code blocks```, @mentions, and bare http(s) URLs.
// Anything else renders as text. This keeps the surface XSS-proof without a
// sanitizer dependency.

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/g;
const MENTION_RE = /@([a-zA-Z0-9_.-]{2,})/g;

function appendText(parent: Node, text: string, mentions?: Set<string>): void {
  if (!text) return;
  const linkified = splitByPattern(text, URL_RE, (match) => {
    const a = document.createElement('a');
    a.href = match;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = match;
    return a;
  });

  for (const part of linkified) {
    if (typeof part !== 'string') { parent.appendChild(part); continue; }
    if (!part) continue;
    const mention = splitByPattern(part, MENTION_RE, (match, captures) => {
      const handle = captures[0];
      const span = document.createElement('span');
      span.className = mentions?.has(handle.toLowerCase()) ? 'mention mention-self' : 'mention';
      span.textContent = match;
      return span;
    });
    for (const m of mention) {
      if (typeof m === 'string') parent.appendChild(document.createTextNode(m));
      else parent.appendChild(m);
    }
  }
}

function splitByPattern(
  text: string,
  re: RegExp,
  build: (match: string, captures: string[]) => HTMLElement,
): Array<string | HTMLElement> {
  const out: Array<string | HTMLElement> = [];
  let last = 0;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(build(m[0], m.slice(1)));
    last = re.lastIndex;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function applyInline(text: string, mentions?: Set<string>): DocumentFragment {
  const frag = document.createDocumentFragment();
  // Inline code first — anything inside backticks is opaque.
  const tokens = text.split(/(`[^`\n]+`)/g);
  for (const tok of tokens) {
    if (!tok) continue;
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      const code = document.createElement('code');
      code.textContent = tok.slice(1, -1);
      frag.appendChild(code);
      continue;
    }
    // Bold / italic / strike / links via simple sequential passes.
    const sub = renderEmphasis(tok, mentions);
    frag.appendChild(sub);
  }
  return frag;
}

function renderEmphasis(text: string, mentions?: Set<string>): DocumentFragment {
  const frag = document.createDocumentFragment();
  // Match the longest delimiter first to disambiguate bold vs italic.
  const re = /(\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|~([^~\n]+)~|\[([^\]]+)\]\((https?:\/\/[^)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) appendText(frag, text.slice(last, m.index), mentions);
    if (m[2] != null) {
      const b = document.createElement('strong');
      appendText(b, m[2], mentions);
      frag.appendChild(b);
    } else if (m[3] != null) {
      const i = document.createElement('em');
      appendText(i, m[3], mentions);
      frag.appendChild(i);
    } else if (m[4] != null) {
      const s = document.createElement('s');
      appendText(s, m[4], mentions);
      frag.appendChild(s);
    } else if (m[5] != null && m[6] != null) {
      const a = document.createElement('a');
      a.href = m[6];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      appendText(a, m[5], mentions);
      frag.appendChild(a);
    }
    last = re.lastIndex;
  }
  if (last < text.length) appendText(frag, text.slice(last), mentions);
  return frag;
}

export function renderMarkdown(source: string, mentions?: Set<string>): DocumentFragment {
  const root = document.createDocumentFragment();
  // Split on fenced blocks first, then process the remaining text by line.
  const blocks = source.split(/```([\s\S]*?)```/g);
  blocks.forEach((part, idx) => {
    if (idx % 2 === 1) {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = part.replace(/^\n+|\n+$/g, '');
      pre.appendChild(code);
      root.appendChild(pre);
      return;
    }
    const lines = part.split('\n');
    lines.forEach((line, i) => {
      root.appendChild(applyInline(line, mentions));
      if (i < lines.length - 1) root.appendChild(document.createElement('br'));
    });
  });
  return root;
}

export function plainPreview(source: string, max = 80): string {
  const stripped = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/~([^~\n]+)~/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length <= max) return stripped;
  return stripped.slice(0, max - 1).trimEnd() + '…';
}
