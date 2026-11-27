import { authorizeChatRequest, isChatUuid } from "../_shared/chat.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readJsonObject } from "../_shared/request.ts";

const MEDIA_BUCKET = "beacon-media";
const MAX_BODY_BYTES = 2048;

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);
  const parsed = await readJsonObject(request, MAX_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400, headers);
  if (Object.keys(parsed.value).some((key) => !["slug", "action", "media_id", "gallery_enabled"].includes(key))) {
    return jsonResponse({ error: "invalid_media_action" }, 400, headers);
  }
  const authorization = await authorizeChatRequest(request, parsed.value.slug);
  if (!authorization.ok) return jsonResponse({ error: authorization.error }, authorization.status, headers);
  const { admin, beacon, actor } = authorization;
  if (actor.kind !== "owner") return jsonResponse({ error: "owner_required" }, 403, headers);
  if (new Date(beacon.expires_at).getTime() <= Date.now()) return jsonResponse({ error: "beacon_gone" }, 410, headers);

  if (parsed.value.action === "set_gallery_enabled") {
    if (typeof parsed.value.gallery_enabled !== "boolean") {
      return jsonResponse({ error: "invalid_gallery_setting" }, 400, headers);
    }
    const { error } = await admin.from("beacons").update({ gallery_enabled: parsed.value.gallery_enabled })
      .eq("id", beacon.id);
    if (error) return jsonResponse({ error: "media_moderation_failed" }, 500, headers);
    return jsonResponse({ gallery_enabled: parsed.value.gallery_enabled }, 200, headers);
  }

  if (parsed.value.action !== "delete_media" || !isChatUuid(parsed.value.media_id)) {
    return jsonResponse({ error: "invalid_media_action" }, 400, headers);
  }
  const { data: media, error: lookupError } = await admin.from("beacon_media")
    .select("id,storage_path,deleted_at").eq("beacon_id", beacon.id).eq("id", parsed.value.media_id).maybeSingle();
  if (lookupError) return jsonResponse({ error: "media_moderation_failed" }, 500, headers);
  if (!media || media.deleted_at) return jsonResponse({ error: "media_unavailable" }, 404, headers);
  const { error: storageError } = await admin.storage.from(MEDIA_BUCKET).remove([media.storage_path]);
  if (storageError) return jsonResponse({ error: "media_storage_delete_failed" }, 503, headers);
  const { error: updateError } = await admin.from("beacon_media")
    .update({ deleted_at: new Date().toISOString() }).eq("beacon_id", beacon.id).eq("id", media.id);
  if (updateError) return jsonResponse({ error: "media_moderation_failed" }, 500, headers);
  return jsonResponse({ deleted: true }, 200, headers);
});
