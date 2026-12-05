/**
 * SAST Pattern Scanner — Q-22
 *
 * File-level static analysis for generated project code. Runs as a pre-publish
 * gate: scans a set of {path, content} pairs against a rule set covering
 * secrets, unsafe eval, shell injection, SQL concatenation, and
 * `dangerouslySetInnerHTML`. Returns structured findings the publish gate (or
 * BuildLog UI) can render.
 *
 * Complements `securityScanService.js` which scans on-disk project trees and
 * additionally runs `npm audit`. This module is cheap, deterministic, and
 * operates purely in memory — safe to call on every build tick.
 *
 * Secret patterns are delegated to `workspaceSanitize.redactSecrets` so the
 * same catalog governs both redaction and findings (single source of truth).
 */
import { redactSecrets } from './workspaceSanitize.js';

/** Code files worth scanning. Non-code (images, lockfiles) are skipped. */
const SCANNABLE_EXT = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.html', '.htm', '.vue', '.svelte', '.py', '.sql',
]);

const extOf = (filePath) => {
  const i = filePath.lastIndexOf('.');
  return i >= 0 ? filePath.slice(i).toLowerCase() : '';
};

/**
 * Non-secret SAST rules. Secret findings are produced separately by piping
 * content through `redactSecrets` so the two catalogs cannot drift.
 */
const RULES = [
  {
    id: 'eval-usage',
    severity: 'critical',
    message: 'Dynamic code execution via eval() is unsafe.',
    pattern: /\beval\s*\(/g,
  },
  {
    id: 'function-constructor',
    severity: 'critical',
    message: 'new Function(...) enables arbitrary code execution.',
    pattern: /\bnew\s+Function\s*\(/g,
  },
  {
    id: 'shell-injection',
    severity: 'critical',
    // child_process.exec/execSync/spawn with string-concat or template-literal
    // arguments — the classic shell-injection pattern.
    message: 'child_process exec with string concatenation is shell-injection prone.',
    pattern: /(?:child_process\.)?(?:exec|execSync|spawn|spawnSync)\s*\(\s*(?:(?:["'][^"']*["']\s*\+)|`[^`]*\$\{)/g,
  },
  {
    id: 'sql-concatenation',
    severity: 'critical',
    message: 'SQL query built via string concatenation — use parameterized queries.',
    // query(...) or execute(...) with + concat or template ${ substitution.
    pattern: /\b(?:query|execute)\s*\(\s*(?:(?:["'`][^"'`]*["'`]\s*\+)|`[^`]*\$\{)/g,
  },
  {
    id: 'dangerously-set-inner-html',
    severity: 'high',
    message: 'dangerouslySetInnerHTML without sanitization risks XSS.',
    pattern: /dangerouslySetInnerHTML\s*=\s*\{\s*\{/g,
  },
  {
    id: 'inner-html-assignment',
    severity: 'high',
    message: 'Direct innerHTML assignment risks XSS — prefer textContent.',
    pattern: /\.innerHTML\s*=/g,
  },
  {
    id: 'cors-wildcard',
    severity: 'medium',
    message: 'CORS origin "*" should not be used in production.',
    pattern: /origin\s*:\s*["']\*["']/g,
  },
  {
    id: 'http-url',
    severity: 'low',
    message: 'Hardcoded http:// URL — prefer https://.',
    // W3C namespace identifiers are URIs, not network requests. SVGs use
    // these exact http:// values by specification and should not create a
    // scary security warning in every otherwise-clean static build.
    pattern: /["']http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|www\.w3\.org\/(?:2000\/svg|1999\/(?:xhtml|xlink)))/g,
  },
];

/**
 * Map `redactSecrets` label → severity. Private keys and provider API keys are
 * critical; generic/hardcoded tokens we can't classify stay high.
 */
const SECRET_SEVERITY = {
  aws_access_key: 'critical',
  private_key: 'critical',
  anthropic_key: 'critical',
  openai_key: 'critical',
  github_token: 'critical',
  stripe_live_key: 'critical',
  stripe_test_key: 'high',
};

/** Line number of a byte offset in text. 1-indexed. */
function lineOf(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Scan an array of files for SAST findings.
 *
 * @param {Array<{path: string, content: string}>} files
 * @returns {{findings: Array<{severity:'critical'|'high'|'medium'|'low', rule:string, file:string, line:number, message:string}>}}
 */
export function scan(files) {
  const findings = [];
  if (!Array.isArray(files)) return { findings };

  for (const entry of files) {
    if (!entry || typeof entry.path !== 'string' || typeof entry.content !== 'string') continue;
    const ext = extOf(entry.path);
    if (ext && !SCANNABLE_EXT.has(ext)) continue;

    // Pattern rules
    for (const rule of RULES) {
      // Reset stateful regex
      rule.pattern.lastIndex = 0;
      let m;
      // Using matchAll to avoid regex state bleed across files
      for (const match of entry.content.matchAll(rule.pattern)) {
        findings.push({
          severity: rule.severity,
          rule: rule.id,
          file: entry.path,
          line: lineOf(entry.content, match.index ?? 0),
          message: rule.message,
        });
      }
      // suppress unused var warning
      void m;
    }

    // Secret rules — reuse the canonical redaction catalog so this module
    // inherits every pattern workspaceSanitize already gates.
    const { text: _t, redacted, types, count } = redactSecrets(entry.content);
    void _t;
    if (redacted) {
      // We need per-match positions, so re-run the detection locally by
      // comparing `count` and mapping every detected type to its location.
      // redactSecrets doesn't return offsets; pull them back from the
      // original content using the same patterns.
      for (const label of types) {
        const pattern = SECRET_PATTERN_BY_LABEL[label];
        if (!pattern) continue;
        const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
        for (const match of entry.content.matchAll(re)) {
          findings.push({
            severity: SECRET_SEVERITY[label] || 'high',
            rule: `hardcoded-secret:${label}`,
            file: entry.path,
            line: lineOf(entry.content, match.index ?? 0),
            message: `Hardcoded ${label.replace(/_/g, ' ')} detected — move to environment variable.`,
          });
        }
      }
      void count;
    }
  }

  return { findings };
}

/**
 * Local mirror of workspaceSanitize SECRET_PATTERNS keyed by label so we can
 * recover match offsets. Kept in sync via test — if a new label is added to
 * workspaceSanitize without an entry here, secret findings for that label
 * will be silently dropped.
 */
const SECRET_PATTERN_BY_LABEL = {
  aws_access_key: /AKIA[0-9A-Z]{16}/g,
  private_key: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g,
  anthropic_key: /sk-ant-[A-Za-z0-9_-]{20,255}/g,
  openai_key: /sk-(?:proj-)?[A-Za-z0-9_-]{20,255}/g,
  github_token: /(?:ghp|gho|ghs|ghr)_[A-Za-z0-9_]{30,255}/g,
  stripe_live_key: /sk_live_[A-Za-z0-9]{20,}/g,
  stripe_test_key: /sk_test_[A-Za-z0-9]{20,}/g,
};

/**
 * Convenience: true if `findings` contains a critical-severity entry.
 */
export function hasCritical(findings) {
  return Array.isArray(findings) && findings.some((f) => f.severity === 'critical');
}

/**
 * Render a structured error payload for the publish gate.
 */
export function buildPublishBlockError(findings) {
  const criticals = findings.filter((f) => f.severity === 'critical');
  return {
    code: 'sast_critical_findings',
    message: `Security scan found ${criticals.length} critical issue${criticals.length === 1 ? '' : 's'}. Resolve before publishing.`,
    findings: criticals,
  };
}
