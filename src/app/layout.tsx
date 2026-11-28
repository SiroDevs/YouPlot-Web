import type { Metadata } from "next";
import "./globals.css";
import "maplibre-gl/dist/maplibre-gl.css";
import { messages } from "@/lib/i18n/messages";
import { BeaconAccountProvider } from "@/hooks/useBeaconAccount";

// Resolves social preview images against the configured public web origin.
function getMetadataBase(): URL {
  try {
    return new URL(process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000");
  } catch {
    return new URL("http://localhost:3000");
  }
}

export const metadata: Metadata = {
  metadataBase: getMetadataBase(),
  title: messages.en.metadata.title,
  description: messages.en.metadata.description
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><BeaconAccountProvider>{children}</BeaconAccountProvider></body>
    </html>
  );
}
