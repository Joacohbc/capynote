import svelte from "eslint-plugin-svelte";
import globals from "globals";

const RULES = {
  "no-undef": "error",
  "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
};

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/*.test.js",
      "packages/editor/src/testing/**",
    ],
  },
  ...svelte.configs["flat/base"],
  {
    files: [
      "packages/editor/src/**/*.{js,svelte}",
      "apps/web/src/**/*.{js,svelte}",
      "apps/desktop/ui/**/*.js",
    ],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.es2022,
      },
    },
    rules: RULES,
  },
  {
    files: ["apps/web/e2e/**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.node,
        ...globals.es2022,
      },
    },
    rules: RULES,
  },
];
