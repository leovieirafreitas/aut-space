"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import { createPostAction, createUploadTargetAction, startReelUploadAction, type PostDraft } from "../actions";

type Kind = "REELS" | "IMAGE" | "CAROUSEL" | "STORIES";
type FlowTemplate = "link" | "follow_gate";

const KINDS: { id: Kind; label: string; hint: string; accept: string; multiple: boolean }[] = [
  { id: "REELS", label: "Reel", hint: "1 vídeo (MP4 ou MOV), até 1 GB, inclusive 4K", accept: "video/mp4,video/quicktime", multiple: false },
  { id: "IMAGE", label: "Foto", hint: "1 imagem", accept: "image/*", multiple: false },
  { id: "CAROUSEL", label: "Carrossel", hint: "2 a 10 imagens ou vídeos de até 50 MB", accept: "image/*,video/mp4,video/quicktime", multiple: true },
  { id: "STORIES", label: "Story", hint: "1 imagem ou 1 vídeo de até 50 MB", accept: "image/*,video/mp4,video/quicktime", multiple: false },
];

const STORAGE_MAX = 50 * 1024 * 1024;
const DIRECT_MAX_AHEAD = 20 * 60 * 60 * 1000;
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;

const GATE_DEFAULT =
  "Oi {{username}}! Esse link é exclusivo para quem me segue 💜\n\nMe segue no perfil e depois toca em “Já segui ✅” aqui embaixo que eu libero na hora.";
const NUDGE_DEFAULT =
  "Ainda não apareceu que você me segue 👀\n\nMe segue no perfil e toca em “Já segui ✅” de novo. Assim que seguir, o link chega aqui sozinho.";

/** Converte qualquer imagem para JPEG (o único formato de foto que a Meta aceita), com no máximo 1440 px de largura. */
export async function toJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1440 / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Não deu para ler a imagem."))), "image/jpeg", 0.92),
  );
}

const PREVIEW_PART = 45 * 1024 * 1024;

/** Tira um quadro do vídeo (aos 0,5 s) para servir de capa. null se o navegador não conseguir ler o arquivo. */
async function capturePoster(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("vídeo ilegível"));
      setTimeout(() => reject(new Error("tempo esgotado")), 15_000);
    });
    video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
      setTimeout(resolve, 3000);
    });
    const scale = Math.min(1, 720 / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Data local no formato do campo datetime-local. */
export function localInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** PUT com barra de progresso (o fetch não informa quanto já subiu). */
function putWithProgress(url: string, body: Blob, mime: string, onProgress: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", mime);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`O armazenamento recusou o arquivo (${xhr.status}).`)));
    xhr.onerror = () => reject(new Error("A conexão caiu no meio do envio. Tente de novo."));
    xhr.send(body);
  });
}

/** `largeUploads`: o armazenamento grande (R2) está ligado, então vídeo de qualquer tamanho sobe num envio só. */
export function PostForm({ account, largeUploads = false }: { account: { id: string; username: string }; largeUploads?: boolean }) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>("REELS");
  const [files, setFiles] = useState<File[]>([]);
  const coverInput = useRef<HTMLInputElement>(null);
  const [cover, setCover] = useState<File | null>(null);
  const coverPreview = useMemo(() => (cover ? URL.createObjectURL(cover) : null), [cover]);
  const [caption, setCaption] = useState("");
  const [mode, setMode] = useState<"now" | "later">("later");
  // Começa em daqui a 1 hora, no relógio de quem está usando.
  const [when, setWhen] = useState(() => localInputValue(new Date(Date.now() + 60 * 60 * 1000)));
  const [flowOn, setFlowOn] = useState(false);
  const [template, setTemplate] = useState<FlowTemplate>("link");
  const [keywords, setKeywords] = useState("");
  const [dmText, setDmText] = useState("Oi {{username}}! Aqui está o link que você pediu 👇\n{{link}}");
  const [linkUrl, setLinkUrl] = useState("");
  const [publicReply, setPublicReply] = useState("");
  const [gateText, setGateText] = useState(GATE_DEFAULT);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ label: string; pct: number } | null>(null);

  const config = KINDS.find((k) => k.id === kind)!;
  const totalSize = useMemo(() => files.reduce((sum, f) => sum + f.size, 0), [files]);
  const busy = progress !== null;

  function pickKind(next: Kind) {
    setKind(next);
    setFiles([]);
    setCover(null);
    setError(null);
    if (next === "STORIES") setFlowOn(false);
  }

  /**
   * Reel: o arquivo sobe em partes para o nosso armazenamento e o servidor manda tudo para a Meta de uma vez
   * (a Meta só junta pedaços que chegam pela mesma conexão). Entregue, as partes são apagadas: quem guarda é a Meta.
   */
  async function uploadReelDirect(file: File): Promise<{ containerId: string; previewUrls: string[]; posterUrl: string | null }> {
    setProgress({ label: "Preparando o envio na Meta…", pct: 0 });
    // Capa escolhida: sobe primeiro, porque a Meta recebe o endereço dela junto com o pedido do envio.
    const coverUrl = cover ? await putToStorage(await toJpeg(cover), "image/jpeg") : null;
    const started = await startReelUploadAction(account.id, caption, true, coverUrl);
    if (!started.ok) throw new Error(started.error);

    const parts: string[] = [];
    for (let offset = 0; offset < file.size; offset += PREVIEW_PART) {
      setProgress({ label: "Enviando o vídeo…", pct: Math.round((offset / file.size) * 85) });
      parts.push(await putToStorage(file.slice(offset, Math.min(offset + PREVIEW_PART, file.size)), "video/mp4"));
    }

    setProgress({ label: "Entregando o vídeo para a Meta…", pct: 88 });
    for (let attempt = 0, errors = 0; ; attempt++) {
      const res = await fetch(`/api/agenda/forward/${started.containerId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId: account.id, parts, size: file.size, partSize: PREVIEW_PART }),
      }).catch(() => null);
      const data = res
        ? ((await res.json().catch(() => null)) as { complete?: boolean; offset?: number; retryAfterMs?: number; error?: string } | null)
        : null;
      if (res?.ok && data?.complete) break;
      if (attempt >= 20) throw new Error(data?.error ?? "A entrega para a Meta não terminou. Tente de novo.");
      if (res?.ok && data) {
        // Ainda não terminou: a Meta pediu para esperar, ou o vídeo é muito grande. Continua de onde parou.
        const wait = data.retryAfterMs ?? 0;
        setProgress({
          label: wait ? "A Meta pediu para esperar 1 minuto. Continuando sozinho…" : "Entregando o vídeo para a Meta…",
          pct: 88 + Math.round(((data.offset ?? 0) / file.size) * 10),
        });
        if (wait) await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      if (++errors >= 4) throw new Error(data?.error ?? "A entrega para a Meta falhou. Tente de novo.");
      await new Promise((r) => setTimeout(r, 5000 * errors));
    }

    // Miniatura na Agenda: a capa escolhida, ou um quadro do próprio vídeo.
    let posterUrl = coverUrl;
    if (!posterUrl) {
      const poster = await capturePoster(file).catch(() => null);
      posterUrl = poster ? await putToStorage(poster, "image/jpeg").catch(() => null) : null;
    }
    // As partes já foram apagadas pelo servidor: o vídeo agora está só na Meta. Fica a capa para a miniatura.
    return { containerId: started.containerId, previewUrls: [], posterUrl };
  }

  async function putToStorage(body: Blob, mime: string): Promise<string> {
    const target = await createUploadTargetAction(mime, body.size);
    if (!target.ok) throw new Error(target.error);
    const res = await fetch(target.uploadUrl, { method: "PUT", headers: { "content-type": mime, "x-upsert": "false" }, body });
    if (!res.ok) throw new Error("Não deu para enviar o arquivo. Confira a conexão e tente de novo.");
    return target.publicUrl;
  }

  /** Imagens e vídeos pequenos: ficam no nosso armazenamento até a publicação. */
  async function uploadToStorage(file: File, index: number, count: number): Promise<{ url: string; type: "image" | "video" }> {
    const isVideo = file.type.startsWith("video/");
    const body: Blob = isVideo ? file : await toJpeg(file);
    const mime = isVideo ? (file.type === "video/quicktime" ? "video/quicktime" : "video/mp4") : "image/jpeg";
    if (!largeUploads && body.size > STORAGE_MAX) throw new Error(`“${file.name}” tem ${mb(body.size)}. Aqui o limite é 50 MB por arquivo.`);
    const label = count > 1 ? `Enviando ${index + 1} de ${count}…` : "Enviando o arquivo…";
    setProgress({ label, pct: Math.round((index / count) * 100) });
    const target = await createUploadTargetAction(mime, body.size);
    if (!target.ok) throw new Error(target.error);
    await putWithProgress(target.uploadUrl, body, mime, (f) => setProgress({ label, pct: Math.round(((index + f) / count) * 100) }));
    return { url: target.publicUrl, type: isVideo ? "video" : "image" };
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (files.length === 0) return setError("Escolha o arquivo do post.");
    if (kind === "CAROUSEL" && (files.length < 2 || files.length > 10)) return setError("Carrossel: de 2 a 10 itens.");
    const scheduled = mode === "later" ? new Date(when) : null;
    if (scheduled && Number.isNaN(scheduled.getTime())) return setError("Escolha a data e a hora.");
    if (scheduled && scheduled.getTime() < Date.now() - 60_000) return setError("A data já passou.");
    if (flowOn && !keywords.trim()) return setError("O fluxo precisa de pelo menos uma palavra-chave.");

    const trigger: PostDraft["trigger"] = flowOn
      ? {
          template,
          keywords: keywords.split(","),
          dmText,
          linkUrl: linkUrl.trim() || null,
          publicReplyText: publicReply.trim() || null,
          gateText: template === "follow_gate" ? gateText : null,
          nudgeText: template === "follow_gate" ? NUDGE_DEFAULT : null,
        }
      : null;

    try {
      const draft: PostDraft = { accountId: account.id, kind, caption, scheduledAt: scheduled ? scheduled.toISOString() : null, trigger };
      const farAhead = scheduled !== null && scheduled.getTime() - Date.now() > DIRECT_MAX_AHEAD;
      // Com o armazenamento grande, o Reel sobe de uma vez e a Meta baixa pelo link (qualquer tamanho, qualquer data).
      if (kind === "REELS" && !farAhead && !largeUploads) {
        Object.assign(draft, await uploadReelDirect(files[0]));
        draft.fileName = files[0].name;
      } else {
        if (kind === "REELS" && !largeUploads && files[0].size > STORAGE_MAX) {
          throw new Error(
            `Esse vídeo tem ${mb(files[0].size)}. Para agendar com mais de 20 horas de antecedência o limite é 50 MB. ` +
              "Agende para as próximas 20 horas (aí o vídeo vai direto para a Meta, sem limite de 50 MB) ou use um arquivo menor.",
          );
        }
        draft.media = [];
        for (let i = 0; i < files.length; i++) draft.media.push(await uploadToStorage(files[i], i, files.length));
        if (kind === "REELS" && cover) draft.media[0].cover = await putToStorage(await toJpeg(cover), "image/jpeg");
        if (kind === "REELS" && !cover) {
          // Sem capa escolhida: um quadro do vídeo vira a miniatura na Agenda.
          const frame = await capturePoster(files[0]).catch(() => null);
          if (frame) draft.media[0].poster = await putToStorage(frame, "image/jpeg").catch(() => null);
        }
      }
      setProgress({ label: "Salvando na Agenda…", pct: 100 });
      const created = await createPostAction(draft);
      if (!created.ok) throw new Error(created.error);
      router.push("/agenda?criado=1");
    } catch (err) {
      setProgress(null);
      setError(err instanceof Error ? err.message : "Algo deu errado.");
    }
  }

  return (
    <form onSubmit={submit} className="grid max-w-[760px] gap-5">
      <section className="card p-5">
        <h2 className="section-title mb-3">1. O que você vai postar</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              disabled={busy}
              onClick={() => pickKind(k.id)}
              aria-pressed={kind === k.id}
              className={`rounded-lg border px-3 py-2.5 text-left text-[13.5px] ${
                kind === k.id ? "border-fg bg-panel-2 font-medium" : "border-line text-fg-2 hover:border-line-2"
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>

        <input
          ref={fileInput}
          type="file"
          accept={config.accept}
          multiple={config.multiple}
          className="hidden"
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []).slice(0, 10));
            setError(null);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
          className="mt-3 flex w-full items-center gap-3 rounded-lg border border-dashed border-line-2 px-4 py-4 text-left hover:border-fg-3"
        >
          <Icon name="upload" className="size-5 flex-none text-fg-2" />
          <span className="min-w-0">
            {files.length === 0 ? (
              <>
                <span className="block text-[13.5px] font-medium">Escolher arquivo do computador</span>
                <span className="block text-[12.5px] text-fg-3">{config.hint}</span>
              </>
            ) : (
              <>
                <span className="block truncate text-[13.5px] font-medium">
                  {files.length === 1 ? files[0].name : `${files.length} arquivos escolhidos`}
                </span>
                <span className="block text-[12.5px] text-fg-3">{mb(totalSize)} · tocar para trocar</span>
              </>
            )}
          </span>
        </button>
        {kind === "REELS" && (
          <div className="mt-3 flex items-center gap-3">
            <input
              ref={coverInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                setCover(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
            {coverPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={coverPreview} alt="Capa escolhida" className="h-20 w-[45px] flex-none rounded-md border border-line object-cover" />
            ) : (
              <span className="grid h-20 w-[45px] flex-none place-items-center rounded-md border border-dashed border-line-2 text-fg-3">
                <Icon name="image" />
              </span>
            )}
            <div className="min-w-0">
              <p className="text-[13.5px] font-medium">Capa do Reel (opcional)</p>
              <p className="text-[12.5px] text-fg-3">
                {cover ? cover.name : "Imagem vertical 9:16 (1080 x 1920). Sem capa, o Instagram usa um quadro do vídeo."}
              </p>
              <div className="mt-1.5 flex gap-2">
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => coverInput.current?.click()}>
                  {cover ? "Trocar capa" : "Escolher capa"}
                </button>
                {cover && (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setCover(null)}>
                    Tirar
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {kind === "REELS" && !largeUploads && (
          <p className="field-hint mt-2">
            O vídeo é entregue para a Meta assim que termina de subir e não fica guardado no Aut Space. A Meta guarda por 24
            horas, então vale para publicar agora ou nas próximas 20 horas.
          </p>
        )}
      </section>

      {kind !== "STORIES" && (
        <section className="card p-5">
          <label htmlFor="caption" className="section-title mb-3 block">
            2. Legenda
          </label>
          <textarea
            id="caption"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            maxLength={2200}
            disabled={busy}
            className="input min-h-[140px] leading-relaxed"
            placeholder="Escreva a legenda do post…"
          />
          <p className="field-hint mt-1.5 tabular-nums">{caption.length} / 2.200</p>
        </section>
      )}

      <section className="card p-5">
        <h2 className="section-title mb-3">{kind === "STORIES" ? "2" : "3"}. Quando publicar</h2>
        <div className="flex flex-wrap gap-2">
          {(["later", "now"] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={busy}
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={`rounded-lg border px-3 py-2 text-[13.5px] ${
                mode === m ? "border-fg bg-panel-2 font-medium" : "border-line text-fg-2 hover:border-line-2"
              }`}
            >
              {m === "later" ? "Agendar" : "Publicar agora"}
            </button>
          ))}
        </div>
        {mode === "later" && (
          <div className="mt-3 max-w-[260px]">
            <label htmlFor="when" className="field-label">
              Data e hora
            </label>
            <input
              id="when"
              type="datetime-local"
              value={when}
              min={localInputValue(new Date())}
              onChange={(e) => setWhen(e.target.value)}
              disabled={busy}
              className="input"
            />
          </div>
        )}
      </section>

      {kind !== "STORIES" && (
        <section className="card p-5">
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" checked={flowOn} onChange={(e) => setFlowOn(e.target.checked)} disabled={busy} className="mt-1" />
            <span>
              <span className="section-title block">4. Ligar um fluxo neste post (opcional)</span>
              <span className="block text-[13px] text-fg-3">
                Assim que o post sair, quem comentar a palavra-chave recebe o direct automático.
              </span>
            </span>
          </label>
          {flowOn && (
            <div className="mt-4 grid gap-4">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["link", "Mandar um link"],
                    ["follow_gate", "Link só para seguidores"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    disabled={busy}
                    onClick={() => setTemplate(id)}
                    aria-pressed={template === id}
                    className={`rounded-lg border px-3 py-2 text-[13.5px] ${
                      template === id ? "border-fg bg-panel-2 font-medium" : "border-line text-fg-2 hover:border-line-2"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div>
                <label htmlFor="keywords" className="field-label">
                  Palavras-chave
                </label>
                <input id="keywords" value={keywords} onChange={(e) => setKeywords(e.target.value)} disabled={busy} className="input" placeholder="QUERO, LINK" />
                <p className="field-hint mt-1.5">Separe por vírgula. Maiúscula, minúscula e acento não importam.</p>
              </div>
              {template === "follow_gate" && (
                <div>
                  <label htmlFor="gateText" className="field-label">
                    Mensagem para quem ainda não segue
                  </label>
                  <textarea id="gateText" value={gateText} onChange={(e) => setGateText(e.target.value)} disabled={busy} className="input min-h-[96px] leading-relaxed" />
                </div>
              )}
              <div>
                <label htmlFor="dmText" className="field-label">
                  Mensagem do direct
                </label>
                <textarea id="dmText" value={dmText} onChange={(e) => setDmText(e.target.value)} disabled={busy} className="input min-h-[96px] leading-relaxed" />
                <p className="field-hint mt-1.5">
                  Use {"{{username}}"} para o @ da pessoa e {"{{link}}"} para o link.
                </p>
              </div>
              <div>
                <label htmlFor="linkUrl" className="field-label">
                  Link
                </label>
                <input id="linkUrl" type="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} disabled={busy} className="input" placeholder="https://…" />
              </div>
              <div>
                <label htmlFor="publicReply" className="field-label">
                  Resposta pública no comentário (opcional)
                </label>
                <input id="publicReply" value={publicReply} onChange={(e) => setPublicReply(e.target.value)} disabled={busy} maxLength={300} className="input" placeholder="Te mandei no direct!" />
              </div>
            </div>
          )}
        </section>
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-err/40 bg-err/10 px-4 py-3 text-[13.5px] text-err">
          {error}
        </p>
      )}

      {progress && (
        <div className="card p-4" aria-live="polite">
          <div className="mb-2 flex justify-between text-[13px]">
            <span>{progress.label}</span>
            <span className="tabular-nums text-fg-2">{progress.pct}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-panel-2">
            <div className="h-full rounded-full transition-[width]" style={{ width: `${progress.pct}%`, background: "var(--info)" }} />
          </div>
          <p className="field-hint mt-2">Não feche esta página até terminar.</p>
        </div>
      )}

      <div className="flex gap-2">
        <button type="submit" className="btn btn-solid" disabled={busy}>
          <Icon name={mode === "now" ? "send" : "cal"} />
          {busy ? "Enviando…" : `${mode === "now" ? "Publicar agora" : "Agendar"} em @${account.username}`}
        </button>
      </div>
    </form>
  );
}
