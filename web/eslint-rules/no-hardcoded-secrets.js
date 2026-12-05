// @ts-check
/**
 * @fileoverview Flag string literals that look like API keys, tokens, or
 * secrets in generated project source. Mirrors the SAST publish gate at
 * lint time so generated code never ships with embedded credentials.
 *
 * Heuristics (deliberately conservative to keep false positives down):
 *   - AWS access key IDs (AKIA / ASIA + 16 chars)
 *   - GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` + 36+ chars)
 *   - Anthropic keys (`sk-ant-`)
 *   - OpenAI keys (`sk-` followed by 40+ alphanum)
 *   - Slack tokens (`xox[abprs]-`)
 *   - PEM private key headers
 *   - Generic high-entropy strings assigned to identifiers named
 *     /secret|token|api[_-]?key|password|passwd|pwd/i
 */

const PATTERNS = [
  { id: 'aws',      re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'awsTemp',  re: /\bASIA[0-9A-Z]{16}\b/ },
  { id: 'github',   re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { id: 'anthropic',re: /\bsk-ant-[A-Za-z0-9_\-]{20,}/ },
  { id: 'openai',   re: /\bsk-[A-Za-z0-9]{40,}\b/ },
  { id: 'slack',    re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { id: 'pem',      re: /-----BEGIN (RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----/ },
];

const SECRET_NAME_RE = /(secret|token|api[_-]?key|password|passwd|pwd)/i;
// High-entropy guess: 32+ chars, mixed alnum, no spaces — likely a key.
const HIGH_ENTROPY_RE = /^[A-Za-z0-9_\-+/=]{32,}$/;
// Whitelist obvious placeholders so docs/examples don't trip the rule.
const PLACEHOLDER_RE = /(your[_-]?(api|key|token|secret)|xxx|placeholder|example|<.*>)/i;

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Flag string literals that look like API keys, tokens, or secrets.',
      recommended: true,
    },
    messages: {
      knownSecret:
        'Potential hardcoded secret ({{kind}}). Move to an environment variable.',
      namedSecret:
        'High-entropy string assigned to "{{name}}" looks like a secret. Use process.env or a secret manager.',
    },
    schema: [],
  },
  create(context) {
    function checkLiteral(node, value) {
      if (typeof value !== 'string') return;
      if (PLACEHOLDER_RE.test(value)) return;
      for (const p of PATTERNS) {
        if (p.re.test(value)) {
          context.report({ node, messageId: 'knownSecret', data: { kind: p.id } });
          return;
        }
      }
    }
    function checkAssignedToSecretName(node, name, valueNode) {
      if (!name || !SECRET_NAME_RE.test(name)) return;
      if (!valueNode) return;
      let raw = null;
      if (valueNode.type === 'Literal' && typeof valueNode.value === 'string') {
        raw = valueNode.value;
      } else if (valueNode.type === 'TemplateLiteral' && valueNode.expressions.length === 0) {
        raw = valueNode.quasis.map((q) => q.value.cooked).join('');
      }
      if (!raw) return;
      if (PLACEHOLDER_RE.test(raw)) return;
      if (!HIGH_ENTROPY_RE.test(raw)) return;
      context.report({ node: valueNode, messageId: 'namedSecret', data: { name } });
    }
    return {
      Literal(node) { checkLiteral(node, node.value); },
      TemplateLiteral(node) {
        if (node.expressions.length !== 0) return;
        const raw = node.quasis.map((q) => q.value.cooked).join('');
        checkLiteral(node, raw);
      },
      VariableDeclarator(node) {
        const name = node.id && node.id.type === 'Identifier' ? node.id.name : null;
        checkAssignedToSecretName(node, name, node.init);
      },
      AssignmentExpression(node) {
        const left = node.left;
        let name = null;
        if (left.type === 'Identifier') name = left.name;
        else if (left.type === 'MemberExpression' && left.property.type === 'Identifier') name = left.property.name;
        checkAssignedToSecretName(node, name, node.right);
      },
      Property(node) {
        const key = node.key;
        let name = null;
        if (key.type === 'Identifier') name = key.name;
        else if (key.type === 'Literal' && typeof key.value === 'string') name = key.value;
        checkAssignedToSecretName(node, name, node.value);
      },
    };
  },
};

export default rule;
