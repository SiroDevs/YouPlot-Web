import { BeaconOfflineQueue } from "@/infrastructure/repos/BeaconOfflineQueue";

export const OWNER_SESSION_KEY = "youplot-live-beacon-owner";

// Clears browser-only beacon state after an account is deleted.
export async function clearBeaconLocalData(): Promise<void> {
  try { sessionStorage.removeItem(OWNER_SESSION_KEY); } catch { /* Ignore unavailable tab storage. */ }
  await new BeaconOfflineQueue().clearAll().catch(() => undefined);
  window.dispatchEvent(new Event("youplot-account-deleted"));
}
