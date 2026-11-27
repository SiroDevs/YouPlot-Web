import type { SupabaseClient } from "@supabase/supabase-js";
import type { BeaconLiveState, BeaconPoint } from "@/domain/models/entities/Beacon";
import { parseBeaconPoints } from "@/application/dtos/BeaconSnapshotDto";

// Reads point backfills through the viewer's browser Supabase session.
export class BeaconLiveRepo {
  constructor(private readonly client: SupabaseClient) {}

  // Loads a bounded sequence batch after a gap or reconnect.
  async getPointsSince(slug: string, sequence: number): Promise<BeaconPoint[]> {
    const { data, error } = await this.client.rpc("get_points_since", {
      p_slug: slug,
      p_seq: sequence,
      p_limit: 1000
    });
    if (error) throw new Error("Unable to refresh beacon points.");
    const points = parseBeaconPoints(data ?? []);
    if (!points) throw new Error("Beacon points response is invalid.");
    return points;
  }

  // Reads the server timestamp and status used by stale and lifecycle indicators.
  async getLiveState(slug: string): Promise<BeaconLiveState | null> {
    const { data, error } = await this.client.rpc("get_beacon_live_state", { p_slug: slug });
    if (error) throw new Error("Unable to refresh beacon status.");
    if (data === null) return null;
    if (!isLiveState(data)) throw new Error("Beacon status response is invalid.");
    return data;
  }
}

// Validates the small public state response before it reaches viewer state.
function isLiveState(value: unknown): value is BeaconLiveState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  const validDate = (date: unknown) => date === null || typeof date === "string" && Number.isFinite(Date.parse(date));
  return (state.status === "live" || state.status === "paused" || state.status === "ended") &&
    (state.chat_mode === "off" || state.chat_mode === "owner_only" || state.chat_mode === "viewers") &&
    typeof state.gallery_enabled === "boolean" &&
    validDate(state.last_point_at) && validDate(state.paused_at) && validDate(state.ended_at) &&
    typeof state.server_now === "string" && Number.isFinite(Date.parse(state.server_now));
}
