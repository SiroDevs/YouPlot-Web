import type { BeaconBrowserPoint, BeaconOwnerCredentials } from "@/application/dtos/BeaconBroadcasterDto";
import { isBeaconSlug, parseBeaconOwnerCredentials } from "@/application/dtos/BeaconBroadcasterDto";
import { createAccountSupabaseBrowserClient } from "@/infrastructure/supabase/browser";

export type BeaconRetentionHours = 0 | 1 | 24 | 168;

// Creates, uploads, and ends beacons through the signed-in Revision 2 APIs.
export class BeaconBroadcasterRepo {
  async create(alias: string, clientRef: string): Promise<BeaconOwnerCredentials> {
    const payload = await this.invoke("beacon-create", {
      client_ref: clientRef,
      alias: alias.trim().slice(0, 32),
      title: null,
      show_speed: false,
      chat_mode: "off",
      delay_seconds: 0
    });
    const credentials = parseBeaconOwnerCredentials(payload, window.location.origin, clientRef);
    if (!credentials) throw new BeaconBroadcasterError("invalid_response", 502);
    const state = await this.invoke("beacon-state", { beacon_id: credentials.beaconId });
    if (!isRecord(state) || typeof state.last_seq !== "number" ||
      !Number.isSafeInteger(state.last_seq) || state.last_seq < 0) {
      throw new BeaconBroadcasterError("invalid_response", 502);
    }
    return { ...credentials, nextSequence: state.last_seq + 1 };
  }

  async uploadPoints(beaconId: string, points: BeaconBrowserPoint[]): Promise<void> {
    const response = await this.invoke("beacon-points", { beacon_id: beaconId, points });
    if (!isRecord(response) || !Number.isInteger(response.accepted) ||
      Number(response.accepted) < 0 || Number(response.accepted) > points.length) {
      throw new BeaconBroadcasterError("invalid_response", 502);
    }
  }

  // Rotates the public slug with the authenticated SQL RPC.
  async resetLink(beaconId: string): Promise<{ slug: string; shareUrl: string }> {
    const { data, error } = await (await createAccountSupabaseBrowserClient())
      .rpc("rotate_beacon_slug", { p_beacon: beaconId });
    if (error || !isRecord(data) || !isBeaconSlug(data.slug)) {
      throw new BeaconBroadcasterError(error?.message ?? "invalid_response", null);
    }
    return { slug: data.slug, shareUrl: new URL(`/b/${data.slug}`, window.location.origin).toString() };
  }

  async end(beaconId: string, retentionHours: BeaconRetentionHours = 168): Promise<void> {
    await this.invoke("beacon-end", { beacon_id: beaconId, retain_hours: retentionHours });
  }

  private async invoke(functionName: string, body: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await (await createAccountSupabaseBrowserClient()).functions.invoke(functionName, { body });
    if (!error) return data;
    const context = isRecord(error) ? error.context : null;
    const response = context instanceof Response ? context : null;
    const payload: unknown = response ? await response.clone().json().catch(() => null) : null;
    const code = isRecord(payload) && typeof payload.error === "string" ? payload.error : "request_failed";
    throw new BeaconBroadcasterError(code, response?.status ?? null);
  }
}

export class BeaconBroadcasterError extends Error {
  constructor(readonly code: string, readonly status: number | null) { super(code); }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
