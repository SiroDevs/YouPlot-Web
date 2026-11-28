import type { BeaconBrowserPoint, BeaconOwnerCredentials } from "@/application/dtos/BeaconBroadcasterDto";
import { BeaconBroadcasterError } from "@/infrastructure/repos/BeaconBroadcasterRepo";
import { isBeaconId, isBeaconSlug, isClientRef } from "@/application/dtos/BeaconBroadcasterDto";
import { OWNER_SESSION_KEY } from "@/infrastructure/repos/BeaconLocalData";
export { OWNER_SESSION_KEY };

export type WebBeaconStatus = "idle" | "starting" | "resume" | "tracking" | "offline" | "ended";
export type WebBeaconState = {
  status: WebBeaconStatus;
  shareUrl: string | null;
  queuedCount: number;
  error: string | null;
};
export type WakeLockLike = { release: () => Promise<void>; addEventListener: (event: "release", listener: () => void) => void };
type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockLike> } };

// Converts a browser location fix to the compact beacon payload.
export function toBeaconPoint(sequence: number, position: GeolocationPosition): BeaconBrowserPoint {
  const now = Date.now();
  const positionTime = position.timestamp > now + MAX_FUTURE_MS || position.timestamp < now - MAX_AGE_MS
    ? now : Math.round(position.timestamp);
  const coordinates = position.coords;
  return {
    seq: sequence, t: positionTime, lat: coordinates.latitude, lng: coordinates.longitude,
    ...(Number.isFinite(coordinates.accuracy) ? { acc: coordinates.accuracy } : {}),
    ...(coordinates.speed !== null && Number.isFinite(coordinates.speed) ? { spd: coordinates.speed } : {}),
    ...(coordinates.heading !== null && Number.isFinite(coordinates.heading) ? { brg: coordinates.heading } : {}),
    ...(Number.isFinite(coordinates.altitude) ? { alt: coordinates.altitude ?? undefined } : {})
  };
}

// Reads and validates the broadcaster session saved for this tab.
export function readOwnerSession(): BeaconOwnerCredentials | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(OWNER_SESSION_KEY) ?? "null");
    if (!isRecord(value) || !isBeaconSlug(value.slug) ||
      typeof value.shareUrl !== "string" || typeof value.nextSequence !== "number" ||
      !Number.isSafeInteger(value.nextSequence) || value.nextSequence < 1 || !isBeaconId(value.beaconId) ||
      !isClientRef(value.clientRef) || typeof value.expiresAt !== "string" || !Number.isFinite(Date.parse(value.expiresAt))) {
      try { sessionStorage.removeItem(OWNER_SESSION_KEY); } catch { /* Ignore unavailable tab storage. */ }
      return null;
    }
    const share = new URL(value.shareUrl);
    if (share.origin !== window.location.origin || share.pathname !== `/b/${value.slug}` || share.search || share.hash) {
      sessionStorage.removeItem(OWNER_SESSION_KEY);
      return null;
    }
    return {
      beaconId: value.beaconId,
      clientRef: value.clientRef,
      slug: value.slug,
      shareUrl: value.shareUrl,
      expiresAt: value.expiresAt,
      nextSequence: value.nextSequence
    };
  } catch {
    try { sessionStorage.removeItem(OWNER_SESSION_KEY); } catch { /* Ignore unavailable tab storage. */ }
    return null;
  }
}

// Persists the beacon resume state for this tab session.
export function saveOwnerSession(owner: BeaconOwnerCredentials) {
  try { sessionStorage.setItem(OWNER_SESSION_KEY, JSON.stringify(owner)); } catch { /* Keep credentials in memory for this tab. */ }
}

// Returns the stable IndexedDB queue key across share-link rotations.
// Maps expected API errors to localizable message keys.
export function toErrorCode(error: unknown): string {
  return error instanceof BeaconBroadcasterError ? error.code : "request_failed";
}

// Acquires a screen wake lock while the broadcaster page is visible.
export async function acquireWakeLock(lock: { current: WakeLockLike | null }) {
  const wakeLock = (navigator as WakeLockNavigator).wakeLock;
  if (!wakeLock || lock.current || document.visibilityState !== "visible") return;
  lock.current = await wakeLock.request("screen").catch(() => null);
  lock.current?.addEventListener("release", () => { lock.current = null; });
}

// Releases the current screen wake lock.
export async function releaseWakeLock(lock: { current: WakeLockLike | null }) {
  const active = lock.current;
  lock.current = null;
  if (active) await active.release().catch(() => undefined);
}

// Stops browser location updates and releases the wake lock.
export function stopTracking(watch: { current: number | null }, lock: { current: WakeLockLike | null }) {
  if (watch.current !== null && navigator.geolocation) navigator.geolocation.clearWatch(watch.current);
  watch.current = null;
  void releaseWakeLock(lock);
}

// Checks whether an unknown value is a plain object.
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const idleState: WebBeaconState = { status: "idle", shareUrl: null, queuedCount: 0, error: null };
export const FLUSH_INTERVAL_MILLIS = 5000;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_FUTURE_MS = 5 * 60 * 1000;
export const GEOLOCATION_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 };
