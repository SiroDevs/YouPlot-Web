import { createClient } from "npm:@supabase/supabase-js@2";
import { HttpError } from "./http.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Service-role client: bypasses RLS. Never expose to callers; only use after you have authenticated
// and authorised the request yourself.
export const admin = createClient(URL_, SERVICE, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Client that acts as the caller (or as "anon" when no user token is sent), so RLS and the
// RPCs' auth.uid() see the real caller.
export function callerClient(req: Request) {
  const auth = req.headers.get("authorization") ?? `Bearer ${ANON}`;
  return createClient(URL_, ANON, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: auth } },
  });
}

export type AuthedUser = { id: string; email?: string; isAnonymous: boolean };

// Functions are deployed with verify_jwt = false (see config.snippet.toml) and verify the token here,
// by asking the Auth server. This works regardless of the project's JWT signing-key setup.
export async function requireUser(req: Request, opts: { allowAnonymous?: boolean } = {}): Promise<AuthedUser> {
  const header = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) throw new HttpError(401, "unauthorized");

  const { data, error } = await admin.auth.getUser(m[1]);
  if (error || !data?.user) throw new HttpError(401, "unauthorized");

  // deno-lint-ignore no-explicit-any
  const u = data.user as any;
  const isAnonymous = u.is_anonymous === true;
  if (isAnonymous && !opts.allowAnonymous) throw new HttpError(403, "account_required");
  return { id: u.id as string, email: u.email as string | undefined, isAnonymous };
}

// Returns false (and the caller should answer 429) when the limit is exceeded.
export async function rateLimit(key: string, max: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await admin.rpc("check_rate_limit", {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    // Fail closed on errors so a broken limiter cannot be abused, but log it.
    console.error("rate_limit_error", error.message);
    return false;
  }
  return data === true;
}

export async function enforceRateLimit(key: string, max: number, windowSeconds: number, retryAfter = 30) {
  if (!(await rateLimit(key, max, windowSeconds))) {
    throw new HttpError(429, "rate_limited", { "Retry-After": String(retryAfter) });
  }
}

// Loads a beacon and checks the caller owns it. Unknown id and "not yours" both answer 404,
// so ids cannot be probed.
export async function ownedBeacon(beaconId: string, userId: string) {
  const { data, error } = await admin
    .from("beacons")
    .select("id, owner_id, slug, status, expires_at, visibility, chat_mode, gallery_enabled, last_seq")
    .eq("id", beaconId)
    .maybeSingle();
  if (error) throw new HttpError(500, "internal_error");
  if (!data || data.owner_id !== userId) throw new HttpError(404, "not_found");
  return data as {
    id: string; owner_id: string; slug: string; status: "live" | "paused" | "ended";
    expires_at: string; visibility: string; chat_mode: string; gallery_enabled: boolean; last_seq: number;
  };
}

export async function planFor(userId: string) {
  const { data, error } = await admin.rpc("current_plan", { p_user: userId });
  if (error || !data) throw new HttpError(500, "internal_error");
  const row = Array.isArray(data) ? data[0] : data;
  return row as {
    id: string; max_active_beacons: number; max_expiry_hours: number; max_retain_hours: number;
    max_media_per_beacon: number; max_route_points: number;
  };
}

export const webBaseUrl = () => (Deno.env.get("PUBLIC_WEB_BASE_URL") ?? "").replace(/\/+$/, "");
export const shareUrl = (slug: string) => `${webBaseUrl()}/b/${slug}`;
