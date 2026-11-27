import type { SupabaseClient } from "@supabase/supabase-js";
import type { BeaconChatMessage } from "@/domain/models/entities/Beacon";
import { parseBeaconChatMessage, parseBeaconChatMessages } from "@/application/dtos/BeaconChatDto";

export class BeaconChatError extends Error {
  constructor(readonly code: string, readonly status: number | null) {
    super(code);
  }
}

// Reads, sends, and reports text messages using the private viewer capability.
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

  // Sends one idempotent message through the token-aware Edge Function.
  async sendMessage(input: {
    slug: string; clientMessageId: string; senderName: string; body: string;
  }): Promise<BeaconChatMessage> {
    const { data, error } = await this.client.functions.invoke("beacon-chat", {
      body: {
        slug: input.slug,
        client_message_id: input.clientMessageId,
        sender_name: input.senderName,
        body: input.body
      }
    });
    if (error) throw await parseFunctionError(error);
    const message = parseBeaconChatMessage(data?.message);
    if (!message) throw new BeaconChatError("chat_unavailable", null);
    return message;
  }

  // Reports a message without exposing the report table to viewers.
  async reportMessage(slug: string, messageId: string): Promise<void> {
    const { error } = await this.client.functions.invoke("beacon-chat-report", {
      body: { slug, message_id: messageId, reason: "unsafe" }
    });
    if (error) throw await parseFunctionError(error);
  }
}

// Extracts a stable API error code from a Supabase function response.
async function parseFunctionError(error: unknown): Promise<BeaconChatError> {
  if (!isRecord(error) || !(error.context instanceof Response)) {
    return new BeaconChatError("chat_unavailable", null);
  }
  const response = error.context;
  const body = await response.clone().json().catch(() => null);
  const code = isRecord(body) && typeof body.error === "string" ? body.error : "chat_unavailable";
  return new BeaconChatError(code, response.status);
}

// Checks untrusted response values before reading named fields.
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
