// POST /functions/v1/beacon-create
// Auth: signed-in user (non-anonymous). Creates a beacon, or resumes the existing one for the same client_ref.
import { admin, enforceRateLimit, requireUser, shareUrl } from "../_shared/clients.ts";
import { HttpError, handler, json, readJson } from "../_shared/http.ts";
import { bool, int, isLat, isLng, oneOf, round6, text, bad } from "../_shared/validate.ts";

const SPORTS = ["RUNNING", "CYCLING", "HIKING", "WALKING"] as const;
const CHAT_MODES = ["off", "owner_only", "members"] as const;

function cleanRoute(raw: unknown) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw bad("route");
  const r = raw as Record<string, unknown>;

  const poly = r.polyline ?? [];
  if (!Array.isArray(poly) || poly.length > 10000) throw bad("route");
  const polyline: [number, number][] = [];
  for (const p of poly) {
    if (!Array.isArray(p) || p.length !== 2 || !isLat(p[0]) || !isLng(p[1])) throw bad("route");
    polyline.push([round6(p[0]), round6(p[1])]);
  }

  const wps = r.waypoints ?? [];
  if (!Array.isArray(wps) || wps.length > 200) throw bad("route");
  const waypoints = wps.map((w) => {
    if (typeof w !== "object" || w === null) throw bad("route");
    const o = w as Record<string, unknown>;
    if (!isLat(o.lat) || !isLng(o.lng)) throw bad("route");
    const name = text(o.name, "route", { max: 60, optional: true }) ?? "";
    const eta = typeof o.eta === "number" && Number.isFinite(o.eta) ? o.eta : null;
    const order = typeof o.order === "number" && Number.isInteger(o.order) ? o.order : 0;
    return { name, lat: round6(o.lat), lng: round6(o.lng), eta, order };
  });

  return { polyline, waypoints };
}

Deno.serve(handler(["POST"], async (req) => {
  const user = await requireUser(req);
  await enforceRateLimit(`create:${user.id}`, 10, 3600, 300);

  const body = await readJson(req, 512 * 1024);

  // Alias defaults to the user's chosen display name.
  let alias = text(body.alias, "alias", { max: 32, optional: true });
  if (!alias) {
    const { data: prof } = await admin.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
    alias = prof?.display_name ?? "Anonymous";
  }

  const params = {
    p_owner: user.id,
    p_client_ref: text(body.client_ref, "client_ref", { max: 64, optional: true }) ?? null,
    p_alias: alias,
    p_title: text(body.title, "title", { max: 80, optional: true }) ?? null,
    p_sport: oneOf(body.sport, "sport", SPORTS, { optional: true }) ?? null,
    p_chat_mode: oneOf(body.chat_mode, "chat_mode", CHAT_MODES, { fallback: "members" }),
    p_show_speed: bool(body.show_speed, "show_speed", { fallback: true }),
    p_delay_seconds: int(body.delay_seconds, "delay_seconds", { min: 0, max: 3600, fallback: 0 }),
    p_expires_in_hours: int(body.expires_in_hours, "expires_in_hours", { min: 1, max: 720, fallback: 12 }),
    p_route: cleanRoute(body.route),
  };

  const { data, error } = await admin.rpc("create_beacon", params);
  if (error) {
    switch (error.message) {
      case "active_beacon_limit":
        throw new HttpError(403, "active_beacon_limit");
      case "route_too_large":
        throw new HttpError(413, "route_too_large");
      default:
        console.error("create_beacon", error.message);
        throw new HttpError(500, "internal_error");
    }
  }

  const b = data as { id: string; slug: string; status: string; expires_at: string; existing: boolean };
  return json(req, {
    beacon_id: b.id,
    slug: b.slug,
    share_url: shareUrl(b.slug),
    status: b.status,
    expires_at: b.expires_at,
    existing: b.existing,
  }, b.existing ? 200 : 201);
}));
