"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/infrastructure/supabase/browser";
import { BeaconAccountRepo } from "@/infrastructure/repos/BeaconAccountRepo";

type BeaconAccountValue = {
  session: Session | null;
  user: Session["user"] | null;
  loading: boolean;
  profileLoading: boolean;
  profile: { name: string; nameSet: boolean } | null;
  isAccountSignedIn: boolean;
  isNameSet: boolean;
  email: string | null;
  refreshProfile: () => Promise<void>;
};

const BeaconAccountContext = createContext<BeaconAccountValue | null>(null);

// Shares one refreshed auth and profile state across the viewer and broadcaster.
export function BeaconAccountProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profile, setProfile] = useState<BeaconAccountValue["profile"]>(null);
  const signedIn = Boolean(session?.user && !session.user.is_anonymous);

  useEffect(() => {
    const client = createSupabaseBrowserClient();
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setLoading(false);
    });
    function clearDeletedAccount() {
      setSession(null);
      setProfile(null);
      setProfileLoading(false);
      setLoading(false);
    }
    window.addEventListener("youplot-account-deleted", clearDeletedAccount);
    return () => {
      subscription.unsubscribe();
      window.removeEventListener("youplot-account-deleted", clearDeletedAccount);
    };
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!signedIn) { setProfile(null); return; }
    setProfileLoading(true);
    try {
      setProfile(await new BeaconAccountRepo().getDisplayName());
    } catch {
      setProfile({ name: "", nameSet: false });
    } finally {
      setProfileLoading(false);
    }
  }, [signedIn]);

  useEffect(() => { void refreshProfile(); }, [refreshProfile, session?.user.id]);

  const value: BeaconAccountValue = {
    session,
    user: session?.user ?? null,
    loading,
    profileLoading,
    profile,
    isAccountSignedIn: signedIn,
    isNameSet: profile?.nameSet === true,
    email: session?.user.email ?? null,
    refreshProfile
  };
  return <BeaconAccountContext.Provider value={value}>{children}</BeaconAccountContext.Provider>;
}

// Reads the shared account session and profile state.
export function useBeaconAccount(): BeaconAccountValue {
  const account = useContext(BeaconAccountContext);
  if (!account) throw new Error("BeaconAccountProvider is missing.");
  return account;
}
