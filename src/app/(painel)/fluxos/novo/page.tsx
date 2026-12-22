import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/lib/auth";
import { currentAccount, listAccounts } from "@/lib/accounts";
import { listAccountMedia } from "@/lib/automations";
import { getTemplate } from "@/lib/templates";
import { FlowForm } from "../flow-form";

export const metadata: Metadata = { title: "Criar fluxo" };

export default function NewFlowPage(props: PageProps<"/fluxos/novo">) {
  return (
    <Suspense fallback={<div className="card h-[420px] animate-pulse" />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/fluxos/novo">["searchParams"] }) {
  await requireSession();
  const { modelo, conta } = await searchParams;
  const template = getTemplate(typeof modelo === "string" ? modelo : null);
  if (!template || !template.available) redirect("/modelos");

  const accounts = (await listAccounts()).filter((a) => a.status !== "expired");
  const header = (
    <PageHeader title={template.title} description={template.description} back={{ href: "/modelos", label: "Modelos" }} />
  );
  if (accounts.length === 0) {
    return (
      <>
        {header}
        <Notice tone="warn" icon="alert">
          Conecte uma conta do Instagram antes de criar um fluxo. <Link href="/contas">Ir para Contas</Link>
        </Notice>
      </>
    );
  }
  const wanted = typeof conta === "string" ? conta : (await currentAccount())?.id;
  const account = accounts.find((a) => a.id === wanted) ?? accounts[0];

  let media: Awaited<ReturnType<typeof listAccountMedia>> = [];
  let mediaError: string | null = null;
  try {
    media = await listAccountMedia(account.id);
  } catch (err) {
    mediaError = err instanceof Error ? err.message : "erro desconhecido";
  }

  return (
    <>
      {header}
      {accounts.length > 1 && (
        <div className="mb-6 flex flex-wrap items-center gap-2 text-[13.5px]">
          <span className="text-fg-3">Conta:</span>
          {accounts.map((a) => (
            <Link
              key={a.id}
              href={`/fluxos/novo?modelo=${template.id}&conta=${a.id}`}
              className={`tag no-underline ${a.id === account.id ? "border-fg/40 text-fg" : ""}`}
            >
              @{a.username}
            </Link>
          ))}
        </div>
      )}
      {mediaError ? (
        <Notice tone="err" icon="alert">
          Não deu para carregar os posts de @{account.username}: {mediaError}
        </Notice>
      ) : (
        <FlowForm
          template={{ id: template.id, gate: template.gate ?? false, story: template.story ?? false, defaults: template.defaults! }}
          account={{ id: account.id, username: account.username }}
          media={media}
        />
      )}
    </>
  );
}
