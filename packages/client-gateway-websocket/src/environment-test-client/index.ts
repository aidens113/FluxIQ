// An in-memory client for one defined environment, driven by recorded views and transition rules, for tests that need no socket.
export { createTestEnvironmentClient } from "./create-test-environment-client.ts";
export type {
  TestEnvironmentClient,
  TestEnvironmentClientOptions,
  TestEnvironmentLink,
  TestEnvironmentPerformed,
  TestEnvironmentServerMessage,
  TestEnvironmentTransition
} from "./types.ts";
