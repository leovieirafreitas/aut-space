"use client";

import { useEffect, useState, useTransition } from "react";
import { Icon } from "@/components/icons";
import { MediaThumb } from "@/components/media-thumb";
import type { InstagramMedia } from "@/lib/instagram";
import { loadMoreMediaAction } from "./actions";

const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "2-digit" });

/** Janela com todos os posts da conta, 24 por vez, para escolher o post do fluxo. */
export function MediaPicker({
  accountId,
  selectedId,
  onPick,
  onClose,
}: {
  accountId: string;
  selectedId: string;
  onPick: (media: InstagramMedia) => void;
  onClose: () => void;
}) {
  const [items, setItems] = useState<InstagramMedia[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pending, startTransition] = useTransition();

  const load = (after?: string) =>
    startTransition(async () => {
      const page = await loadMoreMediaAction(accountId, after);
      if (page.error) setError(page.error);
      setItems((prev) => [...prev, ...page.media.filter((m) => !prev.some((p) => p.id === m.id))]);
      setNext(page.next);
      setLoaded(true);
    });

  useEffect(() => {
    load();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center p-4" role="dialog" aria-modal="true" aria-label="Escolher post">
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/70" />
      <div className="card relative flex max-h-[86dvh] w-full max-w-[880px] flex-col shadow-2xl shadow-black">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div>
            <h2 className="section-title">Escolha o post ou Reel</h2>
            <p className="text-[12.5px] text-fg-3">{items.length} carregado(s){next ? " · tem mais" : ""}</p>
          </div>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm" aria-label="Fechar">
            <Icon name="x" />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          {error && <p className="mb-4 rounded-lg border border-err/30 bg-err/5 px-3 py-2 text-[13px]">{error}</p>}
          {!loaded && pending ? (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {Array.from({ length: 12 }, (_, i) => (
                <li key={i} className="aspect-square animate-pulse rounded-lg bg-panel-2" />
              ))}
            </ul>
          ) : (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {items.map((m) => {
                const active = m.id === selectedId;
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => onPick(m)}
                      title={m.caption ?? undefined}
                      className={`relative block w-full rounded-xl p-0.5 text-left transition ${active ? "bg-fg" : "hover:bg-line-2"}`}
                    >
                      <MediaThumb src={m.thumbnailUrl ?? m.mediaUrl} type={m.mediaType} className="aspect-square w-full" />
                      {active && (
                        <span className="absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-full bg-fg text-black">
                          <Icon name="check" className="size-3" strokeWidth={2.4} />
                        </span>
                      )}
                    </button>
                    <p className="mt-1 truncate px-0.5 text-[11.5px] text-fg-3">
                      {m.timestamp ? dateFormat.format(new Date(m.timestamp)).replace(/\./g, "") : ""}
                      {m.commentsCount != null ? ` · ${m.commentsCount} coment.` : ""}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
          {next && (
            <div className="mt-5 flex justify-center">
              <button type="button" onClick={() => load(next)} disabled={pending} className="btn">
                {pending ? "Carregando…" : "Carregar mais"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
