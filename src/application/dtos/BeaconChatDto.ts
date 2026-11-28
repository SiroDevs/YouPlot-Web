import type { BeaconChatMessage } from "@/domain/models/entities/Beacon";

export type BeaconChatEvent =
  | { kind: "message"; message: BeaconChatMessage }
  | { kind: "deleted"; id: string };

// Parses one safe message and maps the backend member role to the viewer label.
export function parseBeaconChatMessage(value: unknown): BeaconChatMessage | null {
  if (!isRecord(value) || typeof value.id !== "string" || !uuidPattern.test(value.id)) return null;
  const senderKind = value.sender_kind === "member" ? "viewer" : value.sender_kind;
  if (!(senderKind === "owner" || senderKind === "viewer") ||
    typeof value.sender_name !== "string" || value.sender_name.length > 32 ||
    typeof value.body !== "string" || value.body.length > 500 ||
    typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at))) return null;
  return {
    id: value.id,
    sender_kind: senderKind,
    sender_name: value.sender_name,
    body: value.body,
    created_at: value.created_at
  };
}

// Parses a bounded, ordered message history response.
export function parseBeaconChatMessages(value: unknown): BeaconChatMessage[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const parsed = value.map(parseBeaconChatMessage);
  return parsed.some((message) => message === null) ? null : parsed as BeaconChatMessage[];
}

// Validates the private Realtime chat message payload.
export function parseRealtimeBeaconChatMessage(value: unknown): BeaconChatMessage | null {
  return parseBeaconChatMessage(value);
}

// Validates a private Realtime deletion event.
export function parseRealtimeBeaconChatDeletion(value: unknown): string | null {
  return isRecord(value) && typeof value.id === "string" && uuidPattern.test(value.id) ? value.id : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
