import type { Metadata } from "next";
import { cache } from "react";
import { BeaconViewerService } from "@/application/services/BeaconViewerService";
import { BeaconLiveView } from "@/components/beacon/BeaconLiveView";
import { BeaconSupportContact } from "@/components/beacon/BeaconSupportContact";
import { BeaconRepo } from "@/infrastructure/repos/BeaconRepo";
import { messages } from "@/lib/i18n/messages";

type BeaconPageProps = {
  params: Promise<{ slug: string }>;
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Reuses the RPC response between metadata generation and page rendering.
const loadSnapshot = cache(async (slug: string) =>
  new BeaconViewerService(new BeaconRepo()).getSnapshot(slug));

// Builds non-cacheable metadata without exposing a live coordinate.
export async function generateMetadata({ params }: BeaconPageProps): Promise<Metadata> {
  const { slug } = await params;
  const snapshot = await loadSnapshot(slug);
  const copy = messages.en.viewer;
  const title = snapshot?.beacon.title?.trim() || copy.liveTitle;
  const description = snapshot ? messages.en.metadata.description : copy.expiredDescription;
  const imageUrl = `/b/${slug}/opengraph-image`;
  return {
    title: `${title} · ${copy.brand}`,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      title: `${title} · ${copy.brand}`,
      description,
      type: "website",
      images: [{ url: imageUrl, width: 1200, height: 630, alt: copy.openGraphAlt }]
    },
    twitter: { card: "summary_large_image", images: [imageUrl] }
  };
}

// Server-renders the latest public snapshot for capability-link visitors.
export default async function BeaconPage({ params }: BeaconPageProps) {
  const { slug } = await params;
  const snapshot = await loadSnapshot(slug);
  const copy = messages.en.viewer;

  if (!snapshot) {
    return <>
      <main className="viewer-main"><section className="beacon-empty">
        <p className="beacon-brand">{copy.brand}</p>
        <h1>{copy.expiredTitle}</h1>
        <p>{copy.expiredDescription}</p>
      </section></main>
      <BeaconSupportContact />
    </>;
  }

  return <>
    <BeaconLiveView key={snapshot.beacon.slug} snapshot={snapshot} />
    <BeaconSupportContact />
  </>;
}
