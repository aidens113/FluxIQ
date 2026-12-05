# @fluxiq/contracts

Shared contracts for FluxIQ, for any JavaScript platform: the data shapes and runtime schemas that the engine, the SDK and every
client agree on.

```ts
import { FLUXNODE_CORE_TOOL_POLICIES, type FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import type { FluxIQServerConnection } from "@fluxiq/contracts/connection";
import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";

export const connection: FluxIQServerConnection = { url: "https://fluxiq.example.org", credential: { type: "panel-session" } };
export const policies = FLUXNODE_CORE_TOOL_POLICIES;
export const define = defineEnvironment;
export type Spec = FluxNodeSpecInput;
```

The three entries to start with:

- `@fluxiq/contracts/fluxnode`: the FluxNode spec, run events, results and options. FluxNodes are the only way into FluxIQ.
- `@fluxiq/contracts/connection`: `FluxIQServerConnection`, a `url` and a credential (`api-key`, `paired-client` or `panel-session`) that reach any server.
- `@fluxiq/contracts/environment-nodes`: `defineEnvironment`, the one shape an environment plugs in with: its `runtime` (the name FluxNodes use to run there), nodes with attributes (each with a matching weight and optional `showToModel`, default `true`) and the actions each node offers.

Most programs use these through [`@fluxiq/sdk`](https://github.com/aidens113/FluxIQ/blob/main/packages/sdk/README.md),
which re-exports what a client needs. The other entries (such as `@fluxiq/contracts/client-gateway`) describe the
wire the SDK's transport speaks; clients do not use them directly.

This package contains data contracts and runtime schemas only. It does not
include the FluxIQ Node runtime, SQLite, filesystem access, or UI components.

## License

Source-available under the FluxIQ license included with this package.
Commercial rights outside its community terms are available from
[license@getfluxiq.com](mailto:license@getfluxiq.com).
