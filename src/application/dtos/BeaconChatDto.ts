import type { BeaconChatMessage } from "@/domain/models/entities/Beacon";

export type BeaconChatEvent =
  | { kind: "message"; message: BeaconChatMessage }
  | { kind: "deleted"; id: string };

// Parses one safe message returned by chat history or the Edge Function.
export function parseBeaconChatMessage(value: unknown): BeaconChatMessage | null {
  if (!isRecord(value) || typeof value.id !== "string" || !uuidPattern.test(value.id)) return null;
  if (!(value.sender_kind === "owner" || value.sender_kind === "viewer") ||
    typeof value.sender_name !== "string" || value.sender_name.length > 32 ||
    typeof value.body !== "string" || value.body.length > 500 ||
    typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at))) return null;
  return {
    id: value.id,
    ...(typeof value.client_message_id === "string" && uuidPattern.test(value.client_message_id)
      ? { client_message_id: value.client_message_id } : {}),
    sender_kind: value.sender_kind,
    sender_name: value.sender_name,
    body: value.body,
    created_at: value.created_at
  };
}

// Parses a bounded, ordered message history response.
export function parseBeaconChatMessages(value: unknown): BeaconChatMessage[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const messages = value.map(parseBeaconChatMessage);
  return messages.some((message) => message === null) ? null : messages as BeaconChatMessage[];
}

// Validates a private Realtime chat message or deletion event.
export function parseRealtimeBeaconChatEvent(value: unknown): BeaconChatEvent | null {
  if (!isRecord(value)) return null;
  if (value.deleted === true && typeof value.id === "string" && uuidPattern.test(value.id)) {
    return { kind: "deleted", id: value.id };
  }
  const message = parseBeaconChatMessage(value);
  return message ? { kind: "message", message } : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
