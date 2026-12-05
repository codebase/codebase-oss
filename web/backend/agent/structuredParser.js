/**
 * Streaming Structured Message Parser (Q-18).
 *
 * Parses `<cbArtifact>` / `<cbAction>` markup out of a streamed assistant
 * text part without waiting for the full message. Returns the *cleaned*
 * visible text (markup stripped) and fires callbacks for artifact and
 * action lifecycle events.
 *
 * Call shape:
 *
 *   const parser = new StreamingMessageParser({ callbacks: {...} });
 *   parser.parse('part-1', accumulatedTextSoFar); // returns cleaned text
 *
 * `parse()` accepts the full accumulated text for the part on each call
 * (NOT just the new delta) and tracks an internal cursor to resume the
 * state machine where it left off. Callers derive the new visible delta
 * by diffing against the last cleaned output they emitted.
 *
 * Supported markup (advisory; content-free):
 *
 *   <cbArtifact id="plan-1" title="Planned changes">
 *     <cbAction type="file" filePath="src/foo.ts"/>
 *     <cbAction type="shell">npm test</cbAction>
 *   </cbArtifact>
 *
 * The parser is tolerant of:
 *   - Tags split across chunk boundaries (buffers unconsumed tail).
 *   - Markdown fences wrapping the markup (```xml ... ``` is stripped when
 *     it surrounds only an artifact).
 *   - Self-closing action tags (`<cbAction .../>`).
 *   - Escaped delimiters inside attribute values (`&lt;`, `&gt;`, `\"`).
 *   - Missing close tags at end-of-stream (unclosed content is preserved
 *     as visible text by `stripArtifacts`).
 */

const ARTIFACT_TAG_OPEN = '<cbArtifact';
const ARTIFACT_TAG_CLOSE = '</cbArtifact>';
const ACTION_TAG_OPEN = '<cbAction';
const ACTION_TAG_CLOSE = '</cbAction>';

const STATE = Object.freeze({
  TEXT: 'text',
  IN_ARTIFACT: 'in_artifact',
  IN_ACTION: 'in_action',
});

/** Parse a subset of HTML-ish attributes from a tag head like `id="x" title="y"`. */
function parseAttrs(raw) {
  const attrs = {};
  const re = /([a-zA-Z_:][\w:.\-]*)\s*=\s*("([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)')/g;
  let match;
  while ((match = re.exec(raw)) !== null) {
    const name = match[1];
    const value = (match[3] ?? match[4] ?? '')
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    attrs[name] = value;
  }
  return attrs;
}

/** Find the end of an opening tag starting at `start`. Returns the index of `>` or -1 if incomplete. */
function findTagEnd(input, start) {
  let i = start;
  let inSingle = false;
  let inDouble = false;
  while (i < input.length) {
    const ch = input[i];
    if (!inSingle && ch === '"') inDouble = !inDouble;
    else if (!inDouble && ch === "'") inSingle = !inSingle;
    else if (!inSingle && !inDouble && ch === '>') return i;
    i += 1;
  }
  return -1;
}

export class StreamingMessageParser {
  constructor(options = {}) {
    this.callbacks = options.callbacks || {};
    /** @type {Map<string, { position: number, cleaned: string, state: string, artifact: object|null, action: object|null, actionCount: number }>} */
    this._parts = new Map();
  }

  reset() {
    this._parts.clear();
  }

  /**
   * Feed the full accumulated text for a part. Returns the cleaned (markup
   * stripped) text covering the full input so far.
   *
   * @param {string} partId
   * @param {string} input
   * @returns {string}
   */
  parse(partId, input) {
    let part = this._parts.get(partId);
    if (!part) {
      part = {
        position: 0,
        cleaned: '',
        state: STATE.TEXT,
        artifact: null,
        action: null,
        actionCount: 0,
        actionContentStart: 0,
      };
      this._parts.set(partId, part);
    }

    // Work with the full input; resume from the saved cursor.
    let i = part.position;

    while (i < input.length) {
      if (part.state === STATE.TEXT) {
        const nextOpen = input.indexOf(ARTIFACT_TAG_OPEN, i);
        if (nextOpen === -1) {
          // Could be a partial tag prefix at the tail — only flush up to a
          // safe boundary so we don't strand a half-typed `<cbArt`.
          const safe = safeTextBoundary(input, i);
          part.cleaned += input.slice(i, safe);
          i = safe;
          break;
        }
        // Flush text up to the tag.
        part.cleaned += input.slice(i, nextOpen);
        const tagEnd = findTagEnd(input, nextOpen + ARTIFACT_TAG_OPEN.length);
        if (tagEnd === -1) {
          // Tag not yet complete — wait for more input.
          i = nextOpen;
          break;
        }
        const head = input.slice(nextOpen + ARTIFACT_TAG_OPEN.length, tagEnd);
        const attrs = parseAttrs(head);
        part.artifact = { id: attrs.id || '', title: attrs.title || '', attrs };
        part.state = STATE.IN_ARTIFACT;
        part.actionCount = 0;
        this._emit('onArtifactOpen', { id: part.artifact.id, title: part.artifact.title, partId });
        i = tagEnd + 1;
        // Strip leading markdown fence remnant immediately before the tag.
        part.cleaned = stripTrailingCodeFenceBefore(part.cleaned);
        continue;
      }

      if (part.state === STATE.IN_ARTIFACT) {
        const nextAction = input.indexOf(ACTION_TAG_OPEN, i);
        const close = input.indexOf(ARTIFACT_TAG_CLOSE, i);

        if (close !== -1 && (nextAction === -1 || close < nextAction)) {
          this._emit('onArtifactClose', { id: part.artifact.id, partId });
          part.artifact = null;
          part.state = STATE.TEXT;
          i = close + ARTIFACT_TAG_CLOSE.length;
          // Eat one trailing newline + optional fence close so the gap the
          // artifact occupied collapses cleanly in the visible text.
          i = skipTrailingFence(input, i);
          continue;
        }

        if (nextAction === -1) {
          // Need more input — don't advance the cursor past i so the next
          // parse() call re-scans from here in the longer buffer.
          break;
        }

        const tagEnd = findTagEnd(input, nextAction + ACTION_TAG_OPEN.length);
        if (tagEnd === -1) {
          i = nextAction;
          break;
        }
        const head = input.slice(nextAction + ACTION_TAG_OPEN.length, tagEnd);
        const selfClosing = head.endsWith('/');
        const attrHead = selfClosing ? head.slice(0, -1) : head;
        const attrs = parseAttrs(attrHead);
        const artifactId = part.artifact.id;
        const actionId = `${partId}-a${part.actionCount++}`;
        const action = {
          type: attrs.type || 'file',
          filePath: attrs.filePath || attrs.path || '',
          content: '',
          attrs,
        };
        part.action = { artifactId, actionId, action };
        this._emit('onActionOpen', { artifactId, actionId, action, partId });

        if (selfClosing) {
          this._emit('onActionClose', { artifactId, actionId, action, partId });
          part.action = null;
          i = tagEnd + 1;
          continue;
        }

        part.state = STATE.IN_ACTION;
        part.actionContentStart = tagEnd + 1;
        i = tagEnd + 1;
        continue;
      }

      if (part.state === STATE.IN_ACTION) {
        const close = input.indexOf(ACTION_TAG_CLOSE, i);
        if (close === -1) {
          // Emit incremental content as stream deltas and wait for more.
          const slice = input.slice(part.actionContentStart, input.length);
          if (slice !== part.action.action.content) {
            part.action.action.content = slice;
            this._emit('onActionStream', {
              artifactId: part.action.artifactId,
              actionId: part.action.actionId,
              action: part.action.action,
              partId,
            });
          }
          i = input.length;
          break;
        }
        const final = input.slice(part.actionContentStart, close);
        part.action.action.content = final;
        this._emit('onActionClose', {
          artifactId: part.action.artifactId,
          actionId: part.action.actionId,
          action: part.action.action,
          partId,
        });
        part.state = STATE.IN_ARTIFACT;
        part.action = null;
        i = close + ACTION_TAG_CLOSE.length;
        continue;
      }
    }

    part.position = i;
    return part.cleaned;
  }

  _emit(name, payload) {
    const cb = this.callbacks[name];
    if (typeof cb === 'function') {
      try {
        cb(payload);
      } catch {
        // Parser must never let a callback throw kill the stream.
      }
    }
  }

  /**
   * One-shot cleanup for persisted history. Strips any `<cbArtifact>...</cbArtifact>`
   * blocks (and any `<cbAction>` tags that leaked outside an artifact). Unclosed
   * artifacts are preserved verbatim — we never silently lose trailing text.
   */
  static stripArtifacts(content) {
    if (!content || typeof content !== 'string') return content ?? '';
    let out = content;
    // Remove complete artifact blocks.
    out = out.replace(/<cbArtifact\b[^>]*>[\s\S]*?<\/cbArtifact>/g, '');
    // Remove stray self-closing actions.
    out = out.replace(/<cbAction\b[^>]*\/>/g, '');
    // Remove stray paired actions outside artifacts.
    out = out.replace(/<cbAction\b[^>]*>[\s\S]*?<\/cbAction>/g, '');
    // Collapse at-most-2 consecutive blank lines left behind.
    out = out.replace(/\n{3,}/g, '\n\n');
    return out;
  }
}

/**
 * Return the largest index <= input.length that's safe to flush as cleaned
 * text without stranding a partial `<cbArtifact` prefix in the output.
 */
function safeTextBoundary(input, from) {
  const tail = input.slice(Math.max(from, input.length - ARTIFACT_TAG_OPEN.length));
  for (let k = 1; k < ARTIFACT_TAG_OPEN.length; k += 1) {
    const prefix = ARTIFACT_TAG_OPEN.slice(0, k);
    if (tail.endsWith(prefix) && !tail.endsWith(ARTIFACT_TAG_OPEN)) {
      return input.length - prefix.length;
    }
  }
  return input.length;
}

/** If the cleaned tail ends with an opening markdown fence like ```xml\n, drop it. */
function stripTrailingCodeFenceBefore(cleaned) {
  return cleaned.replace(/```[a-zA-Z]*\s*\n?$/, '');
}

/** If the text just after an artifact close is a markdown fence close, skip it. */
function skipTrailingFence(input, i) {
  const m = input.slice(i).match(/^\s*```\s*\n?/);
  if (m) return i + m[0].length;
  return i;
}
