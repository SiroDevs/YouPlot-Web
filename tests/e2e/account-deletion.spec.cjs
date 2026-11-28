const { expect, test } = require("@playwright/test");
const { seedSignedInAccount } = require("./beacon-chat-fixtures.cjs");

// Confirms account deletion clears tab-owned state and the offline point queue.
test("deleting an account clears browser beacon state", async ({ page }) => {
  await seedSignedInAccount(page);
  await page.route("**/rest/v1/profiles?**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify([{ display_name: "Fixture Account", name_set: true }])
  }));
  await page.route("**/functions/v1/account-delete", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers().authorization).toBe("Bearer fixture-access-token");
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ deleted: true }) });
  });

  await page.goto("/account/delete");
  await expect(page.getByRole("button", { name: "Delete account and data" })).toBeVisible();
  await page.evaluate(() => new Promise((resolve, reject) => {
    window.sessionStorage.setItem("youplot-live-beacon-owner", JSON.stringify({ slug: "fixture-slug" }));
    const request = indexedDB.open("youplot-web-beacon", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("points", { keyPath: "id" });
      store.createIndex("slug", "slug");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction("points", "readwrite");
      transaction.objectStore("points").put({ id: "fixture-slug:1", slug: "fixture-slug", point: { seq: 1 } });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    };
  }));
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete account and data" }).click();

  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete account and data" })).toHaveCount(0);
  const remainingState = await page.evaluate(async () => {
    const owner = window.sessionStorage.getItem("youplot-live-beacon-owner");
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("youplot-web-beacon");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const count = await new Promise((resolve, reject) => {
      const transaction = database.transaction("points", "readonly");
      const request = transaction.objectStore("points").count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return { owner, queuedPoints: count };
  });
  expect(remainingState).toEqual({ owner: null, queuedPoints: 0 });
});
