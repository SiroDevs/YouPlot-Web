import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { getAuthAppName, requireAuthEnv } from "@/auth/server/config";

let transporter: Transporter | null = null;

// Builds the Gmail SMTP transport once for the server process.
function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: "gmail",
      connectionTimeout: 10_000,
      socketTimeout: 15_000,
      auth: {
        user: requireAuthEnv("GMAIL_USER"),
        pass: requireAuthEnv("GMAIL_APP_PASSWORD").replace(/\s+/g, ""),
      },
    });
  }
  return transporter;
}

// Sends a single-use sign-in code through the configured Gmail account.
export async function sendSignInCode(email: string, code: string): Promise<void> {
  const appName = getAuthAppName();
  const expiresInMinutes = 10;
  await getTransporter().sendMail({
    from: `"${appName}" <${requireAuthEnv("GMAIL_USER")}>`,
    to: email,
    subject: `${appName} sign-in code`,
    text: `Your ${appName} sign-in code is ${code}. It expires in ${expiresInMinutes} minutes.`,
    html: `<p>Your <strong>${appName}</strong> sign-in code is:</p><p style="font-size:24px;letter-spacing:4px"><strong>${code}</strong></p><p>It expires in ${expiresInMinutes} minutes.</p>`,
  });
}
