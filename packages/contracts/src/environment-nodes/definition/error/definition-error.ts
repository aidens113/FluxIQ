import type { EnvironmentDefinitionErrorCode } from "./codes.ts";

/** A refused environment definition. The message starts with `code`, then says what and where. */
export class EnvironmentDefinitionError extends Error {
  readonly code: EnvironmentDefinitionErrorCode;

  constructor(code: EnvironmentDefinitionErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "EnvironmentDefinitionError";
    this.code = code;
  }
}
