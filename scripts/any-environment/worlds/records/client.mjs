// The records world's client: the records program (`./truth.mjs`) in its own process, over the real gateway.

import { runWorldClient } from "../../lib/world-client.mjs";
import environment from "./environment.mjs";
import { makeRecords } from "./truth.mjs";

await runWorldClient(environment, makeRecords);
