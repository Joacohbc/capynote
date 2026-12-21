import globals from "globals";

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/*.test.js",
      "packages/editor/src/testing/**",
    ],
  },
  {
    files: [
      "packages/editor/src/**/*.js",
      "apps/web/src/**/*.js",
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
    rules: {
      "no-undef": "error",
    },
  },
];
