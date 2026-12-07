export type AccountUser = {
  userId: string;
  email: string;
  displayName: string;
  nameSet: boolean;
};

export type AccountSessionResponse = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AccountUser;
};

export type StoredAccountSession = AccountSessionResponse & { expiresAt: number };

const SESSION_KEY = "youplot-account-session";
const SESSION_CHANGED_EVENT = "youplot-account-session-changed";
const REFRESH_WINDOW_MILLIS = 60_000;

// Reads the custom session without exposing storage implementation details.
export function readAccountSession(): StoredAccountSession | null {
  if (typeof window === "undefined") return null;
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null");
    return isStoredSession(value) ? value : null;
  } catch {
    clearAccountSession();
    return null;
  }
}

// Persists the latest token pair and notifies mounted account providers.
export function saveAccountSession(response: AccountSessionResponse): StoredAccountSession {
  const session = { ...response, expiresAt: Date.now() + response.expiresIn * 1000 };
  if (typeof window !== "undefined") {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
  }
  return session;
}

// Clears the local account session after logout, deletion, or refresh failure.
export function clearAccountSession(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(SESSION_KEY);
    window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
  }
}

// Refreshes when necessary and returns an access token suitable for Supabase requests.
export async function requireAccountAccessToken(): Promise<string> {
  const session = readAccountSession();
  if (!session) throw new Error("account_required");
  if (session.expiresAt > Date.now() + REFRESH_WINDOW_MILLIS) return session.accessToken;
  const response = await fetch("/api/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !isAccountSessionResponse(payload)) {
    clearAccountSession();
    throw new Error("account_required");
  }
  return saveAccountSession(payload).accessToken;
}

// Subscribes to local-session changes made by account actions in this tab.
export function onAccountSessionChanged(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(SESSION_CHANGED_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(SESSION_CHANGED_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

function isStoredSession(value: unknown): value is StoredAccountSession {
  return isAccountSessionResponse(value) && typeof (value as { expiresAt?: unknown }).expiresAt === "number";
}

function isAccountSessionResponse(value: unknown): value is AccountSessionResponse {
  if (!isRecord(value) || typeof value.accessToken !== "string" || typeof value.refreshToken !== "string" ||
    typeof value.expiresIn !== "number" || !isRecord(value.user)) return false;
  const user = value.user;
  return typeof user.userId === "string" && typeof user.email === "string" &&
    typeof user.displayName === "string" && typeof user.nameSet === "boolean";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
