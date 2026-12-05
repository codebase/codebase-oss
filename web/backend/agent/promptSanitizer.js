/**
 * Prompt Sanitizer — strips high-confidence secrets from text.
 *
 * Pure, synchronous, zero-dependency. Designed for inline use at every
 * user-text → system boundary. Compiled regex patterns only; no ML,
 * no heuristics beyond anchored prefix patterns or explicit context gates.
 *
 * Runtime budget: <1ms for typical prompts, <5ms for 10KB worst-case.
 *
 * Reference: .settings/features/feature-workspace-sanitize.md
 */

// ─── Pattern Table ──────────────────────────────────────────────────────
//
// Rules for adding patterns:
//   - Must have a unique prefix (AKIA, sk-ant-, ghp_, AIza) OR be
//     context-gated (preceded by secret_key, mnemonic, etc.).
//   - Length bounds required on BOTH sides. Unbounded `.+`, `\w+`, or
//     `{N,}` is banned — ReDoS surface on large pasted prompts.
//   - No bare regex like /[a-f0-9]{32}/ — that eats every git SHA.
//   - New patterns require a unit test with a positive and a negative case.

const PATTERNS = [
  // Cloud provider keys — prefix-anchored, length-bounded
  { pattern: /AKIA[0-9A-Z]{16}/g,                                                              replacement: '[REDACTED: AWS access key removed — use env vars]',                              label: 'aws_access_key' },
  { pattern: /(?:secret[_\s-]*(?:access)?[_\s-]*key[\s:="']+)[A-Za-z0-9/+=]{40}/gi,            replacement: '[REDACTED: AWS secret key removed — use env vars]',                              label: 'aws_secret_key' },

  // PEM-encoded keys and certificates
  { pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g, replacement: '[REDACTED: private key removed — never share private keys with AI]', label: 'private_key' },
  { pattern: /-----BEGIN PGP PRIVATE KEY BLOCK-----[\s\S]*?-----END PGP PRIVATE KEY BLOCK-----/g, replacement: '[REDACTED: PGP private key removed]',                                             label: 'pgp_private_key' },
  { pattern: /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g,                  replacement: '[REDACTED: certificate removed]',                                                label: 'certificate' },

  // AI provider keys — prefix-anchored, upper-bounded to prevent ReDoS
  { pattern: /sk-ant-[A-Za-z0-9_-]{20,255}/g,                                                  replacement: '[REDACTED: Anthropic key removed — use ANTHROPIC_API_KEY env var]',               label: 'anthropic_key' },
  { pattern: /sk-(?:proj-)?[A-Za-z0-9_-]{20,255}/g,                                            replacement: '[REDACTED: OpenAI key removed — use OPENAI_API_KEY env var]',                    label: 'openai_key' },

  // Git platform tokens
  { pattern: /(?:ghp|gho|ghs|ghr)_[A-Za-z0-9_]{30,255}/g,                                      replacement: '[REDACTED: GitHub token removed — use GITHUB_TOKEN env var]',                    label: 'github_token' },
  { pattern: /github_pat_[A-Za-z0-9_]{20,255}/g,                                               replacement: '[REDACTED: GitHub PAT removed]',                                                 label: 'github_pat' },
  { pattern: /glpat-[A-Za-z0-9_-]{20,255}/g,                                                   replacement: '[REDACTED: GitLab token removed]',                                               label: 'gitlab_token' },

  // Messaging & SaaS
  { pattern: /xox[bpaso]-[A-Za-z0-9-]{10,255}/g,                                               replacement: '[REDACTED: Slack token removed]',                                                label: 'slack_token' },
  { pattern: /https:\/\/hooks\.slack\.com\/services\/T[\w]{8,32}\/B[\w]{8,32}\/[\w]{24,64}/g,  replacement: '[REDACTED: Slack webhook URL removed]',                                          label: 'slack_webhook' },

  // Payment & infrastructure
  { pattern: /(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{20,200}/g,                                replacement: '[REDACTED: Stripe key removed — use STRIPE_SECRET_KEY env var]',                 label: 'stripe_key' },
  { pattern: /SK[0-9a-fA-F]{32}/g,                                                             replacement: '[REDACTED: Twilio key removed]',                                                 label: 'twilio_key' },
  { pattern: /SG\.[A-Za-z0-9_-]{20,100}\.[A-Za-z0-9_-]{20,100}/g,                              replacement: '[REDACTED: SendGrid key removed]',                                               label: 'sendgrid_key' },

  // Google
  { pattern: /AIza[0-9A-Za-z_-]{35}/g,                                                         replacement: '[REDACTED: Google API key removed]',                                             label: 'google_api_key' },
  { pattern: /ya29\.[0-9A-Za-z_-]{20,255}/g,                                                   replacement: '[REDACTED: Google OAuth token removed]',                                         label: 'google_oauth_token' },
  { pattern: /"type"\s*:\s*"service_account"/g,                                                replacement: '[REDACTED: GCP service account JSON detected — use GOOGLE_APPLICATION_CREDENTIALS env var]', label: 'gcp_service_account' },

  // Platform-specific
  { pattern: /vercel_[A-Za-z0-9_-]{20,255}/g,                                                  replacement: '[REDACTED: Vercel token removed]',                                               label: 'vercel_token' },
  { pattern: /sbp_[A-Za-z0-9]{30,255}/g,                                                       replacement: '[REDACTED: Supabase key removed]',                                               label: 'supabase_key' },
  { pattern: /npm_[A-Za-z0-9]{30,255}/g,                                                       replacement: '[REDACTED: npm token removed]',                                                  label: 'npm_token' },

  // Connection strings — protocol-anchored, credential-aware
  { pattern: /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|mssql):\/\/[^\s:/]{1,128}:[^\s@/]{1,128}@[^\s"']{1,256}/g, replacement: '[REDACTED: database connection string removed — use DATABASE_URL env var]', label: 'connection_string' },
  { pattern: /cloudinary:\/\/[^\s"']{1,256}/g,                                                 replacement: '[REDACTED: Cloudinary URL removed]',                                             label: 'cloudinary_url' },

  // Context-gated secrets (require keyword prefix to avoid false positives)
  { pattern: /(?:heroku[\s_-]*(?:api)?[\s_-]*key[\s:="']+)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, replacement: '[REDACTED: Heroku key removed]',                        label: 'heroku_key' },
  { pattern: /(?:private|priv|secret)[_\s-]*key[\s:="']+(?:0x)?[0-9a-fA-F]{64}/gi,             replacement: '[REDACTED: cryptographic private key removed — never expose private keys]',     label: 'crypto_private_key' },
  { pattern: /(?:private_key|wif|secret)[\s:="']+[5KL][1-9A-HJ-NP-Za-km-z]{50,51}/g,           replacement: '[REDACTED: Bitcoin WIF private key removed]',                                    label: 'btc_wif' },
  { pattern: /(?:seed\s*phrase|mnemonic|recovery\s*phrase)[\s:="']+(?:[a-z]+\s+){11,23}[a-z]+/gi, replacement: '[REDACTED: seed phrase removed — NEVER share your seed phrase with anyone or any AI]', label: 'seed_phrase' },

  // Generic password-in-URL (protocol://user:pass@host) — runs after connection_string
  { pattern: /[a-z]{3,10}:\/\/[^\s/:@]{3,20}:[^\s/:@]{3,20}@[^\s"']{1,256}/g,                  replacement: '[REDACTED: URL with embedded credentials removed]',                               label: 'password_in_url' },
];

// ─── Core API ────────────────────────────────────────────────────────────

/**
 * Sanitize a single text string.
 * @param {string} text
 * @returns {{ text: string, redacted: boolean, count: number, types: string[] }}
 */
export function sanitize(text) {
  if (!text || typeof text !== 'string') {
    return { text: text ?? '', redacted: false, count: 0, types: [] };
  }

  let result = text;
  let total = 0;
  const types = new Set();

  for (const { pattern, replacement, label } of PATTERNS) {
    // Reset lastIndex for global regex patterns (they carry state)
    pattern.lastIndex = 0;

    const matches = result.match(pattern);
    if (matches && matches.length > 0) {
      total += matches.length;
      types.add(label);
      result = result.replace(pattern, replacement);
    }
  }

  return { text: result, redacted: total > 0, count: total, types: [...types] };
}

/**
 * Sanitize an array of conversation messages (for resume/restore paths).
 * @param {Array<{role: string, content: string}>} messages
 * @returns {{ messages: Array, redacted: boolean, types: string[], count: number }}
 */
export function sanitizeMessages(messages) {
  let totalRedacted = false;
  let totalCount = 0;
  const allTypes = new Set();

  const sanitized = messages.map((msg) => {
    if (typeof msg.content !== 'string' || !msg.content) return msg;
    const r = sanitize(msg.content);
    if (r.redacted) {
      totalRedacted = true;
      totalCount += r.count;
      r.types.forEach((t) => allTypes.add(t));
    }
    return { ...msg, content: r.text };
  });

  return { messages: sanitized, redacted: totalRedacted, types: [...allTypes], count: totalCount };
}

/**
 * Sanitize build output text (stderr/stdout from npm run build).
 * Same patterns; exists as a named export for call-site clarity.
 * @param {string} buildOutput
 * @returns {string}
 */
export function sanitizeBuildOutput(buildOutput) {
  if (!buildOutput || typeof buildOutput !== 'string') return buildOutput ?? '';
  return sanitize(buildOutput).text;
}
