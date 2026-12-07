import { getAccountUser } from "@/auth/server/accounts";
import { accountError, requireAccountUserId } from "../authApi";

// Returns the account profile for a custom bearer token.
export async function GET(request: Request): Promise<Response> {
  try {
    return Response.json({ user: await getAccountUser(await requireAccountUserId(request)) });
  } catch (error) {
    return accountError(error);
  }
}
