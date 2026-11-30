"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { MediaThumb } from "@/components/media-thumb";

export type PreviewItem = { url: string; type: "image" | "video"; preview: string[]; poster: string | null };

/** Miniatura do post na Agenda: clicar abre a mídia para ver (ou assistir) antes de sair. */
export function PostPreview({
  media,
  caption,
  kind,
  pending,
  permalink,
}: {
  media: PreviewItem[];
  caption: string | null;
  kind: string;
  /** Ainda vai sair? Depois de publicado ou cancelado a mídia é apagada do nosso armazenamento. */
  pending: boolean;
  permalink: string | null;
}) {
  const [open, setOpen] = useState(false);
  const first = media[0];
  const thumb = first?.poster ?? (pending ? first?.url || (first?.preview.length === 1 ? first.preview[0] : null) : null);
  const playable = pending && media.some((m) => m.url || m.preview.length > 0);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group relative block flex-none rounded-lg"
        aria-label={first?.type === "video" ? "Assistir o vídeo" : "Ver a mídia"}
      >
        <MediaThumb src={thumb} type={null} className="size-12" />
        {first?.type === "video" && pending && (
          <span className="absolute inset-0 grid place-items-center rounded-lg bg-black/35 text-fg group-hover:bg-black/55">
            <Icon name="play" className="size-4" />
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
          <div className="card flex max-h-[92dvh] w-full max-w-[420px] flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <p className="text-[13.5px] font-medium">Prévia · {kind}</p>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)} aria-label="Fechar">
                <Icon name="x" />
              </button>
            </div>
            <div className="grid gap-3 overflow-y-auto p-4">
              {playable ? (
                media.map((m, i) => <Item key={i} item={m} />)
              ) : (
                <div className="grid gap-3 py-4 text-center">
                  {first?.poster && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={first.poster} alt="" className="mx-auto max-h-[46dvh] rounded-lg" />
                  )}
                  <p className="text-[13.5px] text-fg-3">
                    {pending
                      ? "O vídeo já está guardado na Meta, pronto para sair na hora marcada. Ele não fica no Aut Space."
                      : "A mídia foi apagada do Aut Space depois que o post foi resolvido, para não ocupar espaço."}
                  </p>
                  {permalink && (
                    <a href={permalink} target="_blank" rel="noreferrer" className="btn mx-auto">
                      Ver no Instagram
                      <Icon name="external" />
                    </a>
                  )}
                </div>
              )}
              {caption && <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-fg-2">{caption}</p>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Item({ item }: { item: PreviewItem }) {
  if (item.type === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={item.url} alt="" className="w-full rounded-lg" />;
  }
  if (item.url) return <Player src={item.url} poster={item.poster} />;
  if (item.preview.length === 1) return <Player src={item.preview[0]} poster={item.poster} />;
  return <JoinedPlayer parts={item.preview} poster={item.poster} />;
}

function Player({ src, poster }: { src: string; poster: string | null }) {
  return <video src={src} poster={poster ?? undefined} controls autoPlay playsInline className="max-h-[62dvh] w-full rounded-lg bg-black" />;
}

/** Vídeo grande guardado em partes: baixa as partes, junta e toca. */
function JoinedPlayer({ parts, poster }: { parts: string[]; poster: string | null }) {
  const [src, setSrc] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    (async () => {
      try {
        const blobs: Blob[] = [];
        for (const part of parts) {
          const res = await fetch(part);
          if (!res.ok) throw new Error("parte indisponível");
          blobs.push(await res.blob());
          if (!alive) return;
          setLoaded(blobs.length);
        }
        objectUrl = URL.createObjectURL(new Blob(blobs, { type: "video/mp4" }));
        if (alive) setSrc(objectUrl);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [parts]);

  if (failed) return <p className="py-8 text-center text-[13.5px] text-err">Não deu para carregar a prévia.</p>;
  if (!src) {
    return (
      <div className="grid place-items-center gap-2 py-10 text-center text-[13px] text-fg-3">
        <Icon name="refresh" className="size-5 animate-spin" />
        Carregando o vídeo… {Math.round((loaded / parts.length) * 100)}%
      </div>
    );
  }
  return <Player src={src} poster={poster} />;
}
