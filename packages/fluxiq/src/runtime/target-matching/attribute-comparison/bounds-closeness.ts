import type { EnvironmentNodeBounds } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION } from "./calibration.ts";

/** How close two boxes are: centre distance against the saved box's diagonal, and the ratio of their areas. */
export type EnvironmentNodeBoundsCloseness = { similarity: number; distance: number; sizeRatio: number };

export function environmentNodeBoundsCloseness(saved: EnvironmentNodeBounds, candidate: EnvironmentNodeBounds): EnvironmentNodeBoundsCloseness {
  const savedCentre = centre(saved);
  const candidateCentre = centre(candidate);
  const diagonal = Math.max(Math.hypot(saved.width, saved.height), 1);
  const distance = Math.hypot(savedCentre.x - candidateCentre.x, savedCentre.y - candidateCentre.y);
  const sizeRatio = Math.min(area(saved), area(candidate)) / Math.max(area(saved), area(candidate), 1);
  const raw = (1 - Math.min(distance / diagonal, 1)) * CALIBRATION.bounds.distanceShare + sizeRatio * CALIBRATION.bounds.sizeShare;
  return { similarity: Math.min(1, Math.max(0, raw)), distance, sizeRatio };
}

function centre(bounds: EnvironmentNodeBounds): { x: number; y: number } {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

function area(bounds: EnvironmentNodeBounds): number {
  return Math.max(bounds.width, 0) * Math.max(bounds.height, 0);
}
