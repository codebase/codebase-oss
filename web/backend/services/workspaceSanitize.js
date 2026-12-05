/**
 * Workspace Sanitize — Q-23
 *
 * Thin layer bundling the three allow-list gates the workspace pipeline
 * needs at every FS/prompt boundary:
 *
 *   - sanitizePrompt(text)                  — reject/strip traversal + shell
 *     metacharacters that appear alongside filesystem verbs in prompts
 *   - assertPathInProject(root, candidate)  — every file read/write must
 *     resolve inside the project root
 *   - redactSecrets(text)                   — strip bundled secrets (AWS,
 *     Stripe, OpenAI, Anthropic, GitHub, private keys) before any generated
 *     content lands on disk or in a commit
 *
 * Companion to agent/promptSanitizer.js which runs at user-input ingress.
 * This module is callable from services, tool handlers, and the build
 * pipeline — anywhere the agent is about to write bytes to disk.
 */
import path from 'path';

/** Characters that, combined with path verbs, signal shell-injection attempts. */
const SHELL_METACHARS = /[;&|`$(){}\\]/;

/** Patterns that can appear standalone in prompts and never belong there. */
const TRAVERSAL_PATTERN = /(\.{2}\/|\.{2}\\)/g;

/**
 * Light prompt sanitizer. Collapses path traversals, strips shell metachars
 * when the prompt *also* references a filesystem verb (write/read/rm/cat/cp/
 * mv), and rejects absolute paths pointing outside the user's intent.
 *
 * Returns { text, redacted, reasons } — never throws. Idempotent.
 */
export function sanitizePrompt(input) {
  if (typeof input !== 'string' || input.length === 0) {
    return { text: '', redacted: false, reasons: [] };
  }
  const reasons = [];
  let text = input;

  if (TRAVERSAL_PATTERN.test(text)) {
    text = text.replace(TRAVERSAL_PATTERN, '[redacted-traversal]/');
    reasons.push('path_traversal');
  }

  // Absolute path to /etc/, /root/, /var/ — never a legit prompt request.
  const abs = /(^|\s)(\/etc\/|\/root\/|\/var\/|\/sys\/|\/proc\/)\S*/g;
  if (abs.test(text)) {
    text = text.replace(abs, '$1[redacted-abs-path]');
    reasons.push('absolute_system_path');
  }

  // Shell metacharacter + FS verb ⇒ redact the metachar cluster.
  const hasFsVerb = /\b(rm|cat|write|read|mv|cp|chmod|chown|curl|wget|exec|eval)\b/i.test(text);
  if (hasFsVerb && SHELL_METACHARS.test(text)) {
    text = text.replace(new RegExp(SHELL_METACHARS.source, 'g'), '');
    reasons.push('shell_metacharacters');
  }

  return { text, redacted: reasons.length > 0, reasons };
}

/**
 * Ensure `candidate` resolves strictly inside `projectRoot`. Throws on
 * escape. Accepts relative or absolute candidates. Returns the resolved
 * absolute path.
 */
export function assertPathInProject(projectRoot, candidate) {
  if (!projectRoot || typeof projectRoot !== 'string') {
    throw new Error('assertPathInProject: projectRoot is required');
  }
  if (typeof candidate !== 'string' || candidate.length === 0) {
    throw new Error('assertPathInProject: candidate path is required');
  }
  const root = path.resolve(projectRoot);
  const resolved = path.resolve(root, candidate);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Path "${candidate}" resolves outside project root. Access denied.`);
  }
  return resolved;
}

/**
 * High-confidence secret patterns. Deliberately a subset of the full
 * promptSanitizer catalog — workspaceSanitize focuses on secrets likely to
 * land in generated project files (READMEs, .env, hardcoded config) rather
 * than in user prose.
 */
const SECRET_PATTERNS = [
  { re: /AKIA[0-9A-Z]{16}/g,                                      label: 'aws_access_key',  tag: '[REDACTED_AWS_ACCESS_KEY]' },
  { re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g, label: 'private_key', tag: '[REDACTED_PRIVATE_KEY]' },
  // Keys start a token, never mid-word ("mask-linear-from" in a tailwind-merge
  // bundle blocked every React publish). OpenAI keys also carry a digit;
  // the bare "sk-" prefix is too common in kebab-case names otherwise.
  { re: /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,255}/g, label: 'anthropic_key', tag: '[REDACTED_ANTHROPIC_KEY]' },
  { re: /(?<![A-Za-z0-9_-])sk-(?:proj-)?(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{20,255}/g, label: 'openai_key', tag: '[REDACTED_OPENAI_KEY]' },
  { re: /(?:ghp|gho|ghs|ghr)_[A-Za-z0-9_]{30,255}/g,              label: 'github_token',    tag: '[REDACTED_GITHUB_TOKEN]' },
  { re: /sk_live_[A-Za-z0-9]{20,}/g,                              label: 'stripe_live_key', tag: '[REDACTED_STRIPE_KEY]' },
  { re: /sk_test_[A-Za-z0-9]{20,}/g,                              label: 'stripe_test_key', tag: '[REDACTED_STRIPE_KEY]' },
];

/**
 * Redact secrets found in `content`. Returns { text, redacted, types, count }.
 * Safe for any string input; non-strings are coerced to empty.
 */
export function redactSecrets(content) {
  if (typeof content !== 'string' || content.length === 0) {
    return { text: '', redacted: false, types: [], count: 0 };
  }
  let text = content;
  const types = new Set();
  let count = 0;
  for (const { re, label, tag } of SECRET_PATTERNS) {
    text = text.replace(re, () => {
      types.add(label);
      count += 1;
      return tag;
    });
  }
  return { text, redacted: count > 0, types: [...types], count };
}
