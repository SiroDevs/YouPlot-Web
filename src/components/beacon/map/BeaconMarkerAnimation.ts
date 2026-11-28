import type { BeaconPoint } from "@/domain/models/entities/Beacon";

const DEFAULT_ANIMATION_MS = 5000;
const MIN_ANIMATION_MS = 500;
const MAX_ANIMATION_MS = 30_000;

// Uses the recorded point interval while bounding long offline gaps.
export function getBeaconMarkerAnimationMs(latestPoint: BeaconPoint, previousPoint?: BeaconPoint): number {
  if (!previousPoint) return DEFAULT_ANIMATION_MS;
  const intervalMs = Date.parse(latestPoint.recorded_at) - Date.parse(previousPoint.recorded_at);
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return DEFAULT_ANIMATION_MS;
  return Math.max(MIN_ANIMATION_MS, Math.min(MAX_ANIMATION_MS, intervalMs));
}
