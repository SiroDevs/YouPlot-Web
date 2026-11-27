import { createAdminClient } from "../_shared/admin.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readJsonObject } from "../_shared/request.ts";
import { createUrlSafeToken, sha256Hex } from "../_shared/tokens.ts";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_ALIAS_LENGTH = 32;
const MAX_TITLE_LENGTH = 80;
const VALID_CHAT_MODES = new Set(["off", "owner_only", "viewers"]);

function cleanText(value: unknown, limit: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, limit);
}

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));

  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);

  const parsed = await readJsonObject(request, MAX_BODY_BYTES);
  if (!parsed.ok) {
    const status = parsed.error === "body_too_large" ? 413 : 400;
    return jsonResponse({ error: parsed.error }, status, headers);
  }
  const payload = parsed.value;

  const rateLimitSalt = Deno.env.get("BEACON_RATE_LIMIT_SALT");
  const webOrigin = Deno.env.get("WEB_APP_ORIGIN");
  if (!rateLimitSalt || !webOrigin) {
    return jsonResponse({ error: "server_configuration_error" }, 500, headers);
  }
  let appOrigin: URL;
  try {
    appOrigin = new URL(webOrigin);
    if (appOrigin.protocol !== "https:" && appOrigin.hostname !== "localhost") {
      throw new Error("invalid app origin");
    }
  } catch {
    return jsonResponse({ error: "server_configuration_error" }, 500, headers);
  }

  const alias = cleanText(payload.alias, MAX_ALIAS_LENGTH) || "Anonymous";
  const title = cleanText(payload.title, MAX_TITLE_LENGTH) || null;
  const chatMode = typeof payload.chat_mode === "string" && VALID_CHAT_MODES.has(payload.chat_mode)
    ? payload.chat_mode
    : "viewers";
  const delaySeconds = Number.isInteger(payload.delay_seconds)
    ? Number(payload.delay_seconds)
    : 0;

  if (delaySeconds < 0 || delaySeconds > 3600) {
    return jsonResponse({ error: "invalid_delay" }, 400, headers);
  }

  const origin = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const ipHash = await sha256Hex(rateLimitSalt + ":" + origin);
  const admin = createAdminClient();
  const { data: canCreate, error: rateLimitError } = await admin.rpc("consume_beacon_create_slot", {
    p_address_hash: ipHash,
    p_max_requests: 5,
    p_window_seconds: 3600
  });

  if (rateLimitError) return jsonResponse({ error: "rate_limit_unavailable" }, 503, headers);
  if (!canCreate) return jsonResponse({ error: "rate_limited" }, 429, headers);

  const publishToken = createUrlSafeToken(32);
  const slug = createUrlSafeToken(16);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const route = payload.route && typeof payload.route === "object" && !Array.isArray(payload.route)
    ? payload.route
    : null;
  const showSpeed = typeof payload.show_speed === "boolean" ? payload.show_speed : true;
  const sport = cleanText(payload.sport, 40) || null;

  const { data: beacon, error } = await admin
    .from("beacons")
    .insert({
      slug,
      publish_token_hash: await sha256Hex(publishToken),
      alias,
      title,
      sport,
      chat_mode: chatMode,
      show_speed: showSpeed,
      delay_seconds: delaySeconds,
      route,
      expires_at: expiresAt
    })
    .select("id, slug, expires_at")
    .single();

  if (error || !beacon) return jsonResponse({ error: "beacon_create_failed" }, 500, headers);

  const shareUrl = new URL("/b/" + beacon.slug, appOrigin.origin).toString();
  return jsonResponse({
    beacon_id: beacon.id,
    slug: beacon.slug,
    publish_token: publishToken,
    share_url: shareUrl,
    expires_at: beacon.expires_at
  }, 201, headers);
});
