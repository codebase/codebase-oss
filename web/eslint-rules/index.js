// @ts-check
/**
 * @fileoverview Local ESLint plugin barrel.
 *
 * See `README.md` for the 5-minute "add a new rule" walkthrough.
 *
 * Note: `no-volatile-in-cacheable-prompt` (Phase 4 of the feature plan)
 * is intentionally not registered here. It depends on prompt files being
 * annotated with `// @cacheable` region markers, which only happens once
 * the modular-system-prompt feature lands.
 */
import noBareFetchInAgent from './no-bare-fetch-in-agent.js';
import noDirectGeneratedProjectsWrite from './no-direct-generated-projects-write.js';
import requireToolRegistration from './require-tool-registration.js';
import noHardcodedSecrets from './no-hardcoded-secrets.js';
import noDangerousInnerhtml from './no-dangerous-innerhtml.js';
import requireProjectRelativePaths from './require-project-relative-paths.js';
import noEval from './no-eval.js';
import requireCspHeader from './require-csp-header.js';

const plugin = {
  meta: {
    name: 'eslint-plugin-local',
    version: '0.3.0',
  },
  rules: {
    'no-bare-fetch-in-agent': noBareFetchInAgent,
    'no-direct-generated-projects-write': noDirectGeneratedProjectsWrite,
    'require-tool-registration': requireToolRegistration,
    'no-hardcoded-secrets': noHardcodedSecrets,
    'no-dangerous-innerhtml': noDangerousInnerhtml,
    'require-project-relative-paths': requireProjectRelativePaths,
    'no-eval': noEval,
    'require-csp-header': requireCspHeader,
  },
  configs: {},
};

// `codebase/recommended` preset — opt-in for generated project lint
// passes (see scripts/lint-generated-project.js). Intentionally NOT
// applied to the main web app to avoid noisy false positives on
// historical files; the generated-code surface is the target.
plugin.configs.recommended = {
  plugins: { local: plugin },
  rules: {
    'local/no-hardcoded-secrets': 'error',
    'local/no-dangerous-innerhtml': 'error',
    'local/require-project-relative-paths': 'error',
    'local/no-eval': 'error',
    'local/require-csp-header': 'warn',
  },
};

export default plugin;
