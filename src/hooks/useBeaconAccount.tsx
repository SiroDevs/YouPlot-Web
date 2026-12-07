"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { BeaconAccountRepo } from "@/infrastructure/repos/BeaconAccountRepo";
import type { AccountUser, StoredAccountSession } from "@/infrastructure/account/session";
import { onAccountSessionChanged, readAccountSession } from "@/infrastructure/account/session";

type BeaconAccountValue = {
  session: StoredAccountSession | null;
  user: AccountUser | null;
  loading: boolean;
  profileLoading: boolean;
  profile: { name: string; nameSet: boolean } | null;
  isAccountSignedIn: boolean;
  isNameSet: boolean;
  email: string | null;
  refreshProfile: () => Promise<void>;
};

const BeaconAccountContext = createContext<BeaconAccountValue | null>(null);

// Shares one custom account and profile state across the viewer and broadcaster.
export function BeaconAccountProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [session, setSession] = useState<StoredAccountSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profile, setProfile] = useState<BeaconAccountValue["profile"]>(null);
  const signedIn = session !== null;

  useEffect(() => {
    function updateSession() {
      setSession(readAccountSession());
      setLoading(false);
    }
    function clearDeletedAccount() {
      setSession(null);
      setProfile(null);
      setProfileLoading(false);
      setLoading(false);
    }
    updateSession();
    window.addEventListener("youplot-account-deleted", clearDeletedAccount);
    const unsubscribe = onAccountSessionChanged(updateSession);
    return () => {
      window.removeEventListener("youplot-account-deleted", clearDeletedAccount);
      unsubscribe();
    };
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!signedIn) { setProfile(null); return; }
    setProfileLoading(true);
    try {
      const user = await new BeaconAccountRepo().getProfile();
      setProfile({ name: user.displayName, nameSet: user.nameSet });
    } catch {
      setProfile({ name: "", nameSet: false });
    } finally {
      setProfileLoading(false);
    }
  }, [signedIn]);

  useEffect(() => { void refreshProfile(); }, [refreshProfile, session?.user.userId]);

  const value: BeaconAccountValue = {
    session,
    user: session?.user ?? null,
    loading,
    profileLoading,
    profile,
    isAccountSignedIn: signedIn,
    isNameSet: profile?.nameSet === true,
    email: session?.user.email ?? null,
    refreshProfile,
  };
  return <BeaconAccountContext.Provider value={value}>{children}</BeaconAccountContext.Provider>;
}

// Reads the shared custom account and profile state.
export function useBeaconAccount(): BeaconAccountValue {
  const account = useContext(BeaconAccountContext);
  if (!account) throw new Error("BeaconAccountProvider is missing.");
  return account;
}
