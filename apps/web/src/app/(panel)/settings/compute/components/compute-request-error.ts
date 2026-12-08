/** A compute route refused or failed: the route's code and its sentence for the person. */
export class ComputeRequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ComputeRequestError";
    this.status = status;
    this.code = code;
  }
}
