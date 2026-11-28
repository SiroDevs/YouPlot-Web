export type ChatDeliveryResult<T> =
  | { state: "sent"; attempts: number; value: T }
  | { state: "queued"; attempts: number }
  | { state: "failed"; attempts: number; error: unknown };

// Retries transient chat failures without exceeding the shared attempt limit.
export async function deliverChatMessage<T>(
  send: () => Promise<T>,
  attemptsMade: number,
  isOnline: () => boolean,
  canRetry: (error: unknown) => boolean,
): Promise<ChatDeliveryResult<T>> {
  let attempts = attemptsMade;
  while (attempts < MAX_CHAT_SEND_ATTEMPTS) {
    if (!isOnline()) return { state: "queued", attempts };
    attempts += 1;
    try {
      return { state: "sent", attempts, value: await send() };
    } catch (error) {
      if (attempts === MAX_CHAT_SEND_ATTEMPTS || !canRetry(error)) {
        return { state: "failed", attempts, error };
      }
      await delay(RETRY_DELAY_MILLIS * attempts);
    }
  }
  return { state: "failed", attempts, error: new Error("Chat retry limit reached.") };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const MAX_CHAT_SEND_ATTEMPTS = 3;
const RETRY_DELAY_MILLIS = 500;
