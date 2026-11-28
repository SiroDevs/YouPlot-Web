export type BeaconOwnerCredentials = {
  beaconId: string;
  clientRef: string;
  slug: string;
  shareUrl: string;
  expiresAt: string;
  nextSequence: number;
};

export type BeaconBrowserPoint = {
  seq: number;
  t: number;
  lat: number;
  lng: number;
  acc?: number;
  spd?: number;
  brg?: number;
  alt?: number;
};

// Keeps the durable point queue stable across share-link rotations.
export function ownerQueueSlug(owner: BeaconOwnerCredentials): string {
  return owner.beaconId;
}

// Validates the beacon-create response and same-origin share URL.
export function parseBeaconOwnerCredentials(value: unknown, ownOrigin: string, clientRef: string): BeaconOwnerCredentials | null {
  if (!isRecord(value) || typeof value.beacon_id !== "string" || !uuidPattern.test(value.beacon_id) ||
    typeof value.slug !== "string" || !slugPattern.test(value.slug) ||
    typeof value.share_url !== "string" || typeof value.expires_at !== "string" ||
    !Number.isFinite(Date.parse(value.expires_at))) return null;
  try {
    const share = new URL(value.share_url);
    if (share.origin !== ownOrigin || share.pathname !== `/b/${value.slug}` || share.search || share.hash) return null;
  } catch {
    return null;
  }
  return {
    beaconId: value.beacon_id,
    clientRef,
    slug: value.slug,
    shareUrl: value.share_url,
    expiresAt: value.expires_at,
    nextSequence: 1
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const isBeaconId = (value: unknown): value is string => typeof value === "string" && uuidPattern.test(value);
export const isBeaconSlug = (value: unknown): value is string => typeof value === "string" && slugPattern.test(value);
export const isClientRef = (value: unknown): value is string => typeof value === "string" && /^web:[0-9a-f-]{36}$/i.test(value);
const slugPattern = /^[A-Za-z0-9_-]{22}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
