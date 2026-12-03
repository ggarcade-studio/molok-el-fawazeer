import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Card photos are loaded straight from Wikimedia at the sizes it offers,
      // so they use a plain <img> rather than Next's image optimiser.
      "@next/next/no-img-element": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Made by `wrangler types`, and the local Cloudflare runtime's state.
    "cloudflare/worker-configuration.d.ts",
    ".wrangler/**",
  ]),
]);

export default eslintConfig;
