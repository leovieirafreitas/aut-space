import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/lib/auth";
import { listAccounts } from "@/lib/accounts";
import { getAutomation, listAccountMedia } from "@/lib/automations";
import { getTemplate } from "@/lib/templates";
import { FlowForm } from "../../flow-form";

export const metadata: Metadata = { title: "Editar fluxo" };

export default function EditFlowPage(props: PageProps<"/fluxos/[id]/editar">) {
  return (
    <Suspense fallback={<div className="card h-[420px] animate-pulse" />}>
      <Content params={props.params} />
    </Suspense>
  );
}

async function Content({ params }: { params: PageProps<"/fluxos/[id]/editar">["params"] }) {
  await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const flow = await getAutomation(id);
  if (!flow) notFound();
  const template = getTemplate(flow.template) ?? getTemplate("custom")!;
  const account = (await listAccounts()).find((a) => a.id === flow.accountId);
  if (!account) notFound();

  let media: Awaited<ReturnType<typeof listAccountMedia>> = [];
  let mediaError: string | null = null;
  try {
    media = await listAccountMedia(account.id, account.igUserId);
  } catch (err) {
    mediaError = err instanceof Error ? err.message : "erro desconhecido";
  }
  // O post do fluxo pode ser mais antigo que os 24 recentes: mantém ele na grade.
  if (!media.some((m) => m.id === flow.mediaId)) {
    media = [
      {
        id: flow.mediaId,
        caption: flow.mediaCaption,
        mediaType: flow.mediaType,
        productType: null,
        mediaUrl: flow.mediaThumbnailUrl,
        thumbnailUrl: null,
        permalink: flow.mediaPermalink,
        timestamp: null,
        commentsCount: null,
        likeCount: null,
      },
      ...media,
    ];
  }

  return (
    <>
      <PageHeader title={`Editar: ${flow.name}`} description={template.title} back={{ href: `/fluxos/${flow.id}`, label: "Voltar ao fluxo" }} />
      {mediaError && (
        <Notice tone="warn" icon="alert" className="mb-4">
          Não deu para carregar os posts recentes: {mediaError}
        </Notice>
      )}
      <FlowForm
        template={{ id: template.id, gate: template.gate ?? false, story: template.story ?? false, defaults: template.defaults! }}
        account={{ id: account.id, username: account.username }}
        media={media}
        edit={{
          id: flow.id,
          name: flow.name,
          mediaId: flow.mediaId,
          keywords: flow.keywords.join(", "),
          linkUrl: flow.linkUrl ?? "",
          buttons: flow.buttons,
          followupText: flow.followupText,
          followupButtons: flow.followupButtons,
          followupLabel: flow.followupLabel,
          dmText: flow.dmText,
          publicReply: flow.publicReplyText,
          gateText: flow.gateText ?? "",
          nudgeText: flow.nudgeText ?? "",
        }}
      />
    </>
  );
}
