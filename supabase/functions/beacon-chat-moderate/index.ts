import { authorizeChatRequest, isChatUuid } from "../_shared/chat.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readJsonObject } from "../_shared/request.ts";

const MAX_BODY_BYTES = 2048;
const CHAT_MODES = new Set(["off", "owner_only", "viewers"]);

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);
  const parsed = await readJsonObject(request, MAX_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.error === "body_too_large" ? 413 : 400, headers);
  if (Object.keys(parsed.value).some((key) => !["slug", "action", "message_id", "chat_mode"].includes(key))) {
    return jsonResponse({ error: "invalid_moderation_request" }, 400, headers);
  }

  const authorization = await authorizeChatRequest(request, parsed.value.slug);
  if (!authorization.ok) return jsonResponse({ error: authorization.error }, authorization.status, headers);
  const { admin, beacon, actor } = authorization;
  if (actor.kind !== "owner") return jsonResponse({ error: "owner_required" }, 403, headers);
  if (new Date(beacon.expires_at).getTime() <= Date.now()) return jsonResponse({ error: "beacon_gone" }, 410, headers);

  const action = parsed.value.action;
  if (action === "set_chat_mode") {
    if (typeof parsed.value.chat_mode !== "string" || !CHAT_MODES.has(parsed.value.chat_mode)) {
      return jsonResponse({ error: "invalid_chat_mode" }, 400, headers);
    }
    const { data, error } = await admin.from("beacons").update({ chat_mode: parsed.value.chat_mode })
      .eq("id", beacon.id).neq("status", "ended").select("chat_mode").maybeSingle();
    if (error) return jsonResponse({ error: "moderation_failed" }, 500, headers);
    if (!data) return jsonResponse({ error: "beacon_ended" }, 409, headers);
    return jsonResponse({ chat_mode: parsed.value.chat_mode }, 200, headers);
  }

  const messageId = parsed.value.message_id;
  if (!isChatUuid(messageId)) return jsonResponse({ error: "invalid_message_id" }, 400, headers);
  if (action === "delete_message") {
    const { data, error } = await admin.from("beacon_messages").update({ deleted_at: new Date().toISOString() })
      .eq("beacon_id", beacon.id).eq("id", messageId).is("deleted_at", null).select("id").maybeSingle();
    if (error) return jsonResponse({ error: "moderation_failed" }, 500, headers);
    return data ? jsonResponse({ deleted: true }, 200, headers) : jsonResponse({ error: "message_unavailable" }, 404, headers);
  }

  if (action !== "mute_message" && action !== "unmute_message") {
    return jsonResponse({ error: "invalid_moderation_action" }, 400, headers);
  }
  const { data: target, error: targetError } = await admin.from("beacon_messages")
    .select("sender_kind,sender_id").eq("beacon_id", beacon.id).eq("id", messageId).maybeSingle();
  if (targetError) return jsonResponse({ error: "moderation_failed" }, 500, headers);
  if (!target || target.sender_kind !== "viewer" || !target.sender_id) {
    return jsonResponse({ error: "viewer_unavailable" }, 404, headers);
  }

  if (action === "mute_message") {
    const { error } = await admin.from("beacon_blocked_viewers")
      .upsert({ beacon_id: beacon.id, viewer_id: target.sender_id }, { onConflict: "beacon_id,viewer_id" });
    if (error) return jsonResponse({ error: "moderation_failed" }, 500, headers);
    return jsonResponse({ muted: true }, 200, headers);
  }
  const { error } = await admin.from("beacon_blocked_viewers")
    .delete().eq("beacon_id", beacon.id).eq("viewer_id", target.sender_id);
  if (error) return jsonResponse({ error: "moderation_failed" }, 500, headers);
  return jsonResponse({ muted: false }, 200, headers);
});
