/** A refusal with a stable name, so a caller and a test can tell which pin was wrong. */
export class ReleaseError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.name = 'ReleaseError';
    this.code = code;
  }
}
