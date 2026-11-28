import type { BeaconPoint } from "@/domain/models/entities/Beacon";

const MIN_STALE_WINDOW_MS = 45_000;
const MOVING_UPLOAD_CADENCE_MS = 10_000;
const SLOW_UPLOAD_CADENCE_MS = 15_000;
const STATIONARY_UPLOAD_CADENCE_MS = 30_000;
const MAX_DELAY_SECONDS = 3600;
const LOW_BATTERY_PERCENT = 15;
const MOVING_SPEED_METERS_PER_SECOND = 3 / 3.6;
const STATIONARY_SPEED_METERS_PER_SECOND = 1 / 3.6;

// Matches the Android upload cadence and adds the configured device-side privacy delay.
export function getBeaconStaleWindowMs(
  latestPoint: BeaconPoint | undefined,
  previousPoint: BeaconPoint | undefined,
  delaySeconds: number
): number {
  const uploadCadenceMs = getExpectedUploadCadenceMs(latestPoint, previousPoint);
  const safeDelaySeconds = Number.isFinite(delaySeconds)
    ? Math.min(MAX_DELAY_SECONDS, Math.max(0, delaySeconds))
    : 0;
  return Math.max(MIN_STALE_WINDOW_MS, 3 * uploadCadenceMs) + safeDelaySeconds * 1000;
}

// Infers the current Android cadence from point telemetry and timestamps.
function getExpectedUploadCadenceMs(
  latestPoint: BeaconPoint | undefined,
  previousPoint: BeaconPoint | undefined
): number {
  if (latestPoint?.battery !== null && latestPoint?.battery !== undefined && latestPoint.battery < LOW_BATTERY_PERCENT) {
    return STATIONARY_UPLOAD_CADENCE_MS;
  }
  const speed = latestPoint?.speed;
  if (speed !== null && speed !== undefined && Number.isFinite(speed) && speed >= 0) {
    if (speed > MOVING_SPEED_METERS_PER_SECOND) return MOVING_UPLOAD_CADENCE_MS;
    if (speed > STATIONARY_SPEED_METERS_PER_SECOND) return SLOW_UPLOAD_CADENCE_MS;
    return STATIONARY_UPLOAD_CADENCE_MS;
  }
  if (!latestPoint || !previousPoint) return STATIONARY_UPLOAD_CADENCE_MS;
  const sampleIntervalMs = Date.parse(latestPoint.recorded_at) - Date.parse(previousPoint.recorded_at);
  if (sampleIntervalMs >= 15_000) return STATIONARY_UPLOAD_CADENCE_MS;
  if (sampleIntervalMs > 5_000) return SLOW_UPLOAD_CADENCE_MS;
  return MOVING_UPLOAD_CADENCE_MS;
}
