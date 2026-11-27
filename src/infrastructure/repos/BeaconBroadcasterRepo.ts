import type { BeaconBrowserPoint, BeaconOwnerCredentials } from "@/application/dtos/BeaconBroadcasterDto";
import { parseBeaconOwnerCredentials, parseBeaconResetLink } from "@/application/dtos/BeaconBroadcasterDto";

// Creates, uploads, and ends beacons using the public key and owner capability.
export class BeaconBroadcasterRepo {
  private readonly baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, "");
  private readonly anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  async create(alias: string): Promise<BeaconOwnerCredentials> {
    const payload = await this.post("beacon-create", null, {
      alias: alias.trim().slice(0, 32),
      title: null,
      show_speed: false,
      chat_mode: "off",
      delay_seconds: 0
    });
    const credentials = parseBeaconOwnerCredentials(payload, window.location.origin);
    if (!credentials) throw new BeaconBroadcasterError("invalid_response", 502);
    return credentials;
  }

  async uploadPoints(token: string, points: BeaconBrowserPoint[]): Promise<void> {
    const response = await this.post("beacon-points", token, { points });
    if (!isRecord(response) || !Number.isInteger(response.accepted) ||
      Number(response.accepted) < 0 || Number(response.accepted) > points.length) {
      throw new BeaconBroadcasterError("invalid_response", 502);
    }
  }

  // Rotates the public slug with the owner capability token.
  async resetLink(token: string): Promise<{ slug: string; shareUrl: string }> {
    const payload = await this.post("beacon-reset-link", token, {});
    const result = parseBeaconResetLink(payload, window.location.origin);
    if (!result) throw new BeaconBroadcasterError("invalid_response", 502);
    return result;
  }

  async end(token: string): Promise<void> {
    await this.post("beacon-end", token, { retain_hours: 24 });
  }

  private async post(functionName: string, token: string | null, body: unknown): Promise<unknown> {
    if (!this.baseUrl || !this.anonKey) throw new BeaconBroadcasterError("configuration_missing", null);
    const response = await fetch(`${this.baseUrl}/functions/v1/${functionName}`, {
      method: "POST",
      headers: {
        apikey: this.anonKey,
        Authorization: `Bearer ${token ?? this.anonKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      cache: "no-store"
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code = isRecord(payload) && typeof payload.error === "string" ? payload.error : "request_failed";
      throw new BeaconBroadcasterError(code, response.status);
    }
    return payload;
  }
}

export class BeaconBroadcasterError extends Error {
  constructor(readonly code: string, readonly status: number | null) { super(code); }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
