import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/icons";
import { Notice, TestModeNotice } from "@/components/notice";
import { requireSession } from "@/lib/session";
import { getAutomation, listRuns, type Run } from "@/lib/automations";
import { renderTemplate } from "@/lib/matching";
import { getTemplate } from "@/lib/templates";
import { formatDateTime } from "@/lib/format";
import { deleteAutomationAction, runNowAction, toggleAutomationAction } from "../actions";
import { MediaThumb } from "../media-thumb";

export const metadata: Metadata = { title: "Gatilho" };

export default function AutomationPage(props: PageProps<"/gatilhos/[id]">) {
  return (
    <main className="wrap flex-1 py-12 md:py-16">
      <Link href="/gatilhos" className="inline-flex items-center gap-1.5 text-sm text-fg-3 no-underline hover:text-fg">
        <Icon name="arrow" className="size-3.5 rotate-180" />
        Gatilhos
      </Link>
      <Suspense fallback={<div className="card mt-8 h-[480px] animate-pulse bg-white/[0.02]" />}>
        <Content params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

async function Content({
  params,
  searchParams,
}: {
  params: PageProps<"/gatilhos/[id]">["params"];
  searchParams: PageProps<"/gatilhos/[id]">["searchParams"];
}) {
  await requireSession();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const automation = await getAutomation(id);
  if (!automation) notFound();
  const runs = await listRuns(id);

  const sent = runs.filter((r) => r.dmStatus === "sent").length;
  const failed = runs.filter((r) => r.dmStatus === "failed").length;
  const example = { username: "ana.silva", link: automation.linkUrl };

  return (
    <>
      <div className="mt-6 flex flex-wrap items-start justify-between gap-6">
        <div className="flex min-w-0 gap-4">
          <MediaThumb src={automation.mediaThumbnailUrl} type={automation.mediaType} className="size-20" />
          <div className="min-w-0">
            <p className="eyebrow">
              {getTemplate(automation.template)?.title ?? "Gatilho"} · @{automation.accountUsername}
            </p>
            <h1 className="grad mt-2 text-[clamp(30px,4vw,44px)] leading-tight tracking-[-0.012em]">{automation.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className={`pill ${automation.active ? "border-ok/30 text-ok" : ""}`}>
                <i className={`dot ${automation.active ? "" : "dot-warn"}`} />
                {automation.active ? "Ativo · lendo a cada minuto" : "Pausado"}
              </span>
              {automation.mediaPermalink && (
                <a href={automation.mediaPermalink} target="_blank" rel="noopener" className="pill no-underline hover:text-fg">
                  Ver post ↗
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <form action={runNowAction}>
            <input type="hidden" name="id" value={automation.id} />
            <button type="submit" className="btn btn-sm" disabled={!automation.active}>
              <Icon name="refresh" />
              Verificar agora
            </button>
          </form>
          <form action={toggleAutomationAction}>
            <input type="hidden" name="id" value={automation.id} />
            <input type="hidden" name="active" value={String(!automation.active)} />
            <button type="submit" className={`btn btn-sm ${automation.active ? "" : "btn-solid"}`}>
              {automation.active ? "Pausar" : "Ativar"}
            </button>
          </form>
          <details className="relative">
            <summary className="btn btn-sm list-none text-err [&::-webkit-details-marker]:hidden">Excluir</summary>
            <form
              action={deleteAutomationAction}
              className="card absolute right-0 z-10 mt-2 w-64 p-4 text-sm shadow-2xl shadow-black"
            >
              <input type="hidden" name="id" value={automation.id} />
              <p className="text-fg-2">Excluir o gatilho e todo o registro dele? Os contatos continuam salvos.</p>
              <button type="submit" className="btn btn-sm mt-3 w-full border-err/40 text-err">
                Sim, excluir
              </button>
            </form>
          </details>
        </div>
      </div>

      <div className="mt-6 grid gap-3">
        {query.criado === "1" && (
          <Notice tone="ok" icon="check">
            Gatilho ativo. Comentários feitos a partir de agora com {automation.keywords.join(", ")} recebem o direct em
            até um minuto.
          </Notice>
        )}
        {query.verificado === "1" && (
          <Notice tone={Number(query.falhas) > 0 ? "warn" : "ok"} icon="refresh">
            {query.ocupado === "1"
              ? "O gatilho já estava sendo lido pelo cron. Confira de novo em alguns segundos."
              : `Verificado agora: ${query.novos} comentário(s) novo(s) com a palavra, ${query.enviados} direct(s) enviado(s), ${query.falhas} falha(s).`}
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
        <TestModeNotice />
      </div>

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="card">
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 className="font-sans text-[15px] font-medium">Registro</h2>
            <span className="font-mono text-[11px] text-fg-3">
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
                  <span key={k} className="pill text-fg">
                    {k}
                  </span>
                ))}
              </dd>
            </div>
            <div>
              <dt className="field-label">Direct (exemplo para @ana.silva)</dt>
              <dd className="rounded-2xl rounded-bl-md bg-panel-2 px-3.5 py-2.5 whitespace-pre-wrap">
                {renderTemplate(automation.dmText, example)}
              </dd>
            </div>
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
  sent: { label: "direct enviado", tone: "border-ok/30 text-ok" },
  failed: { label: "direct falhou", tone: "border-err/30 text-err" },
  pending: { label: "enviando…", tone: "" },
  skipped_duplicate: { label: "já recebeu antes", tone: "" },
  skipped_old: { label: "fora dos 7 dias", tone: "" },
};

function RunRow({ run }: { run: Run }) {
  const dm = DM_LABELS[run.dmStatus] ?? { label: run.dmStatus, tone: "" };
  return (
    <li className="grid gap-2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4">
      <div className="min-w-0">
        <p className="text-sm">
          <span className="font-medium">@{run.commenterUsername ?? "desconhecido"}</span>{" "}
          <span className="text-fg-2">{run.commentText}</span>
        </p>
        <p className="mt-1 font-mono text-[11px] text-fg-3">
          {formatDateTime(run.commentedAt ?? run.createdAt)}
          {run.keyword ? ` · palavra “${run.keyword}”` : ""}
        </p>
        {(run.dmError || run.replyError) && (
          <p className="mt-1.5 text-xs break-words text-err">{run.dmError ?? run.replyError}</p>
        )}
      </div>
      <div className="flex flex-wrap items-start gap-1.5 sm:justify-end">
        <span className={`pill ${dm.tone}`}>{dm.label}</span>
        {run.replyStatus === "sent" && <span className="pill border-ok/30 text-ok">respondido</span>}
        {run.replyStatus === "failed" && <span className="pill border-err/30 text-err">resposta falhou</span>}
      </div>
    </li>
  );
}
