import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/infrastructure/supabase/browser";
import { clearBeaconLocalData } from "@/infrastructure/repos/BeaconLocalData";

// Owns email-code, Google OAuth, profile-name, and sign-out operations.
export class BeaconAccountRepo {
  private readonly client: SupabaseClient = createSupabaseBrowserClient();

  async sendEmailCode(email: string, displayName: string): Promise<void> {
    const { data, error: sessionError } = await this.client.auth.getSession();
    if (sessionError) throw sessionError;
    if (data.session?.user.is_anonymous) {
      const { error } = await this.client.auth.signOut({ scope: "local" });
      if (error) throw error;
    }
    const { error } = await this.client.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true, data: { display_name: displayName.trim() } }
    });
    if (error) throw error;
  }

  async verifyEmailCode(email: string, code: string, displayName: string): Promise<void> {
    const { error } = await this.client.auth.verifyOtp({
      email: email.trim(), token: code.trim(), type: "email"
    });
    if (error) throw error;
    await this.setDisplayName(displayName);
  }

  async setDisplayName(displayName: string): Promise<void> {
    const { error } = await this.client.rpc("set_display_name", { p_name: displayName.trim() });
    if (error) throw error;
  }

  async getDisplayName(): Promise<{ name: string; nameSet: boolean }> {
    const { data, error } = await this.client.from("profiles").select("display_name,name_set").maybeSingle();
    if (error || !data) throw error ?? new Error("profile_unavailable");
    return { name: typeof data.display_name === "string" ? data.display_name : "", nameSet: data.name_set === true };
  }

  async signInWithGoogle(): Promise<void> {
    const next = `${window.location.pathname}${window.location.search}`;
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("next", next);
    const { error } = await this.client.auth.signInWithOAuth({
      provider: "google", options: { redirectTo: callback.toString() }
    });
    if (error) throw error;
  }

  async signOut(): Promise<void> {
    const { error } = await this.client.auth.signOut();
    if (error) throw error;
  }

  async deleteAccount(): Promise<void> {
    const { error } = await this.client.functions.invoke("account-delete", { body: { confirm: "DELETE" } });
    if (error) throw error;
    try {
      const { error: signOutError } = await this.client.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
    } finally {
      await clearBeaconLocalData();
    }
  }
}
