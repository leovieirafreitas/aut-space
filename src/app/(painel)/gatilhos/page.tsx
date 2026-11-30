import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { Notice, TestModeNotice } from "@/components/notice";
import { requireSession } from "@/lib/session";
import { listAutomations } from "@/lib/automations";
import { getTemplate } from "@/lib/templates";
import { formatDateTime } from "@/lib/format";
import { MediaThumb } from "./media-thumb";

export const metadata: Metadata = { title: "Gatilhos" };

export default function AutomationsPage(props: PageProps<"/gatilhos">) {
  return (
    <main className="wrap flex-1 py-12 md:py-16">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="eyebrow">Fase 1 · gatilhos</p>
          <h1 className="grad mt-3 text-[clamp(40px,5.4vw,60px)] leading-none tracking-[-0.012em]">
            Comentou, <em>recebeu.</em>
          </h1>
          <p className="mt-4 max-w-[60ch] text-fg-2">
            Cada gatilho vigia um post. Quando alguém comenta a palavra-chave, a pessoa recebe o direct e uma resposta
            pública. Os comentários são lidos a cada minuto.
          </p>
        </div>
        <Link href="/gatilhos/novo" className="btn btn-solid">
          <Icon name="plus" />
          Novo gatilho
        </Link>
      </div>

      <TestModeNotice className="mt-10" />

      <Suspense fallback={<ListSkeleton />}>
        <AutomationList searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

async function AutomationList({ searchParams }: { searchParams: PageProps<"/gatilhos">["searchParams"] }) {
  await requireSession();
  const { excluido } = await searchParams;
  const automations = await listAutomations();

  return (
    <>
      {excluido === "1" && (
        <Notice tone="ok" icon="check" className="mt-4">
          Gatilho excluído.
        </Notice>
      )}

      {automations.length === 0 ? (
        <div className="card mt-6 grid place-items-center gap-3 px-6 py-16 text-center">
          <Icon name="bolt" className="size-8 text-fg-3" />
          <p className="text-fg">Nenhum gatilho ainda.</p>
          <p className="max-w-[44ch] text-sm text-fg-3">
            Escolha um modelo, um post e a palavra-chave. Em um minuto ele está rodando.
          </p>
          <Link href="/gatilhos/novo" className="btn btn-solid mt-2">
            Ver modelos
          </Link>
        </div>
      ) : (
        <ul className="mt-6 grid gap-4 lg:grid-cols-2">
          {automations.map((a) => (
            <li key={a.id}>
              <Link href={`/gatilhos/${a.id}`} className="card flex h-full flex-col no-underline transition-colors hover:border-line-2">
                <div className="flex gap-4 p-5">
                  <MediaThumb src={a.mediaThumbnailUrl} type={a.mediaType} className="size-16" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate font-sans text-[16px] font-medium">{a.name}</h2>
                      <span className={`pill ${a.active ? "border-ok/30 text-ok" : ""}`}>
                        {a.active ? "Ativo" : "Pausado"}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-sm text-fg-3">
                      {getTemplate(a.template)?.title ?? "Gatilho"} · @{a.accountUsername}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {a.keywords.map((k) => (
                        <span key={k} className="pill text-fg">
                          {k}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <dl className="mt-auto grid grid-cols-3 border-t border-line">
                  <Stat label="Bateram" value={a.stats.matched} />
                  <Stat label="Directs" value={a.stats.sent} />
                  <Stat label="Falhas" value={a.stats.failed} tone={a.stats.failed > 0 ? "err" : undefined} />
                </dl>
                <p className="border-t border-line px-5 py-2.5 font-mono text-[11px] text-fg-3">
                  {a.lastError
                    ? "⚠ última leitura com erro"
                    : a.lastPolledAt
                      ? `lido em ${formatDateTime(a.lastPolledAt)}`
                      : "aguardando a primeira leitura"}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "err" }) {
  return (
    <div className="px-5 py-3 [&+&]:border-l [&+&]:border-line">
      <dt className="font-mono text-[10.5px] tracking-[0.1em] text-fg-3 uppercase">{label}</dt>
      <dd className={`mt-0.5 text-lg font-medium tabular-nums ${tone === "err" ? "text-err" : ""}`}>{value}</dd>
    </div>
  );
}

function ListSkeleton() {
  return (
    <ul className="mt-6 grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Carregando gatilhos">
      {[0, 1].map((i) => (
        <li key={i} className="card h-[210px] animate-pulse bg-white/[0.02]" />
      ))}
    </ul>
  );
}
