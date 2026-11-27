"use client";

import { useEffect, useRef, useState } from "react";
import { messages } from "@/lib/i18n/messages";
import type { useBeaconGallery } from "@/hooks/useBeaconGallery";
import type { KeyboardEvent } from "react";

const copy = messages.en.viewer;

// Shows signed photos in a lazy grid and a swipeable lightbox.
export function BeaconGallery({
  gallery,
  enabled,
  selectedId,
  onSelectMedia,
  onShowMediaOnMap
}: Readonly<{
  gallery: ReturnType<typeof useBeaconGallery>;
  enabled: boolean;
  selectedId: string | null;
  onSelectMedia: (id: string) => void;
  onShowMediaOnMap: (id: string) => void;
}>) {
  const [retriedImages, setRetriedImages] = useState<Set<string>>(() => new Set());
  const touchStartX = useRef<number | null>(null);
  const selected = gallery.media.find((item) => item.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId && !gallery.media.some((item) => item.id === selectedId)) onSelectMedia("");
  }, [gallery.media, onSelectMedia, selectedId]);

  if (!enabled) return null;
  const selectedIndex = selected ? gallery.media.findIndex((item) => item.id === selected.id) : -1;

  function recoverSignedImage(mediaId: string) {
    if (retriedImages.has(mediaId)) return;
    setRetriedImages((current) => new Set(current).add(mediaId));
    void gallery.refresh();
  }

  function moveSelection(direction: number) {
    if (selectedIndex < 0 || gallery.media.length < 2) return;
    const nextIndex = (selectedIndex + direction + gallery.media.length) % gallery.media.length;
    onSelectMedia(gallery.media[nextIndex].id);
  }

  function handleLightboxKey(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") onSelectMedia("");
    if (event.key === "ArrowLeft") moveSelection(-1);
    if (event.key === "ArrowRight") moveSelection(1);
  }

  return <section className="beacon-gallery" aria-labelledby="beacon-gallery-title">
    <div className="beacon-gallery-heading">
      <h2 id="beacon-gallery-title">{copy.galleryTitle}</h2>
      {gallery.error && <button type="button" onClick={() => void gallery.refresh()}>{copy.galleryRefresh}</button>}
    </div>
    {gallery.hasNewMedia && <p className="beacon-gallery-toast" role="status">
      {copy.galleryNewPhoto}
      <button type="button" onClick={gallery.dismissNewMedia}>{copy.galleryDismiss}</button>
    </p>}
    {gallery.loading && <ul className="beacon-gallery-grid" aria-label={copy.galleryLoading}>
      {Array.from({ length: 3 }, (_, index) => <li key={`gallery-skeleton-${index}`} className="beacon-gallery-skeleton beacon-skeleton" aria-hidden="true" />)}
    </ul>}
    {gallery.error && <p role="status">{copy.galleryUnavailable}</p>}
    {!gallery.loading && gallery.media.length === 0 && !gallery.error && <p>{copy.galleryEmpty}</p>}
    <ul className="beacon-gallery-grid">
      {gallery.media.map((media) => <li key={media.id}>
        <button className="beacon-gallery-card" type="button" onClick={() => onSelectMedia(media.id)} aria-label={copy.galleryOpenPhoto}>
          <img src={media.url} alt={media.caption || copy.galleryOpenPhoto} loading="lazy" decoding="async"
            onError={() => recoverSignedImage(media.id)} />
          {media.caption && <span>{media.caption}</span>}
          <time dateTime={media.taken_at ?? media.created_at}>{formatPhotoDate(media.taken_at ?? media.created_at)}</time>
        </button>
        {media.lat !== null && media.lng !== null && <button className="beacon-gallery-map-link" type="button"
          onClick={() => onShowMediaOnMap(media.id)}>{copy.galleryShowOnMap}</button>}
      </li>)}
    </ul>
    {selected && <dialog open className="beacon-lightbox" aria-modal="true" aria-label={copy.galleryOpenPhoto}
      onKeyDown={handleLightboxKey}
      onTouchStart={(event) => { touchStartX.current = event.touches[0]?.clientX ?? null; }}
      onTouchEnd={(event) => {
        const endX = event.changedTouches[0]?.clientX;
        if (touchStartX.current !== null && endX !== undefined && Math.abs(endX - touchStartX.current) > SWIPE_THRESHOLD) {
          moveSelection(endX < touchStartX.current ? 1 : -1);
        }
        touchStartX.current = null;
      }}
      onClick={(event) => { if (event.target === event.currentTarget) onSelectMedia(""); }}>
      <div className="beacon-lightbox-content">
        <button type="button" className="beacon-lightbox-close" onClick={() => onSelectMedia("")}>{copy.galleryClose}</button>
        {gallery.media.length > 1 && <div className="beacon-lightbox-nav">
          <button type="button" onClick={() => moveSelection(-1)}>{copy.galleryPrevious}</button>
          <button type="button" onClick={() => moveSelection(1)}>{copy.galleryNext}</button>
        </div>}
        <img src={selected.url} alt={selected.caption || copy.galleryOpenPhoto} onError={() => recoverSignedImage(selected.id)} />
        {selected.caption && <p>{selected.caption}</p>}
        <time dateTime={selected.taken_at ?? selected.created_at}>
          {copy.galleryTakenAt.replace("{date}", formatPhotoDate(selected.taken_at ?? selected.created_at))}
        </time>
      </div>
    </dialog>}
  </section>;
}

function formatPhotoDate(value: string): string {
  return new Intl.DateTimeFormat(messages.en.locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

const SWIPE_THRESHOLD = 40;
