import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@fluxiq/contracts/automation": `${root}/packages/contracts/src/automation.ts`,
      "@fluxiq/contracts/client-gateway": `${root}/packages/contracts/src/client-gateway.ts`,
      "@fluxiq/contracts/environment-nodes": `${root}/packages/contracts/src/environment-nodes.ts`,
      "@fluxiq/contracts/core": `${root}/packages/contracts/src/core.ts`,
      "@fluxiq/contracts/json": `${root}/packages/contracts/src/json.ts`,
      "@fluxiq/contracts": `${root}/packages/contracts/src/index.ts`,
      "fluxiq/automation": `${root}/packages/fluxiq/src/framework/automation-service/public/index.ts`,
      "fluxiq/client-gateway": `${root}/packages/fluxiq/src/client-gateway/index.ts`,
      "fluxiq/core": `${root}/packages/fluxiq/src/core/index.ts`,
      fluxiq: `${root}/packages/fluxiq/src/index.ts`
    }
  },
  test: {
    passWithNoTests: true
  }
});
