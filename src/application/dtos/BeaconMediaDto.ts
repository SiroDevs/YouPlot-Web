import type { BeaconMedia } from "@/domain/models/entities/Beacon";

export type BeaconMediaRecord = Omit<BeaconMedia, "url"> & { storage_path: string };

// Parses bounded media metadata returned by the capability RPC.
export function parseBeaconMediaRecords(value: unknown): BeaconMediaRecord[] | null {
  if (!Array.isArray(value) || value.length > MAX_MEDIA_COUNT) return null;
  const records = value.map((record) => {
    if (!isRecord(record) || typeof record.storage_path !== "string") return null;
    const fields = parseMediaFields(record);
    return fields ? { ...fields, storage_path: record.storage_path } : null;
  });
  return records.some((record) => record === null) ? null : records as BeaconMediaRecord[];
}

// Parses the viewer list returned with server generated signed URLs.
export function parseSignedBeaconMedia(value: unknown): BeaconMedia[] | null {
  if (!Array.isArray(value) || value.length > MAX_MEDIA_COUNT) return null;
  const media = value.map((record) => {
    if (!isRecord(record) || typeof record.url !== "string" || !isSafeStorageUrl(record.url)) return null;
    const fields = parseMediaFields(record);
    return fields ? { ...fields, url: record.url } : null;
  });
  return media.some((item) => item === null) ? null : media as BeaconMedia[];
}

function parseMediaFields(value: unknown): Omit<BeaconMedia, "url"> | null {
  if (!isRecord(value) || typeof value.id !== "string" || !uuidPattern.test(value.id) ||
    !isValidMime(value.mime) ||
    !isBoundedInteger(value.bytes, 1, MAX_MEDIA_BYTES) ||
    !isBoundedInteger(value.width, 1, MAX_DIMENSION) || !isBoundedInteger(value.height, 1, MAX_DIMENSION) ||
    !isValidPosition(value.lat, value.lng) || !isOptionalDate(value.taken_at) ||
    typeof value.created_at !== "string" || !isValidDate(value.created_at) ||
    !(value.caption === null || typeof value.caption === "string" && value.caption.length <= MAX_CAPTION_LENGTH)) {
    return null;
  }
  return {
    id: value.id,
    mime: value.mime,
    bytes: value.bytes,
    width: value.width,
    height: value.height,
    lat: value.lat as number | null,
    lng: value.lng as number | null,
    caption: value.caption,
    taken_at: value.taken_at as string | null,
    created_at: value.created_at
  };
}

function isValidMime(value: unknown): value is BeaconMedia["mime"] {
  return value === "image/jpeg" || value === "image/png" || value === "image/webp";
}

function isValidPosition(latitude: unknown, longitude: unknown): boolean {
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

function isBoundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MAX_MEDIA_COUNT = 50;
const MAX_MEDIA_BYTES = 8_000_000;
const MAX_DIMENSION = 8192;
const MAX_CAPTION_LENGTH = 200;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
