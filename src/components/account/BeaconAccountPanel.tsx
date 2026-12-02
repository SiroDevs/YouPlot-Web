"use client";

import { useState } from "react";
import { BeaconAccountRepo } from "@/infrastructure/repos/BeaconAccountRepo";
import { useBeaconAccount } from "@/hooks/useBeaconAccount";
import { messages } from "@/lib/i18n/messages";

const copy = messages.en.account;
type AccountPurpose = "chat" | "broadcast" | "manage";

// Provides a reusable quick-account form for chat and browser broadcasting.
export function BeaconAccountPanel({ purpose }: Readonly<{ purpose: AccountPurpose }>) {
  const account = useBeaconAccount();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function sendCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await new BeaconAccountRepo().sendEmailCode(email);
      setCodeSent(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || !code.trim() || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await new BeaconAccountRepo().verifyEmailCode(email, code);
      await account.refreshProfile();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function signInWithGoogle() {
    setBusy(true);
    setFailed(false);
    try {
      await new BeaconAccountRepo().signInWithGoogle();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  async function saveName(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (displayName.trim().length < 2 || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await new BeaconAccountRepo().setDisplayName(displayName);
      await account.refreshProfile();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    if (!window.confirm(copy.deleteConfirm) || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await new BeaconAccountRepo().deleteAccount();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await new BeaconAccountRepo().signOut();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (account.loading) return <div className="beacon-account-skeleton beacon-skeleton" aria-hidden="true" />;
  if (account.isAccountSignedIn) return <section className="beacon-account" aria-live="polite">
    <p>{copy.signedIn.replace("{email}", account.email ?? "")}</p>
    {account.profileLoading && <div className="beacon-account-profile-skeleton beacon-skeleton" aria-hidden="true" />}
    {!account.profileLoading && account.profile?.nameSet && <p>{copy.nameSaved.replace("{name}", account.profile.name)}</p>}
    {!account.profileLoading && !account.isNameSet && <form onSubmit={saveName}>
      <label>{copy.displayName}<input value={displayName} minLength={2} maxLength={32} required
        onChange={(event) => setDisplayName(event.target.value)} /></label>
      <button type="submit" disabled={busy || displayName.trim().length < 2}>{busy ? copy.savingName : copy.saveName}</button>
    </form>}
    <button type="button" disabled={busy} onClick={() => void signOut()}>{copy.signOut}</button>
    <button className="beacon-account-delete" type="button" disabled={busy} onClick={() => void deleteAccount()}>
      {busy ? copy.deletingAccount : copy.deleteAccount}
    </button>
    {failed && <p className="beacon-account-error" role="alert">{copy.unavailable}</p>}
  </section>;

  return <section className="beacon-account" aria-labelledby="beacon-account-title">
    <h3 id="beacon-account-title">{purpose === "chat" ? copy.chatTitle : purpose === "manage" ? copy.manageTitle : copy.broadcastTitle}</h3>
    <p>{purpose === "chat" ? copy.chatDescription : purpose === "manage" ? copy.manageDescription : copy.broadcastDescription}</p>
    {busy ? <AccountAuthSkeleton /> : !codeSent ? <form onSubmit={sendCode}>
      <p>{copy.emailCodeDescription}</p>
      <label>{copy.email}<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <button type="submit" disabled={busy || !email.trim()}>{busy ? copy.sending : copy.sendCode}</button>
    </form> : <form onSubmit={verifyCode}>
      <p>{copy.codeSent.replace("{email}", email.trim())}</p>
      <label>{copy.code}<input inputMode="numeric" autoComplete="one-time-code" maxLength={12} required value={code} onChange={(event) => setCode(event.target.value)} /></label>
      <button type="submit" disabled={busy || !code.trim()}>{busy ? copy.verifying : copy.verifyCode}</button>
    </form>}
    <button type="button" disabled={busy} onClick={() => void signInWithGoogle()}>{copy.google}</button>
    {failed && <p className="beacon-account-error" role="alert">{copy.unavailable}</p>}
  </section>;
}

// Mirrors the email-code form while a passwordless-auth request is in flight.
function AccountAuthSkeleton() {
  return <div className="beacon-account-auth-skeleton" aria-hidden="true">
    <div className="beacon-account-skeleton-line beacon-skeleton" />
    <div className="beacon-account-skeleton-input beacon-skeleton" />
    <div className="beacon-account-skeleton-button beacon-skeleton" />
  </div>;
}
