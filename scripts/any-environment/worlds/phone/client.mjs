// The phone world's client: the phone (`./truth.mjs`) in its own process, over the real gateway.

import { runWorldClient } from "../../lib/world-client.mjs";
import environment from "./environment.mjs";
import { makePhone } from "./truth.mjs";

await runWorldClient(environment, makePhone);
