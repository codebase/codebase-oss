/**
 * Visual audits run inside the preview page: text contrast, layout rhythm,
 * and per-viewport responsive overflow checks.
 */

import { WORKSPACE_MOBILE_VIEWPORT } from '../qualityViewports.js';

export const DESKTOP_VIEWPORT = { width: 1280, height: 720 };
const TABLET_VIEWPORT = { width: 768, height: 1024 };
const MOBILE_VIEWPORT = WORKSPACE_MOBILE_VIEWPORT;

export async function collectContrastErrors(page, routeUrl) {
  return page.evaluate((url) => {
    function parseColor(value) {
      if (!value || value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
      var m = String(value).match(/rgba?\(([^)]+)\)/i);
      if (m) {
        var parts = m[1].split(',').map(function(part) { return part.trim(); });
        return {
          r: Number(parts[0]) || 0,
          g: Number(parts[1]) || 0,
          b: Number(parts[2]) || 0,
          a: parts.length >= 4 ? Math.max(0, Math.min(1, Number(parts[3]))) : 1,
        };
      }
      function linearToSrgb(v) {
        var n = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
        return Math.round(Math.max(0, Math.min(1, n)) * 255);
      }
      function oklabToRgb(l, a, b, alpha) {
        var l1 = l + 0.3963377774 * a + 0.2158037573 * b;
        var m1 = l - 0.1055613458 * a - 0.0638541728 * b;
        var s1 = l - 0.0894841775 * a - 1.2914855480 * b;
        var ll = l1 * l1 * l1;
        var mm = m1 * m1 * m1;
        var ss = s1 * s1 * s1;
        return {
          r: linearToSrgb(4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss),
          g: linearToSrgb(-1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss),
          b: linearToSrgb(-0.0041960863 * ll - 0.7034186147 * mm + 1.7076147010 * ss),
          a: alpha,
        };
      }
      function numberToken(token) {
        var text = String(token || '').trim();
        if (text.endsWith('%')) return (Number(text.slice(0, -1)) || 0) / 100;
        return Number(text) || 0;
      }
      var ok = String(value).match(/oklab\(([^)]+)\)/i);
      if (ok) {
        var labParts = ok[1].split('/').map(function(part) { return part.trim(); });
        var lab = labParts[0].split(/\s+/);
        return oklabToRgb(numberToken(lab[0]), numberToken(lab[1]), numberToken(lab[2]), labParts[1] ? numberToken(labParts[1]) : 1);
      }
      ok = String(value).match(/oklch\(([^)]+)\)/i);
      if (ok) {
        var lchParts = ok[1].split('/').map(function(part) { return part.trim(); });
        var lch = lchParts[0].split(/\s+/);
        var hue = (Number(lch[2]) || 0) * Math.PI / 180;
        var chroma = numberToken(lch[1]);
        return oklabToRgb(numberToken(lch[0]), chroma * Math.cos(hue), chroma * Math.sin(hue), lchParts[1] ? numberToken(lchParts[1]) : 1);
      }
      return { r: 0, g: 0, b: 0, a: 0 };
    }
    function blend(top, bottom) {
      var a = top.a + bottom.a * (1 - top.a);
      if (a <= 0) return { r: 255, g: 255, b: 255, a: 1 };
      return {
        r: Math.round((top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / a),
        g: Math.round((top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / a),
        b: Math.round((top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / a),
        a,
      };
    }
    function luminance(c) {
      var channels = [c.r, c.g, c.b].map(function(v) {
        v = v / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }
    function contrast(a, b) {
      var l1 = luminance(a);
      var l2 = luminance(b);
      var hi = Math.max(l1, l2);
      var lo = Math.min(l1, l2);
      return (hi + 0.05) / (lo + 0.05);
    }
    function effectiveBackground(el) {
      var bg = { r: 255, g: 255, b: 255, a: 1 };
      var chain = [];
      for (var node = el; node && node.nodeType === 1; node = node.parentElement) {
        chain.push(node);
      }
      chain.reverse();
      for (var i = 0; i < chain.length; i++) {
        var style = window.getComputedStyle(chain[i]);
        var color = parseColor(style.backgroundColor);
        if (color.a === 0 && style.backgroundImage && style.backgroundImage !== 'none') {
          color = parseColor(style.backgroundImage);
        }
        if (color.a > 0) bg = blend(color, bg);
      }
      return bg;
    }
    function selector(el) {
      if (!el || !el.tagName) return 'unknown';
      var parts = [];
      for (var node = el; node && node.nodeType === 1 && parts.length < 4; node = node.parentElement) {
        var part = node.tagName.toLowerCase();
        if (node.id) {
          part += '#' + node.id;
          parts.unshift(part);
          break;
        }
        if (node.classList && node.classList.length) {
          part += '.' + Array.from(node.classList).slice(0, 2).join('.');
        }
        parts.unshift(part);
      }
      return parts.join(' > ');
    }
    function classHint(el) {
      if (!el || !el.classList || el.classList.length === 0) return '';
      var classes = Array.from(el.classList).filter(function(name) {
        return /^(?:dark:)?text-(?:slate|gray|zinc|neutral|stone|emerald|green|blue|sky|cyan|violet|purple|amber|yellow|red|rose)-\d{2,3}$/.test(name)
          || /^text-\[\d+(?:px|rem|em|%)\]$/.test(name);
      }).slice(0, 6);
      if (classes.length === 0) return '';
      return ' source classes ' + classes.map(function(name) { return '.' + name; }).join(' ');
    }
    var walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    var failures = [];
    var checked = 0;
    while (walker.nextNode() && checked < 500) {
      var text = String(walker.currentNode.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (text.length < 2) continue;
      var el = walker.currentNode.parentElement;
      if (!el) continue;
      var style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
      if (el.closest('[aria-hidden="true"],script,style,noscript,svg')) continue;
      var rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      checked++;
      var fg = parseColor(style.color);
      if (fg.a === 0) continue;
      var bg = effectiveBackground(el);
      var ratio = contrast(fg, bg);
      var fontSize = parseFloat(style.fontSize) || 16;
      var fontWeight = parseInt(style.fontWeight, 10) || 400;
      var large = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      var min = large ? 3 : 4.5;
      if (ratio + 0.01 < min) {
        failures.push(selector(el) + classHint(el) + ' contrast ' + ratio.toFixed(2) + ':1 below WCAG AA ' + min + ':1 at ' + url + ' — "' + text.slice(0, 80) + '"');
        if (failures.length >= 12) break;
      }
    }
  return failures;
  }, routeUrl).catch((err) => [`contrast audit failed at ${routeUrl}: ${err?.message || String(err)}`]);
}

export async function collectLayoutRhythmErrors(page, routeUrl) {
  return page.evaluate((url) => {
    function visible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
      var rect = el.getBoundingClientRect();
      var visibleWidth = Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);
      return rect.width >= 1 && rect.height >= 1
        && visibleWidth >= Math.min(16, rect.width * 0.1);
    }
    function selector(el) {
      if (!el || !el.tagName) return 'unknown';
      var parts = [];
      for (var node = el; node && node.nodeType === 1 && parts.length < 4; node = node.parentElement) {
        var part = node.tagName.toLowerCase();
        if (node.id) {
          part += '#' + node.id;
          parts.unshift(part);
          break;
        }
        if (node.classList && node.classList.length) {
          part += '.' + Array.from(node.classList).slice(0, 2).join('.');
        }
        parts.unshift(part);
      }
      return parts.join(' > ');
    }
    function label(el) {
      return String([
        el.getAttribute && el.getAttribute('aria-label'),
        el.getAttribute && el.getAttribute('title'),
        el.textContent,
      ].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim().slice(0, 80);
    }
    function fullWidth(rect) {
      return rect.width >= window.innerWidth * 0.70;
    }
    function fullWidthInteractiveBands() {
      var main = document.querySelector('main') || document.body;
      if (!main) return [];
      var candidates = Array.from(main.children);
      Array.from(main.children).forEach(function(child) {
        candidates.push.apply(candidates, Array.from(child.children || []));
      });
      return candidates.filter(function(el) {
        if (!visible(el)) return false;
        if (el.closest('header, footer, nav, aside')) return false;
        var style = window.getComputedStyle(el);
        if (style.position === 'fixed') return false;
        var rect = el.getBoundingClientRect();
        if (!fullWidth(rect)) return false;
        var interactive = Array.from(el.querySelectorAll('a[href],button,input,select,textarea,[role="button"],[role="link"]')).filter(visible);
        return interactive.length > 0 && String(el.textContent || '').replace(/\s+/g, ' ').trim().length > 2;
      });
    }

    var failures = [];
    fullWidthInteractiveBands().forEach(function(band) {
      if (failures.length >= 8) return;
      var rect = band.getBoundingClientRect();
      var interactive = Array.from(band.querySelectorAll('a[href],button,input,select,textarea,[role="button"],[role="link"]')).filter(visible)[0];
      var targetRect = interactive ? interactive.getBoundingClientRect() : rect;
      if (rect.height < 44) {
        failures.push('compressed full-width action band at ' + url + ': ' + selector(band) + ' is only ' + Math.round(rect.height) + 'px tall; navigation/breadcrumb rows need at least 44px of vertical hit area and breathing room.');
      } else if (targetRect.height < 32) {
        failures.push('undersized action target at ' + url + ': "' + label(interactive) + '" is only ' + Math.round(targetRect.height) + 'px tall inside ' + selector(band) + '; add vertical padding or min-height so the row feels intentional.');
      }

      var controls = Array.from(band.querySelectorAll('a[href],button,[role="button"],[role="link"],[role="tab"],[role="menuitem"]')).filter(visible);
      var menuLike = controls.length >= 2 && rect.height >= 44 && rect.height <= 112;
      if (menuLike) {
        var controlRects = controls.map(function(control) { return control.getBoundingClientRect(); });
        var minTop = controlRects.reduce(function(min, item) { return Math.min(min, item.top); }, Infinity);
        var maxBottom = controlRects.reduce(function(max, item) { return Math.max(max, item.bottom); }, -Infinity);
        var topGap = minTop - rect.top;
        var bottomGap = rect.bottom - maxBottom;
        var rowCenter = (minTop + maxBottom) / 2;
        var bandCenter = (rect.top + rect.bottom) / 2;
        var centers = controlRects.map(function(item) { return (item.top + item.bottom) / 2; });
        var centerSpread = Math.max.apply(null, centers) - Math.min.apply(null, centers);
        if (topGap >= 0 && bottomGap >= 0 && Math.abs(topGap - bottomGap) > 6) {
          failures.push('asymmetric menu row spacing at ' + url + ': ' + selector(band) + ' has ' + Math.round(topGap) + 'px above controls and ' + Math.round(bottomGap) + 'px below; menus/tabs/filter bars should center controls with equal vertical padding.');
        } else if (Math.abs(rowCenter - bandCenter) > 4) {
          failures.push('off-center menu row at ' + url + ': controls in ' + selector(band) + ' sit ' + Math.round(Math.abs(rowCenter - bandCenter)) + 'px away from vertical center; align the row and parent with items-center/equal padding.');
        } else if (centerSpread > 4) {
          failures.push('misaligned menu controls at ' + url + ': controls in ' + selector(band) + ' have a ' + Math.round(centerSpread) + 'px vertical center spread; menu items should share one baseline/centerline.');
        }
      }
    });

    Array.from(document.querySelectorAll('main section, main article')).forEach(function(section) {
      if (failures.length >= 8 || !visible(section)) return;
      var rect = section.getBoundingClientRect();
      if (!fullWidth(rect) || rect.height < 180) return;
      var descendants = Array.from(section.querySelectorAll('h1,h2,h3,h4,p,button,input,select,textarea,li,span,img,video,canvas,svg')).filter(visible);
      if (descendants.length < 5) return;
      var maxBottom = descendants.reduce(function(max, el) {
        return Math.max(max, el.getBoundingClientRect().bottom);
      }, rect.top);
      var bottomGap = rect.bottom - maxBottom;
      if (bottomGap >= 0 && bottomGap < 20) {
        failures.push('insufficient section bottom spacing at ' + url + ': ' + selector(section) + ' leaves only ' + Math.round(bottomGap) + 'px after its last visible content; add bottom padding so content does not feel clipped.');
      }
    });

    return failures;
  }, routeUrl).catch((err) => [`layout audit failed at ${routeUrl}: ${err?.message || String(err)}`]);
}

export async function collectResponsiveViewportErrors(page, routeUrl, viewport, label) {
  await page.setViewportSize(viewport).catch(() => {});
  // Generated navigation drawers commonly use 300ms translate transitions.
  // Measuring halfway through that transition reports an intentionally hidden
  // drawer as partially clipped. Let short responsive transitions settle while
  // keeping genuine stationary overflow and clipped controls as hard failures.
  await page.waitForTimeout(400).catch(() => {});

  return page.evaluate(({ url, viewportWidth, viewportLabel }) => {
    function visible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
      var rect = el.getBoundingClientRect();
      var visibleWidth = Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);
      return rect.width >= 1 && rect.height >= 1
        && visibleWidth >= Math.min(16, rect.width * 0.1);
    }
    function rendered(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var style = window.getComputedStyle(el);
      var rect = el.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none'
        && Number(style.opacity) > 0 && rect.width >= 1 && rect.height >= 1;
    }
    function selector(el) {
      if (!el || !el.tagName) return 'unknown';
      var parts = [];
      for (var node = el; node && node.nodeType === 1 && parts.length < 4; node = node.parentElement) {
        var part = node.tagName.toLowerCase();
        if (node.id) {
          part += '#' + node.id;
          parts.unshift(part);
          break;
        }
        if (node.classList && node.classList.length) {
          part += '.' + Array.from(node.classList).slice(0, 2).join('.');
        }
        parts.unshift(part);
      }
      return parts.join(' > ');
    }
    function text(el) {
      return String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    }
    function meaningful(el) {
      if (!visible(el)) return false;
      if (el.closest('script,style,noscript,template,[aria-hidden="true"]')) return false;
      if (el.matches('a[href],button,input,select,textarea,[role="button"],[role="link"],[role="tab"],img,picture,video,canvas,svg')) {
        return true;
      }
      var tag = String(el.tagName || '').toUpperCase();
      var content = text(el);
      if (!content) return false;
      if (/^(H1|H2|H3|H4|H5|H6|P|LI|LABEL|TD|TH|SPAN|STRONG|SMALL)$/.test(tag)) return true;
      var rect = el.getBoundingClientRect();
      return rect.width >= window.innerWidth * 0.65 && content.length >= 8;
    }
    function insideContainedHorizontalScroller(el, viewport) {
      for (var parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        var style = window.getComputedStyle(parent);
        if (!/^(auto|scroll)$/.test(style.overflowX)) continue;
        var rect = parent.getBoundingClientRect();
        if (rect.left >= -1 && rect.right <= viewport + 1 && parent.scrollWidth > parent.clientWidth + 1) {
          return true;
        }
      }
      return false;
    }

    var failures = [];
    var viewport = Math.max(1, window.innerWidth || viewportWidth);
    var root = document.documentElement;
    var body = document.body;
    var scrollWidth = Math.max(root ? root.scrollWidth || 0 : 0, body ? body.scrollWidth || 0 : 0);

    var overflowCandidates = Array.from(document.querySelectorAll('body *'))
      .filter(rendered)
      .map(function(el) {
        var rect = el.getBoundingClientRect();
        var rightOverflow = Math.max(0, rect.right - viewport);
        var leftOverflow = Math.max(0, -rect.left);
        return { el: el, rect: rect, overflow: Math.max(rightOverflow, leftOverflow), side: rightOverflow >= leftOverflow ? 'right' : 'left' };
      })
      .filter(function(item) {
        return item.overflow > 1 && !insideContainedHorizontalScroller(item.el, viewport);
      })
      .sort(function(a, b) { return b.overflow - a.overflow; });

    if (scrollWidth > viewport + 2) {
      var structural = overflowCandidates.find(function(item) { return item.side === 'right'; });
      var structuralEvidence = structural
        ? ' Widest visible element: ' + selector(structural.el) + ' extends ' + Math.round(structural.overflow) + 'px past the ' + structural.side + ' edge.'
        : '';
      failures.push(viewportLabel + ' horizontal overflow at ' + url + ': document scrollWidth is ' + Math.round(scrollWidth) + 'px in a ' + Math.round(viewport) + 'px viewport; fix content width instead of relying on horizontal scroll.' + structuralEvidence);
    }

    var offenders = overflowCandidates.filter(function(item) { return meaningful(item.el); });

    var seen = new Set();
    offenders.forEach(function(item) {
      if (failures.length >= 8) return;
      var sel = selector(item.el);
      if (seen.has(sel)) return;
      seen.add(sel);
      failures.push(viewportLabel + ' clipped content at ' + url + ': ' + sel + ' extends ' + Math.round(item.overflow) + 'px past the ' + item.side + ' edge of a ' + Math.round(viewport) + 'px viewport; add min-w-0/w-full/max-w-full, wrap long labels, or reduce responsive gaps/padding.');
    });

    Array.from(document.querySelectorAll('button,a[href],input,select,textarea,[role="button"],[role="tab"]'))
      .filter(visible)
      .forEach(function(control) {
        if (failures.length >= 8) return;
        // SVG data marks (for example keyboard-focusable chart bars) may live
        // inside an intentionally contained horizontal chart scroller. Their
        // SVG bounding boxes can cross the viewport while the scroller itself
        // remains fully visible and keyboard focus scrolls the mark into view.
        // Keep strict clipping checks for HTML controls and uncontained SVG.
        if (control.namespaceURI === 'http://www.w3.org/2000/svg'
          && insideContainedHorizontalScroller(control, viewport)) return;
        var rect = control.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= viewport) return;
        var rightOverflow = Math.max(0, rect.right - viewport);
        var leftOverflow = Math.max(0, -rect.left);
        var overflow = Math.max(rightOverflow, leftOverflow);
        if (overflow <= 2) return;
        var sel = selector(control);
        var label = String(control.getAttribute('aria-label') || text(control) || control.tagName)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80);
        if (seen.has(sel)) return;
        var key = 'control:' + sel + ':' + label;
        if (seen.has(key)) return;
        seen.add(key);
        var side = rightOverflow >= leftOverflow ? 'right' : 'left';
        failures.push(viewportLabel + ' clipped control at ' + url + ': ' + sel + ' "' + label + '" extends ' + Math.round(overflow) + 'px past the ' + side + ' edge of a ' + Math.round(viewport) + 'px viewport; keep the complete actionable control visible without relying on horizontal scrolling.');
      });

    return failures;
  }, {
    url: routeUrl,
    viewportWidth: viewport.width,
    viewportLabel: label,
  }).catch((err) => [`${label} viewport audit failed at ${routeUrl}: ${err?.message || String(err)}`]);
}

export async function collectResponsiveViewportSuite(page, routeUrl) {
  return [
    ...await collectResponsiveViewportErrors(page, routeUrl, DESKTOP_VIEWPORT, 'desktop'),
    ...await collectResponsiveViewportErrors(page, routeUrl, TABLET_VIEWPORT, 'tablet'),
    ...await collectResponsiveViewportErrors(page, routeUrl, MOBILE_VIEWPORT, 'mobile'),
  ];
}
