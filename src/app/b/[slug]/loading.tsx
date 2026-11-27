import { messages } from "@/lib/i18n/messages";

// Shows a pulse skeleton while the server loads a beacon snapshot.
export default function BeaconLoading() {
  const copy = messages.en.viewer;
  return (
    <main className="viewer-main" aria-label={copy.loading} aria-busy="true">
      <header className="beacon-header">
        <div className="beacon-skeleton beacon-skeleton-brand" />
        <div className="beacon-skeleton beacon-skeleton-title" />
        <div className="beacon-skeleton beacon-skeleton-line" />
      </header>
      <section className="beacon-stats" aria-hidden="true">
        <div className="beacon-skeleton beacon-skeleton-stat" />
        <div className="beacon-skeleton beacon-skeleton-stat" />
        <div className="beacon-skeleton beacon-skeleton-stat" />
      </section>
      <div className="beacon-skeleton beacon-skeleton-map" aria-hidden="true" />
      <div className="beacon-skeleton beacon-skeleton-line" aria-hidden="true" />
    </main>
  );
}
