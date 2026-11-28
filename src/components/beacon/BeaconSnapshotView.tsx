import type { BeaconMedia, BeaconPoint, BeaconSnapshot } from "@/domain/models/entities/Beacon";
import { BeaconMap } from "@/components/beacon/map/BeaconMap";
import { messages } from "@/lib/i18n/messages";

const copy = messages.en.viewer;

// Formats a snapshot timestamp for the English viewer interface.
function formatDate(value: string): string {
  return new Intl.DateTimeFormat(messages.en.locale, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

// Formats elapsed time as hours and minutes.
function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0
    ? `${hours} ${copy.hoursShort} ${minutes} ${copy.minutesShort}`
    : `${minutes} ${copy.minutesShort}`;
}

// Renders one accessible location row from the server snapshot.
function LocationRow({ point }: Readonly<{ point: BeaconPoint }>) {
  return (
    <li className="beacon-point-row">
      <time dateTime={point.recorded_at}>{formatDate(point.recorded_at)}</time>
      <span>{point.lat.toFixed(5)}, {point.lng.toFixed(5)}</span>
    </li>
  );
}

// Renders the first useful beacon snapshot before client updates are connected.
export function BeaconSnapshotView({
  snapshot, serverClockOffsetMs = 0, media = [], onSelectMedia, focusedMediaId
}: Readonly<{
  snapshot: BeaconSnapshot;
  serverClockOffsetMs?: number;
  media?: BeaconMedia[];
  onSelectMedia?: (id: string) => void;
  focusedMediaId?: string | null;
}>) {
  const { beacon, points } = snapshot;
  const latestPoint = points.at(-1);
  const title = beacon.title?.trim() || copy.liveTitle;

  return (
    <main className="viewer-main">
      <header className="beacon-header">
        <p className="beacon-brand">{copy.brand}</p>
        <div className="beacon-heading-row">
          <div>
            <h1>{title}</h1>
            <p>{beacon.alias}</p>
            <p className="beacon-started">{copy.started}: {formatDate(beacon.started_at)}</p>
          </div>
          <span className={`beacon-status beacon-status-${beacon.status}`}>
            {copy.status[beacon.status]}
          </span>
        </div>
      </header>

      {latestPoint?.battery !== null && latestPoint?.battery !== undefined && latestPoint.battery < 15 &&
        <p className="beacon-low-battery" role="status">
          {copy.lowBattery.replace("{percent}", String(latestPoint.battery))}
        </p>}

      {beacon.stats?.plan_day !== undefined && beacon.stats.plan_days !== undefined &&
        <p className="beacon-plan-day">{copy.planDay
          .replace("{day}", String(beacon.stats.plan_day))
          .replace("{days}", String(beacon.stats.plan_days))}</p>}

      <dl className="beacon-stats" aria-label={copy.liveTitle}>
        <div><dt>{copy.distance}</dt><dd>{beacon.stats?.dist_km === undefined
          ? copy.unknown : new Intl.NumberFormat(messages.en.locale, {
            style: "unit", unit: "kilometer", unitDisplay: "short"
          }).format(beacon.stats.dist_km)}</dd></div>
        <div><dt>{copy.elapsed}</dt><dd>{beacon.stats?.elapsed_s === undefined
          ? copy.unknown : formatDuration(beacon.stats.elapsed_s)}</dd></div>
        <div><dt>{copy.eta}</dt><dd>{beacon.stats?.eta_ms === undefined
          ? copy.unknown : formatDate(new Date(beacon.stats.eta_ms).toISOString())}</dd></div>
      </dl>

      {beacon.stats?.next_wp && <p className="beacon-waypoint">
        {copy.nextWaypoint}: {beacon.stats.next_wp}
      </p>}

      {beacon.status === "paused" && <p className="beacon-state-time">
        {copy.pausedSince}: {formatDate(beacon.paused_at ?? beacon.started_at)}
      </p>}
      {beacon.status === "ended" && beacon.ended_at && <p className="beacon-state-time">
        {copy.endedAt}: {formatDate(beacon.ended_at)}
      </p>}

      <BeaconMap snapshot={snapshot} points={points} media={media} onSelectMedia={onSelectMedia}
        focusedMediaId={focusedMediaId}
        serverClockOffsetMs={serverClockOffsetMs} />

      <section className="beacon-location" aria-labelledby="latest-location-title">
        <h2 id="latest-location-title">{copy.latestPoint}</h2>
        {latestPoint ? <ul className="beacon-latest-list"><LocationRow point={latestPoint} /></ul>
          : <p>{copy.unknown}</p>}
      </section>

      <section className="beacon-history" aria-labelledby="recent-locations-title">
        <h2 id="recent-locations-title">{copy.recentPoints}</h2>
        <ol>{points.slice(-5).reverse().map((point) =>
          <LocationRow key={point.seq} point={point} />)}</ol>
      </section>
    </main>
  );
}
