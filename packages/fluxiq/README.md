# fluxiq

The FluxIQ engine for Node.js 22 and newer. It serves the FluxNode API, learns and replays Flows, runs the offline
build engine, and talks to the clients that hold a device. You start it, and everything else reaches it through
FluxNodes with [`@fluxiq/sdk`](https://github.com/aidens113/FluxIQ/blob/main/packages/sdk/README.md).

```sh
npm install --save-dev fluxiq @fluxiq/sdk
npx fluxiq dev
```

`fluxiq dev` serves the FluxNode API on `127.0.0.1:3000` and the client gateway on `127.0.0.1:4777`, without the
panel. Its flags are `--data-dir`, `--port` and `--gateway-port`. Run `fluxiq dev --help` for the rest. Model keys
live in the panel; the engine never needs them in your code.

Then run a FluxNode from any program:

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const node = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android", // the environment to run in, by the name its definition gives (below)
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect(); // the engine `fluxiq dev` started
const run = await fluxiq.run(node, {});
if (run.status === "achieved") console.log(run.outputs.tasks);
```

FluxNodes are the only way in. There is no other door for a client, so this package is not something an app imports
to run work.

## Plugging in an environment

An environment is a place the engine can work: a website, a phone app, a desktop program. You describe it once with
`defineEnvironment` (nodes with attributes, each with a matching weight and optional `showToModel`, default `true`, and the actions
each node offers). The engine scores attributes, mints the node ids, and shows the model only ids, shown
attributes (all declared attributes except `showToModel: false` and node secrets), and each node's actions.

Put the definition in a module that default-exports it, and point the engine at it:

```ts
// shop-environment.ts
import type { FluxIQ } from "fluxiq";
import { defineEnvironment, environmentNodeId, registerEnvironment } from "fluxiq/automation";
import { z } from "@fluxiq/contracts/environment-nodes"; // the zod copy environments are built with

const environment = defineEnvironment({
  id: "shop",
  title: "Small shop",
  runtime: "shop", // the name a FluxNode uses to say "run me here". You choose it.
  attributes: {
    type: { weight: 10 },
    label: { weight: 60 }
  },
  identity: { idFrom: ["type", "label"], sameNodeAt: 0.5, ambiguousWithin: 0.15 },
  actions: {
    click: { description: "Click a link or a button.", params: z.object({ target: environmentNodeId() }) }
  },
  guidance: { instructions: "You are working a small online shop. Each line is one thing on the page." }
});

export default environment;

// On an instance you hold, register it yourself.
export function register(fluxiq: FluxIQ): void {
  registerEnvironment(fluxiq, environment);
}
```

```sh
FLUXIQ_HOST_MODULE=./dist/shop-environment.js npx fluxiq dev
```

When the engine opens with that host module it calls `registerEnvironment` with the definition for you.

An instance takes one environment today. The client that holds the device connects with
[`@fluxiq/client-gateway-websocket`](https://github.com/aidens113/FluxIQ/blob/main/packages/client-gateway-websocket/README.md).

## Replay is the point

The first run of a FluxNode explores live and saves a Flow. The build tests it offline against every recording, with
no live actions and no model calls of its own. Later runs replay with no model call, and a broken run repairs itself
and saves the repair. Recordings and the offline engine are on by default. See
[replay and offline building](https://github.com/aidens113/FluxIQ/blob/main/docs/fluxnodes/guides/replay-and-offline-building.md).

The package is native ESM. TypeDoc is optional and is needed only when invoking the TypeDoc-backed documentation
generator.

## License

Source-available under the FluxIQ license included with this package.
Customer-facing, hosted, managed, embedded, OEM, resale, and white-label uses
require a separate written agreement. Contact
[license@getfluxiq.com](mailto:license@getfluxiq.com).
