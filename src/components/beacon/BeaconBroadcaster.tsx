"use client";

import { useState } from "react";
import { useBeaconBroadcaster } from "@/hooks/useBeaconBroadcaster";
import { messages } from "@/lib/i18n/messages";
import { useBeaconAccount } from "@/hooks/useBeaconAccount";
import { BeaconAccountPanel } from "@/components/account/BeaconAccountPanel";

const copy = messages.en.broadcaster;

// Provides explicit browser location sharing with visible foreground limitations.
export function BeaconBroadcaster() {
  const [alias, setAlias] = useState<string>(copy.aliasPlaceholder);
  const [copied, setCopied] = useState(false);
  const [resetting, setResetting] = useState(false);
  const broadcaster = useBeaconBroadcaster();
  const account = useBeaconAccount();
  const { state } = broadcaster;
  const error = state.error ? copy.errors[state.error as keyof typeof copy.errors] ?? copy.errors.request_failed : null;
  const isActive = state.status === "tracking" || state.status === "offline";

  // Confirms and requests immediate rotation of the public share link.
  async function resetShareLink() {
    if (!window.confirm(copy.resetConfirm)) return;
    setResetting(true);
    try { await broadcaster.resetLink(); } finally { setResetting(false); }
  }

  // Copies the current public link to the clipboard.
  async function copyShareLink() {
    if (!state.shareUrl) return;
    try {
      await navigator.clipboard.writeText(state.shareUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return <main className="beacon-broadcaster">
    <aside className="beacon-broadcaster-warning" role="note">{copy.foregroundWarning}</aside>
    <section className="beacon-broadcaster-card" aria-labelledby="broadcaster-title">
      <p className="beacon-brand">{copy.brand}</p>
      <h1 id="broadcaster-title">{copy.title}</h1>
      <p>{copy.description}</p>
      <p className="beacon-broadcaster-wake-lock">{copy.wakeLockHint}</p>
      <BeaconAccountPanel purpose="broadcast" />
      {account.isAccountSignedIn && (state.status === "idle" || state.status === "ended") && <form onSubmit={(event) => {
        event.preventDefault();
        void broadcaster.start(alias);
      }}>
        <label htmlFor="broadcaster-alias">{copy.aliasLabel}</label>
        <input id="broadcaster-alias" value={alias} maxLength={32} onChange={(event) => setAlias(event.target.value)} />
        <button type="submit" disabled={!alias.trim()}>{copy.start}</button>
      </form>}
      {state.status === "starting" && <p role="status">{copy.starting}</p>}
      {state.status === "resume" && <div className="beacon-broadcaster-actions">
        <p>{copy.resumeHint}</p>
        <button type="button" onClick={broadcaster.resume}>{copy.resume}</button>
      </div>}
      {isActive && <p role="status">{state.status === "offline" ? copy.offline : copy.live}</p>}
      {state.status === "ended" && <p role="status">{copy.ended}</p>}
      {state.shareUrl && <div className="beacon-broadcaster-share">
        <label htmlFor="beacon-share-url">{copy.shareLabel}</label>
        <input id="beacon-share-url" readOnly value={state.shareUrl} />
        <button type="button" onClick={() => void copyShareLink()}>{copied ? copy.copied : copy.copyLink}</button>
        {state.status !== "ended" && <button type="button" onClick={() => void resetShareLink()} disabled={resetting}>{resetting ? copy.resetting : copy.resetLink}</button>}
      </div>}
      {isActive && <p>{copy.queuedPoints.replace("{count}", String(state.queuedCount))}</p>}
      {error && <p className="beacon-broadcaster-error" role="alert">{error}</p>}
      {state.shareUrl && state.status !== "ended" && <button className="beacon-broadcaster-end" type="button"
        onClick={() => void broadcaster.end()}>{copy.end}</button>}
    </section>
  </main>;
}
