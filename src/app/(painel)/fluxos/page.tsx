import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { MediaThumb } from "@/components/media-thumb";
import { currentAccount } from "@/lib/accounts";
import { requireSession } from "@/lib/auth";
import { applyAccountTimeZone } from "@/lib/timezone";
import { countAutomations, listAutomations } from "@/lib/automations";
import { getTemplate } from "@/lib/templates";
import { archiveFlowAction, deleteFlowAction, toggleFlowAction, unarchiveFlowAction } from "./actions";

export const metadata: Metadata = { title: "Posts e Reels" };

const full = new Intl.NumberFormat("pt-BR");

export default function FlowsPage(props: PageProps<"/fluxos">) {
  return (
    <>
      <PageHeader
        title="Posts e Reels"
        description="Quem comentar a palavra-chave no post recebe o direct automático."
        actions={
          <Link href="/modelos" className="btn btn-solid">
            <Icon name="plus" />
            Criar fluxo
          </Link>
        }
      />
      <Suspense fallback={<div className="card h-[260px] animate-pulse" />}>
        <FlowList searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function FlowList({ searchParams }: { searchParams: PageProps<"/fluxos">["searchParams"] }) {
  await requireSession();
  await applyAccountTimeZone();
  const query = await searchParams;
  const archived = query.aba === "arquivados";
  const account = await currentAccount();
  const [flows, counts] = account
    ? await Promise.all([listAutomations([account.id], { archived }), countAutomations([account.id])])
    : [[], { active: 0, archived: 0 }];

  return (
    <>
      {query.arquivado === "1" && <Notice tone="ok" icon="archive" className="mb-4">Fluxo arquivado. Ele parou de rodar e está na aba Arquivados.</Notice>}
      {query.restaurado === "1" && <Notice tone="ok" icon="check" className="mb-4">Fluxo restaurado. Ele voltou pausado: ligue quando quiser.</Notice>}
      {query.excluido === "1" && <Notice tone="ok" icon="trash" className="mb-4">Fluxo excluído.</Notice>}

      <div className="mb-4 flex gap-1 border-b border-line">
        <Tab href="/fluxos" active={!archived} label="Ativos" count={counts.active} />
        <Tab href="/fluxos?aba=arquivados" active={archived} label="Arquivados" count={counts.archived} />
      </div>

      {flows.length === 0 ? (
        <div className="card grid place-items-center gap-2 px-6 py-14 text-center">
          <Icon name={archived ? "archive" : "reel"} className="size-7 text-fg-3" />
          <p className="font-medium">{archived ? "Nenhum fluxo arquivado." : "Nenhum fluxo ainda."}</p>
          {!archived && (
            <>
              <p className="max-w-[44ch] text-[13.5px] text-fg-3">Escolha um modelo, o post e a palavra-chave. Em segundos ele está rodando.</p>
              <Link href="/modelos" className="btn btn-solid mt-2">
                Ver modelos
              </Link>
            </>
          )}
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table min-w-[860px]">
            <thead>
              <tr>
                <th>Fluxo</th>
                <th>Palavras-chave</th>
                <th>Aplica-se a</th>
                <th className="text-right">Directs enviados</th>
                <th>Status</th>
                <th className="text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {flows.map((flow) => (
                <tr key={flow.id}>
                  <td>
                    <Link href={`/fluxos/${flow.id}`} className="flex min-w-0 items-center gap-3 no-underline">
                      <MediaThumb src={flow.mediaThumbnailUrl} type={flow.mediaType} className="size-10" />
                      <span className="min-w-0">
                        <span className="block max-w-[260px] truncate font-medium hover:underline">{flow.name}</span>
                        <span className="block text-[12.5px] text-fg-3">{getTemplate(flow.template)?.title ?? "Fluxo"}</span>
                      </span>
                    </Link>
                  </td>
                  <td>
                    <div className="flex max-w-[220px] flex-wrap gap-1">
                      {flow.keywords.slice(0, 3).map((k) => (
                        <span key={k} className="tag text-fg">
                          {k}
                        </span>
                      ))}
                      {flow.keywords.length > 3 && <span className="tag">+{flow.keywords.length - 3}</span>}
                    </div>
                  </td>
                  <td>
                    {flow.mediaPermalink ? (
                      <a href={flow.mediaPermalink} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-fg-2 no-underline hover:text-fg">
                        1 post <Icon name="external" className="size-3.5" />
                      </a>
                    ) : (
                      <span className="text-fg-2">{flow.mediaType === "STORY" ? "Respostas aos stories" : "1 post"}</span>
                    )}
                  </td>
                  <td className="text-right font-medium tabular-nums">{full.format(flow.sent)}</td>
                  <td>
                    {archived ? (
                      <span className="status">Arquivado</span>
                    ) : (
                      <form action={toggleFlowAction} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={flow.id} />
                        <input type="hidden" name="active" value={String(!flow.active)} />
                        <input type="hidden" name="back" value="lista" />
                        <button type="submit" role="switch" aria-checked={flow.active} className="switch" aria-label={flow.active ? "Pausar" : "Ligar"} />
                        <span className={`text-[12.5px] ${flow.active ? "text-ok" : "text-fg-3"}`}>{flow.active ? "Ativo" : "Pausado"}</span>
                      </form>
                    )}
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      {archived ? (
                        <>
                          <form action={unarchiveFlowAction}>
                            <input type="hidden" name="id" value={flow.id} />
                            <button type="submit" className="btn btn-ghost btn-sm">
                              <Icon name="refresh" />
                              Restaurar
                            </button>
                          </form>
                          <form action={deleteFlowAction}>
                            <input type="hidden" name="id" value={flow.id} />
                            <button type="submit" className="btn btn-ghost btn-sm btn-danger">
                              <Icon name="trash" />
                              Excluir
                            </button>
                          </form>
                        </>
                      ) : (
                        <>
                          <Link href={`/fluxos/${flow.id}/editar`} className="btn btn-ghost btn-sm">
                            <Icon name="edit" />
                            Editar
                          </Link>
                          <form action={archiveFlowAction}>
                            <input type="hidden" name="id" value={flow.id} />
                            <button type="submit" className="btn btn-ghost btn-sm">
                              <Icon name="archive" />
                              Arquivar
                            </button>
                          </form>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Tab({ href, active, label, count }: { href: string; active: boolean; label: string; count: number }) {
  return (
    <Link
      href={href}
      className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] no-underline ${
        active ? "border-fg font-medium text-fg" : "border-transparent text-fg-3 hover:text-fg"
      }`}
    >
      {label} <span className="ml-1 text-fg-3 tabular-nums">{count}</span>
    </Link>
  );
}
