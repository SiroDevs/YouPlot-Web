import { createAdminClient } from "./admin.ts";
import { sha256Hex } from "./tokens.ts";

const slugPattern = /^[A-Za-z0-9_-]{22}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ChatAuthorization =
  | { ok: true; admin: ReturnType<typeof createAdminClient>; beacon: ChatBeacon; actor: ChatActor }
  | { ok: false; status: number; error: string };

export type ChatBeacon = {
  id: string;
  alias: string;
  status: string;
  chat_mode: string;
  gallery_enabled: boolean;
  visibility: string;
  expires_at: string;
};

export type ChatActor = {
  kind: "owner" | "viewer";
  viewerId: string | null;
  actorHash: string;
};

// Authorizes either a publish token or an authenticated viewer for one beacon.
export async function authorizeChatRequest(request: Request, slug: unknown): Promise<ChatAuthorization> {
  if (typeof slug !== "string" || !slugPattern.test(slug)) {
    return { ok: false, status: 404, error: "beacon_unavailable" };
  }
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || token.length > 4096) return { ok: false, status: 401, error: "unauthorized" };

  const admin = createAdminClient();
  const { data: beacon, error } = await admin.from("beacons")
    .select("id,alias,status,chat_mode,gallery_enabled,visibility,expires_at,publish_token_hash")
    .eq("slug", slug)
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: "beacon_lookup_failed" };
  if (!beacon || beacon.visibility !== "link") return { ok: false, status: 404, error: "beacon_unavailable" };
  if (await sha256Hex(token) === beacon.publish_token_hash) {
    return {
      ok: true, admin, beacon,
      actor: { kind: "owner", viewerId: null, actorHash: await sha256Hex(`owner:${token}`) }
    };
  }

  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return { ok: false, status: 401, error: "unauthorized" };
  return {
    ok: true, admin, beacon,
    actor: {
      kind: "viewer", viewerId: authData.user.id,
      actorHash: await sha256Hex(`viewer:${authData.user.id}`)
    }
  };
}

// Removes control characters and bounds human-readable chat input.
export function cleanChatText(value: unknown, maximumLength: number): string {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maximumLength)
    : "";
}

// Checks UUIDs before they reach an Edge Function query.
export function isChatUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
