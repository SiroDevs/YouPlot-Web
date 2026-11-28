import { admin } from "./clients.ts";

export const BUCKET = "beacon-media";

// Removes every object under "<folder>/" using the Storage API.
// (Deleting rows from storage.objects with SQL does not remove the underlying files.)
export async function removeFolder(folder: string): Promise<number> {
  let removed = 0;
  for (let i = 0; i < 100; i++) {
    const { data, error } = await admin.storage.from(BUCKET).list(folder, { limit: 100 });
    if (error) throw new Error(`storage_list_failed: ${error.message}`);
    // deno-lint-ignore no-explicit-any
    const names = (data ?? []).filter((o: any) => o.name).map((o: any) => `${folder}/${o.name}`);
    if (names.length === 0) break;
    const { error: rmErr } = await admin.storage.from(BUCKET).remove(names);
    if (rmErr) throw new Error(`storage_remove_failed: ${rmErr.message}`);
    removed += names.length;
  }
  return removed;
}
