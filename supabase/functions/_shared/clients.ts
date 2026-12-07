import { createClient } from "npm:@supabase/supabase-js@2";
import { HttpError } from "./http.ts";

const URL_ = Deno.env.get("NEXT_PUBLIC_SUPABASE_URL")!;
const PUBLISHABLE = Deno.env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Service-role client: bypasses RLS. Never expose to callers; only use after you have authenticated
// and authorised the request yourself.
export const admin = createClient(URL_, SERVICE, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Client that acts as the caller (or as "anon" when no user token is sent), so RLS and the
// RPCs' auth.uid() see the real caller.
export function callerClient(req: Request) {
  const auth = req.headers.get("authorization") ?? `Bearer ${PUBLISHABLE}`;
  return createClient(URL_, PUBLISHABLE, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: auth } },
  });
}

export type AuthedUser = { id: string };

// Verifies one Gmail-code account token without delegating to Supabase Auth.
export async function requireUser(req: Request): Promise<AuthedUser> {
  const header = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1];
  if (!token) throw new HttpError(401, "unauthorized");
  return { id: await verifyAccountToken(token) };
}

async function verifyAccountToken(token: string): Promise<string> {
  const [encodedHeader, encodedPayload, encodedSignature, ...rest] = token.split(".");
  if (!encodedHeader || !encodedPayload || !encodedSignature || rest.length > 0) {
    throw new HttpError(401, "unauthorized");
  }
  const header = parseTokenPart(encodedHeader);
  const payload = parseTokenPart(encodedPayload);
  if (header?.alg !== "HS256" || header.typ !== "JWT" || !payload ||
    payload.iss !== "youplot-web" || payload.aud !== "youplot-app" ||
    payload.role !== "authenticated" || payload.is_anonymous === true ||
    typeof payload.sub !== "string" || !isUuid(payload.sub) ||
    typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(401, "unauthorized");
  }
  const secret = Deno.env.get("AUTH_JWT_SECRET");
  if (!secret) throw new HttpError(500, "auth_unavailable");
  const signingKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "HMAC",
    signingKey,
    fromBase64Url(encodedSignature),
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
  );
  if (!valid) throw new HttpError(401, "unauthorized");
  return payload.sub;
}

function parseTokenPart(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(fromBase64Url(value)));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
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
