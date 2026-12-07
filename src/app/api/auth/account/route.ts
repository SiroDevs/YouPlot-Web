import { deleteAccount } from "@/auth/server/deleteAccount";
import { accountError, requireAccountUserId } from "../authApi";

// Permanently deletes the custom account represented by the bearer token.
export async function DELETE(request: Request): Promise<Response> {
  try {
    await deleteAccount(await requireAccountUserId(request));
    return Response.json({ deleted: true });
  } catch (error) {
    return accountError(error);
  }
}
