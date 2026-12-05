/**
 * promptSanitizer — unit tests
 *
 * Covers the Phase 1 core module: pattern table, sanitize(),
 * sanitizeMessages(), sanitizeBuildOutput().
 *
 * Reference: .settings/features/feature-workspace-sanitize.md — Testing section
 */
import { describe, it, expect } from "vitest";
import {
  sanitize,
  sanitizeMessages,
  sanitizeBuildOutput,
} from "../agent/promptSanitizer.js";

describe("promptSanitizer", () => {
  // ─── Per-pattern positive ───────────────────────────────────────────

  it("detects AWS access key", () => {
    const r = sanitize("My key is AKIAIOSFODNN7EXAMPLE");
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("aws_access_key");
    expect(r.text).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(r.text).toContain("[REDACTED");
  });

  it("detects OpenAI key", () => {
    const r = sanitize("Use sk-proj-abc123def456ghi789jkl012mno345");
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("openai_key");
  });

  it("detects Anthropic key", () => {
    const r = sanitize("key: sk-ant-api03-abcdef1234567890abcdef");
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("anthropic_key");
  });

  it("detects GitHub token", () => {
    const r = sanitize("ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef");
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("github_token");
  });

  it("detects PEM private key", () => {
    const r = sanitize(
      `-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAK...\n-----END RSA PRIVATE KEY-----`,
    );
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("private_key");
  });

  it("detects database connection string", () => {
    const r = sanitize("Use postgres://admin:s3cret@db.example.com:5432/mydb");
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("connection_string");
  });

  it("detects Stripe key", () => {
    const r = sanitize("sk_" + "live_ABC123DEF456GHI789JKL012");
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("stripe_key");
  });

  it("detects seed phrase (context-gated)", () => {
    const r = sanitize(
      "mnemonic: abandon ability able about above absent absorb abstract absurd abuse access accident",
    );
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("seed_phrase");
  });

  it("detects Slack webhook", () => {
    const r = sanitize(
      "https://hooks.slack.com/" + "services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX",
    );
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("slack_webhook");
  });

  it("detects Google API key", () => {
    const r = sanitize("API: AIzaSyA-1234567890abcdefghijklmnopqrstuvw");
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("google_api_key");
  });

  it("detects GCP service account JSON marker", () => {
    const r = sanitize('{"type": "service_account", "project_id": "x"}');
    expect(r.redacted).toBe(true);
    expect(r.types).toContain("gcp_service_account");
  });

  // ─── Per-pattern negative ───────────────────────────────────────────

  it("does NOT flag short AKIA prefix", () => {
    const r = sanitize("AKIASHORT");
    expect(r.redacted).toBe(false);
  });

  it("does NOT flag git SHAs as crypto keys", () => {
    // Git SHA is 40 hex chars, no context-word prefix
    const r = sanitize("commit abc123def4567890123456789012345678901234");
    expect(r.redacted).toBe(false);
  });

  it("does NOT flag normal URLs without credentials", () => {
    const r = sanitize("Visit https://example.com/api/v1/data");
    expect(r.redacted).toBe(false);
  });

  it("does NOT flag 12 random words without context keyword", () => {
    const r = sanitize(
      "the quick brown fox jumped over the lazy dog and then rested peacefully",
    );
    expect(r.redacted).toBe(false);
  });

  it("does NOT flag sk_ without sufficient length", () => {
    const r = sanitize("sk_test_short");
    expect(r.redacted).toBe(false);
  });

  it("does NOT flag connection string without credentials", () => {
    // Credential requirement (user:pass@) must actually gate the match
    const r = sanitize("Connect to postgres://localhost:5432/mydb for local dev");
    expect(r.redacted).toBe(false);
  });

  it("does NOT flag JWT tokens (explicit non-goal)", () => {
    // JWTs are too common in docs/logs/legitimate context
    const jwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9FYR8jqIS5aFc";
    const r = sanitize(`Authorization: Bearer ${jwt}`);
    expect(r.redacted).toBe(false);
  });

  // ─── Structural tests ──────────────────────────────────────────────

  it("is idempotent", () => {
    const input =
      "key: sk-ant-api03-abcdef1234567890abcdef and AKIAIOSFODNN7EXAMPLE";
    const first = sanitize(input);
    const second = sanitize(first.text);
    expect(second.text).toBe(first.text);
    expect(second.redacted).toBe(false);
  });

  it("handles empty/null/undefined safely", () => {
    expect(sanitize("").redacted).toBe(false);
    expect(sanitize(null as unknown as string).redacted).toBe(false);
    expect(sanitize(undefined as unknown as string).redacted).toBe(false);
  });

  it("detects multiple secrets in one prompt", () => {
    const r = sanitize(
      "AWS: AKIAIOSFODNN7EXAMPLE, GitHub: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef, DB: postgres://admin:pass@host/db",
    );
    expect(r.count).toBe(3);
    expect(r.types).toHaveLength(3);
    expect(r.types).toContain("aws_access_key");
    expect(r.types).toContain("github_token");
    expect(r.types).toContain("connection_string");
  });

  it("does not leak capture groups into output (crypto_private_key)", () => {
    // 64 hex chars with context-word prefix — hits crypto_private_key
    const hex64 = "a".repeat(64);
    const r = sanitize(`private_key = "${hex64}"`);
    expect(r.text).not.toContain(hex64);
    expect(r.text).toContain("[REDACTED");
    expect(r.types).toContain("crypto_private_key");
  });

  it("does not leak capture groups into output (aws_secret_key)", () => {
    // 40 base64 chars with secret-key context — hits aws_secret_key
    const body40 = "A".repeat(40);
    const r = sanitize(`aws_secret_access_key = "${body40}"`);
    expect(r.text).not.toContain(body40);
    expect(r.text).toContain("[REDACTED");
    expect(r.types).toContain("aws_secret_key");
  });

  it("handles repeated calls without regex state leakage", () => {
    // Global regex patterns carry lastIndex — verify reset
    for (let i = 0; i < 5; i++) {
      const r = sanitize("Use AKIAIOSFODNN7EXAMPLE");
      expect(r.redacted).toBe(true);
    }
  });

  // ─── Performance ───────────────────────────────────────────────────

  it("sanitizes 10KB prompt in under 5ms", () => {
    const bigPrompt = "Build me a React app that ".repeat(500); // ~13KB, no secrets
    const start = performance.now();
    const r = sanitize(bigPrompt);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(5);
    expect(r.redacted).toBe(false);
  });

  // ─── sanitizeMessages ──────────────────────────────────────────────

  it("sanitizes messages array", () => {
    const msgs = [
      { role: "user", content: "My key: AKIAIOSFODNN7EXAMPLE" },
      { role: "assistant", content: "I see you shared a key" },
      { role: "user", content: "No secrets here" },
    ];
    const r = sanitizeMessages(msgs);
    expect(r.redacted).toBe(true);
    expect(r.count).toBe(1);
    expect(r.messages[0].content).toContain("[REDACTED");
    expect(r.messages[1].content).toBe("I see you shared a key"); // unchanged
    expect(r.messages[2].content).toBe("No secrets here"); // unchanged
  });

  it("sanitizeMessages handles non-string content safely", () => {
    const msgs = [
      { role: "user", content: "" },
      { role: "tool", content: null as unknown as string },
      { role: "user", content: "normal text" },
    ];
    const r = sanitizeMessages(msgs);
    expect(r.redacted).toBe(false);
    expect(r.count).toBe(0);
  });

  // ─── sanitizeBuildOutput ───────────────────────────────────────────

  it("sanitizes secrets in build output", () => {
    const output = "Error: AKIAIOSFODNN7EXAMPLE is not a valid config key";
    const r = sanitizeBuildOutput(output);
    expect(r).toContain("[REDACTED");
    expect(r).not.toContain("AKIAIOSFODNN7EXAMPLE");
  });

  it("sanitizeBuildOutput handles empty/null safely", () => {
    expect(sanitizeBuildOutput("")).toBe("");
    expect(sanitizeBuildOutput(null as unknown as string)).toBe("");
    expect(sanitizeBuildOutput(undefined as unknown as string)).toBe("");
  });
});
