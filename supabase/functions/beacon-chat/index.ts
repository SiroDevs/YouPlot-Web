import { authorizeChatRequest, cleanChatText, isChatUuid } from "../_shared/chat.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readJsonObject } from "../_shared/request.ts";

const MAX_BODY_BYTES = 4096;

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);
  const parsed = await readJsonObject(request, MAX_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.error === "body_too_large" ? 413 : 400, headers);
  if (Object.keys(parsed.value).some((key) => !["slug", "client_message_id", "sender_name", "body"].includes(key))) {
    return jsonResponse({ error: "invalid_chat_message" }, 400, headers);
  }

  const authorization = await authorizeChatRequest(request, parsed.value.slug);
  if (!authorization.ok) return jsonResponse({ error: authorization.error }, authorization.status, headers);
  const { admin, beacon, actor } = authorization;
  const clientMessageId = parsed.value.client_message_id;
  if (new Date(beacon.expires_at).getTime() <= Date.now()) return jsonResponse({ error: "beacon_gone" }, 410, headers);
  if (!isChatUuid(clientMessageId)) {
    return jsonResponse({ error: "invalid_chat_message" }, 400, headers);
  }

  const { data: previous, error: previousError } = await admin.from("beacon_messages")
    .select("id,sender_kind,sender_id,sender_name,body,created_at")
    .eq("beacon_id", beacon.id).eq("client_message_id", clientMessageId).maybeSingle();
  if (previousError) return jsonResponse({ error: "chat_lookup_failed" }, 500, headers);
  if (previous) {
    if (previous.sender_kind !== actor.kind || previous.sender_id !== actor.viewerId) {
      return jsonResponse({ error: "message_id_conflict" }, 409, headers);
    }
    return jsonResponse({ message: previous }, 200, headers);
  }

  if (beacon.status === "ended") return jsonResponse({ error: "beacon_gone" }, 410, headers);
  if (beacon.status !== "live") return jsonResponse({ error: "chat_paused" }, 409, headers);
  if (beacon.chat_mode === "off") return jsonResponse({ error: "chat_closed" }, 403, headers);
  if (actor.kind === "viewer" && beacon.chat_mode === "owner_only") {
    return jsonResponse({ error: "owner_only" }, 403, headers);
  }

  if (actor.viewerId) {
    const { data: globalBlock, error: globalBlockError } = await admin
      .from("beacon_global_blocked_viewers")
      .select("viewer_id")
      .eq("viewer_id", actor.viewerId)
      .maybeSingle();
    if (globalBlockError) return jsonResponse({ error: "chat_unavailable" }, 503, headers);
    if (globalBlock) return jsonResponse({ error: "viewer_globally_blocked" }, 403, headers);
  }

  const body = cleanChatText(parsed.value.body, 500);
  const senderName = actor.kind === "owner" ? cleanChatText(beacon.alias, 32)
    : cleanChatText(parsed.value.sender_name, 32);
  if (!body || !senderName) return jsonResponse({ error: "invalid_chat_message" }, 400, headers);

  if (actor.viewerId) {
    const { data: blocked, error: blockError } = await admin.from("beacon_blocked_viewers")
      .select("viewer_id").eq("beacon_id", beacon.id).eq("viewer_id", actor.viewerId).maybeSingle();
    if (blockError) return jsonResponse({ error: "chat_unavailable" }, 500, headers);
    if (blocked) return jsonResponse({ error: "viewer_muted" }, 403, headers);
  }

  for (const [windowSeconds, maximum] of [[2, 1], [60, 20]] as const) {
    const { data: allowed, error } = await admin.rpc("consume_beacon_chat_limit", {
      p_beacon_id: beacon.id,
      p_actor_hash: actor.actorHash,
      p_window_seconds: windowSeconds,
      p_max_attempts: maximum
    });
    if (error) return jsonResponse({ error: "chat_unavailable" }, 503, headers);
    if (!allowed) return jsonResponse({ error: "rate_limited" }, 429, { ...headers, "Retry-After": String(windowSeconds) });
  }

  const { data: message, error: insertError } = await admin.from("beacon_messages").insert({
    beacon_id: beacon.id,
    client_message_id: clientMessageId,
    sender_kind: actor.kind,
    sender_id: actor.viewerId,
    sender_name: senderName,
    body
  }).select("id,sender_kind,sender_id,sender_name,body,created_at").single();
  if (insertError || !message) return jsonResponse({ error: "chat_send_failed" }, 500, headers);
  return jsonResponse({ message }, 201, headers);
});
