import type { Metadata } from "next";
import { BeaconAccountPanel } from "@/components/account/BeaconAccountPanel";
import { messages } from "@/lib/i18n/messages";

export const metadata: Metadata = {
  title: messages.en.account.manageTitle,
  robots: { index: false, follow: false }
};

// Provides the account deletion URL required by account distribution listings.
export default function DeleteAccountPage() {
  return <main className="beacon-account-page"><BeaconAccountPanel purpose="manage" /></main>;
}
