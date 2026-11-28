// POST /functions/v1/beacon-points
// Auth: signed-in owner of the beacon. Body: { beacon_id, points: [{seq,t,lat,lng,acc?,spd?,brg?,alt?,bat?}] }
// Idempotent on (beacon_id, seq), so the app can safely retry.
import { admin, enforceRateLimit, ownedBeacon, requireUser } from "../_shared/clients.ts";
import { HttpError, handler, json, readJson } from "../_shared/http.ts";
import { isLat, isLng, uuid } from "../_shared/validate.ts";

const MAX_POINTS = 100;
const MAX_AGE_MS = 24 * 3600e3;
const MAX_FUTURE_MS = 5 * 60e3;

const optNum = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;

Deno.serve(handler(["POST"], async (req) => {
  const user = await requireUser(req);
  const body = await readJson(req, 64 * 1024);
  const beaconId = uuid(body.beacon_id, "beacon_id");

  // Allows steady uploads plus bursts while the app drains an offline backlog.
  await enforceRateLimit(`points:${beaconId}`, 120, 60, 10);

  const beacon = await ownedBeacon(beaconId, user.id);
  if (beacon.status === "ended" || new Date(beacon.expires_at).getTime() < Date.now()) {
    throw new HttpError(410, "gone");
  }

  if (!Array.isArray(body.points)) throw new HttpError(400, "invalid_points");
  if (body.points.length > MAX_POINTS) throw new HttpError(413, "batch_too_large");

  const now = Date.now();
  const clean: Record<string, number | null>[] = [];
  let dropped = 0;

  for (const raw of body.points as unknown[]) {
    const p = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const ok =
      typeof p.seq === "number" && Number.isSafeInteger(p.seq) && p.seq >= 0 &&
      typeof p.t === "number" && Number.isFinite(p.t) && p.t > now - MAX_AGE_MS && p.t < now + MAX_FUTURE_MS &&
      isLat(p.lat) && isLng(p.lng);
    if (!ok) {
      dropped++;
      continue;
    }
    const bat = optNum(p.bat, 0, 100);
    clean.push({
      seq: p.seq as number,
      t: Math.round(p.t as number),
      lat: p.lat as number,
      lng: p.lng as number,
      acc: optNum(p.acc, 0, 10000),
      spd: optNum(p.spd, 0, 150),      // m/s
      brg: optNum(p.brg, 0, 360),
      alt: optNum(p.alt, -500, 9000),
      bat: bat === null ? null : Math.round(bat),
    });
  }

  if (clean.length === 0) {
    return json(req, { accepted: 0, dropped, last_seq: null });
  }

  const { data, error } = await admin.rpc("ingest_points", { p_beacon: beaconId, p_points: clean });
  if (error) {
    console.error("ingest_points", error.message);
    throw new HttpError(500, "internal_error");
  }
  const res = data as { accepted: number; last_seq: number };
  return json(req, { accepted: res.accepted, dropped, last_seq: res.last_seq });
}));
