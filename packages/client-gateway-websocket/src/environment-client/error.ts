/** A refusal by the environment client, named by a stable `environment_client.*` code. */
export class EnvironmentClientError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "EnvironmentClientError";
    this.code = code;
  }
}
