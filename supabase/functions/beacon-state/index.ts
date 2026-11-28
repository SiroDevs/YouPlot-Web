// POST /functions/v1/beacon-state
// Auth: owner. Body: { beacon_id, status?, stats?, extend_hours?, title?, alias?, chat_mode?,
//                      show_speed?, delay_seconds?, visibility? }
// Making a beacon private rotates its slug (a database trigger does it), so the response returns the new link.
import { admin, ownedBeacon, planFor, requireUser, enforceRateLimit, shareUrl } from "../_shared/clients.ts";
import { HttpError, handler, json, readJson } from "../_shared/http.ts";
import { bool, int, num, oneOf, text, uuid } from "../_shared/validate.ts";

const CHAT_MODES = ["off", "owner_only", "members"] as const;
const STATUSES = ["live", "paused"] as const;
const VISIBILITY = ["link", "private"] as const;

function cleanStats(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "invalid_stats");
  const s = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const n = (k: string, min: number, max: number) => {
    const v = num(s[k], "stats", { min, max, optional: true });
    if (v !== undefined) out[k] = v;
  };
  n("dist_km", 0, 100000);
  n("elapsed_s", 0, 31536000);
  n("eta_ms", 0, 4102444800000);
  const wp = text(s.next_wp, "stats", { max: 60, optional: true });
  if (wp !== undefined) out.next_wp = wp;
  const day = int(s.plan_day, "stats", { min: 1, max: 365, optional: true });
  if (day !== undefined) out.plan_day = day;
  const days = int(s.plan_days, "stats", { min: 1, max: 365, optional: true });
  if (days !== undefined) out.plan_days = days;
  return out;
}

Deno.serve(handler(["POST"], async (req) => {
  const user = await requireUser(req);
  const body = await readJson(req);
  const beaconId = uuid(body.beacon_id, "beacon_id");
  await enforceRateLimit(`state:${beaconId}`, 60, 60, 10);

  const beacon = await ownedBeacon(beaconId, user.id);

  const patch: Record<string, unknown> = {};

  const status = oneOf(body.status, "status", STATUSES, { optional: true });
  if (status) patch.status = status;

  const stats = cleanStats(body.stats);
  if (stats) patch.stats = stats;

  const title = body.title === null ? null : text(body.title, "title", { max: 80, optional: true });
  if (title !== undefined) patch.title = title;

  const alias = text(body.alias, "alias", { max: 32, optional: true });
  if (alias) patch.alias = alias;

  const chatMode = oneOf(body.chat_mode, "chat_mode", CHAT_MODES, { optional: true });
  if (chatMode) patch.chat_mode = chatMode;

  const showSpeed = bool(body.show_speed, "show_speed", { optional: true });
  if (showSpeed !== undefined) patch.show_speed = showSpeed;

  const delay = int(body.delay_seconds, "delay_seconds", { min: 0, max: 3600, optional: true });
  if (delay !== undefined) patch.delay_seconds = delay;

  const galleryEnabled = bool(body.gallery_enabled, "gallery_enabled", { optional: true });
  if (galleryEnabled !== undefined) patch.gallery_enabled = galleryEnabled;

  const visibility = oneOf(body.visibility, "visibility", VISIBILITY, { optional: true });
  if (visibility) patch.visibility = visibility;

  // Extend the viewing window (multi-day plans), capped by the plan.
  const extend = int(body.extend_hours, "extend_hours", { min: 1, max: 720, optional: true });
  if (extend !== undefined) {
    const plan = await planFor(user.id);
    const target = Date.now() + Math.min(extend, plan.max_expiry_hours) * 3600e3;
    if (target > new Date(beacon.expires_at).getTime()) {
      patch.expires_at = new Date(target).toISOString();
    }
  }

  if (Object.keys(patch).length === 0) {
    return json(req, {
      slug: beacon.slug,
      status: beacon.status,
      visibility: beacon.visibility,
      chat_mode: beacon.chat_mode,
      gallery_enabled: beacon.gallery_enabled,
      expires_at: beacon.expires_at,
      last_seq: beacon.last_seq,
      share_url: shareUrl(beacon.slug),
    });
  }
  if (beacon.status === "ended") throw new HttpError(410, "gone");

  const { data, error } = await admin
    .from("beacons")
    .update(patch)
    .eq("id", beaconId)
    .select("slug, status, visibility, chat_mode, gallery_enabled, expires_at, last_seq")
    .single();
  if (error || !data) {
    console.error("beacon-state update", error?.message);
    throw new HttpError(500, "internal_error");
  }

  return json(req, { ...data, share_url: shareUrl(data.slug) });
}));
