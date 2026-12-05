// ESLint 9 flat config. `npm run lint` runs it with --max-warnings 0.
// Import resolution is left to tsc and the scaffold's codebase:check
// (missing-local-import); an import plugin would only repeat them.
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // .codebase/ is the platform's check harness, not project code.
  { ignores: ["dist/", "node_modules/", ".cache/", "coverage/", ".codebase/"] },
  { settings: { react: { version: "detect" } }, linterOptions: { reportUnusedDisableDirectives: "error" } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    ...react.configs.flat.recommended,
    languageOptions: { ...react.configs.flat.recommended.languageOptions, globals: globals.browser },
  },
  { files: ["**/*.{ts,tsx}"], ...react.configs.flat["jsx-runtime"] },
  { files: ["**/*.{ts,tsx}"], ...reactHooks.configs["recommended-latest"] },
  { files: ["**/*.{ts,tsx}"], ...reactRefresh.configs.vite },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "react/prop-types": "off",
      "react/no-children-prop": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "sort-imports": ["error", { ignoreCase: true, ignoreDeclarationSort: true }],
    },
  },
  {
    files: ["*.config.{js,cjs,mjs,ts}", "eslint.config.js"],
    languageOptions: { globals: globals.node },
  },
  prettier
);
