import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { listScheduledPosts, type ScheduledPost } from "@/lib/agenda";
import { requireSession } from "@/lib/auth";
import { applyAccountTimeZone } from "@/lib/timezone";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { cancelPostAction, deletePostAction } from "./actions";
import { PostLink } from "./copy-link";
import { PostPreview } from "./post-preview";
import { currentOwner } from "@/lib/owner";

export const metadata: Metadata = { title: "Agenda" };

const KIND: Record<ScheduledPost["kind"], string> = { IMAGE: "Foto", CAROUSEL: "Carrossel", REELS: "Reel", STORIES: "Story" };
const STATUS: Record<ScheduledPost["status"], { label: string; tone: string }> = {
  scheduled: { label: "Agendado", tone: "status-info" },
  publishing: { label: "Publicando", tone: "status-warn" },
  published: { label: "Publicado", tone: "status-ok" },
  failed: { label: "Falhou", tone: "status-err" },
  canceled: { label: "Cancelado", tone: "" },
};

export default function SchedulePage(props: PageProps<"/agenda">) {
  return (
    <>
      <PageHeader
        title="Agenda"
        description="Fotos, carrosséis, Reels e stories publicados sozinhos na hora marcada."
        actions={
          <Link href="/agenda/novo" className="btn btn-solid">
            <Icon name="plus" />
            Novo post
          </Link>
        }
      />
      <Suspense fallback={<div className="card h-[260px] animate-pulse" />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/agenda">["searchParams"] }) {
  await requireSession();
  const tz = await applyAccountTimeZone();
  const tzLabel = `horário de ${tz.split("/").pop()!.replace(/_/g, " ")}`;
  const [params, account] = await Promise.all([
    searchParams,
    db()
      .from("accounts")
      .select("id")
      .eq("owner", await currentOwner())
      .neq("status", "expired")
      .order("connected_at", { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string }>(),
  ]);
  const posts = account.data ? await listScheduledPosts(account.data.id, 50) : [];
  const upcoming = posts.filter((p) => p.status === "scheduled" || p.status === "publishing");
  const history = posts.filter((p) => p.status !== "scheduled" && p.status !== "publishing");

  return (
    <div className="grid gap-5">
      {params.cancelado === "1" && (
        <Notice tone="ok" icon="check">
          Post cancelado. Ele não vai ser publicado.
        </Notice>
      )}
      {typeof params.excluidos === "string" && (
        <Notice tone="ok" icon="check">
          {params.excluidos === "1" ? "1 post excluído do histórico." : `${params.excluidos} posts excluídos do histórico.`}
        </Notice>
      )}
      {params.editado === "1" && (
        <Notice tone="ok" icon="check">
          Alterações salvas. O post sai com a legenda, a capa e o horário novos.
        </Notice>
      )}
      {params.erro === "editar" && (
        <Notice tone="warn" icon="alert">
          Esse post já começou a ser publicado (ou já saiu) e não dá mais para editar.
        </Notice>
      )}
      {params.erro === "cancelar" && (
        <Notice tone="warn" icon="alert">
          Não deu para cancelar: esse post já começou a ser publicado.
        </Notice>
      )}

      {params.criado === "1" && (
        <Notice tone="ok" icon="check">
          Post salvo. Ele sai sozinho na hora marcada (se era para agora, em instantes).
        </Notice>
      )}

      <section className="card overflow-hidden">
        <h2 className="section-title border-b border-line px-5 py-3.5">
          Próximos <span className="ml-1 font-normal text-fg-3 tabular-nums">{upcoming.length}</span>
        </h2>
        {upcoming.length === 0 ? (
          <div className="grid place-items-center gap-2 px-6 py-12 text-center">
            <Icon name="cal" className="size-7 text-fg-3" />
            <p className="font-medium">Nenhum post agendado</p>
            <p className="text-[13.5px] text-fg-3">Crie por aqui ou peça ao Claude pelo conector.</p>
            <Link href="/agenda/novo" className="btn btn-solid mt-2">
              Novo post
            </Link>
          </div>
        ) : (
          <PostTable posts={upcoming} tzLabel={tzLabel} />
        )}
      </section>

      {history.length > 0 && (
        <section className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
            <h2 className="section-title">Histórico</h2>
            {history.some((p) => p.status === "canceled") && (
              <form action={deletePostAction}>
                <input type="hidden" name="todos" value="cancelados" />
                <button type="submit" className="btn btn-ghost btn-sm btn-danger">
                  <Icon name="trash" />
                  Excluir cancelados
                </button>
              </form>
            )}
          </div>
          <PostTable posts={history} tzLabel={tzLabel} />
        </section>
      )}
    </div>
  );
}

function PostTable({ posts, tzLabel }: { posts: ScheduledPost[]; tzLabel: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <th>Post</th>
            <th>Quando ({tzLabel})</th>
            <th>Fluxo</th>
            <th>Status</th>
            <th className="text-right">Ações</th>
          </tr>
        </thead>
        <tbody>
          {posts.map((p) => {
            const status = STATUS[p.status];
            return (
              <tr key={p.id}>
                <td className="min-w-[280px]">
                  <div className="flex items-center gap-3">
                    <PostPreview
                      kind={KIND[p.kind]}
                      caption={p.caption}
                      pending={p.status === "scheduled" || p.status === "publishing"}
                      permalink={p.permalink}
                      media={p.media.map((m) => ({ url: m.url, type: m.type, preview: m.preview ?? [], poster: m.poster ?? null }))}
                    />
                    <div className="min-w-0">
                      <p className="line-clamp-1 max-w-[38ch] text-[13.5px]">{p.caption?.split("\n")[0] || "Sem legenda"}</p>
                      <p className="text-[12px] text-fg-3">
                        {KIND[p.kind]}
                        {p.media.length > 1 ? ` · ${p.media.length} itens` : ""}
                      </p>
                      {p.permalink && <PostLink url={p.permalink} />}
                    </div>
                  </div>
                </td>
                <td className="whitespace-nowrap text-fg-2">{formatDateTime(new Date(p.publishedAt ?? p.scheduledAt))}</td>
                <td className="text-fg-2">
                  {p.automationId ? (
                    <Link href={`/fluxos/${p.automationId}`} className="hover:text-fg">
                      Ligado
                    </Link>
                  ) : p.hasTrigger ? (
                    "Liga ao publicar"
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <span className={`status ${status.tone}`}>{status.label}</span>
                  {p.lastError && p.status === "failed" && (
                    <p className="mt-1 max-w-[34ch] text-[12px] text-err">{p.lastError}</p>
                  )}
                </td>
                <td className="text-right">
                  {p.status === "scheduled" && (
                    <Link href={`/agenda/${p.id}/editar`} className="btn btn-ghost btn-sm">
                      <Icon name="edit" />
                      Editar
                    </Link>
                  )}
                  {p.status === "scheduled" && (
                    <form action={cancelPostAction} className="inline-block">
                      <input type="hidden" name="id" value={p.id} />
                      <button type="submit" className="btn btn-ghost btn-sm btn-danger">
                        Cancelar
                      </button>
                    </form>
                  )}
                  {p.status !== "scheduled" && p.status !== "publishing" && (
                    <form action={deletePostAction} className="inline-block">
                      <input type="hidden" name="id" value={p.id} />
                      <button type="submit" className="btn btn-ghost btn-sm btn-danger" title="Tira do histórico. Não apaga nada do Instagram.">
                        Excluir
                      </button>
                    </form>
                  )}
                  {p.permalink && (
                    <a href={p.permalink} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
                      Ver no Instagram
                      <Icon name="external" />
                    </a>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
