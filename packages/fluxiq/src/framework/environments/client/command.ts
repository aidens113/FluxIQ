import type { ClientGatewayActionCommand } from "@fluxiq/contracts/client-gateway";

/** A command to an environment's client: it always says whether its act can make a lasting change, and a client refuses one that does not. */
export type EnvironmentClientCommand = ClientGatewayActionCommand & { lasting: boolean };
