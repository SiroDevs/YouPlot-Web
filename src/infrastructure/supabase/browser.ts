import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAccountAccessToken } from "@/infrastructure/account/session";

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

// Creates a short-lived client that carries a verified custom account JWT to Supabase.
export async function createAccountSupabaseBrowserClient(): Promise<SupabaseClient> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !anonKey) throw new Error("Supabase browser configuration is missing.");
  return createBrowserClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${await requireAccountAccessToken()}` } },
  });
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
