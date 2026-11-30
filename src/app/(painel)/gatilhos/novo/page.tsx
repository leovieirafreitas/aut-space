import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { Notice, TestModeNotice } from "@/components/notice";
import { requireSession } from "@/lib/session";
import { listAccounts } from "@/lib/accounts";
import { listAccountMedia } from "@/lib/automations";
import { getTemplate, TEMPLATES, type Template } from "@/lib/templates";
import { NewAutomationForm } from "./form";

export const metadata: Metadata = { title: "Novo gatilho" };

export default function NewAutomationPage(props: PageProps<"/gatilhos/novo">) {
  return (
    <main className="wrap flex-1 py-12 md:py-16">
      <Link href="/gatilhos" className="inline-flex items-center gap-1.5 text-sm text-fg-3 no-underline hover:text-fg">
        <Icon name="arrow" className="size-3.5 rotate-180" />
        Gatilhos
      </Link>
      <Suspense fallback={<div className="card mt-8 h-[420px] animate-pulse bg-white/[0.02]" />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/gatilhos/novo">["searchParams"] }) {
  await requireSession();
  const { modelo, conta } = await searchParams;
  const template = getTemplate(typeof modelo === "string" ? modelo : null);

  if (!template || !template.available) {
    return <TemplatePicker blocked={template && !template.available ? template : null} />;
  }

  const accounts = (await listAccounts()).filter((a) => a.status !== "expired");
  if (accounts.length === 0) {
    return (
      <Notice tone="warn" icon="alert" className="mt-8">
        Conecte uma conta do Instagram antes de criar um gatilho. <Link href="/contas">Ir para Contas</Link>
      </Notice>
    );
  }
  const account = accounts.find((a) => a.id === conta) ?? accounts[0];

  let media: Awaited<ReturnType<typeof listAccountMedia>> = [];
  let mediaError: string | null = null;
  try {
    media = await listAccountMedia(account.id, account.igUserId);
  } catch (err) {
    mediaError = err instanceof Error ? err.message : "erro desconhecido";
  }

  return (
    <>
      <div className="mt-6">
        <p className="eyebrow">Modelo · {template.goal}</p>
        <h1 className="grad mt-3 text-[clamp(36px,4.6vw,52px)] leading-none tracking-[-0.012em]">{template.title}</h1>
        <p className="mt-3 max-w-[62ch] text-fg-2">{template.description}</p>
      </div>

      {accounts.length > 1 && (
        <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-fg-3">Conta:</span>
          {accounts.map((a) => (
            <Link
              key={a.id}
              href={`/gatilhos/novo?modelo=${template.id}&conta=${a.id}`}
              className={`pill no-underline ${a.id === account.id ? "border-fg/40 text-fg" : ""}`}
            >
              @{a.username}
            </Link>
          ))}
        </div>
      )}

      {mediaError ? (
        <Notice tone="err" icon="alert" className="mt-8">
          Não deu para carregar os posts de @{account.username}: {mediaError}
        </Notice>
      ) : (
        <NewAutomationForm
          template={{ id: template.id, defaults: template.defaults! }}
          account={{ id: account.id, username: account.username }}
          media={media}
        />
      )}
    </>
  );
}

function TemplatePicker({ blocked }: { blocked: Template | null }) {
  const available = TEMPLATES.filter((t) => t.available);
  const later = TEMPLATES.filter((t) => !t.available);
  return (
    <>
      <div className="mt-6">
        <p className="eyebrow">Modelos</p>
        <h1 className="grad mt-3 text-[clamp(36px,4.6vw,52px)] leading-none tracking-[-0.012em]">
          Escolha um <em>ponto de partida.</em>
        </h1>
        <p className="mt-3 max-w-[60ch] text-fg-2">
          O modelo preenche as mensagens. Você escolhe o post, ajusta o texto e ativa: em um minuto está rodando.
        </p>
      </div>

      {blocked && (
        <Notice tone="warn" icon="lock" className="mt-8">
          <strong className="font-medium text-fg">{blocked.title}</strong> ainda não está disponível. {blocked.blockedReason}
        </Notice>
      )}

      <TestModeNotice className="mt-8" />

      <h2 className="eyebrow mt-10 block">Prontos para usar</h2>
      <ul className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {available.map((t) => (
          <li key={t.id}>
            <TemplateCard template={t} />
          </li>
        ))}
      </ul>

      <h2 className="eyebrow mt-12 block">Depois da aprovação da Meta</h2>
      <p className="mt-2 max-w-[66ch] text-sm text-fg-3">
        Estes modelos leem a resposta da pessoa no direct (o clique no botão, o e-mail, a palavra). Isso chega com os
        webhooks, que a Meta libera com o app publicado e com acesso avançado.
      </p>
      <ul className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {later.map((t) => (
          <li key={t.id}>
            <TemplateCard template={t} />
          </li>
        ))}
      </ul>
    </>
  );
}

function TemplateCard({ template: t }: { template: Template }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-10 place-items-center rounded-xl border border-line bg-panel-2">
          <Icon name={t.icon} className="size-5" />
        </span>
        <div className="flex flex-wrap justify-end gap-1.5">
          {t.popular && <span className="pill border-warn/30 text-warn">Popular</span>}
          {!t.available && (
            <span className="pill">
              <Icon name="lock" className="size-3" />
              Etapa 2
            </span>
          )}
        </div>
      </div>
      <h3 className="mt-4 text-[16px] font-medium">{t.title}</h3>
      <p className="mt-1 flex-1 text-sm text-fg-2">{t.description}</p>
      <p className="mt-4 font-mono text-[11px] text-fg-3">
        {t.trigger} · {t.goal}
        {t.available ? " · usar →" : ""}
      </p>
    </>
  );
  if (!t.available) {
    return <div className="card flex h-full flex-col p-5 opacity-60">{body}</div>;
  }
  return (
    <Link
      href={`/gatilhos/novo?modelo=${t.id}`}
      className="card flex h-full flex-col p-5 no-underline transition-colors hover:border-line-2 hover:bg-panel-2"
    >
      {body}
    </Link>
  );
}
