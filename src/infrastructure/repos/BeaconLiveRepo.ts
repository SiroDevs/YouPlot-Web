import type { SupabaseClient } from "@supabase/supabase-js";
import type { BeaconLiveState, BeaconPoint } from "@/domain/models/entities/Beacon";
import { parseBeaconPoints, parseBeaconSnapshot } from "@/application/dtos/BeaconSnapshotDto";

// Reads point backfills and lifecycle state through Revision 2 snapshot RPCs.
export class BeaconLiveRepo {
  constructor(private readonly client: SupabaseClient) {}

  // Loads a bounded sequence batch after a gap or reconnect.
  async getPointsSince(slug: string, sequence: number): Promise<BeaconPoint[]> {
    const { data, error } = await this.client.rpc("get_points_since", {
      p_slug: slug, p_seq: sequence, p_limit: 1000
    });
    if (error) throw new Error("Unable to refresh beacon points.");
    const points = parseBeaconPoints(data ?? []);
    if (!points) throw new Error("Beacon points response is invalid.");
    return points;
  }

  // Reads lifecycle state from the supported public snapshot RPC.
  async getLiveState(slug: string): Promise<BeaconLiveState | null> {
    const { data, error } = await this.client.rpc("get_beacon_snapshot", { p_slug: slug });
    if (error) throw new Error("Unable to refresh beacon status.");
    if (data === null) return null;
    const snapshot = parseBeaconSnapshot(data, slug);
    const serverTime = isRecord(data) ? parseServerTime(data.server_now) : null;
    if (!snapshot || !serverTime) throw new Error("Beacon status response is invalid.");
    return {
      status: snapshot.beacon.status,
      chat_mode: snapshot.beacon.chat_mode,
      gallery_enabled: snapshot.beacon.gallery_enabled,
      stats: snapshot.beacon.stats,
      delay_seconds: snapshot.beacon.delay_seconds,
      last_point_at: snapshot.beacon.last_point_at,
      paused_at: snapshot.beacon.paused_at,
      ended_at: snapshot.beacon.ended_at,
      server_now: serverTime
    };
  }
}

function parseServerTime(value: unknown): string | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const date = typeof value === "number" ? new Date(value) : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
