import "server-only";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { AccountAuthError } from "@/auth/server/errors";

// Deletes server data for one custom account while retaining public anonymous users.
export async function deleteAccount(userId: string): Promise<void> {
  const client = createSupabaseAdminClient();
  const { error: profileError } = await client.from("profiles")
    .update({ deletion_requested_at: new Date().toISOString() }).eq("id", userId);
  if (profileError) throw new AccountAuthError("auth_unavailable", 502);

  const { error: closeError } = await client.rpc("close_beacon_media_uploads", {
    p_owner_id: userId,
    p_beacon_id: null,
  });
  if (closeError) throw new AccountAuthError("auth_unavailable", 502);

  await removeMediaFolders(userId);
  const { error: anonymizeError } = await client.rpc("anonymize_user_messages", { p_user: userId });
  if (anonymizeError) throw new AccountAuthError("auth_unavailable", 502);

  const { error: deleteError } = await client.from("profiles").delete().eq("id", userId);
  if (deleteError) throw new AccountAuthError("auth_unavailable", 502);
}

async function removeMediaFolders(userId: string): Promise<void> {
  const client = createSupabaseAdminClient();
  const { data, error } = await client.from("beacons").select("id").eq("owner_id", userId);
  if (error) throw new AccountAuthError("auth_unavailable", 502);
  for (const beacon of data ?? []) {
    const prefix = `${beacon.id}/`;
    const { data: objects, error: listError } = await client.storage.from("beacon-media").list(prefix, { limit: 1000 });
    if (listError) throw new AccountAuthError("storage_unavailable", 502);
    const paths = (objects ?? []).map((object) => `${prefix}${object.name}`);
    if (paths.length > 0) {
      const { error: removeError } = await client.storage.from("beacon-media").remove(paths);
      if (removeError) throw new AccountAuthError("storage_unavailable", 502);
    }
  }
}
