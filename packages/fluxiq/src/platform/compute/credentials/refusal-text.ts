/** The words a person reads for each refusal. None names which check failed on a token. */
export const COMPUTE_REFUSAL_TEXT = Object.freeze({
  token: "This join token is not valid any more. Create a new one in Settings, Compute.",
  proof: "The compute host could not prove it holds its key. Run the join command again.",
  revoked: "This compute host was removed. Join it again with a new token.",
  suspect: "This compute host's key was used from two places. Join it again with a new token.",
  credential: "The compute host's credential is not valid. It will ask for a new one.",
  image: "This image is not signed by a release key this host trusts."
});
