export type BeaconOwnerCredentials = {
  beaconId: string;
  slug: string;
  queueSlug?: string;
  token: string;
  shareUrl: string;
  expiresAt: string;
  nextSequence: number;
};

export type BeaconResetLink = { slug: string; shareUrl: string };

// Returns the IndexedDB key that remains stable after public slug rotation.
export function ownerQueueSlug(owner: BeaconOwnerCredentials): string {
  return owner.queueSlug ?? owner.slug;
}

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

// Validates the one-time bearer credentials returned by beacon-create.
export function parseBeaconOwnerCredentials(value: unknown, ownOrigin: string): BeaconOwnerCredentials | null {
  if (!isRecord(value) || typeof value.beacon_id !== "string" || !uuidPattern.test(value.beacon_id) ||
    typeof value.slug !== "string" || !slugPattern.test(value.slug) ||
    typeof value.publish_token !== "string" || !tokenPattern.test(value.publish_token) ||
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
    slug: value.slug,
    token: value.publish_token,
    shareUrl: value.share_url,
    expiresAt: value.expires_at,
    nextSequence: 1
  };
}

// Validates a rotated share capability before it is saved by the broadcaster.
export function parseBeaconResetLink(value: unknown, ownOrigin: string): BeaconResetLink | null {
  if (!isRecord(value) || typeof value.slug !== "string" || !slugPattern.test(value.slug) || typeof value.share_url !== "string") return null;
  try {
    const share = new URL(value.share_url);
    if (share.origin !== ownOrigin || share.pathname !== `/b/${value.slug}` || share.search || share.hash) return null;
  } catch {
    return null;
  }
  return { slug: value.slug, shareUrl: value.share_url };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const slugPattern = /^[A-Za-z0-9_-]{22}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
