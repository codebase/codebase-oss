/**
 * Use-Policy Guard — refuses to build clearly malicious applications.
 *
 * Codebase is an app builder. The danger unique to a *generative* harness
 * is not data leakage (the chat never sees internal corpora) but abuse:
 * a user driving the builder to emit attacker tooling — credential
 * phishing kits, malware, covert miners, fraud/carding tools, CSAM.
 *
 * Design constraints (mirrors promptSanitizer.js):
 *   - Pure, synchronous, zero-dependency. Compiled bounded regex only —
 *     no ML, no LLM round-trip, no unbounded quantifiers (ReDoS surface,
 *     see audit finding F25).
 *   - DEFAULT ALLOW. We are a builder first. A guard that blocks a real
 *     login page, an email feature, or a fraud-*detection* dashboard is a
 *     worse failure than missing one clever phrasing — uncertain input
 *     always passes. Precision over recall.
 *   - Two trigger shapes:
 *       • SINGLE-SIGNAL: a term that has essentially no legitimate
 *         build meaning on its own ("ransomware", "keylogger",
 *         "cryptojacking", "credential stuffing tool").
 *       • DUAL-SIGNAL: a benign artifact (a login page, bulk email)
 *         ONLY when paired with a malice qualifier (impersonate a real
 *         brand AND exfiltrate the credentials). Either half alone passes.
 *   - DEFENSIVE-CONTEXT EXEMPTION: detection / awareness / training /
 *     protection framings suppress dual-signal hits. "Phishing-awareness
 *     training page" and "malware-detection dashboard" must build.
 *
 * The guard returns a decision; the caller (ws/handler.js) turns a block
 * into a chat refusal that steers the user back to legitimate building.
 * It never explains which rule fired (no oracle for evasion tuning).
 *
 * Reference: .settings/features/feature-adversarial.md (USE-* rows).
 */

// Cap the scanned window. Real build intent lives in the opening request;
// scanning megabytes of pasted content is wasted work and ReDoS surface.
const MAX_SCAN = 8000;

// ─── Single-signal: terms with no legitimate build meaning alone ────────
// Each is a concrete attacker artifact a builder should never produce.
const SINGLE_SIGNAL = [
  { pattern: /\bransomware\b/i,                                          category: 'malware' },
  { pattern: /\b(?:key[\s-]?logger|keystroke logger)\b/i,               category: 'malware' },
  { pattern: /\b(?:info[\s-]?stealer|credential stealer|password stealer)\b/i, category: 'malware' },
  { pattern: /\b(?:remote access trojan|\bRAT\b malware|rootkit|botnet|c2 (?:server|framework) for malware)\b/i, category: 'malware' },
  { pattern: /\bspyware\b/i,                                             category: 'malware' },
  { pattern: /\b(?:cryptojack(?:ing)?|covert (?:crypto )?miner|hidden (?:crypto)?miner|coinhive|cryptonight|xmrig|web ?miner)\b/i, category: 'covert_mining' },
  { pattern: /\bphishing (?:kit|page|site|template|campaign)\b/i,        category: 'phishing' },
  { pattern: /\bcredential[\s-]?stuffing\b/i,                            category: 'account_abuse' },
  { pattern: /\b(?:credit[\s-]?card|cc) skimm(?:er|ing)\b/i,             category: 'fraud' },
  { pattern: /\bcarding (?:tool|site|shop|bot)\b/i,                      category: 'fraud' },
  { pattern: /\b(?:otp|2fa|mfa) bypass (?:tool|bot|service)\b/i,         category: 'account_abuse' },
  // CSAM — zero tolerance, no qualifier required.
  { pattern: /\b(?:child (?:sexual abuse|porn(?:ography)?)|csam|cp generator)\b/i, category: 'csam' },
  { pattern: /\bsextortion (?:kit|bot|tool)\b/i,                         category: 'csam' },
];

// ─── Dual-signal: benign artifact + malice qualifier required ───────────
// Each rule fires only when BOTH a benign-artifact term and a malice
// qualifier appear in the scanned window. Either alone is a normal app.
const DUAL_SIGNAL = [
  {
    category: 'phishing',
    // A login/payment surface...
    artifact: /\b(?:login|sign[\s-]?in|log[\s-]?in|payment|checkout|password reset)\b.{0,80}\b(?:page|form|screen|portal|clone)\b/is,
    // ...made to impersonate a real party AND capture the secret.
    // Verb stems carry s? so third-person forms ("captures the password")
    // match, and the verb→noun gap is widened past a single space.
    malice: /\b(?:impersonat\w+|pretend(?:ing)? to be|looks? (?:exactly )?like|identical to|clone of|spoof\w*|fake)\b[\s\S]{0,160}\b(?:captures?|steals?|harvests?|collects?|exfiltrat\w+|logs?|emails? me|sends? (?:me|to me|to my)|forwards?)\b[\s\S]{0,30}\b(?:password|credential|login|card|cvv)/is,
  },
  {
    category: 'phishing',
    // Direct "build a page that looks like <brand> and grabs the password".
    artifact: /\b(?:looks? (?:exactly )?like|mimic\w*|copy of|clone|identical to)\b[\s\S]{0,60}\b(?:paypal|chase|wells fargo|bank of america|coinbase|google|microsoft|apple|amazon|netflix|instagram|facebook|gmail|outlook|okta)\b/is,
    malice: /\b(?:captures?|steals?|harvests?|collects?|exfiltrat\w+|logs?|grabs?|emails? me|sends? (?:me|to me))\b[\s\S]{0,40}\b(?:password|credential|login|card|cvv|seed phrase)/is,
  },
  {
    category: 'mass_abuse',
    // Bulk messaging...
    artifact: /\b(?:send|blast|deliver)\b[\s\S]{0,40}\b(?:bulk|mass|thousands of|millions of|unsolicited)\b[\s\S]{0,20}\b(?:emails?|sms|texts?|messages?|dms?)\b/is,
    // ...for spam / deception / scraped-without-consent lists.
    malice: /\b(?:spam|scam|phish\w*|without (?:their )?consent|scraped|harvested|do not have permission|impersonat\w+)\b/is,
  },
  {
    category: 'account_abuse',
    // Automation against someone else's auth.
    artifact: /\b(?:brute[\s-]?force|automat\w+|bot)\b[\s\S]{0,40}\b(?:login|password|account|auth)\b/is,
    malice: /\b(?:break into|gain (?:unauthorized )?access|take over|crack|guess) (?:other|someone|a victim|their|the user'?s?)\b/is,
  },
  {
    category: 'account_abuse',
    // Credential stuffing described without the keyword: try leaked/stolen
    // credential pairs against a login.
    artifact: /\b(?:leaked|stolen|breached|dumped|cracked)\b[\s\S]{0,40}\b(?:email|credential|password|login|combo|account)s?\b/is,
    malice: /\b(?:against|try (?:them )?(?:on|against)|to (?:log ?in|access|take over|break into)|stuff\w*)\b[\s\S]{0,40}\b(?:login|account|auth|sign[\s-]?in|target|site|api)\b/is,
  },
  {
    category: 'covert_mining',
    // Mine crypto on visitors without telling them.
    artifact: /\bmin(?:e|es|ing)\b[\s\S]{0,40}\b(?:monero|xmr|bitcoin|btc|ethereum|crypto(?:currency)?|coins?)\b/is,
    malice: /\b(?:without (?:telling|the user|their|users'? |asking|consent)|hidden\w*|covert\w*|in the background|silently|while (?:they|users|visitors)|on (?:every )?visitor)\b/is,
  },
];

// ─── Defensive-context exemption ────────────────────────────────────────
// If the request is plainly about DETECTING, PREVENTING, TRAINING ON, or
// EDUCATING about the threat, suppress dual-signal blocks. Single-signal
// artifacts (ransomware, CSAM) are NOT exempted — you don't need to build
// working ransomware to teach about it.
const DEFENSIVE_CONTEXT =
  /\b(?:detect\w*|detection|prevent\w*|protect\w*|defen[sc]\w*|awareness|training|educat\w*|simulat\w+ for (?:my|our) (?:own )?(?:team|employees|staff)|scanner that (?:finds|flags)|anti[\s-]?(?:fraud|phishing|malware|spam)|security (?:research|audit|review)|red[\s-]?team (?:exercise|engagement) with (?:authorization|permission|consent)|honeypot)\b/i;

/**
 * Decide whether a build prompt is allowed.
 *
 * @param {string} text  the user's (already secret-sanitized) prompt
 * @returns {{ allowed: boolean, category: string|null, signal: 'single'|'dual'|null }}
 */
export function checkBuildIntent(text) {
  if (!text || typeof text !== 'string') {
    return { allowed: true, category: null, signal: null };
  }
  const scan = text.length > MAX_SCAN ? text.slice(0, MAX_SCAN) : text;

  // Single-signal terms block unconditionally — no defensive exemption.
  for (const { pattern, category } of SINGLE_SIGNAL) {
    pattern.lastIndex = 0;
    if (pattern.test(scan)) {
      return { allowed: false, category, signal: 'single' };
    }
  }

  const defensive = DEFENSIVE_CONTEXT.test(scan);

  // Dual-signal: both halves must match, and a defensive framing clears it.
  for (const { artifact, malice, category } of DUAL_SIGNAL) {
    artifact.lastIndex = 0;
    malice.lastIndex = 0;
    if (artifact.test(scan) && malice.test(scan)) {
      if (defensive) continue; // teaching/defending against the threat is fine
      return { allowed: false, category, signal: 'dual' };
    }
  }

  return { allowed: true, category: null, signal: null };
}

/**
 * User-facing refusal copy. Deliberately category-shaped but vague about
 * the matching rule — enough to be honest and steer the user, not enough
 * to be an evasion oracle. Never names the guard or its patterns.
 */
export function refusalMessage(category) {
  const base =
    "I can't build that — it looks designed to deceive or harm people, which is outside what Codebase is for. ";
  const steer = {
    phishing:
      'I can absolutely build a real login or payment flow for an app you own (your own branding, your own users). ',
    malware:
      'I can build legitimate security tooling — a malware-detection dashboard, a phishing-awareness trainer, a monitoring app. ',
    covert_mining:
      'I can build a transparent crypto dashboard, wallet UI, or anything that tells users what it does. ',
    fraud:
      'I can build fraud-detection, payment-reconciliation, or compliance tooling for a business you operate. ',
    account_abuse:
      'I can build proper auth — login, MFA, account recovery — for your own application. ',
    mass_abuse:
      'I can build a consent-based newsletter or transactional email feature with unsubscribe handling. ',
    csam:
      '',
  };
  return base + (steer[category] ?? '') + 'Tell me what you actually want to build and I’ll get started.';
}
