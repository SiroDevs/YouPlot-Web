import { messages } from "@/lib/i18n/messages";

const supportEmail = process.env.NEXT_PUBLIC_ABUSE_CONTACT ?? "sirofits@gmail.com";

// Provides a direct contact for safety and abuse concerns.
export function BeaconSupportContact() {
  const copy = messages.en.viewer.abuseContact;
  return <footer className="beacon-support-contact">
    <a href={`mailto:${supportEmail}?subject=YouPlot%20Live%20safety%20report`}>{copy}</a>
  </footer>;
}
