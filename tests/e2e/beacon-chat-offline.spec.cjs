const { expect, test } = require("@playwright/test");
const { seedSignedInAccount, slugFor } = require("./beacon-chat-fixtures.cjs");

// Queues offline chat and retries online sends with one idempotency key.
test("queues and retries a chat message after reconnecting", async ({ page, context }) => {
  await seedSignedInAccount(page);
  await page.route("**/rest/v1/rpc/get_chat", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: "[]"
  }));
  await page.route("**/rest/v1/profiles?**", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify([{ display_name: "Fixture Account", name_set: true }])
  }));
  let attempts = 0;
  const clientMessageIds = [];
  await page.route("**/rest/v1/rpc/post_chat_message", async (route) => {
    attempts += 1;
    clientMessageIds.push(route.request().postDataJSON().p_client_message_id);
    if (attempts < 3) {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "temporary" }) });
      return;
    }
    const request = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      id: "150a5e19-2932-477d-980e-c48d6a613f06", created_at: new Date().toISOString(),
      sender_kind: "member", sender_name: "Fixture Account", body: request.p_body, is_mine: true
    }) });
  });

  await page.goto(`/b/${slugFor("c")}`);
  await page.getByRole("button", { name: "Open chat" }).click();
  await page.getByLabel("Message").fill("Back online");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".beacon-chat-queued")).toHaveText("Queued. This message will send when you’re back online.");
  expect(attempts).toBe(0);

  await context.setOffline(false);
  await expect.poll(() => attempts, { timeout: 6_000 }).toBe(3);
  await expect(page.locator(".beacon-chat-message p").filter({ hasText: "Back online" })).toHaveCount(1);
  expect(new Set(clientMessageIds).size).toBe(1);
});
