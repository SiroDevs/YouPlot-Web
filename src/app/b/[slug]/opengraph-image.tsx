import { ImageResponse } from "next/og";
import { messages } from "@/lib/i18n/messages";

export const alt = messages.en.viewer.openGraphAlt;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Creates a location-free route illustration for social link previews.
export default function OpenGraphImage() {
  return new ImageResponse(
    <svg width="1200" height="630" viewBox="0 0 1200 630" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="1200" height="630" fill="#F7F8F6" />
      <rect x="36" y="36" width="1128" height="558" rx="3" fill="#FFFFFF" stroke="#DCE3DE" strokeWidth="2" />
      <path d="M90 430L250 350L390 380L510 270L650 300L790 180L940 225L1100 120" stroke="#6B8175" strokeWidth="10" strokeDasharray="22 20" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M90 430L230 405L360 390L500 330L630 345L760 275L870 282" stroke="#167647" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="90" cy="430" r="20" fill="#FFFFFF" stroke="#315B47" strokeWidth="8" />
      <circle cx="510" cy="270" r="20" fill="#FFFFFF" stroke="#315B47" strokeWidth="8" />
      <circle cx="790" cy="180" r="20" fill="#FFFFFF" stroke="#315B47" strokeWidth="8" />
      <path d="M870 252L888 286L870 320L852 286L870 252Z" fill="#167647" />
    </svg>,
    size
  );
}
