/** Where an endpoint settles a hand-off: `POST /api/handlers/v1/hand-offs/{handOffId}/outcome`. */
export const AUTOMATION_STUDIO_HAND_OFF_PATH_PREFIX = "/api/handlers/v1/hand-offs/";

const OUTCOME_PATH = /^\/api\/handlers\/v1\/hand-offs\/([^/?#]+)\/outcome(?:\?[^#]*)?$/u;

/** The callback path for one hand-off, with its id encoded as one path segment. */
export function automationStudioHandOffOutcomePath(handOffId: string): string {
  return `${AUTOMATION_STUDIO_HAND_OFF_PATH_PREFIX}${encodeURIComponent(handOffId)}/outcome`;
}

/** The hand-off id a request path names, `null` when the path is not a callback path or its id does not decode. */
export function readAutomationStudioHandOffOutcomePath(requestPath: string): string | null {
  const match = OUTCOME_PATH.exec(requestPath);
  if (match === null) return null;
  try {
    return decodeURIComponent(match[1] as string);
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}
