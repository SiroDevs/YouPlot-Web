import type { SupabaseClient } from "@supabase/supabase-js";
import type { BeaconChatMessage } from "@/domain/models/entities/Beacon";
import { parseBeaconChatMessage, parseBeaconChatMessages } from "@/application/dtos/BeaconChatDto";
import { createAccountSupabaseBrowserClient } from "@/infrastructure/supabase/browser";

export class BeaconChatError extends Error {
  constructor(readonly code: string, readonly status: number | null) { super(code); }
}

// Reads and writes account-based chat through Revision 2 SQL RPCs.
export class BeaconChatRepo {
  constructor(private readonly client: SupabaseClient) {}

  // Loads the latest or older page of visible chat history.
  async getMessages(slug: string, before: string | null = null): Promise<BeaconChatMessage[]> {
    const { data, error } = await this.client.rpc("get_chat", {
      p_slug: slug, p_before: before, p_limit: 50
    });
    if (error) throw new BeaconChatError("chat_unavailable", null);
    const messages = parseBeaconChatMessages(data ?? []);
    if (!messages) throw new BeaconChatError("chat_unavailable", null);
    return messages.reverse();
  }

  // Posts one message with the signed-in account's profile name.
  async sendMessage(slug: string, body: string, clientMessageId: string): Promise<BeaconChatMessage> {
    const { data, error } = await (await createAccountSupabaseBrowserClient()).rpc("post_chat_message", {
      p_slug: slug, p_body: body, p_client_message_id: clientMessageId
    });
    if (error) throw rpcError(error.message);
    const message = parseBeaconChatMessage(data);
    if (!message) throw new BeaconChatError("chat_unavailable", null);
    return message;
  }

  // Deletes a message through the caller-authenticated SQL RPC.
  async deleteMessage(messageId: string): Promise<void> {
    const { error } = await (await createAccountSupabaseBrowserClient())
      .rpc("delete_chat_message", { p_message_id: messageId });
    if (error) throw rpcError(error.message);
  }

  // Mutes the sender of a message through the owner RPC.
  async muteMessage(messageId: string): Promise<void> {
    const { error } = await (await createAccountSupabaseBrowserClient()).rpc("mute_chat_user", {
      p_message_id: messageId, p_muted: true
    });
    if (error) throw rpcError(error.message);
  }

  // Reports a message through the caller-authenticated SQL RPC.
  async reportMessage(messageId: string): Promise<void> {
    const { error } = await this.client.rpc("report_chat_message", {
      p_message_id: messageId, p_reason: "unsafe"
    });
    if (error) throw rpcError(error.message);
  }
}

// Maps known Postgres RPC error codes to localizable client keys.
function rpcError(message: string): BeaconChatError {
  const code = ["rate_limited", "muted", "chat_closed", "name_required", "account_required",
    "invalid_body", "idempotency_conflict", "not_found", "unauthorized", "forbidden"].includes(message)
    ? message : "chat_unavailable";
  const status = code === "rate_limited" ? 429 : code === "unauthorized" ? 401
    : code === "idempotency_conflict" ? 409 : code === "chat_unavailable" ? null : 403;
  return new BeaconChatError(code, status);
}
