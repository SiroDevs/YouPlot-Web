import type { Metadata } from "next";
import { BeaconBroadcaster } from "@/components/beacon/BeaconBroadcaster";
import { BeaconSupportContact } from "@/components/beacon/BeaconSupportContact";

export const metadata: Metadata = {
  title: "Broadcast from this browser | YouPlot Live",
  robots: { index: false, follow: false },
  referrer: "no-referrer"
};

export default function GoPage() {
  return <>
    <BeaconBroadcaster />
    <BeaconSupportContact />
  </>;
}
