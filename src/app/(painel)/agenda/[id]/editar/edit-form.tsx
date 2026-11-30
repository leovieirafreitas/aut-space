"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import { createUploadTargetAction, updatePostAction } from "../../actions";
import { localInputValue, toJpeg } from "../../novo/post-form";

export function EditForm(props: {
  id: string;
  isReel: boolean;
  /** Dá para mudar legenda e capa? (não, quando o vídeo já foi direto para a Meta) */
  canEditContent: boolean;
  caption: string;
  scheduledAt: string;
  coverUrl: string | null;
}) {
  const router = useRouter();
  const coverInput = useRef<HTMLInputElement>(null);
  const [caption, setCaption] = useState(props.caption);
  const [when, setWhen] = useState(() => localInputValue(new Date(props.scheduledAt)));
  const [newCover, setNewCover] = useState<File | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const newCoverPreview = useMemo(() => (newCover ? URL.createObjectURL(newCover) : null), [newCover]);
  const shownCover = newCoverPreview ?? (removeCover ? null : props.coverUrl);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const date = new Date(when);
    if (Number.isNaN(date.getTime())) return setError("Escolha a data e a hora.");
    setBusy(true);
    try {
      let coverUrl: string | null | undefined = undefined;
      if (newCover) {
        const jpeg = await toJpeg(newCover);
        const target = await createUploadTargetAction("image/jpeg", jpeg.size);
        if (!target.ok) throw new Error(target.error);
        const res = await fetch(target.uploadUrl, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: jpeg });
        if (!res.ok) throw new Error("Não deu para enviar a capa.");
        coverUrl = target.publicUrl;
      } else if (removeCover && props.coverUrl) {
        coverUrl = null;
      }
      const changedTime = date.getTime() !== new Date(props.scheduledAt).getTime();
      const saved = await updatePostAction({ id: props.id, caption, scheduledAt: changedTime ? date.toISOString() : null, coverUrl });
      if (!saved.ok) throw new Error(saved.error);
      router.push("/agenda?editado=1");
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Algo deu errado.");
    }
  }

  return (
    <form onSubmit={submit} className="grid max-w-[760px] gap-5">
      {!props.canEditContent && (
        <p className="rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-[13.5px]">
          O vídeo deste post já foi entregue à Meta com a legenda e a capa atuais, então aqui só dá para mudar o horário. Para
          mudar o texto ou a capa, cancele e crie o post de novo.
        </p>
      )}

      <section className="card p-5">
        <label htmlFor="caption" className="section-title mb-3 block">
          Legenda
        </label>
        <textarea
          id="caption"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          maxLength={2200}
          disabled={busy || !props.canEditContent}
          className="input min-h-[180px] leading-relaxed"
        />
        <p className="field-hint mt-1.5 tabular-nums">{caption.length} / 2.200</p>
      </section>

      {props.isReel && (
        <section className="card p-5">
          <h2 className="section-title mb-3">Capa do Reel</h2>
          <div className="flex items-center gap-4">
            <input
              ref={coverInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                setNewCover(e.target.files?.[0] ?? null);
                setRemoveCover(false);
                e.target.value = "";
              }}
            />
            {shownCover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shownCover} alt="Capa" className="h-32 w-[72px] flex-none rounded-md border border-line object-cover" />
            ) : (
              <span className="grid h-32 w-[72px] flex-none place-items-center rounded-md border border-dashed border-line-2 text-fg-3">
                <Icon name="image" />
              </span>
            )}
            <div className="min-w-0">
              <p className="text-[13px] text-fg-3">
                {newCover
                  ? newCover.name
                  : shownCover
                    ? "Capa atual."
                    : "Sem capa: o Instagram usa um quadro do vídeo. Ideal: imagem vertical 9:16 (1080 x 1920)."}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="btn btn-sm" disabled={busy || !props.canEditContent} onClick={() => coverInput.current?.click()}>
                  {shownCover ? "Trocar capa" : "Escolher capa"}
                </button>
                {shownCover && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy || !props.canEditContent}
                    onClick={() => {
                      setNewCover(null);
                      setRemoveCover(true);
                    }}
                  >
                    Tirar capa
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="card p-5">
        <label htmlFor="when" className="section-title mb-3 block">
          Data e hora
        </label>
        <input
          id="when"
          type="datetime-local"
          value={when}
          min={localInputValue(new Date())}
          onChange={(e) => setWhen(e.target.value)}
          disabled={busy}
          className="input max-w-[260px]"
        />
        <p className="field-hint mt-1.5">No horário do seu relógio.</p>
      </section>

      {error && (
        <p role="alert" className="rounded-lg border border-err/40 bg-err/10 px-4 py-3 text-[13.5px] text-err">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <button type="submit" className="btn btn-solid" disabled={busy}>
          <Icon name="check" />
          {busy ? "Salvando…" : "Salvar alterações"}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => router.push("/agenda")}>
          Voltar
        </button>
      </div>
    </form>
  );
}
