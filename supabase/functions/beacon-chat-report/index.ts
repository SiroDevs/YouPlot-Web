import { authorizeChatRequest, isChatUuid } from "../_shared/chat.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readJsonObject } from "../_shared/request.ts";
import { sha256Hex } from "../_shared/tokens.ts";

const MAX_BODY_BYTES = 2048;
const REPORT_REASONS = new Set(["abuse", "spam", "unsafe"]);

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);
  const parsed = await readJsonObject(request, MAX_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.error === "body_too_large" ? 413 : 400, headers);
  if (Object.keys(parsed.value).some((key) => !["slug", "message_id", "reason"].includes(key))) {
    return jsonResponse({ error: "invalid_report" }, 400, headers);
  }

  const authorization = await authorizeChatRequest(request, parsed.value.slug);
  if (!authorization.ok) return jsonResponse({ error: authorization.error }, authorization.status, headers);
  const { admin, beacon, actor } = authorization;
  if (actor.kind !== "viewer" || !actor.viewerId) return jsonResponse({ error: "viewer_required" }, 403, headers);
  if (new Date(beacon.expires_at).getTime() <= Date.now()) return jsonResponse({ error: "beacon_gone" }, 410, headers);
  if (!isChatUuid(parsed.value.message_id) || typeof parsed.value.reason !== "string" || !REPORT_REASONS.has(parsed.value.reason)) {
    return jsonResponse({ error: "invalid_report" }, 400, headers);
  }

  const { data: message, error: messageError } = await admin.from("beacon_messages")
    .select("id").eq("beacon_id", beacon.id).eq("id", parsed.value.message_id).is("deleted_at", null).maybeSingle();
  if (messageError) return jsonResponse({ error: "report_unavailable" }, 500, headers);
  if (!message) return jsonResponse({ error: "message_unavailable" }, 404, headers);

  const { data: allowed, error: limitError } = await admin.rpc("consume_beacon_chat_limit", {
    p_beacon_id: beacon.id, p_actor_hash: await sha256Hex(`report:${actor.actorHash}`),
    p_window_seconds: 60, p_max_attempts: 5
  });
  if (limitError) return jsonResponse({ error: "report_unavailable" }, 503, headers);
  if (!allowed) return jsonResponse({ error: "rate_limited" }, 429, { ...headers, "Retry-After": "60" });
  const { error: insertError } = await admin.from("beacon_chat_reports").insert({
    beacon_id: beacon.id,
    message_id: message.id,
    reporter_id: actor.viewerId,
    reason: parsed.value.reason
  });
  if (insertError?.code === "23505") return jsonResponse({ reported: true }, 200, headers);
  if (insertError) return jsonResponse({ error: "report_unavailable" }, 500, headers);
  return jsonResponse({ reported: true }, 201, headers);
});
