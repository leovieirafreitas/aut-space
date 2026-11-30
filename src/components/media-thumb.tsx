"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";

const isVideoUrl = (url: string) => /\.mp4(\?|$)/i.test(url);

/**
 * Miniatura de um post do Instagram. A Meta não manda capa dos Reels pela API,
 * então para vídeo mostramos o primeiro quadro do próprio arquivo.
 * As URLs do CDN expiram: se a imagem quebrar, aparece o ícone.
 */
export function MediaThumb({
  src,
  type,
  className = "size-16",
}: {
  src: string | null;
  type: string | null;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const showMedia = src && !broken;

  return (
    <span className={`relative block flex-none overflow-hidden rounded-lg border border-line bg-panel-2 ${className}`}>
      {showMedia && isVideoUrl(src) ? (
        <video
          src={`${src}#t=0.5`}
          muted
          playsInline
          preload="metadata"
          onError={() => setBroken(true)}
          className="pointer-events-none size-full object-cover"
        />
      ) : showMedia ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setBroken(true)}
          className="size-full object-cover"
        />
      ) : (
        <span className="grid size-full place-items-center text-fg-3">
          <Icon name="instagram" className="size-5" />
        </span>
      )}
      {type === "VIDEO" && (
        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 font-mono text-[9px] text-fg">REEL</span>
      )}
      {type === "CAROUSEL_ALBUM" && (
        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 font-mono text-[9px] text-fg">CARROSSEL</span>
      )}
    </span>
  );
}
