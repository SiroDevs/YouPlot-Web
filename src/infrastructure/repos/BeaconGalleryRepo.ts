import type { BeaconMedia } from "@/domain/models/entities/Beacon";
import { parseSignedBeaconMedia } from "@/application/dtos/BeaconMediaDto";

// Reads short lived signed image URLs through the same origin media route.
export class BeaconGalleryRepo {
  async getMedia(slug: string): Promise<BeaconMedia[]> {
    const response = await fetch(`/api/beacon/${encodeURIComponent(slug)}/media`, { cache: "no-store" });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok || !isRecord(payload)) throw new Error("media_unavailable");
    const media = parseSignedBeaconMedia(payload.media);
    if (!media) throw new Error("media_unavailable");
    return media;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
