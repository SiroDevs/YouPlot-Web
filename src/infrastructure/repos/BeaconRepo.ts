import type { BeaconRepository } from "@/domain/interfaces/BeaconRepository";
import type { BeaconPoint, BeaconSnapshot } from "@/domain/models/entities/Beacon";
import { parseBeaconPoints, parseBeaconSnapshot } from "@/application/dtos/BeaconSnapshotDto";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

// Reads validated viewer snapshots and point backfills from Supabase RPCs.
export class BeaconRepo implements BeaconRepository {
  // Loads and validates one public snapshot.
  async getSnapshot(slug: string): Promise<BeaconSnapshot | null> {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("get_beacon_snapshot", { p_slug: slug });

    if (error) throw new Error("Unable to load beacon snapshot.");
    return parseBeaconSnapshot(data, slug);
  }

  // Loads and validates a bounded point batch after the supplied cursor.
  async getPointsSince(slug: string, sequence: number): Promise<BeaconPoint[]> {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("get_points_since", {
      p_slug: slug,
      p_seq: sequence,
      p_limit: 1000
    });

    if (error) throw new Error("Unable to load beacon points.");
    const points = parseBeaconPoints(data ?? []);
    if (!points) throw new Error("Beacon points response is invalid.");
    return points;
  }
}
