import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let browserClient: SupabaseClient | undefined;
let anonymousSignIn: Promise<void> | undefined;

export function createSupabaseBrowserClient(): SupabaseClient {
  if (browserClient) return browserClient;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !anonKey) {
    throw new Error("Supabase browser configuration is missing.");
  }

  browserClient = createBrowserClient(supabaseUrl, anonKey);
  return browserClient;
}

// Shares one anonymous sign-in attempt across viewer features on the page.
export async function ensureAnonymousViewer(client: SupabaseClient): Promise<void> {
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (!data.session) {
    if (!anonymousSignIn) {
      anonymousSignIn = client.auth.signInAnonymously().then(({ error: signInError }) => {
        if (signInError) throw signInError;
      }).finally(() => {
        anonymousSignIn = undefined;
      });
    }
    await anonymousSignIn;
  }
  await client.realtime.setAuth();
}
