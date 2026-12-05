/**
 * DOM audits run on every crawled preview route: hydration, links,
 * rendered content, SEO, document structure, accessibility, and JSON-LD.
 */

/**
 * Next can server-render a complete-looking page even when its client runtime
 * never hydrates at the namespaced preview URL. In that state buttons focus
 * but have no React event handlers. Treat that as a hard interaction failure.
 */
export async function collectHydrationErrors(page, routeUrl) {
  return page.evaluate((url) => {
    var isNext = Array.from(document.querySelectorAll('script[src]')).some(function(script) {
      return String(script.getAttribute('src') || '').includes('/_next/static/');
    });
    if (!isNext) return [];

    var controls = Array.from(document.querySelectorAll(
      'button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"]',
    )).filter(function(element) {
      var style = window.getComputedStyle(element);
      var rect = element.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden'
        && Number(style.opacity) > 0 && rect.width >= 1 && rect.height >= 1;
    });
    if (controls.length === 0) return [];

    var hydrated = controls.some(function(element) {
      return Object.getOwnPropertyNames(element).some(function(name) {
        return name.startsWith('__reactFiber$') || name.startsWith('__reactProps$');
      });
    });
    return hydrated
      ? []
      : ['Next client hydration is missing at ' + url + ': visible controls rendered, but React attached no event handlers.'];
  }, routeUrl).catch((err) => [
    `hydration audit failed at ${routeUrl}: ${err?.message || String(err)}`,
  ]);
}

export async function collectLinkErrors(page, routeUrl) {
  return page.evaluate((url) => {
    function isVisible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
      var rect = el.getBoundingClientRect();
      return rect.width >= 1 && rect.height >= 1;
    }
    function label(el) {
      var text = [
        el.getAttribute('aria-label'),
        el.getAttribute('title'),
        el.textContent,
      ]
        .map(function(value) { return String(value || '').replace(/\s+/g, ' ').trim(); })
        .find(Boolean);
      return (text || 'unlabeled link').slice(0, 80);
    }
    function disabled(el) {
      return el.hasAttribute('disabled')
        || el.getAttribute('aria-disabled') === 'true'
        || el.getAttribute('data-disabled') === 'true';
    }
    function placeholderHref(value) {
      var href = String(value || '').trim().toLowerCase();
      return href === ''
        || href === '#'
        || href === 'javascript:void(0)'
        || href === 'javascript:void(0);'
        || href === 'javascript:;'
        || href === 'javascript:void false';
    }

    var failures = [];
    Array.from(document.querySelectorAll('a[href]')).forEach(function(anchor) {
      if (failures.length >= 12 || disabled(anchor) || !isVisible(anchor)) return;
      var href = anchor.getAttribute('href') || '';
      var trimmed = href.trim();
      if (placeholderHref(trimmed)) {
        failures.push('placeholder link "' + label(anchor) + '" uses href="' + (trimmed || '(empty)') + '" at ' + url);
        return;
      }
      if (/^#(?![!/])/.test(trimmed) && trimmed.length > 1) {
        var target = '';
        try {
          target = decodeURIComponent(trimmed.slice(1));
        } catch {
          target = trimmed.slice(1);
        }
        var found = document.getElementById(target)
          || document.getElementsByName(target).length > 0;
        if (!found) {
          failures.push('hash link "' + label(anchor) + '" targets missing "' + trimmed + '" at ' + url);
        }
      }
    });
    return failures;
  }, routeUrl).catch((err) => [`link audit failed at ${routeUrl}: ${err?.message || String(err)}`]);
}

export function findRenderedErrorText({ title = '', text = '', textLength } = {}) {
  const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim();
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
  const fullTextLength = Number.isFinite(textLength) ? textLength : cleanText.length;
  const titleMatch = cleanTitle.match(
    /^(?:5\d\d(?::|\s+-)?\s*)?(?:internal server error|application error(?:: a client-side exception)?)$/i,
  );
  if (titleMatch) return titleMatch[0];

  // Framework error shells are short and put the failure at the top. Product
  // UIs can legitimately quote these phrases in support tickets, logs, or
  // demos, so never scan an entire healthy page for generic error copy.
  if (fullTextLength > 2_000) return null;
  const specificMatch = cleanText.slice(0, 400).match(
    /\berror loading page\b|this page could not be found|application error: a client-side exception|unhandled runtime error|hydration failed|\bmodule not found\b/i,
  );
  if (specificMatch) return specificMatch[0];
  const genericMatch = cleanText.slice(0, 120).match(
    /\b500: internal server error\b|\binternal server error\b/i,
  );
  return genericMatch?.[0] || null;
}

const RENDERED_STUB_PATTERNS = [
  /^(?:(?:this|the) (?:page|feature|section|view|experience) is )?(?:coming soon|under construction|not implemented|work in progress)(?:$|[.!:;\u2026\-])/i,
  /^(?:lorem ipsum|placeholder content)(?:$|[.!:;\u2026\-]|\s)/i,
];

const LEAKED_RENDERED_VALUE_PATTERN = /(?:^|[\s"'([{,:;>])(undefined|null|nan|\[object (?:object|html[a-z]*element)\])(?:$|[\s"')\]},.:;!?<])/i;

export function isLikelyRenderedStubText(value) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  return normalized.length > 0
    && normalized.length <= 240
    && RENDERED_STUB_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function isLikelyLeakedRenderedValue(value) {
  return LEAKED_RENDERED_VALUE_PATTERN.test(String(value || '').replace(/\s+/g, ' ').trim());
}

export async function collectContentErrors(page, routeUrl) {
  const audit = await page.evaluate(({ url, stubPatterns, leakedValuePattern }) => {
    function visible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
      var rect = el.getBoundingClientRect();
      return rect.width >= 1 && rect.height >= 1;
    }

    var body = document.body;
    var text = String(body ? body.innerText || '' : '').replace(/\s+/g, ' ').trim();
    var title = String(document.title || '').replace(/\s+/g, ' ').trim();
    var failures = [];

    var stubPatternObjects = stubPatterns.map(function(pattern) {
      return new RegExp(pattern.source, pattern.flags);
    });
    var stubElement = Array.from(document.querySelectorAll('body *')).find(function(el) {
      if (!visible(el) || el.closest('pre,code,textarea,script,style')) return false;
      var value = String(el.innerText || '').replace(/\s+/g, ' ').trim();
      return value.length > 0
        && value.length <= 240
        && stubPatternObjects.some(function(pattern) { return pattern.test(value); });
    });
    var stubText = stubElement
      ? String(stubElement.innerText || '').replace(/\s+/g, ' ').trim()
      : title;
    if (stubPatternObjects.some(function(pattern) { return pattern.test(stubText); })) {
      failures.push('stub content at ' + url + ': "' + stubText.slice(0, 100) + '"');
    }

    // String-based DOM helpers can accidentally render trusted markup as text
    // when a model passes an SVG helper result as a child instead of `html`.
    // Inspect leaf elements so normal code examples inside <pre>/<code> remain
    // valid while broken icon buttons and empty-state illustrations fail QA.
    var rawMarkup = Array.from(document.querySelectorAll('body *')).find(function(el) {
      if (!visible(el) || el.childElementCount > 0 || el.closest('pre,code,textarea,script,style')) return false;
      var value = String(el.textContent || '').trim();
      var encoded = String(el.innerHTML || '').trim();
      return value.length <= 4_000 && (
        /^<(?:svg|img)\b[\s\S]*?(?:>|\/>)/i.test(value)
        || /^&lt;(?:svg|img)(?:\s|&gt;)/i.test(encoded)
      );
    });
    if (rawMarkup) {
      failures.push('raw markup rendered as visible text at ' + url + ': "' + String(rawMarkup.textContent || '').trim().slice(0, 160) + '"');
    }

    // Generated apps sometimes render missing data as literal sentinel values.
    // Check visible text plus user-facing accessibility labels, while avoiding
    // scripts and code examples where these words can be legitimate content.
    var leakedValuePatternObject = new RegExp(leakedValuePattern.source, leakedValuePattern.flags);
    var leakedText = '';
    var textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var textNode = textWalker.nextNode();
    while (textNode) {
      var parent = textNode.parentElement;
      var value = String(textNode.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (parent
        && visible(parent)
        && !parent.closest('pre,code,textarea,script,style')
        && leakedValuePatternObject.test(value)) {
        leakedText = value;
        break;
      }
      textNode = textWalker.nextNode();
    }

    var leakedValue = leakedText ? null : Array.from(document.querySelectorAll('body *')).find(function(el) {
      if (!visible(el) || el.closest('pre,code,textarea,script,style')) return false;
      var values = [
        el.childElementCount === 0 ? el.textContent : '',
        el.getAttribute('aria-label'),
        el.getAttribute('title'),
        el.getAttribute('alt'),
        el.getAttribute('placeholder'),
      ];
      return values.some(function(value) {
        return leakedValuePatternObject.test(String(value || '').replace(/\s+/g, ' ').trim());
      });
    });
    if (leakedText || leakedValue) {
      leakedText = leakedText || [
        leakedValue.childElementCount === 0 ? leakedValue.textContent : '',
        leakedValue.getAttribute('aria-label'),
        leakedValue.getAttribute('title'),
        leakedValue.getAttribute('alt'),
        leakedValue.getAttribute('placeholder'),
      ].map(function(value) {
        return String(value || '').replace(/\s+/g, ' ').trim();
      }).find(function(value) {
        return leakedValuePatternObject.test(value);
      });
      failures.push('missing data rendered to users at ' + url + ': "' + String(leakedText || '').slice(0, 160) + '"');
    }

    var visual = Array.from(document.querySelectorAll('img, picture, video, canvas, svg')).some(visible);
    var controls = Array.from(document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="link"]')).some(visible);
    if (text.length < 20 && !visual && !controls) {
      failures.push('blank or nearly empty route at ' + url);
    }

    // Chrome-without-content: a SPA whose root component failed to mount can
    // still render its static header/nav, passing the whole-page blank check
    // above. Measure the text left after removing header/nav/footer chrome:
    // a page that is ONLY chrome is the most common total-failure shape.
    var chromeSelectors = 'header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"]';
    var chromeNodes = Array.from(document.querySelectorAll(chromeSelectors)).filter(visible);
    if (chromeNodes.length > 0) {
      var contentTextLength = Array.from(document.body.querySelectorAll('*'))
        .filter(function(el) {
          return el.childElementCount === 0
            && !el.closest(chromeSelectors)
            && !el.closest('script, style, noscript')
            && visible(el);
        })
        .reduce(function(total, el) {
          return total + (el.textContent || '').replace(/\s+/g, ' ').trim().length;
        }, 0);
      var contentVisual = Array.from(document.querySelectorAll('img, picture, video, canvas, svg'))
        .filter(visible)
        .some(function(el) { return !el.closest(chromeSelectors); });
      var contentControls = Array.from(document.querySelectorAll('button, input, select, textarea, [role="button"]'))
        .filter(visible)
        .some(function(el) { return !el.closest(chromeSelectors); });
      if (contentTextLength < 20 && !contentVisual && !contentControls) {
        failures.push('blank content area at ' + url + ': the page renders navigation chrome but no main content — the app root likely failed to mount');
      }
    }
    return {
      failures: failures,
      title: title,
      text: text.slice(0, 2_000),
      textLength: text.length,
    };
  }, {
    url: routeUrl,
    stubPatterns: RENDERED_STUB_PATTERNS.map((pattern) => ({
      source: pattern.source,
      flags: pattern.flags,
    })),
    leakedValuePattern: {
      source: LEAKED_RENDERED_VALUE_PATTERN.source,
      flags: LEAKED_RENDERED_VALUE_PATTERN.flags,
    },
  }).catch((err) => ({
    failures: [`content audit failed at ${routeUrl}: ${err?.message || String(err)}`],
    title: '',
    text: '',
    textLength: 0,
  }));
  const renderedError = findRenderedErrorText(audit);
  if (renderedError) {
    audit.failures.unshift(`rendered error text at ${routeUrl}: "${renderedError.slice(0, 100)}"`);
  }
  return audit.failures;
}

export async function collectSeoErrors(page, routeUrl) {
  return page.evaluate((url) => {
    var failures = [];
    var title = String(document.title || '').replace(/\s+/g, ' ').trim();
    var genericTitle = /^(untitled|vite\s*\+\s*react|next app|react app|app|home|website)$/i.test(title);
    if (!title || title.length < 8 || genericTitle) {
      failures.push('SEO title is missing, too short, or generic at ' + url + ': "' + (title || '(empty)') + '"');
    }
    if (title.length > 70) {
      failures.push('SEO title is longer than 70 characters at ' + url + ': "' + title.slice(0, 90) + '"');
    }

    var metas = Array.from(document.querySelectorAll('meta'));
    var descriptionMeta = metas.find(function(meta) {
      return String(meta.getAttribute('name') || '').toLowerCase() === 'description';
    });
    var description = String(descriptionMeta ? descriptionMeta.getAttribute('content') || '' : '').replace(/\s+/g, ' ').trim();
    if (!description || description.length < 40) {
      failures.push('SEO meta description is missing or too short at ' + url + '; add a specific 40-180 character description for this route.');
    }
    if (description.length > 180) {
      failures.push('SEO meta description is longer than 180 characters at ' + url + ': "' + description.slice(0, 100) + '"');
    }

    var lang = String(document.documentElement.getAttribute('lang') || '').trim();
    if (!lang) {
      failures.push('html lang attribute is missing at ' + url + '; set <html lang="en"> or the appropriate locale.');
    }

    var viewport = metas.find(function(meta) {
      return String(meta.getAttribute('name') || '').toLowerCase() === 'viewport';
    });
    if (!viewport || !/width\s*=\s*device-width/i.test(String(viewport.getAttribute('content') || ''))) {
      failures.push('responsive viewport meta tag is missing or incomplete at ' + url + '.');
    }

    return failures;
  }, routeUrl).catch((err) => [`SEO audit failed at ${routeUrl}: ${err?.message || String(err)}`]);
}

export async function collectStructureErrors(page, routeUrl) {
  return page.evaluate((url) => {
    function visible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
      var rect = el.getBoundingClientRect();
      return rect.width >= 1 && rect.height >= 1;
    }
    function text(el) {
      return String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    }

    var failures = [];
    var mains = Array.from(document.querySelectorAll('main')).filter(visible);
    if (mains.length === 0) {
      failures.push('page structure has no visible <main> landmark at ' + url + '.');
    } else if (mains.length > 1) {
      failures.push('page structure has ' + mains.length + ' visible <main> landmarks at ' + url + '; use exactly one main landmark.');
    }

    var h1s = Array.from(document.querySelectorAll('h1')).filter(visible);
    if (h1s.length === 0) {
      failures.push('page structure has no visible H1 at ' + url + '; every route needs one descriptive H1.');
    } else if (h1s.length > 1) {
      failures.push('page structure has ' + h1s.length + ' visible H1 elements at ' + url + '; use exactly one. Found: ' + h1s.map(text).filter(Boolean).join(' | '));
    }

    return failures;
  }, routeUrl).catch((err) => [`structure audit failed at ${routeUrl}: ${err?.message || String(err)}`]);
}

export async function collectA11yErrors(page, routeUrl) {
  return page.evaluate((url) => {
    function visible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
      var rect = el.getBoundingClientRect();
      return rect.width >= 1 && rect.height >= 1;
    }
    function text(el) {
      return String(el.textContent || '').replace(/\s+/g, ' ').trim();
    }
    function referencedText(el, attr) {
      return String(el.getAttribute(attr) || '')
        .split(/\s+/)
        .map(function(id) { return document.getElementById(id); })
        .filter(Boolean)
        .map(text)
        .join(' ')
        .trim();
    }
    function accessibleName(el) {
      return String([
        el.getAttribute('aria-label'),
        referencedText(el, 'aria-labelledby'),
        el.getAttribute('alt'),
        el.getAttribute('title'),
        el.getAttribute('value'),
        text(el),
      ].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim();
    }
    function controlLabel(el) {
      var id = el.getAttribute('id');
      var explicit = id ? document.querySelector('label[for="' + CSS.escape(id) + '"]') : null;
      var wrapping = el.closest('label');
      return String([
        el.getAttribute('aria-label'),
        referencedText(el, 'aria-labelledby'),
        explicit ? text(explicit) : '',
        wrapping ? text(wrapping) : '',
        el.getAttribute('title'),
      ].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim();
    }
    function selector(el) {
      if (!el || !el.tagName) return 'unknown';
      var tag = el.tagName.toLowerCase();
      var label = accessibleName(el) || text(el);
      return tag + (label ? ' "' + label.slice(0, 60) + '"' : '');
    }

    var failures = [];
    Array.from(document.querySelectorAll('button, [role="button"], [role="menuitem"], [role="tab"]')).forEach(function(el) {
      if (failures.length >= 12 || !visible(el)) return;
      if (!accessibleName(el)) {
        failures.push('accessible name missing for interactive control at ' + url + ': ' + selector(el) + '. Add visible text, aria-label, or aria-labelledby.');
      }
    });

    Array.from(document.querySelectorAll('a[href], [role="link"]')).forEach(function(el) {
      if (failures.length >= 12 || !visible(el)) return;
      if (!accessibleName(el)) {
        failures.push('accessible name missing for link at ' + url + ': ' + selector(el) + '. Add link text or aria-label.');
      }
    });

    Array.from(document.querySelectorAll('input, select, textarea')).forEach(function(el) {
      if (failures.length >= 12 || !visible(el)) return;
      var type = String(el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type)) return;
      if (!controlLabel(el)) {
        failures.push('form control label missing at ' + url + ': ' + selector(el) + '. Use a <label>, aria-label, or aria-labelledby; placeholder text is not enough.');
      }
    });

    Array.from(document.querySelectorAll('img')).forEach(function(img) {
      if (failures.length >= 12 || !visible(img)) return;
      var decorative = img.getAttribute('aria-hidden') === 'true' || ['presentation', 'none'].includes(String(img.getAttribute('role') || '').toLowerCase());
      if (!img.hasAttribute('alt')) {
        failures.push('image alt text missing at ' + url + ': ' + (img.getAttribute('src') || '').slice(0, 100));
      } else if (!decorative && String(img.getAttribute('alt') || '').trim() === '') {
        failures.push('image alt text is empty for a visible non-decorative image at ' + url + ': ' + (img.getAttribute('src') || '').slice(0, 100));
      }
    });

    var ids = {};
    Array.from(document.querySelectorAll('[id]')).forEach(function(el) {
      var id = el.getAttribute('id');
      if (!id) return;
      ids[id] = (ids[id] || 0) + 1;
    });
    Object.keys(ids).forEach(function(id) {
      if (failures.length >= 12) return;
      if (ids[id] > 1) failures.push('duplicate id "' + id + '" appears ' + ids[id] + ' times at ' + url + '.');
    });

    ['aria-labelledby', 'aria-describedby', 'aria-controls'].forEach(function(attr) {
      Array.from(document.querySelectorAll('[' + attr + ']')).forEach(function(el) {
        if (failures.length >= 12) return;
        String(el.getAttribute(attr) || '').split(/\s+/).filter(Boolean).forEach(function(id) {
          if (failures.length >= 12) return;
          if (!document.getElementById(id)) {
            failures.push(attr + ' references missing id "' + id + '" at ' + url + ': ' + selector(el));
          }
        });
      });
    });

    return failures;
  }, routeUrl).catch((err) => [`accessibility audit failed at ${routeUrl}: ${err?.message || String(err)}`]);
}

export async function collectJsonLdErrors(page, routeUrl) {
  return page.evaluate((url) => {
    function flatten(value) {
      if (Array.isArray(value)) return value.flatMap(flatten);
      if (!value || typeof value !== 'object') return [];
      var nodes = [value];
      if (Array.isArray(value['@graph'])) nodes = nodes.concat(value['@graph'].flatMap(flatten));
      return nodes;
    }

    var failures = [];
    var scripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
    if (scripts.length === 0) {
      return ['JSON-LD structured data is missing at ' + url + '; add a route-specific schema.org script with @context and @type.'];
    }

    var allNodes = [];
    scripts.forEach(function(script, index) {
      var raw = String(script.textContent || '').trim();
      if (!raw) {
        failures.push('JSON-LD script #' + (index + 1) + ' is empty at ' + url + '.');
        return;
      }
      try {
        allNodes = allNodes.concat(flatten(JSON.parse(raw)));
      } catch (err) {
        failures.push('JSON-LD script #' + (index + 1) + ' is not valid JSON at ' + url + ': ' + (err && err.message ? err.message : String(err)));
      }
    });

    if (allNodes.length > 0) {
      var hasContext = allNodes.some(function(node) { return node && node['@context']; });
      var hasType = allNodes.some(function(node) { return node && node['@type']; });
      if (!hasContext) failures.push('JSON-LD at ' + url + ' has no @context; use "https://schema.org".');
      if (!hasType) failures.push('JSON-LD at ' + url + ' has no @type; add a schema type such as WebSite, WebPage, Article, Product, VideoObject, or CollectionPage.');
    }

    return failures;
  }, routeUrl).catch((err) => [`JSON-LD audit failed at ${routeUrl}: ${err?.message || String(err)}`]);
}
