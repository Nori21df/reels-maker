import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  { rules: { "@next/next/no-html-link-for-pages": "off" } },
  globalIgnores(["**/node_modules/**", "**/.next/**", "**/.qwen-tts/**", "**/coverage/**", "packages/db/generated/**", "data/**"]),
]);
