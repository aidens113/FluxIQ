/** Why what a call would lastingly do cannot be worked out: an act class Core does not know. Its `code` is the stable `environment.invalid_lasting`, and a call it stops is refused, never dispatched. */
export class EnvironmentInvalidLastingActError extends Error {
  readonly name = "EnvironmentInvalidLastingActError";
  readonly code = "environment.invalid_lasting";

  constructor(detail: string) {
    super(`environment.invalid_lasting: ${detail}`);
  }
}
