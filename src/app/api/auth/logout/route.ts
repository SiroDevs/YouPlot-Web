import { revokeRefreshFamily } from "@/auth/server/tokens";
import { accountError, readJsonBody } from "../authApi";

// Revokes the current refresh-token family when a device signs out.
export async function POST(request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const refreshToken = typeof body?.refreshToken === "string" ? body.refreshToken : "";
  try {
    if (refreshToken) await revokeRefreshFamily(refreshToken);
    return Response.json({ status: 200 });
  } catch (error) {
    return accountError(error);
  }
}
