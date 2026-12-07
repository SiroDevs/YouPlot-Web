import type { AccountSessionResponse, AccountUser } from "@/infrastructure/account/session";
import { clearAccountSession, readAccountSession, requireAccountAccessToken, saveAccountSession } from "@/infrastructure/account/session";
import { clearBeaconLocalData } from "@/infrastructure/repos/BeaconLocalData";

// Owns custom email-code, profile-name, and sign-out operations.
export class BeaconAccountRepo {
  async sendEmailCode(email: string): Promise<void> {
    await this.postAuth("/api/auth/request-code", { email: email.trim() });
  }

  async verifyEmailCode(email: string, code: string): Promise<AccountUser> {
    const session = await this.postAuth<AccountSessionResponse>("/api/auth/verify-code", {
      email: email.trim(), code: code.trim(),
    });
    saveAccountSession(session);
    return session.user;
  }

  async setDisplayName(displayName: string): Promise<AccountUser> {
    const payload = await this.authorizedRequest<{ user: AccountUser }>("/api/auth/profile", {
      method: "PATCH",
      body: JSON.stringify({ displayName: displayName.trim() }),
    });
    this.saveUpdatedUser(payload.user);
    return payload.user;
  }

  async getProfile(): Promise<AccountUser> {
    const payload = await this.authorizedRequest<{ user: AccountUser }>("/api/auth/me");
    this.saveUpdatedUser(payload.user);
    return payload.user;
  }

  async signOut(): Promise<void> {
    const refreshToken = readAccountSession()?.refreshToken;
    try {
      if (refreshToken) await this.postAuth("/api/auth/logout", { refreshToken });
    } finally {
      clearAccountSession();
    }
  }

  async deleteAccount(): Promise<void> {
    try {
      await this.authorizedRequest("/api/auth/account", { method: "DELETE" });
    } finally {
      clearAccountSession();
      await clearBeaconLocalData();
    }
  }

  private async postAuth<T = undefined>(path: string, body: Record<string, string>): Promise<T> {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.code ?? "auth_unavailable");
    return response.json() as Promise<T>;
  }

  private async authorizedRequest<T = undefined>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(path, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await requireAccountAccessToken()}`, ...init.headers },
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok || !payload) {
      throw new Error(isRecord(payload) && typeof payload.code === "string" ? payload.code : "auth_unavailable");
    }
    return payload as T;
  }

  private saveUpdatedUser(user: AccountUser): void {
    const session = readAccountSession();
    if (session) saveAccountSession({ ...session, user });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
