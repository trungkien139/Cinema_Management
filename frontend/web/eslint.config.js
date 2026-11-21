import globals from "globals";
export default [
  { ignores: ["dist/**", "test-results/**", "playwright-report/**"] },
  {
    files: ["src/**/*.{js,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      "no-undef": "error",
      "no-constant-condition": ["error", { checkLoops: false }],
    },
  },
];
