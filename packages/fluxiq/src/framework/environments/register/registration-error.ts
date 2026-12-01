/** Why `registerEnvironment` refused, before it changed anything. The message starts with the stable code. */
export class EnvironmentRegistrationError extends Error {
  readonly name = "EnvironmentRegistrationError";

  constructor(readonly code: string, detail: string) {
    super(`${code}: ${detail}`);
  }
}
