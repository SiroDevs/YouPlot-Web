import "server-only";

const MIN_SECRET_LENGTH = 32;

// Reads a required server environment value.
export function requireAuthEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

// Returns the JWT secret shared with Supabase's database authorization layer.
export function getAuthSecret(): string {
  const secret = requireAuthEnv("AUTH_JWT_SECRET");
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`AUTH_JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return secret;
}

// Returns the name shown in sign-in emails.
export function getAuthAppName(): string {
  return process.env.AUTH_APP_NAME?.trim() || "YouPlot";
}
