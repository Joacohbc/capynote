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
    ],
  },
  ...svelte.configs["flat/base"],
  {
    files: [
      "packages/editor/src/**/*.svelte",
      "apps/web/src/**/*.svelte",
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
    // The compiler skips a component without `lang="ts"`, so unknown names stay checked here.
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
