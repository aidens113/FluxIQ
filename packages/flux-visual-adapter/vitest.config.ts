import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const contractsSource = fileURLToPath(new URL("../contracts/src/", import.meta.url));
const fluxiqConnectionsSource = fileURLToPath(
  new URL("../fluxiq/src/runtime/connections/index.ts", import.meta.url)
);

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@fluxiq\/contracts$/, replacement: `${contractsSource}index.ts` },
      { find: /^@fluxiq\/contracts\/(.+)$/, replacement: `${contractsSource}$1.ts` },
      { find: /^fluxiq\/connections$/, replacement: fluxiqConnectionsSource }
    ]
  },
  test: {
    include: ["src/tests/**/*.test.ts"],
    testTimeout: 30_000
  }
});
