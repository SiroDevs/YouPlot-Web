import type { BeaconRepository } from "@/domain/interfaces/BeaconRepository";
import type { BeaconPoint, BeaconSnapshot } from "@/domain/models/entities/Beacon";

// Coordinates validated snapshot and point reads for viewer pages.
export class BeaconViewerService {
  constructor(private readonly repository: BeaconRepository) {}

  // Loads a snapshot only for a valid capability slug.
  async getSnapshot(slug: string): Promise<BeaconSnapshot | null> {
    if (!/^[A-Za-z0-9_-]{22}$/.test(slug)) return null;
    return this.repository.getSnapshot(slug);
  }

  // Loads all points after a non-negative sequence cursor.
  async getPointsSince(slug: string, sequence: number): Promise<BeaconPoint[]> {
    if (!/^[A-Za-z0-9_-]{22}$/.test(slug) || !Number.isSafeInteger(sequence) || sequence < 0) return [];
    return this.repository.getPointsSince(slug, sequence);
  }
}
