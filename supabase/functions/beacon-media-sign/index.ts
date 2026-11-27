import { authorizeChatRequest } from "../_shared/chat.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readJsonObject } from "../_shared/request.ts";
import { cleanupExpiredMediaReservations } from "../_shared/purge.ts";

const MEDIA_BUCKET = "beacon-media";
const MAX_MEDIA_BYTES = 8_000_000;
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"
};

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);
  const parsed = await readJsonObject(request, 2048);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400, headers);
  if (Object.keys(parsed.value).some((key) => !["slug", "mime", "bytes"].includes(key))) {
    return jsonResponse({ error: "invalid_media_request" }, 400, headers);
  }

  const authorization = await authorizeChatRequest(request, parsed.value.slug);
  if (!authorization.ok) return jsonResponse({ error: authorization.error }, authorization.status, headers);
  const { admin, beacon, actor } = authorization;
  if (actor.kind !== "owner") return jsonResponse({ error: "owner_required" }, 403, headers);
  if (new Date(beacon.expires_at).getTime() <= Date.now()) return jsonResponse({ error: "beacon_gone" }, 410, headers);
  if (beacon.status === "ended") return jsonResponse({ error: "beacon_ended" }, 409, headers);
  if (!beacon.gallery_enabled) return jsonResponse({ error: "gallery_hidden" }, 403, headers);
  try {
    await cleanupExpiredMediaReservations();
  } catch {
    return jsonResponse({ error: "media_unavailable" }, 503, headers);
  }

  const mime = parsed.value.mime;
  const bytes = parsed.value.bytes;
  if (typeof mime !== "string" || !EXTENSIONS[mime] || !isValidByteCount(bytes)) {
    return jsonResponse({ error: "invalid_media_request" }, 400, headers);
  }
  const mediaId = crypto.randomUUID();
  const path = `${beacon.id}/${mediaId}.${EXTENSIONS[mime]}`;
  const { data: reserved, error: reservationError } = await admin.rpc("reserve_beacon_media_slot", {
    p_beacon_id: beacon.id, p_media_id: mediaId, p_storage_path: path
  });
  if (reservationError) return jsonResponse({ error: "media_unavailable" }, 503, headers);
  if (!reserved) return jsonResponse({ error: "media_limit_reached" }, 429, headers);
  const { data, error } = await admin.storage.from(MEDIA_BUCKET).createSignedUploadUrl(path, { upsert: false });
  if (error || !data) {
    await admin.from("beacon_media_reservations").delete().eq("media_id", mediaId);
    return jsonResponse({ error: "media_upload_unavailable" }, 503, headers);
  }
  return jsonResponse({ media_id: mediaId, path, token: data.token, signed_url: data.signedUrl }, 201, headers);
});

function isValidByteCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_MEDIA_BYTES;
}
