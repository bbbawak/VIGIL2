import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  // Older screens use these patterns safely; keep them visible without blocking.
  { rules: { "react-hooks/refs": "warn", "react-hooks/set-state-in-effect": "warn" } },
  globalIgnores([".next/**", "out/**", "build/**", "data/**", "next-env.d.ts"]),
]);
