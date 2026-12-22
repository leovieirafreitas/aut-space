import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { requireSession } from "@/lib/auth";
import { applyAccountTimeZone } from "@/lib/timezone";
import { getAutomation, listGates, listRuns, type Gate, type Run } from "@/lib/automations";
import { renderTemplate } from "@/lib/matching";
import { getTemplate } from "@/lib/templates";
import { formatDateTime } from "@/lib/format";
import { archiveFlowAction, runNowAction, toggleFlowAction, unarchiveFlowAction } from "../actions";
import { MediaThumb } from "@/components/media-thumb";

export const metadata: Metadata = { title: "Fluxo" };

export default function FlowPage(props: PageProps<"/fluxos/[id]">) {
  return (
    <Suspense fallback={<div className="card h-[480px] animate-pulse" />}>
      <Content params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Content({
  params,
  searchParams,
}: {
  params: PageProps<"/fluxos/[id]">["params"];
  searchParams: PageProps<"/fluxos/[id]">["searchParams"];
}) {
  await requireSession();
  await applyAccountTimeZone();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const automation = await getAutomation(id);
  if (!automation) notFound();
  const isGate = automation.template === "follow_gate" || automation.template === "gift_followers";
  const [runs, gates] = await Promise.all([listRuns(id), isGate ? listGates(id) : Promise.resolve([] as Gate[])]);

  const sent = runs.filter((r) => r.dmStatus === "sent").length;
  const failed = runs.filter((r) => r.dmStatus === "failed").length;
  const example = { username: "ana.silva", link: automation.linkUrl };
  const archived = automation.archivedAt !== null;

  return (
    <>
      <Link href="/fluxos" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-fg-3 no-underline hover:text-fg">
        <Icon name="arrow" className="size-3.5 rotate-180" />
        Posts e Reels
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="flex min-w-0 items-center gap-4">
          <MediaThumb src={automation.mediaThumbnailUrl} type={automation.mediaType} className="size-16" />
          <div className="min-w-0">
            <h1 className="page-title">{automation.name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-fg-3">
              <span className={`status ${archived ? "" : automation.active ? "status-ok" : "status-warn"}`}>
                {archived ? "Arquivado" : automation.active ? "Ativo" : "Pausado"}
              </span>
              <span>{getTemplate(automation.template)?.title ?? "Fluxo"}</span>
              <span>·</span>
              <span>@{automation.accountUsername}</span>
              {automation.mediaPermalink && (
                <a href={automation.mediaPermalink} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-fg-2 no-underline hover:text-fg">
                  Ver post <Icon name="external" className="size-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {!archived && (
            <>
              <form action={toggleFlowAction} className="flex items-center gap-2 pr-2">
                <input type="hidden" name="id" value={automation.id} />
                <input type="hidden" name="active" value={String(!automation.active)} />
                <button type="submit" role="switch" aria-checked={automation.active} className="switch" aria-label={automation.active ? "Pausar" : "Ligar"} />
                <span className="text-[13px] text-fg-2">{automation.active ? "Ligado" : "Desligado"}</span>
              </form>
              <form action={runNowAction}>
                <input type="hidden" name="id" value={automation.id} />
                <button type="submit" className="btn btn-sm" disabled={!automation.active}>
                  <Icon name="refresh" />
                  Verificar agora
                </button>
              </form>
              <Link href={`/fluxos/${automation.id}/editar`} className="btn btn-sm">
                <Icon name="edit" />
                Editar
              </Link>
              <form action={archiveFlowAction}>
                <input type="hidden" name="id" value={automation.id} />
                <button type="submit" className="btn btn-sm">
                  <Icon name="archive" />
                  Arquivar
                </button>
              </form>
            </>
          )}
          {archived && (
            <form action={unarchiveFlowAction}>
              <input type="hidden" name="id" value={automation.id} />
              <button type="submit" className="btn btn-sm">
                <Icon name="refresh" />
                Restaurar
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="mt-6 grid gap-3">
        {query.criado === "1" && (
          <Notice tone="ok" icon="check">
            Fluxo ativo. Comentários feitos a partir de agora com {automation.keywords.join(", ")} recebem o direct em
            segundos.
          </Notice>
        )}
        {query.salvo === "1" && (
          <Notice tone="ok" icon="check">
            Alterações salvas.
          </Notice>
        )}
        {query.verificado === "1" && (
          <Notice tone={Number(query.falhas) > 0 ? "warn" : "ok"} icon="refresh">
            Verificado agora: {query.novos} comentário(s) novo(s) com a palavra, {query.enviados} direct(s) enviado(s),{" "}
            {query.falhas} falha(s).
          </Notice>
        )}
        {query.verificado === "erro" && (
          <Notice tone="err" icon="alert">
            Não deu para verificar agora. Tente de novo.
          </Notice>
        )}
        {automation.lastError && (
          <Notice tone="err" icon="alert">
            Última leitura com erro: {automation.lastError}
          </Notice>
        )}
      </div>

      {isGate && <GateSection gates={gates} />}

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="card">
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 className="section-title">Registro</h2>
            <span className="text-[12.5px] text-fg-3">
              {runs.length} comentário(s) · {sent} direct(s) · {failed} falha(s)
            </span>
          </div>
          {runs.length === 0 ? (
            <div className="px-5 py-12 text-center text-sm text-fg-3">
              Nenhum comentário com a palavra-chave ainda.
              <br />
              {automation.lastPolledAt
                ? `Última leitura em ${formatDateTime(automation.lastPolledAt)}.`
                : "A primeira leitura acontece no próximo minuto."}
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {runs.map((run) => (
                <RunRow key={run.id} run={run} />
              ))}
            </ul>
          )}
        </section>

        <aside className="card self-start">
          <h2 className="border-b border-line px-5 py-3.5 font-sans text-[15px] font-medium">Configuração</h2>
          <dl className="grid gap-5 p-5 text-sm">
            <div>
              <dt className="field-label">Palavras-chave</dt>
              <dd className="flex flex-wrap gap-1.5">
                {automation.keywords.map((k) => (
                  <span key={k} className="tag text-fg">
                    {k}
                  </span>
                ))}
              </dd>
            </div>
            <div>
              <dt className="field-label">{isGate ? "Link (para quem segue)" : "Direct (exemplo para @ana.silva)"}</dt>
              <dd className="rounded-2xl rounded-bl-md bg-panel-2 px-3.5 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {renderTemplate(automation.dmText, example)}
              </dd>
            </div>
            {isGate && automation.gateText && (
              <div>
                <dt className="field-label">Portão: quem não segue recebe</dt>
                <dd className="rounded-2xl rounded-bl-md bg-panel-2 px-3.5 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {renderTemplate(automation.gateText, example)}
                  <span className="mt-2 block w-fit rounded-full border border-info/40 px-3 py-1 text-[12px] text-info">
                    Já segui ✅
                  </span>
                </dd>
              </div>
            )}
            {isGate && automation.nudgeText && (
              <div>
                <dt className="field-label">Portão: lembrete</dt>
                <dd className="rounded-2xl rounded-bl-md bg-panel-2 px-3.5 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {renderTemplate(automation.nudgeText, example)}
                </dd>
              </div>
            )}
            <div>
              <dt className="field-label">Resposta pública</dt>
              <dd className="text-fg-2">
                {automation.publicReplyText ? renderTemplate(automation.publicReplyText, example) : "Desligada"}
              </dd>
            </div>
            <div>
              <dt className="field-label">Vale desde</dt>
              <dd className="text-fg-2">{formatDateTime(automation.startsAt)}</dd>
            </div>
            <div>
              <dt className="field-label">Última leitura</dt>
              <dd className="text-fg-2">
                {automation.lastPolledAt ? formatDateTime(automation.lastPolledAt) : "ainda não leu"}
              </dd>
            </div>
          </dl>
        </aside>
      </div>
    </>
  );
}

const DM_LABELS: Record<string, { label: string; tone: string }> = {
  sent: { label: "direct enviado", tone: "status-ok" },
  failed: { label: "direct falhou", tone: "status-err" },
  pending: { label: "enviando…", tone: "" },
  skipped_duplicate: { label: "já recebeu antes", tone: "" },
  skipped_old: { label: "fora dos 7 dias", tone: "" },
  gated: { label: "pediu para seguir", tone: "status-info" },
};

function RunRow({ run }: { run: Run }) {
  // Esperando para receber: o texto é o motivo da espera, não um erro.
  const waiting = run.dmStatus === "pending" && run.dmError !== null;
  const dm = waiting ? { label: "na fila", tone: "" } : (DM_LABELS[run.dmStatus] ?? { label: run.dmStatus, tone: "" });
  return (
    <li className="grid gap-2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4">
      <div className="min-w-0">
        <p className="text-sm">
          <span className="font-medium">@{run.commenterUsername ?? "desconhecido"}</span>{" "}
          <span className="text-fg-2">{run.commentText}</span>
        </p>
        <p className="mt-1 text-[12.5px] text-fg-3">
          {formatDateTime(run.commentedAt ?? run.createdAt)}
          {run.keyword ? ` · palavra “${run.keyword}”` : ""}
        </p>
        {(run.dmError || run.replyError) && (
          <p className={`mt-1.5 text-xs break-words ${waiting ? "text-fg-3" : "text-err"}`}>{run.dmError ?? run.replyError}</p>
        )}
      </div>
      <div className="flex flex-wrap items-start gap-1.5 sm:justify-end">
        <span className={`status ${dm.tone}`}>{dm.label}</span>
        {run.replyStatus === "sent" && <span className="status status-ok">respondido</span>}
        {run.replyStatus === "failed" && <span className="status status-err">resposta falhou</span>}
      </div>
    </li>
  );
}

const GATE_LABELS: Record<Gate["status"], { label: string; tone: string }> = {
  waiting_reply: { label: "esperando tocar no botão", tone: "" },
  waiting_follow: { label: "tocou, ainda não segue", tone: "status-warn" },
  delivered: { label: "seguiu · link liberado", tone: "status-ok" },
  expired: { label: "não seguiu em 7 dias", tone: "" },
};

function GateSection({ gates }: { gates: Gate[] }) {
  const count = (status: Gate["status"]) => gates.filter((g) => g.status === status).length;
  return (
    <section className="card mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 className="section-title">Portão de seguidor</h2>
        <span className="text-[12.5px] text-fg-3">
          {count("waiting_reply")} esperando · {count("waiting_follow")} ainda não segue · {count("delivered")} liberado(s)
        </span>
      </div>
      {gates.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-fg-3">
          Ninguém no portão ainda. Quem comentar sem seguir aparece aqui até seguir e receber o link.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {gates.map((gate) => {
            const label = GATE_LABELS[gate.status];
            return (
              <li key={gate.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">@{gate.commenterUsername ?? "desconhecido"}</p>
                  <p className="text-[12.5px] text-fg-3">
                    entrou em {formatDateTime(gate.createdAt)}
                    {gate.lastUserMessageAt ? ` · respondeu em ${formatDateTime(gate.lastUserMessageAt)}` : ""}
                    {gate.checks > 0 ? ` · ${gate.checks} conferência(s)` : ""}
                    {gate.deliveredAt ? ` · link em ${formatDateTime(gate.deliveredAt)}` : ""}
                  </p>
                  {gate.lastError && <p className="mt-1 text-xs break-words text-err">{gate.lastError}</p>}
                </div>
                <span className={`status ${label.tone}`}>{label.label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
