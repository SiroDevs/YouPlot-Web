// Creates a test capability slug for each beacon lifecycle state.
function slugFor(prefix) {
  return `${prefix}${"a".repeat(21)}`;
}

// Seeds an authenticated Revision 2 account session in the browser cookie.
async function seedSignedInAccount(page) {
  await page.addInitScript(() => {
    const session = {
      access_token: "fixture-access-token", token_type: "bearer", expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "fixture-refresh-token",
      user: { id: "f31904e7-794b-4815-9519-4da667f8d800", aud: "authenticated", role: "authenticated", is_anonymous: false }
    };
    const encoded = btoa(JSON.stringify(session)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
    document.cookie = `sb-127-auth-token=base64-${encoded}; path=/; SameSite=Lax`;
  });
}

module.exports = { seedSignedInAccount, slugFor };
