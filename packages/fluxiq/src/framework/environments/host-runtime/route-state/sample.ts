/**
 * How many hashes a signature or an effect holds of a set, the smallest first: a
 * fair sample of it, so one always fits the size Core stores of one
 * (`AUTOMATION_STUDIO_ROUTE_SIGNATURE_MAX_CHARACTERS`). A signature says how many
 * there were beside its sample, so a sample is never read as the whole set.
 */
export const ENVIRONMENT_ROUTE_SAMPLE = Object.freeze({ controls: 64, context: 16, effect: 16 });
