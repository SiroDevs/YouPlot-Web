import type { Metadata } from "next";
import { BeaconBroadcaster } from "@/components/beacon/BeaconBroadcaster";
import { BeaconSupportContact } from "@/components/beacon/BeaconSupportContact";
import { messages } from "@/lib/i18n/messages";

export const metadata: Metadata = {
  title: messages.en.broadcaster.metadataTitle,
  robots: { index: false, follow: false },
  referrer: "no-referrer"
};

export default function GoPage() {
  return <>
    <BeaconBroadcaster />
    <BeaconSupportContact />
  </>;
}
