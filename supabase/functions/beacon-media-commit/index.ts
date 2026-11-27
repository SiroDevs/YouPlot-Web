import { authorizeChatRequest, cleanChatText, isChatUuid } from "../_shared/chat.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readJsonObject } from "../_shared/request.ts";

const MEDIA_BUCKET = "beacon-media";
const MAX_MEDIA_BYTES = 8_000_000;
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"
};

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);
  const parsed = await readJsonObject(request, 4096);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.error === "body_too_large" ? 413 : 400, headers);
  if (Object.keys(parsed.value).some((key) => ![
    "slug", "media_id", "mime", "bytes", "width", "height", "lat", "lng", "caption", "taken_at"
  ].includes(key))) return jsonResponse({ error: "invalid_media_metadata" }, 400, headers);

  const authorization = await authorizeChatRequest(request, parsed.value.slug);
  if (!authorization.ok) return jsonResponse({ error: authorization.error }, authorization.status, headers);
  const { admin, beacon, actor } = authorization;
  if (actor.kind !== "owner") return jsonResponse({ error: "owner_required" }, 403, headers);
  if (new Date(beacon.expires_at).getTime() <= Date.now()) return jsonResponse({ error: "beacon_gone" }, 410, headers);
  if (beacon.status === "ended") return jsonResponse({ error: "beacon_ended" }, 409, headers);
  if (!beacon.gallery_enabled) return jsonResponse({ error: "gallery_hidden" }, 403, headers);

  const mime = parsed.value.mime;
  const mediaId = parsed.value.media_id;
  const bytes = parsed.value.bytes;
  const width = parsed.value.width;
  const height = parsed.value.height;
  if (typeof mime !== "string" || !EXTENSIONS[mime] || !isChatUuid(mediaId) ||
    !isBoundedInteger(bytes, 1, MAX_MEDIA_BYTES) || !isBoundedInteger(width, 1, 8192) ||
    !isBoundedInteger(height, 1, 8192) || !isValidPosition(parsed.value.lat, parsed.value.lng) ||
    !(parsed.value.caption === undefined || parsed.value.caption === null || typeof parsed.value.caption === "string") ||
    !isValidTakenAt(parsed.value.taken_at)) return jsonResponse({ error: "invalid_media_metadata" }, 400, headers);

  const path = `${beacon.id}/${mediaId}.${EXTENSIONS[mime]}`;
  const { data: existing } = await admin.from("beacon_media").select("id,deleted_at")
    .eq("beacon_id", beacon.id).eq("id", mediaId).maybeSingle();
  if (existing && existing.deleted_at === null) {
    await admin.from("beacon_media_reservations").delete().eq("media_id", mediaId);
    return jsonResponse({ media: existing }, 200, headers);
  }
  if (existing) return jsonResponse({ error: "media_id_unavailable" }, 409, headers);

  const { data: reservation, error: reservationError } = await admin.from("beacon_media_reservations")
    .select("media_id,storage_path")
    .eq("beacon_id", beacon.id)
    .eq("media_id", mediaId)
    .eq("storage_path", path)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (reservationError) return jsonResponse({ error: "media_unavailable" }, 503, headers);
  if (!reservation) return jsonResponse({ error: "media_upload_expired" }, 410, headers);

  const { data: info, error: infoError } = await admin.storage.from(MEDIA_BUCKET).info(path);
  if (infoError || !info || info.size !== bytes || info.contentType !== mime) {
    return jsonResponse({ error: "uploaded_media_invalid" }, 422, headers);
  }
  const caption = typeof parsed.value.caption === "string"
    ? cleanChatText(parsed.value.caption, 200) || null : null;
  const { data: media, error: insertError } = await admin.from("beacon_media").insert({
    id: mediaId, beacon_id: beacon.id, storage_path: path, mime, bytes: info.size,
    width, height, lat: parsed.value.lat ?? null, lng: parsed.value.lng ?? null,
    caption, taken_at: parsed.value.taken_at ?? null
  }).select("id,storage_path,mime,bytes,width,height,lat,lng,caption,taken_at,created_at").single();
  if (insertError || !media) return jsonResponse({ error: "media_commit_failed" }, 500, headers);
  await admin.from("beacon_media_reservations").delete().eq("media_id", mediaId);
  return jsonResponse({ media }, 201, headers);
});

function isBoundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum;
}

function isValidPosition(latitude: unknown, longitude: unknown): boolean {
  if ((latitude === undefined || latitude === null) && (longitude === undefined || longitude === null)) return true;
  return typeof latitude === "number" && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    typeof longitude === "number" && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function isValidTakenAt(value: unknown): boolean {
  return value === undefined || value === null ||
    typeof value === "string" && Number.isFinite(Date.parse(value));
}
