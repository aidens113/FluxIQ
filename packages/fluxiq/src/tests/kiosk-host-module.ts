// A host module as a developer writes one for their environment: it default-exports
// the definition, and Core registers it. Loaded by path in `./environment-host-module.test.ts`.

import { kioskEnvironment } from "../framework/environments/tests/made-up-environment.ts";

export default kioskEnvironment;
