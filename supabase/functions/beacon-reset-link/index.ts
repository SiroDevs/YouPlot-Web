import { createAdminClient } from "../_shared/admin.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readBearerToken, readJsonObject } from "../_shared/request.ts";
import { createUrlSafeToken, sha256Hex } from "../_shared/tokens.ts";

const MAX_BODY_BYTES = 1024;

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);

  const token = readBearerToken(request);
  if (!token) return jsonResponse({ error: "unauthorized" }, 401, headers);
  const parsed = await readJsonObject(request, MAX_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400, headers);
  if (Object.keys(parsed.value).length > 0) {
    return jsonResponse({ error: "invalid_reset_request" }, 400, headers);
  }

  const webOrigin = Deno.env.get("WEB_APP_ORIGIN");
  let appOrigin: URL;
  try {
    appOrigin = new URL(webOrigin ?? "");
    if (appOrigin.protocol !== "https:" && appOrigin.hostname !== "localhost") {
      throw new Error("invalid app origin");
    }
  } catch {
    return jsonResponse({ error: "server_configuration_error" }, 500, headers);
  }

  const admin = createAdminClient();
  const { data: current, error: lookupError } = await admin.from("beacons")
    .select("id,slug,expires_at")
    .eq("publish_token_hash", await sha256Hex(token))
    .maybeSingle();
  if (lookupError) return jsonResponse({ error: "beacon_lookup_failed" }, 500, headers);
  if (!current) return jsonResponse({ error: "unauthorized" }, 401, headers);

  const now = new Date();
  if (new Date(current.expires_at).getTime() <= now.getTime()) {
    return jsonResponse({ error: "beacon_gone" }, 410, headers);
  }

  const slug = createUrlSafeToken(16);
  const { data: updated, error: updateError } = await admin.from("beacons")
    .update({ slug })
    .eq("id", current.id)
    .eq("slug", current.slug)
    .gt("expires_at", now.toISOString())
    .select("slug,expires_at")
    .maybeSingle();
  if (updateError) return jsonResponse({ error: "link_reset_failed" }, 500, headers);
  if (!updated) return jsonResponse({ error: "link_changed" }, 409, headers);

  return jsonResponse({
    slug: updated.slug,
    share_url: new URL(`/b/${updated.slug}`, appOrigin.origin).toString(),
    expires_at: updated.expires_at,
  }, 200, headers);
});
