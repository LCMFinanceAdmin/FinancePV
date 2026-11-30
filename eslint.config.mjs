import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Agent worktrees. Each is a full second checkout of this repo with its
    // own build output, and a flat-config ignore is anchored to the folder
    // holding this file, so ".next/**" above never matched theirs. Four of
    // them were being linted: 121,994 problems, almost all of them webpack
    // chunks, in a run that took over ten minutes and could not fail on
    // anything in this checkout because it always failed on those.
    ".claude/**",
  ]),
]);

export default eslintConfig;
