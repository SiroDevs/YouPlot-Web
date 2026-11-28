import type { BeaconMedia } from "@/domain/models/entities/Beacon";

// Validates signed media metadata returned by beacon-media-urls.
export function parseSignedBeaconMedia(value: unknown): BeaconMedia[] | null {
  if (!Array.isArray(value) || value.length > MAX_MEDIA_COUNT) return null;
  const media = value.map(parseMedia);
  return media.some((item) => item === null) ? null : media as BeaconMedia[];
}

function parseMedia(value: unknown): BeaconMedia | null {
  if (!isRecord(value) || typeof value.id !== "string" || !uuidPattern.test(value.id) ||
    typeof value.url !== "string" || !isSafeStorageUrl(value.url) ||
    !isDimension(value.width) || !isDimension(value.height) || !isPosition(value.lat, value.lng) ||
    !isOptionalDate(value.taken_at) || typeof value.created_at !== "string" || !isValidDate(value.created_at) ||
    !(value.caption === null || typeof value.caption === "string" && value.caption.length <= MAX_CAPTION_LENGTH)) return null;
  const thumbUrl = value.thumb_url;
  if (thumbUrl !== undefined && thumbUrl !== null && (typeof thumbUrl !== "string" || !isSafeStorageUrl(thumbUrl))) return null;
  return {
    id: value.id,
    width: value.width as number | null,
    height: value.height as number | null,
    lat: value.lat as number | null,
    lng: value.lng as number | null,
    caption: value.caption,
    taken_at: value.taken_at as string | null,
    created_at: value.created_at,
    url: value.url,
    ...(typeof thumbUrl === "string" ? { thumb_url: thumbUrl } : {})
  };
}

function isDimension(value: unknown): boolean {
  return value === null || typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_DIMENSION;
}

function isPosition(latitude: unknown, longitude: unknown): boolean {
  if (latitude === null && longitude === null) return true;
  return typeof latitude === "number" && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    typeof longitude === "number" && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function isOptionalDate(value: unknown): boolean {
  return value === null || typeof value === "string" && isValidDate(value);
}

function isValidDate(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

function isSafeStorageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MAX_MEDIA_COUNT = 200;
const MAX_DIMENSION = 20000;
const MAX_CAPTION_LENGTH = 200;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
