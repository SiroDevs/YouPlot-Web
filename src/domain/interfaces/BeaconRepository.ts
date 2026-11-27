import type { BeaconPoint, BeaconSnapshot } from "@/domain/models/entities/Beacon";

export interface BeaconRepository {
  getSnapshot(slug: string): Promise<BeaconSnapshot | null>;
  getPointsSince(slug: string, sequence: number): Promise<BeaconPoint[]>;
}
