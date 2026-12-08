// `fluxiq compute`'s usage. The engine writes the same text where it reads these flags
// (`COMPUTE_USAGE_TEXT`, packages/fluxiq/src/platform/compute/cli/compute-command.ts); the engine's
// tests fail when the two differ, so change both together.

export const COMPUTE_USAGE = [
  "Usage: fluxiq compute join <server address> [--token - | --token-file <file>] [--ca <file>] [--release-key <file>] [--updates manual]",
  "",
  "Joins this machine to a FluxIQ server as a compute host. It asks for the join token without showing it",
  "(create one in Settings, Compute); --token - reads it from standard input and --token-file from a file,",
  "for automated rollouts. A token is never accepted on the command line.",
  "  --ca           A public root certificate (PEM) your company's server uses, trusted besides the public ones",
  "  --release-key  A release-signing public key ({ keyId, publicKey }) the host trusts for its images",
  "  --updates      manual: agent updates wait for you instead of applying when the server asks",
  "Needs Docker Engine 25 or newer. The host runs two containers, fluxiq-compute-host and fluxiq-compute-executor.",
  "Exit: 0 joined, 1 refused or failed, 2 usage."
].join("\n");
