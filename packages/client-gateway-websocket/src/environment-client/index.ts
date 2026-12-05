// A client for one defined environment: its view, its actions and a person's acts over the client gateway.
export type { EnvironmentActionOutcome } from "./action-outcome.ts";
export { environmentActionName } from "./action-name.ts";
export { environmentCommandRefs } from "./command/index.ts";
export { createEnvironmentClient } from "./create-environment-client.ts";
export { environmentClientId } from "./client-id.ts";
export { environmentClientCredentialToken } from "./credential-token.ts";
export { EnvironmentClientError } from "./error.ts";
export { ENVIRONMENT_CLIENT_LOCAL_ENGINE_URL } from "./local-engine-url.ts";
export { environmentParseCommand, type EnvironmentCommandParse } from "./parse-command.ts";
export type { EnvironmentRecording } from "./recording/index.ts";
export type { FluxIQServerConnection } from "@fluxiq/contracts/connection";
export { environmentClientServerUrl } from "./server-url.ts";
export type { EnvironmentClient, EnvironmentClientOptions, EnvironmentRecordEmit } from "./types.ts";
export { environmentClientViewIssues } from "./view-check.ts";
export { environmentViewUpdate } from "./view-update.ts";
