import "server-only";
import { createHmac, randomInt } from "node:crypto";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { getAuthSecret } from "@/auth/server/config";
import { sendSignInCode } from "@/auth/server/email";
import { AccountAuthError } from "@/auth/server/errors";
import { issueTokenPair, type AccountTokenPair } from "@/auth/server/tokens";

const CODE_PATTERN = /^\d{6}$/;

export type AccountUser = {
  userId: string;
  email: string;
  displayName: string;
  nameSet: boolean;
};

export type AccountSession = AccountTokenPair & { user: AccountUser };

// Stores a fresh email code and sends it with Gmail.
export async function requestSignInCode(email: string): Promise<void> {
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const { error } = await createSupabaseAdminClient().rpc("issue_account_auth_code", {
    p_email: email,
    p_code_hash: hashCode(email, code),
  });
  if (error?.message === "rate_limited") throw new AccountAuthError("rate_limited", 429);
  if (error) throw new AccountAuthError("auth_unavailable", 502);
  try {
    await sendSignInCode(email, code);
  } catch {
    throw new AccountAuthError("send_failed", 502);
  }
}

// Exchanges an email code for a custom account and token pair.
export async function verifySignInCode(email: string, code: string): Promise<AccountSession> {
  if (!CODE_PATTERN.test(code)) throw new AccountAuthError("invalid_code", 401);
  const { data, error } = await createSupabaseAdminClient().rpc("consume_account_auth_code", {
    p_email: email,
    p_code_hash: hashCode(email, code),
  });
  if (error || !Array.isArray(data) || data.length !== 1) throw new AccountAuthError("invalid_code", 401);
  const row = data[0] as { user_id?: unknown; user_email?: unknown; display_name?: unknown; name_set?: unknown };
  const user = parseUser(row);
  return { ...await issueTokenPair(user.userId), user };
}

// Loads the account profile represented by a verified custom JWT subject.
export async function getAccountUser(userId: string): Promise<AccountUser> {
  const client = createSupabaseAdminClient();
  const { data: account, error: accountError } = await client.from("account_users")
    .select("id,email").eq("id", userId).maybeSingle();
  const { data: profile, error: profileError } = await client.from("profiles")
    .select("display_name,name_set").eq("id", userId).maybeSingle();
  if (accountError || profileError || !account || !profile) throw new AccountAuthError("unauthorized", 401);
  return parseUser({ user_id: account.id, user_email: account.email, display_name: profile.display_name, name_set: profile.name_set });
}

// Validates and stores the account display name.
export async function setDisplayName(userId: string, value: string): Promise<AccountUser> {
  const displayName = value.trim().replace(/\s{2,}/g, " ");
  if (displayName.length < 2 || displayName.length > 32 || /[\x00-\x1F\x7F]/.test(displayName)) {
    throw new AccountAuthError("invalid_name", 400);
  }
  const { error } = await createSupabaseAdminClient().from("profiles")
    .update({ display_name: displayName, name_set: true }).eq("id", userId);
  if (error) throw new AccountAuthError("auth_unavailable", 502);
  return getAccountUser(userId);
}

function hashCode(email: string, code: string): string {
  return createHmac("sha256", getAuthSecret()).update(`otp:${email}:${code}`).digest("hex");
}

function parseUser(row: Record<string, unknown>): AccountUser {
  if (typeof row.user_id !== "string" || typeof row.user_email !== "string" ||
    typeof row.display_name !== "string" || typeof row.name_set !== "boolean") {
    throw new AccountAuthError("auth_unavailable", 502);
  }
  return { userId: row.user_id, email: row.user_email, displayName: row.display_name, nameSet: row.name_set };
}
