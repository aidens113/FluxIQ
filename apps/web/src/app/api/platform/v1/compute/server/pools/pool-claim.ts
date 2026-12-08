/** The pool kind a request claims (`kind` in a body or query); anything else claims enrolled, the lesser right, and is then refused if the pool is not. */
export function poolClaim(value: unknown): "enrolled" | "provisioned" {
  return value === "provisioned" ? "provisioned" : "enrolled";
}
