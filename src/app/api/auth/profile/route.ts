import { setDisplayName } from "@/auth/server/accounts";
import { accountError, authError, readJsonBody, requireAccountUserId } from "../authApi";

// Updates the display name for the custom account bearer token.
export async function PATCH(request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const displayName = typeof body?.displayName === "string" ? body.displayName : "";
  if (!displayName) return authError("invalid_name", 400);
  try {
    return Response.json({ user: await setDisplayName(await requireAccountUserId(request), displayName) });
  } catch (error) {
    return accountError(error);
  }
}
