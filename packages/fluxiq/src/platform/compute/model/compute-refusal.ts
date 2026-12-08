export type ComputeRefusalCode =
  | "invalid-request"
  | "not-found"
  | "token-invalid"
  | "proof-invalid"
  | "host-revoked"
  | "host-suspect"
  | "credential-invalid"
  | "protocol-mismatch"
  | "operation-reused"
  | "pool-in-use"
  | "pool-from-file"
  | "account-in-use"
  | "no-room-reserved"
  | "host-offline"
  | "image-not-signed"
  | "not-allowed";

/** A typed refusal with a message written for the person who will read it; never a secret in it. */
export class ComputeRefusal extends Error {
  readonly code: ComputeRefusalCode;
  constructor(code: ComputeRefusalCode, message?: string) {
    super(message ?? code);
    this.name = "ComputeRefusal";
    this.code = code;
  }
}
