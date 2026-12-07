import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { getAuthSecret } from "@/auth/server/config";
import { AccountAuthError } from "@/auth/server/errors";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MILLIS = 60 * 24 * 60 * 60 * 1000;
const ISSUER = "youplot-web";
const AUDIENCE = "youplot-app";

export type AccountTokenPair = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

// Signs a Supabase-compatible access token for a custom YouPlot account.
async function signAccessToken(userId: string): Promise<string> {
  return new SignJWT({ role: "authenticated", is_anonymous: false })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(new TextEncoder().encode(getAuthSecret()));
}

// Issues a short-lived access token and a persisted, opaque refresh token.
export async function issueTokenPair(userId: string, familyId = randomUUID()): Promise<AccountTokenPair> {
  const refreshToken = randomBytes(48).toString("base64url");
  const { error } = await createSupabaseAdminClient().from("account_refresh_tokens").insert({
    token_hash: hashToken(refreshToken),
    user_id: userId,
    family_id: familyId,
    expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL_MILLIS).toISOString(),
  });
  if (error) throw new AccountAuthError("auth_unavailable", 502);
  return { accessToken: await signAccessToken(userId), refreshToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

// Validates a custom access token and returns its subject.
export async function verifyAccessToken(token: string): Promise<string> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(getAuthSecret()), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["HS256"],
    });
    if (payload.role !== "authenticated" || payload.is_anonymous === true || typeof payload.sub !== "string") {
      throw new Error("Invalid account token.");
    }
    return payload.sub;
  } catch {
    throw new AccountAuthError("unauthorized", 401);
  }
}

// Rotates a refresh token, revoking the complete family after a replay attempt.
export async function rotateRefreshToken(refreshToken: string): Promise<AccountTokenPair> {
  const { data, error } = await createSupabaseAdminClient().rpc("consume_account_refresh_token", {
    p_token_hash: hashToken(refreshToken),
  });
  if (error || !Array.isArray(data) || data.length !== 1) throw new AccountAuthError("unauthorized", 401);
  const token = data[0] as { user_id?: unknown; family_id?: unknown };
  if (typeof token.user_id !== "string" || typeof token.family_id !== "string") {
    throw new AccountAuthError("unauthorized", 401);
  }
  return issueTokenPair(token.user_id, token.family_id);
}

// Revokes every refresh token from the supplied session family.
export async function revokeRefreshFamily(refreshToken: string): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc("revoke_account_refresh_family", {
    p_token_hash: hashToken(refreshToken),
  });
  if (error) throw new AccountAuthError("auth_unavailable", 502);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
