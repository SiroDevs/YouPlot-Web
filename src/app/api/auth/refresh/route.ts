import { getAccountUser } from "@/auth/server/accounts";
import { AccountAuthError } from "@/auth/server/errors";
import { rotateRefreshToken } from "@/auth/server/tokens";
import { accountError, authError, readJsonBody } from "../authApi";

// Replaces a valid refresh token with a new token pair.
export async function POST(request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const refreshToken = typeof body?.refreshToken === "string" ? body.refreshToken : "";
  if (!refreshToken) return authError("unauthorized", 401);
  try {
    const tokens = await rotateRefreshToken(refreshToken);
    const userId = await userIdForRefreshToken(tokens.accessToken);
    return Response.json({ ...tokens, user: await getAccountUser(userId) });
  } catch (error) {
    return accountError(error);
  }
}

async function userIdForRefreshToken(accessToken: string): Promise<string> {
  const { verifyAccessToken } = await import("@/auth/server/tokens");
  const userId = await verifyAccessToken(accessToken);
  if (!userId) throw new AccountAuthError("unauthorized", 401);
  return userId;
}
