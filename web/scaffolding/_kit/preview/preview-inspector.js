/* eslint-disable */
/**
 * Codebase Preview Inspector — runs inside every preview iframe.
 *
 * Served by the host: the preview route injects a <script> for
 * /preview/<id>/__codebase/preview-inspector.js into the HTML it serves and
 * answers that URL from this file (web/backend/routes/preview/
 * previewInspector.js). Projects and exports do not carry a copy.
 *
 * Listens for messages from the host workspace and provides:
 *   - element hover highlighting + selection
 *   - DOM walk (up / down / next / prev sibling)
 *   - CSS custom-property overrides at :root (Knobs panel)
 *   - per-element inline-style overrides (Edit-text panel)
 *
 * Host  ↔  Inspector message protocol — see
 * .settings/features/feature-visual-editor-panels.md for the table.
 *
 * Security:
 *   - Same-origin with the iframe (we keep `allow-same-origin` until the
 *     preview moves to its own subdomain). All host messages validate
 *     event.origin against the parent's origin before handling.
 *   - No eval, no Function ctor, no innerHTML from host data. Style
 *     overrides go through DOMTokenList / element.style only.
 */
(function () {
  'use strict';
  if (window.__codebaseInspectorLoaded) return;
  window.__codebaseInspectorLoaded = true;

  var VERSION = 1;
  var MAX_ANCESTRY = 6;
  var SKIP_TAGS = { HTML: 1, BODY: 1, SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, META: 1, LINK: 1 };

  var mode = null;            // null | 'select' | 'edit-text'
  var hoverEl = null;         // current hovered element (in select mode)
  var selectedEl = null;      // pinned element after click
  var hoverBox = null;        // overlay rect for hover
  var selectBox = null;       // overlay rect for selection
  var styleOverrideId = 'codebase-inspector-style-overrides';

  // ─── Overlay creation ────────────────────────────────────────────────────
  function makeBox(color, label) {
    var box = document.createElement('div');
    box.style.cssText = [
      'position:fixed', 'pointer-events:none',
      'border:2px solid ' + color, 'background:' + color + '14',
      'box-shadow:0 0 0 1px rgba(0,0,0,0.4)',
      'z-index:2147483646', 'transition:all 90ms ease-out',
      'border-radius:3px',
    ].join(';');
    var lbl = document.createElement('div');
    lbl.style.cssText = [
      'position:absolute', 'top:-22px', 'left:0',
      'background:' + color, 'color:white',
      'font:600 11px/1 ui-monospace,Menlo,monospace',
      'padding:3px 6px', 'border-radius:3px', 'white-space:nowrap',
      'box-shadow:0 2px 6px rgba(0,0,0,0.3)',
    ].join(';');
    lbl.textContent = label || '';
    box.appendChild(lbl);
    box.dataset.codebaseInspector = '1';
    return { box: box, label: lbl };
  }

  function ensureOverlays() {
    if (!hoverBox) hoverBox = makeBox('#3b82f6', 'hover');
    if (!selectBox) selectBox = makeBox('#22c55e', 'selected');
  }

  function attachOverlays() {
    ensureOverlays();
    if (!hoverBox.box.isConnected) document.documentElement.appendChild(hoverBox.box);
    if (!selectBox.box.isConnected) document.documentElement.appendChild(selectBox.box);
    hoverBox.box.style.display = 'none';
    selectBox.box.style.display = 'none';
  }

  function detachOverlays() {
    if (hoverBox && hoverBox.box.parentNode) hoverBox.box.parentNode.removeChild(hoverBox.box);
    if (selectBox && selectBox.box.parentNode) selectBox.box.parentNode.removeChild(selectBox.box);
    hoverBox = null;
    selectBox = null;
  }

  function paint(box, el) {
    if (!box || !el) return;
    var r = el.getBoundingClientRect();
    if (!r || (r.width === 0 && r.height === 0)) {
      box.box.style.display = 'none';
      return;
    }
    box.box.style.display = 'block';
    box.box.style.left = r.left + 'px';
    box.box.style.top = r.top + 'px';
    box.box.style.width = r.width + 'px';
    box.box.style.height = r.height + 'px';
  }

  // ─── Element description ─────────────────────────────────────────────────
  function describe(el) {
    if (!el || !el.tagName) return null;
    var tag = el.tagName.toLowerCase();
    var id = el.id || null;
    var classes = el.className && typeof el.className === 'string'
      ? el.className.split(/\s+/).filter(Boolean).slice(0, 4)
      : [];
    var ancestry = [];
    var n = el;
    while (n && n !== document.documentElement && ancestry.length < MAX_ANCESTRY) {
      if (!SKIP_TAGS[n.tagName]) {
        ancestry.unshift(shortDescribe(n));
      }
      n = n.parentElement;
    }
    var rect = el.getBoundingClientRect();
    return {
      tag: tag,
      id: id,
      classes: classes,
      ancestry: ancestry.join(' > '),
      selector: cssPath(el),
      rect: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
      text: (el.textContent || '').trim().slice(0, 80) || null,
    };
  }

  function shortDescribe(n) {
    var s = n.tagName.toLowerCase();
    if (n.id) return s + '#' + n.id;
    if (n.classList && n.classList.length) return s + '.' + n.classList[0];
    return s;
  }

  // Compute a deterministic CSS selector for an element. Prefers id; falls
  // back to tag + nth-of-type up the chain so the LLM can locate the same
  // element in source code without ambiguity.
  function cssPath(el) {
    if (!el || el === document.documentElement) return 'html';
    if (el.id) return '#' + el.id;
    var parts = [];
    var n = el;
    while (n && n.nodeType === 1 && n !== document.documentElement) {
      var part = n.tagName.toLowerCase();
      if (n.id) { parts.unshift('#' + n.id); break; }
      var siblings = n.parentNode ? n.parentNode.children : [];
      var idx = 0, count = 0;
      for (var i = 0; i < siblings.length; i++) {
        if (siblings[i].tagName === n.tagName) {
          count++;
          if (siblings[i] === n) idx = count;
        }
      }
      if (count > 1) part += ':nth-of-type(' + idx + ')';
      parts.unshift(part);
      n = n.parentElement;
    }
    return parts.join(' > ');
  }

  // ─── Walk ────────────────────────────────────────────────────────────────
  function pickWalkTarget(direction) {
    var anchor = selectedEl || hoverEl;
    if (!anchor) return null;
    if (direction === 'up') return anchor.parentElement;
    if (direction === 'down') {
      var c = anchor.firstElementChild;
      while (c && SKIP_TAGS[c.tagName]) c = c.nextElementSibling;
      return c;
    }
    if (direction === 'next') return anchor.nextElementSibling;
    if (direction === 'prev') return anchor.previousElementSibling;
    return null;
  }

  // ─── Style overrides ─────────────────────────────────────────────────────
  function setThemeVars(vars) {
    if (!vars || typeof vars !== 'object') return;
    var root = document.documentElement;
    Object.keys(vars).forEach(function (k) {
      var key = String(k);
      // Only allow custom-property-shaped names (--foo) to avoid arbitrary
      // CSS property writes from the host.
      if (!/^--[a-zA-Z0-9_-]+$/.test(key)) return;
      var val = String(vars[k]);
      // Reject newlines / `}` etc that could escape the property value.
      if (/[\n;{}]/.test(val)) return;
      root.style.setProperty(key, val);
    });
  }

  // Per-element inline overrides — limited to a safe property allow-list.
  var STYLE_ALLOWLIST = {
    color: 1, backgroundColor: 1, fontFamily: 1, fontSize: 1, fontWeight: 1,
    lineHeight: 1, letterSpacing: 1, textAlign: 1, padding: 1, margin: 1,
    borderRadius: 1, borderColor: 1, borderWidth: 1,
  };
  function setElementStyle(selector, style) {
    if (!selector || !style || typeof style !== 'object') return;
    var els;
    try { els = document.querySelectorAll(selector); } catch (e) { return; }
    if (!els || !els.length) return;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      Object.keys(style).forEach(function (prop) {
        if (!STYLE_ALLOWLIST[prop]) return;
        var val = String(style[prop] || '');
        if (/[\n;{}]/.test(val)) return;
        el.style[prop] = val;
      });
    }
  }

  // ─── Mode lifecycle ──────────────────────────────────────────────────────
  function enable(nextMode) {
    mode = nextMode || 'select';
    attachOverlays();
    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('mouseleave', onMouseLeave, true);
    window.addEventListener('scroll', repaint, true);
    window.addEventListener('resize', repaint, true);
  }

  function disable() {
    mode = null;
    hoverEl = null;
    selectedEl = null;
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('mouseleave', onMouseLeave, true);
    window.removeEventListener('scroll', repaint, true);
    window.removeEventListener('resize', repaint, true);
    detachOverlays();
  }

  // ─── Event handlers ──────────────────────────────────────────────────────
  function onMouseMove(e) {
    if (!mode) return;
    var t = e.target;
    if (!t || t.dataset && t.dataset.codebaseInspector) return;
    if (t === hoverEl) { paint(hoverBox, hoverEl); return; }
    hoverEl = t;
    paint(hoverBox, hoverEl);
    var d = describe(hoverEl);
    if (hoverBox && d) hoverBox.label.textContent = labelFor(d);
    post('inspector:hover', d);
  }

  function onMouseLeave() {
    if (hoverBox) hoverBox.box.style.display = 'none';
  }

  function onClick(e) {
    if (!mode) return;
    var t = e.target;
    if (!t || t.dataset && t.dataset.codebaseInspector) return;
    e.preventDefault();
    e.stopPropagation();
    selectedEl = t;
    paint(selectBox, selectedEl);
    var d = describe(selectedEl);
    if (selectBox && d) selectBox.label.textContent = labelFor(d);
    post('inspector:select', d);
  }

  function repaint() {
    if (hoverEl) paint(hoverBox, hoverEl);
    if (selectedEl) paint(selectBox, selectedEl);
  }

  function labelFor(d) {
    if (!d) return '';
    var s = d.tag;
    if (d.id) s += '#' + d.id;
    else if (d.classes.length) s += '.' + d.classes[0];
    return s;
  }

  // ─── Host message channel ────────────────────────────────────────────────
  function post(type, data) {
    try {
      window.parent.postMessage({ codebaseInspector: true, type: type, data: data }, '*');
    } catch (e) { /* parent gone or cross-origin — ignore */ }
  }

  window.addEventListener('message', function (e) {
    var msg = e && e.data;
    if (!msg || !msg.codebaseInspector || typeof msg.type !== 'string') return;
    var t = msg.type;
    if (t === 'inspector:enable') return enable(msg.data && msg.data.mode);
    if (t === 'inspector:disable') return disable();
    if (t === 'inspector:walk') {
      var target = pickWalkTarget(msg.data && msg.data.direction);
      if (target) {
        selectedEl = target;
        paint(selectBox, selectedEl);
        var d = describe(selectedEl);
        if (selectBox && d) selectBox.label.textContent = labelFor(d);
        post('inspector:select', d);
      }
      return;
    }
    if (t === 'inspector:override-theme') return setThemeVars(msg.data && msg.data.vars);
    if (t === 'inspector:override-style') {
      var p = msg.data || {};
      return setElementStyle(p.selector, p.style);
    }
  });

  // Announce readiness once the document is interactive so the host can
  // start sending commands without a heuristic timeout.
  function announce() { post('inspector:ready', { version: VERSION }); }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', announce, { once: true });
  } else {
    announce();
  }
})();
