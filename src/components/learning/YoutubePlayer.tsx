import type { RefObject } from "react";

/** Generic public YouTube embed (no lesson-specific chrome). videoId must already be canonicalized/validated server-side (see @/server/media/youtube). */
export function YoutubePlayer({
  videoId,
  title,
  className,
  enableJsApi = false,
  iframeRef,
  onLoad,
}: {
  videoId: string;
  title: string;
  className?: string;
  enableJsApi?: boolean;
  iframeRef?: RefObject<HTMLIFrameElement | null>;
  onLoad?: () => void;
}) {
  const src = enableJsApi
    ? `https://www.youtube-nocookie.com/embed/${videoId}?enablejsapi=1&controls=0&playsinline=1&disablekb=1`
    : `https://www.youtube-nocookie.com/embed/${videoId}`;

  return (
    <iframe
      ref={iframeRef}
      className={className ?? "course-video"}
      src={src}
      title={title}
      loading="lazy"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
      onLoad={onLoad}
    />
  );
}
