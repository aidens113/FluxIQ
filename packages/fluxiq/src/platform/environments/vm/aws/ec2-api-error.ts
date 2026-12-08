/** A failed EC2 request as an `Ec2Api` transport reports it: EC2's error code (`RequestLimitExceeded`, `IncorrectInstanceState`, ...) and message. */
export class Ec2ApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "Ec2ApiError";
    this.code = code;
  }
}
