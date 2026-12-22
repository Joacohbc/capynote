import svelte from "eslint-plugin-svelte";
import globals from "globals";
import ts from "typescript-eslint";

const TS_RULES = {
  // The compiler already reports unknown names, types included.
  "no-undef": "off",
  "no-unused-vars": "off",
  "@typescript-eslint/no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
  "@typescript-eslint/no-explicit-any": "error",
  "@typescript-eslint/ban-ts-comment": "error",
};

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
      "**/pkg/**",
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
    files: ["**/*.ts"],
    languageOptions: { parser: ts.parser },
    plugins: { "@typescript-eslint": ts.plugin },
    rules: TS_RULES,
  },
  {
    files: ["**/*.svelte"],
    languageOptions: { parserOptions: { parser: ts.parser } },
    plugins: { "@typescript-eslint": ts.plugin },
    // Unknown names stay checked here: the compiler skips the components without `lang="ts"`.
    rules: { ...TS_RULES, "no-undef": "error" },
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
