// Removes a validated media ID from a gallery without mutating its current list.
export function removeDeletedBeaconMedia<T extends Readonly<{ id: string }>>(
  media: readonly T[],
  payload: unknown,
): readonly T[] {
  if (!isRecord(payload) || typeof payload.id !== "string" || !uuidPattern.test(payload.id)) return media;
  return media.filter((item) => item.id !== payload.id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
